using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Management;

namespace WebChatAiUi
{
    internal static class WebChatLauncher
    {
        private const string DialogTitle = "Web Chat";
        private const int StartupWaitMs = 120000;

        [STAThread]
        private static int Main(string[] args)
        {
            bool diagnostic = args.Length == 1 && string.Equals(args[0], "--diagnostic", StringComparison.OrdinalIgnoreCase);
            bool createdNew;
            string mutexName = BuildMutexName(Application.ExecutablePath);
            using (Mutex instanceLock = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    // Another double click is already starting the app; nothing to do.
                    return 0;
                }

                try
                {
                    NormalizeCurrentProcessEnvironment();
                    return Launch(diagnostic);
                }
                catch (Exception error)
                {
                    ReportError("Не удалось запустить Web Chat." + Environment.NewLine + Environment.NewLine + error.Message, diagnostic);
                    return 1;
                }
                finally
                {
                    instanceLock.ReleaseMutex();
                }
            }
        }

        private static string BuildMutexName(string executablePath)
        {
            string normalizedPath = Path.GetFullPath(executablePath)
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)
                .ToUpperInvariant();
            string userIdentity;
            using (WindowsIdentity identity = WindowsIdentity.GetCurrent())
            {
                userIdentity = identity.User == null
                    ? Environment.UserDomainName + "\\" + Environment.UserName
                    : identity.User.Value;
            }

            byte[] scopeBytes = Encoding.UTF8.GetBytes(userIdentity + "|" + normalizedPath);
            byte[] hash;
            using (SHA256 algorithm = SHA256.Create())
            {
                hash = algorithm.ComputeHash(scopeBytes);
            }

            StringBuilder suffix = new StringBuilder(hash.Length * 2);
            foreach (byte value in hash)
            {
                suffix.Append(value.ToString("x2", CultureInfo.InvariantCulture));
            }
            return "Local\\WebChatAiUiLauncher-" + suffix;
        }

        private static int Launch(bool diagnostic)
        {
            string appRoot = Path.GetDirectoryName(Application.ExecutablePath);
            string startScript = Path.Combine(appRoot, Path.Combine("tools", "start-web-chat.ps1"));

            if (!File.Exists(startScript))
            {
                ReportError(
                    "Не найден файл запуска:" + Environment.NewLine + startScript + Environment.NewLine + Environment.NewLine +
                    "Распакуйте архив Web Chat целиком и запускайте Web Chat.exe из этой папки.", diagnostic);
                return 1;
            }

            ProcessStartInfo startInfo = new ProcessStartInfo();
            startInfo.FileName = ResolvePowerShellPath();
            startInfo.Arguments = "-NoProfile -ExecutionPolicy Bypass -STA -File \"" + startScript + "\"" + (diagnostic ? " --diagnostic" : string.Empty);
            startInfo.WorkingDirectory = appRoot;
            startInfo.UseShellExecute = false;
            startInfo.CreateNoWindow = true;
            startInfo.RedirectStandardOutput = true;
            startInfo.RedirectStandardError = true;

            Encoding consoleEncoding = ResolveConsoleEncoding();
            startInfo.StandardOutputEncoding = consoleEncoding;
            startInfo.StandardErrorEncoding = consoleEncoding;

            StringBuilder output = new StringBuilder();
            StringBuilder errors = new StringBuilder();

            using (ProcessTreeJob job = new ProcessTreeJob())
            using (Process process = new Process())
            {
                process.StartInfo = startInfo;
                process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (output) { output.AppendLine(args.Data); }
                    }
                };
                process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs args)
                {
                    if (args.Data != null)
                    {
                        lock (errors) { errors.AppendLine(args.Data); }
                    }
                };

                process.Start();
                bool jobAssigned = job.TryAssign(process);
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();

                if (!process.WaitForExit(StartupWaitMs))
                {
                    if (jobAssigned) job.Dispose(); else TerminateVerifiedProcessTree(process);
                    process.WaitForExit();
                    ReportError("Запуск Web Chat превысил допустимое время и был безопасно остановлен.", diagnostic);
                    return 1;
                }

                if (process.ExitCode == 0)
                {
                    if (jobAssigned) job.PreserveProcesses();
                    if (diagnostic)
                    {
                        lock (output) { Console.Out.Write(output.ToString()); }
                        lock (errors) { Console.Error.Write(errors.ToString()); }
                    }
                    return 0;
                }

                if (jobAssigned) job.Dispose(); else TerminateVerifiedProcessTree(process);

                ReportError(BuildFailureMessage(output, errors), diagnostic);
                return process.ExitCode;
            }
        }

        private static void TerminateVerifiedProcessTree(Process root)
        {
            TerminateVerifiedDescendants(root.Id);
            if (!root.HasExited) root.Kill();
        }

        private static void TerminateVerifiedDescendants(int parentProcessId)
        {
            try
            {
                using (ManagementObjectSearcher searcher = new ManagementObjectSearcher("SELECT ProcessId FROM Win32_Process WHERE ParentProcessId = " + parentProcessId.ToString(CultureInfo.InvariantCulture)))
                using (ManagementObjectCollection children = searcher.Get())
                {
                    foreach (ManagementObject child in children)
                    {
                        int childId = Convert.ToInt32((uint)child["ProcessId"], CultureInfo.InvariantCulture);
                        TerminateVerifiedDescendants(childId);
                        try { using (Process process = Process.GetProcessById(childId)) process.Kill(); }
                        catch (ArgumentException) { }
                    }
                }
            }
            catch (ManagementException error)
            {
                Trace.TraceError("Unable to query launcher descendants for parent {0}: {1}", parentProcessId, error.Message);
            }
            catch (UnauthorizedAccessException error)
            {
                Trace.TraceError("Access denied while querying launcher descendants for parent {0}: {1}", parentProcessId, error.Message);
            }
        }

        private static void NormalizeCurrentProcessEnvironment()
        {
            IDictionary inherited = Environment.GetEnvironmentVariables(EnvironmentVariableTarget.Process);
            Dictionary<string, string> canonicalValues = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            Dictionary<string, string> canonicalNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

            foreach (DictionaryEntry item in inherited)
            {
                string key = Convert.ToString(item.Key, CultureInfo.InvariantCulture);
                string value = Convert.ToString(item.Value, CultureInfo.InvariantCulture) ?? string.Empty;
                if (string.IsNullOrEmpty(key)) continue;
                if (canonicalNames.ContainsKey(key))
                {
                    Environment.SetEnvironmentVariable(key, null, EnvironmentVariableTarget.Process);
                    continue;
                }
                canonicalNames[key] = key;
                canonicalValues[key] = value;
            }

            foreach (KeyValuePair<string, string> item in canonicalValues)
            {
                Environment.SetEnvironmentVariable(canonicalNames[item.Key], item.Value, EnvironmentVariableTarget.Process);
            }
        }

        private sealed class ProcessTreeJob : IDisposable
        {
            private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
            private const int JobObjectExtendedLimitInformation = 9;
            private IntPtr handle;

            internal ProcessTreeJob()
            {
                handle = CreateJobObject(IntPtr.Zero, null);
                if (handle == IntPtr.Zero) throw new InvalidOperationException("Не удалось создать ограничитель дерева процессов.");
                ConfigureLimitFlags(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE);
            }

            internal void PreserveProcesses()
            {
                ConfigureLimitFlags(0);
            }

            private void ConfigureLimitFlags(uint flags)
            {
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION information = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
                information.BasicLimitInformation.LimitFlags = flags;
                int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                IntPtr pointer = Marshal.AllocHGlobal(length);
                try
                {
                    Marshal.StructureToPtr(information, pointer, false);
                    if (!SetInformationJobObject(handle, JobObjectExtendedLimitInformation, pointer, (uint)length))
                        throw new InvalidOperationException("Не удалось настроить ограничитель дерева процессов.");
                }
                finally { Marshal.FreeHGlobal(pointer); }
            }

            internal bool TryAssign(Process process)
            {
                return AssignProcessToJobObject(handle, process.Handle);
            }

            public void Dispose()
            {
                if (handle == IntPtr.Zero) return;
                CloseHandle(handle);
                handle = IntPtr.Zero;
            }

            [StructLayout(LayoutKind.Sequential)] private struct IO_COUNTERS { internal ulong ReadOperationCount, WriteOperationCount, OtherOperationCount, ReadTransferCount, WriteTransferCount, OtherTransferCount; }
            [StructLayout(LayoutKind.Sequential)] private struct JOBOBJECT_BASIC_LIMIT_INFORMATION { internal long PerProcessUserTimeLimit, PerJobUserTimeLimit; internal uint LimitFlags; internal UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize; internal uint ActiveProcessLimit; internal UIntPtr Affinity; internal uint PriorityClass, SchedulingClass; }
            [StructLayout(LayoutKind.Sequential)] private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION { internal JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation; internal IO_COUNTERS IoInfo; internal UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed; }
            [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
            [DllImport("kernel32.dll")] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr information, uint length);
            [DllImport("kernel32.dll")] private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
            [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
        }

        private static string BuildFailureMessage(StringBuilder output, StringBuilder errors)
        {
            string details;
            lock (errors) { details = errors.ToString().Trim(); }
            if (details.Length == 0)
            {
                lock (output) { details = output.ToString().Trim(); }
            }

            string message = "Не удалось запустить Web Chat.";
            if (details.Length > 0)
            {
                message += Environment.NewLine + Environment.NewLine + details;
            }

            return message;
        }

        private static string ResolvePowerShellPath()
        {
            string systemPowerShell = Path.Combine(
                Environment.SystemDirectory,
                Path.Combine("WindowsPowerShell", Path.Combine("v1.0", "powershell.exe")));

            return File.Exists(systemPowerShell) ? systemPowerShell : "powershell.exe";
        }

        private static Encoding ResolveConsoleEncoding()
        {
            try
            {
                return Encoding.GetEncoding(CultureInfo.CurrentCulture.TextInfo.OEMCodePage);
            }
            catch (Exception)
            {
                return Encoding.Default;
            }
        }

        private static void ShowError(string message)
        {
            MessageBox.Show(message, DialogTitle, MessageBoxButtons.OK, MessageBoxIcon.Error);
        }

        private static void ReportError(string message, bool diagnostic)
        {
            if (diagnostic)
            {
                Console.Error.WriteLine(message);
            }
            else
            {
                ShowError(message);
            }
        }
    }
}
