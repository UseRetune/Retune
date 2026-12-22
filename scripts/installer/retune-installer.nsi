; Retune Windows x64 Standalone Per-User Installer (NSIS 3.13+, MUI2)
; Self-contained, offline, zero UAC required, preserves %APPDATA%\retune.
Unicode true
SetCompressor /SOLID lzma
SetCompressorDictSize 64

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"

!ifndef APP_VERSION
  !define APP_VERSION "0.0.1"
!endif
!ifndef SOURCE_DIR
  !error "SOURCE_DIR must be defined by scripts/build-installer.mjs"
!endif
!ifndef OUTPUT_FILE
  !error "OUTPUT_FILE must be defined by scripts/build-installer.mjs"
!endif
!ifndef ICON_FILE
  !error "ICON_FILE must be defined by scripts/build-installer.mjs"
!endif
!ifndef LICENSE_FILE
  !error "LICENSE_FILE must be defined by scripts/build-installer.mjs"
!endif

!define APP_NAME "Retune"
!define APP_PUBLISHER "UseRetune"
!define APP_URL "https://retune.p8.lc"
!define APP_EXE "Retune.exe"
!define UNINSTALL_REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Retune"

Name "${APP_NAME} v${APP_VERSION} Public Alpha"
OutFile "${OUTPUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Retune"
InstallDirRegKey HKCU "${UNINSTALL_REG_KEY}" "InstallLocation"
RequestExecutionLevel user
BrandingText "${APP_NAME} v${APP_VERSION} · MIT License · Unsigned Public Alpha"

; Version metadata shown in Windows Explorer / Properties
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "${APP_PUBLISHER}"
VIAddVersionKey "FileDescription" "${APP_NAME} v${APP_VERSION} Public Alpha Setup (Windows x64)"
VIAddVersionKey "FileVersion" "${APP_VERSION}.0"
VIAddVersionKey "ProductVersion" "${APP_VERSION}.0"
VIAddVersionKey "LegalCopyright" "MIT License — UseRetune Contributors"
VIAddVersionKey "OriginalFilename" "Retune-Setup-v${APP_VERSION}-x64.exe"

; MUI2 Configuration
!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install ${APP_NAME} v${APP_VERSION} Public Alpha"
!define MUI_WELCOMEPAGE_TEXT "Local-first desktop shell for YouTube Music, YouTube, and your web apps.$\r$\n$\r$\n• Installs offline for the current Windows user (no admin rights required).$\r$\n• Optional neural models & GPU runtimes are never auto-installed.$\r$\n• Existing profiles, sessions, caches, and models in AppData are preserved.$\r$\n$\r$\nNote: Public Alpha builds are unsigned (MIT License)."
!define MUI_FINISHPAGE_RUN "$INSTDIR\${APP_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APP_NAME}"
!define MUI_FINISHPAGE_LINK "Retune documentation & release notes"
!define MUI_FINISHPAGE_LINK_LOCATION "https://github.com/UseRetune/Retune"

; Installer Pages
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_LICENSE "${LICENSE_FILE}"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

; Uninstaller Pages
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Warn (never forcibly kill) if Retune is running from the target install directory
Function CheckTargetNotRunning
  IfFileExists "$INSTDIR\${APP_EXE}" 0 done
  StrCpy $1 0
check_loop:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${APP_EXE}", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p .r0'
  ${If} $0 != -1
    System::Call 'kernel32::CloseHandle(p r0)'
    Goto done
  ${EndIf}
  IntOp $1 $1 + 1
  IntCmp $1 12 locked 0 locked
  Sleep 500
  Goto check_loop
locked:
  IfSilent silent_abort
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Retune appears to be running from:$\r$\n$INSTDIR$\r$\n$\r$\nPlease close Retune before continuing installation or upgrade so your files can be updated safely." IDRETRY retry_check
  Abort
retry_check:
  StrCpy $1 0
  Goto check_loop
silent_abort:
  SetErrorLevel 2
  Abort
done:
FunctionEnd

Function un.onInit
  IfFileExists "$INSTDIR\${APP_EXE}" 0 un_done
  StrCpy $1 0
un_check_loop:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${APP_EXE}", i 0x40000000, i 0, p 0, i 3, i 0x80, p 0) p .r0'
  ${If} $0 != -1
    System::Call 'kernel32::CloseHandle(p r0)'
    Goto un_done
  ${EndIf}
  IntOp $1 $1 + 1
  IntCmp $1 12 un_locked 0 un_locked
  Sleep 500
  Goto un_check_loop
un_locked:
  IfSilent un_silent_abort
  MessageBox MB_OK|MB_ICONEXCLAMATION "Please close Retune running from $INSTDIR before uninstalling."
  Abort
un_silent_abort:
  SetErrorLevel 2
  Abort
un_done:
FunctionEnd

Section "Retune Desktop Application (Required)" SecCore
  SectionIn RO
  Call CheckTargetNotRunning
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  SetOverwrite on

  ; Copy audited application payload (excludes dev builds, website, GPU DLLs, private files)
  File /r "${SOURCE_DIR}\*.*"

  ; Write uninstaller
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  ; Start Menu shortcuts
  CreateDirectory "$SMPROGRAMS\${APP_NAME}"
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
  CreateShortcut "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk" "$INSTDIR\Uninstall.exe" "" "$INSTDIR\Uninstall.exe" 0

  ; Estimate installed size for Windows Installed Apps
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0

  ; Per-user Windows Installed Apps registration (HKCU, zero UAC)
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayName" "${APP_NAME}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "Publisher" "${APP_PUBLISHER}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "DisplayIcon" "$INSTDIR\${APP_EXE}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "UninstallString" "$\"$INSTDIR\Uninstall.exe$\""
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "QuietUninstallString" "$\"$INSTDIR\Uninstall.exe$\" /S"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "URLInfoAbout" "${APP_URL}"
  WriteRegStr HKCU "${UNINSTALL_REG_KEY}" "HelpLink" "https://github.com/UseRetune/Retune/issues"
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNINSTALL_REG_KEY}" "EstimatedSize" "$0"
SectionEnd

Section "Desktop Shortcut" SecDesktop
  SetShellVarContext current
  CreateShortcut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "Installs Retune v${APP_VERSION} Public Alpha, third-party notices, Start Menu shortcuts, and Installed Apps registration for your Windows account."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecDesktop} "Adds an optional Retune shortcut to your Desktop."
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  SetShellVarContext current

  ; Remove shortcuts
  Delete "$DESKTOP\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\${APP_NAME}.lnk"
  Delete "$SMPROGRAMS\${APP_NAME}\Uninstall ${APP_NAME}.lnk"
  RMDir "$SMPROGRAMS\${APP_NAME}"

  ; Remove application directory contents safely (never touches %APPDATA%\retune)
  RMDir /r "$INSTDIR"

  ; Remove Installed Apps registration
  DeleteRegKey HKCU "${UNINSTALL_REG_KEY}"

  ; Never silently delete user data; ask explicitly with default = No (skipped cleanly on /S)
  IfSilent skip_userdata
  IfFileExists "$APPDATA\retune\*.*" 0 skip_userdata
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Remove Retune user data (profiles, authentication sessions, lyrics caches, and installed models) in:$\r$\n$APPDATA\retune$\r$\n$\r$\nChoose No to keep your data for future installs." IDYES remove_userdata IDNO skip_userdata
remove_userdata:
  RMDir /r "$APPDATA\retune"
skip_userdata:
SectionEnd
