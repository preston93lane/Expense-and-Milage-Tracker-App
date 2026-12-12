; Inno Setup script for "Expense Tracker Setup.exe".
; Built by .github/workflows/release.yml on Windows:
;   iscc /DAppVersion=0.2.0 /DSourceDir=..\dist\app installer\ExpenseTracker.iss
; Installs for the current user only (no admin prompt), so the app can update itself.
; Your data is NOT in the install folder: it stays in %LOCALAPPDATA%\ExpenseTracker,
; and uninstalling leaves it alone.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "..\dist\app"
#endif

[Setup]
AppId={{6F1B7C2E-4C1D-4D8A-9F51-2B7E3A1C9E40}
AppName=Expense Tracker
AppVersion={#AppVersion}
AppPublisher=Expense Tracker (private, local-only)
DefaultDirName={localappdata}\Programs\Expense Tracker
DefaultGroupName=Expense Tracker
DisableProgramGroupPage=yes
DisableDirPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=Expense-Tracker-Setup-{#AppVersion}
SetupIconFile=app-icon.ico
UninstallDisplayIcon={app}\app-icon.ico
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=yes
RestartApplications=no
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Tasks]
Name: "desktopicon"; Description: "Put a shortcut on the desktop"; GroupDescription: "Shortcuts:"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[InstallDelete]
; Old interface files from a previous version.
Type: filesandordirs; Name: "{app}\web"

[Icons]
Name: "{group}\Expense Tracker"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\app-icon.ico"
Name: "{userdesktop}\Expense Tracker"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\launch.vbs"""; WorkingDir: "{app}"; IconFilename: "{app}\app-icon.ico"; Tasks: desktopicon

[Run]
; Also runs after a silent self-update, which reopens the app.
Filename: "{sys}\wscript.exe"; Parameters: """{app}\launch.vbs"""; Description: "Open Expense Tracker now"; Flags: postinstall nowait
