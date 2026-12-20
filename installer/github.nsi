Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
Var UpdatePid
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Lantern"
!define WVKEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "Lantern"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\Lantern"
SetCompressor /SOLID lzma
SetCompressorDictSize 16
BrandingText "Lantern ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Lantern"
VIAddVersionKey "FileDescription" "Lantern Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Lantern"
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Lantern"
!define MUI_WELCOMEPAGE_TEXT "Setup installs Lantern for your Windows account, including the local AI engine and voice input.$\r$\n$\r$\nChoose and download your chat models the first time you open Lantern. You will need an internet connection for those downloads.$\r$\n$\r$\nClose any installed copy of Lantern before continuing."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\lantern.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Lantern"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${GetParameters} $0
  ${GetOptions} $0 "/UPDATEPID=" $UpdatePid
  ${If} $UpdatePid != ""
    ; Wait for the initiating app to release the EXE and native libraries.
    System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i $UpdatePid) p.r1'
    ${If} $1 != 0
      System::Call 'kernel32::WaitForSingleObject(p r1, i 60000) i.r2'
      System::Call 'kernel32::CloseHandle(p r1)'
      ${If} $2 != 0
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Lantern requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Function .onInstSuccess
  ${If} $UpdatePid != ""
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\lantern.exe"'
  ${EndIf}
FunctionEnd

Function CheckWebView
  SetRegView 32
  ReadRegStr $0 HKLM "${WVKEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WVKEY}" "pv"
  ${EndIf}
FunctionEnd

Section "Lantern"
  Call CheckWebView
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    DetailPrint "Installing Microsoft Edge WebView2 Runtime..."
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File "/oname=WebView2Setup.exe" "${WEBVIEW}"
    ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $1
    Call CheckWebView
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_ICONSTOP "WebView2 installation failed. Connect to the internet and retry setup." /SD IDOK
      Abort
    ${EndIf}
  ${EndIf}
  SetRegView 64
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on
  !include "${PAYLOAD}"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Lantern.lnk" "$INSTDIR\lantern.exe"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "Lantern"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${APPKEY}" "Publisher" "Lantern"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" "$INSTDIR\lantern.exe"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APPKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APPKEY}" "EstimatedSize" ${SIZEKB}
  WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  !include "${CLEANUP}"
  RMDir "$INSTDIR\whisper"
  Delete "$INSTDIR\Uninstall.exe"
  Delete "$SMPROGRAMS\Lantern.lnk"
  DeleteRegKey HKCU "${APPKEY}"
  RMDir "$INSTDIR"
SectionEnd
