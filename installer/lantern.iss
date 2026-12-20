; Lantern installer for models bigger than ~2 GB (a normal single-file installer cannot hold more).
; Produces Lantern-Setup-x.y.z.exe plus Lantern-Setup-x.y.z-1.bin, -2.bin ... Keep them together.
; Build with:  scripts\build-windows.ps1 -Large

#ifndef Root
  #error Pass /DRoot=<path to the Lantern folder>
#endif
#ifndef AppVersion
  #error Pass /DAppVersion=<release version>
#endif

[Setup]
AppId={{B6B0B8A4-7D45-4F41-9E0B-5A7B0D7C1A11}
AppName=Lantern
AppVersion={#AppVersion}
AppPublisher=Lantern
DefaultDirName={autopf}\Lantern
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
PrivilegesRequiredOverridesAllowed=dialog
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#Root}\target\release\bundle\inno
OutputBaseFilename=Lantern-Setup-{#AppVersion}
SetupIconFile={#Root}\crates\lantern-app\icons\icon.ico
UninstallDisplayIcon={app}\lantern.exe
WizardStyle=modern
; Model files do not compress, so do not waste build time trying.
Compression=none
SolidCompression=no
; Split into slices below the 2.1 GB limit of a single Inno Setup data file.
DiskSpanning=yes
DiskSliceSize=2000000000

[Tasks]
Name: desktopicon; Description: "Create a desktop shortcut"; Flags: unchecked

[Files]
Source: "{#Root}\target\release\lantern.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Root}\crates\lantern-app\runtime\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs
Source: "{#Root}\crates\lantern-app\whisper\*"; DestDir: "{app}\whisper"; Flags: ignoreversion recursesubdirs
Source: "{#Root}\models\*"; DestDir: "{app}\models"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{autoprograms}\Lantern"; Filename: "{app}\lantern.exe"
Name: "{autodesktop}\Lantern"; Filename: "{app}\lantern.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\lantern.exe"; Description: "Start Lantern"; Flags: nowait postinstall skipifsilent

[Code]
// Lantern's window needs Microsoft WebView2, which Windows 10/11 include. Warn if it is missing.
function WebView2Present(): Boolean;
var v: String;
begin
  Result := RegQueryStringValue(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v)
         or RegQueryStringValue(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', v);
  if Result then Result := (v <> '') and (v <> '0.0.0.0');
end;

function InitializeSetup(): Boolean;
begin
  Result := True;
  if not WebView2Present() then
    MsgBox('Lantern needs the Microsoft Edge WebView2 Runtime, which was not found on this computer.' + #13#10 +
           'Install it from https://go.microsoft.com/fwlink/p/?LinkId=2124703 and then start Lantern.', mbInformation, MB_OK);
end;
