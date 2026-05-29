Option Explicit

Dim shell
Dim fso
Dim scriptDir
Dim psScript
Dim command
Dim process
Dim stdout
Dim stderr
Dim exitCode
Dim message
Dim icon

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(scriptDir, "tools\stop-web-chat.ps1")
command = "powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File " & Chr(34) & psScript & Chr(34) & " -NoPopup"

Set process = shell.Exec(command)
stdout = Trim(process.StdOut.ReadAll())
stderr = Trim(process.StdErr.ReadAll())
exitCode = process.ExitCode

message = stdout
If Len(message) = 0 Then
  message = stderr
End If

If Len(message) = 0 Then
  If exitCode = 0 Then
    message = "Web Chat stop command completed."
  Else
    message = "Web Chat stop command failed."
  End If
End If

If exitCode = 0 Then
  icon = 64
Else
  icon = 16
  If Len(stderr) > 0 And stderr <> message Then
    message = message & vbCrLf & vbCrLf & stderr
  End If
End If

MsgBox message, icon, "Web Chat"
WScript.Quit exitCode
