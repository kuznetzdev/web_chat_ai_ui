#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceRoot
  #error SourceRoot define is required
#endif
#ifndef OutputRoot
  #error OutputRoot define is required
#endif

#define AppName "Web Chat AI UI"
#define SetupBaseName "WebChatAIUI-" + AppVersion + "-win-x64-Setup"

[Setup]
AppId={{A6201D46-23DE-4D67-91AA-5465A30E1A98}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Web Chat AI UI
DefaultDirName={localappdata}\Programs\Web Chat AI UI
DefaultGroupName=Web Chat AI UI
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputRoot}
OutputBaseFilename={#SetupBaseName}
SetupIconFile={#SourceRoot}\assets\web-chat.ico
LicenseFile={#SourceRoot}\LICENSE
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\Web Chat.exe
VersionInfoVersion={#AppVersion}
VersionInfoProductVersion={#AppVersion}
VersionInfoProductName={#AppName}

[Tasks]
Name: "desktopicon"; Description: "Создать ярлык на рабочем столе"; GroupDescription: "Дополнительные ярлыки:"; Flags: unchecked

[Files]
Source: "{#SourceRoot}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Dirs]
Name: "{app}\.local"; Flags: uninsneveruninstall

[Icons]
Name: "{group}\Web Chat AI UI"; Filename: "{app}\Web Chat.exe"; WorkingDir: "{app}"
Name: "{autodesktop}\Web Chat AI UI"; Filename: "{app}\Web Chat.exe"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\Web Chat.exe"; Description: "Запустить Web Chat AI UI"; WorkingDir: "{app}"; Flags: nowait postinstall skipifsilent

[Code]
function ExistingInstallationDetected(): Boolean;
var
  UninstallString: String;
begin
  Result := FileExists(ExpandConstant('{app}\unins000.exe')) or
    RegQueryStringValue(
      HKCU,
      'Software\Microsoft\Windows\CurrentVersion\Uninstall\{A6201D46-23DE-4D67-91AA-5465A30E1A98}_is1',
      'UninstallString',
      UninstallString
    );
end;

function StopInstalledWebChat(): Boolean;
var
  PowerShellPath: String;
  StopScriptPath: String;
  ResultCode: Integer;
begin
  Result := True;
  StopScriptPath := ExpandConstant('{app}\tools\stop-web-chat.ps1');
  if not FileExists(StopScriptPath) then
  begin
    if ExistingInstallationDetected() then
    begin
      Log('Existing installation has no scoped stop script; refusing to continue.');
      Result := False;
    end;
    exit;
  end;

  PowerShellPath := ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe');
  if not FileExists(PowerShellPath) then
  begin
    Log('Windows PowerShell was not found; refusing to modify a running installation.');
    Result := False;
    exit;
  end;

  if not Exec(
    PowerShellPath,
    '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + StopScriptPath + '" -NoPopup',
    ExpandConstant('{app}'),
    SW_HIDE,
    ewWaitUntilTerminated,
    ResultCode
  ) then
  begin
    Log('Unable to execute the scoped Web Chat stop script.');
    Result := False;
    exit;
  end;

  if ResultCode <> 0 then
  begin
    Log(Format('Web Chat stop script failed with exit code %d.', [ResultCode]));
    Result := False;
  end;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  if not StopInstalledWebChat() then
    Result := 'Не удалось безопасно остановить Web Chat AI UI. Закройте приложение и повторите установку.';
end;

function InitializeUninstall(): Boolean;
begin
  Result := StopInstalledWebChat();
  if not Result then
    MsgBox(
      'Не удалось безопасно остановить Web Chat AI UI. Удаление отменено; пользовательские данные и другие процессы не затронуты.',
      mbError,
      MB_OK
    );
end;
