; Rook installer for Windows (NSIS 3).
; Build with: npm run build:installers  (needs makensis; set MAKENSIS if it is not on PATH)
; The installer is per-user: no admin rights. It copies Rook to
; %LOCALAPPDATA%\Programs\Rook, adds a "rook" command to the user PATH,
; and can pull optional local models with Ollama.

Unicode true

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "WinMessages.nsh"

!ifndef VERSION
  !define VERSION "0.1.0"
!endif
!ifndef ROOT
  !error "Pass -DROOT=<project root>"
!endif
!ifndef OUTFILE
  !error "Pass -DOUTFILE=<output .exe>"
!endif

!define APPNAME "Rook"
!define UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Rook"
!define MIN_NODE_MAJOR 20

Name "${APPNAME} ${VERSION}"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Rook"
InstallDirRegKey HKCU "Software\Rook" "InstallDir"
ShowInstDetails show
ShowUnInstDetails show
BrandingText "Rook ${VERSION}"

; Global state used by the model sections.
Var ModelQueue
Var PickedFirst
Var OllamaMissing

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES

!insertmacro MUI_LANGUAGE "English"

Function .onInit
  StrCpy $ModelQueue ""
  StrCpy $PickedFirst ""
  StrCpy $OllamaMissing "0"

  ; Rook needs Node.js 20 or newer. Stop before the pages when it is missing.
  nsExec::ExecToStack "node -e process.stdout.write(process.versions.node.split('.')[0])"
  Pop $0
  Pop $1
  ${If} $0 != "0"
  ${OrIf} $1 == ""
  ${OrIf} $1 < ${MIN_NODE_MAJOR}
    MessageBox MB_OK|MB_ICONEXCLAMATION "Rook needs Node.js ${MIN_NODE_MAJOR} or newer.$\r$\n$\r$\nInstall the LTS version from https://nodejs.org/ and then run this installer again.$\r$\n$\r$\nThe nodejs.org download page will open now."
    ExecShell "open" "https://nodejs.org/"
    Abort
  ${EndIf}
FunctionEnd

Section "Rook agent (required)" SecCore
  SectionIn RO

  SetOutPath "$INSTDIR"
  WriteRegStr HKCU "Software\Rook" "InstallDir" "$INSTDIR"

  SetOutPath "$INSTDIR\app\bin"
  File "${ROOT}\bin\rook.js"
  SetOutPath "$INSTDIR\app\src"
  File "${ROOT}\src\*.js"
  SetOutPath "$INSTDIR\app\brand"
  File "${ROOT}\brand\*.*"
  SetOutPath "$INSTDIR\app"
  File "${ROOT}\package.json"
  File "${ROOT}\README.md"

  SetOutPath "$INSTDIR\bin"
  FileOpen $0 "$INSTDIR\bin\rook.cmd" w
  FileWrite $0 "@echo off$\r$\n"
  FileWrite $0 "node $\"%~dp0..\app\bin\rook.js$\" %*$\r$\n"
  FileClose $0

  ; Add the bin folder to the user PATH. No admin rights are needed.
  ReadRegStr $0 HKCU "Software\Rook" "BinOnPath"
  ${If} $0 != "1"
    ReadRegStr $1 HKCU "Environment" "Path"
    WriteRegStr HKCU "Software\Rook" "OldPath" "$1"
    ${If} $1 == ""
      WriteRegExpandStr HKCU "Environment" "Path" "$INSTDIR\bin"
    ${Else}
      WriteRegExpandStr HKCU "Environment" "Path" "$1;$INSTDIR\bin"
    ${EndIf}
    WriteRegStr HKCU "Software\Rook" "BinOnPath" "1"
    DetailPrint "Added $INSTDIR\bin to your user PATH."
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
  ${Else}
    DetailPrint "$INSTDIR\bin is already on your user PATH."
  ${EndIf}

  WriteUninstaller "$INSTDIR\uninstall.exe"

  WriteRegStr HKCU "${UNINSTKEY}" "DisplayName" "${APPNAME} ${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTKEY}" "Publisher" "Rook"
  WriteRegStr HKCU "${UNINSTKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTKEY}" "UninstallString" "$\"$INSTDIR\uninstall.exe$\""
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTKEY}" "NoRepair" 1

  ; Check that the installed app runs.
  DetailPrint "Checking the installed app..."
  nsExec::ExecToStack "node $\"$INSTDIR\app\bin\rook.js$\" --version"
  Pop $0
  Pop $1
  ${If} $0 != "0"
    MessageBox MB_OK|MB_ICONSTOP "Rook was copied to $INSTDIR, but the version check failed.$\r$\n$\r$\nOpen a terminal and run:$\r$\n  node $\"$INSTDIR\app\bin\rook.js$\" --version"
  ${Else}
    DetailPrint "Version check passed: $1"
  ${EndIf}
SectionEnd

Section "Model: qwen3:4b (2.6 GB, recommended)" SecModel1
  Push "qwen3:4b"
  Call PullModel
SectionEnd

Section "Model: llama3.2:3b (2.0 GB, small)" SecModel2
  Push "llama3.2:3b"
  Call PullModel
SectionEnd

Section "Model: qwen2.5-coder:7b (4.7 GB, coding)" SecModel3
  Push "qwen2.5-coder:7b"
  Call PullModel
SectionEnd

Section "Model: qwen3:8b (5.2 GB, larger)" SecModel4
  Push "qwen3:8b"
  Call PullModel
SectionEnd

Function PullModel
  Exch $0
  ${If} $PickedFirst == ""
    StrCpy $PickedFirst "$0"
  ${EndIf}

  nsExec::ExecToStack "ollama --version"
  Pop $1
  Pop $2
  ${If} $1 != "0"
    StrCpy $OllamaMissing "1"
    StrCpy $3 "ollama pull $0$\r$\n"
    StrCpy $ModelQueue "$ModelQueue$3"
    DetailPrint "Ollama is not installed. Added $0 to the pull-models.cmd list."
  ${Else}
    DetailPrint "Downloading model $0. This can take several minutes."
    ExecWait '"$SYSDIR\cmd.exe" /C "ollama pull $0"' $1
    ${If} $1 != "0"
      StrCpy $3 "ollama pull $0$\r$\n"
      StrCpy $ModelQueue "$ModelQueue$3"
      DetailPrint "Download failed for $0. Added it to pull-models.cmd."
    ${Else}
      DetailPrint "Model $0 is ready."
    ${EndIf}
  ${EndIf}
  Pop $0
FunctionEnd

; Hidden section: runs after all model sections.
Section "-Finish"
  ${If} $ModelQueue != ""
    FileOpen $0 "$INSTDIR\pull-models.cmd" w
    FileWrite $0 "@echo off$\r$\n"
    FileWrite $0 "echo Pulling the Rook models you picked. This can take several minutes.$\r$\n"
    FileWrite $0 "$ModelQueue"
    FileWrite $0 "pause$\r$\n"
    FileClose $0
    DetailPrint "Wrote $INSTDIR\pull-models.cmd"
  ${EndIf}

  ; Make the first picked model the default offline model when the user has no config yet.
  ${If} $PickedFirst != ""
  ${AndIf} $PickedFirst != "qwen3:4b"
    ${IfNot} ${FileExists} "$PROFILE\.rook\config.json"
      CreateDirectory "$PROFILE\.rook"
      FileOpen $0 "$PROFILE\.rook\config.json" w
      FileWrite $0 "{$\r$\n"
      FileWrite $0 "  $\"profiles$\": {$\r$\n"
      FileWrite $0 "    $\"local$\": {$\r$\n"
      FileWrite $0 "      $\"model$\": $\"$PickedFirst$\"$\r$\n"
      FileWrite $0 "    }$\r$\n"
      FileWrite $0 "  }$\r$\n"
      FileWrite $0 "}$\r$\n"
      FileClose $0
      DetailPrint "Set the default offline model to $PickedFirst."
    ${Else}
      DetailPrint "Kept your existing config at $PROFILE\.rook\config.json."
    ${EndIf}
  ${EndIf}

  ${If} $OllamaMissing == "1"
    MessageBox MB_OK|MB_ICONINFORMATION "Rook is installed. Models need Ollama.$\r$\n$\r$\nInstall Ollama from https://ollama.com/download, open a new terminal, then run:$\r$\n  $\"$INSTDIR\pull-models.cmd$\"$\r$\n$\r$\nRook also works online without local models. Set ARK_API_KEY and run rook --online."
  ${EndIf}
SectionEnd

Section "Uninstall"
  Delete "$INSTDIR\uninstall.exe"
  Delete "$INSTDIR\bin\rook.cmd"
  RMDir "$INSTDIR\bin"
  RMDir /r "$INSTDIR\app"
  Delete "$INSTDIR\pull-models.cmd"

  ; Put the user PATH back the way it was, if nobody changed it since.
  ReadRegStr $0 HKCU "Software\Rook" "OldPath"
  ReadRegStr $1 HKCU "Environment" "Path"
  ${If} $0 == ""
    ${If} $1 == "$INSTDIR\bin"
      DeleteRegValue HKCU "Environment" "Path"
    ${EndIf}
  ${Else}
    ${If} $1 == "$0;$INSTDIR\bin"
      WriteRegExpandStr HKCU "Environment" "Path" "$0"
    ${EndIf}
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000

  DeleteRegKey HKCU "Software\Rook"
  DeleteRegKey HKCU "${UNINSTKEY}"
  RMDir "$INSTDIR"
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${SecCore} "Rook itself: the app files and the rook command. Required."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecModel1} "Local model for offline use. Downloads with Ollama during setup."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecModel2} "Small local model for low-memory laptops. Downloads with Ollama during setup."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecModel3} "Local model tuned for code. Downloads with Ollama during setup."
  !insertmacro MUI_DESCRIPTION_TEXT ${SecModel4} "Larger local model for harder tasks. Downloads with Ollama during setup."
!insertmacro MUI_FUNCTION_DESCRIPTION_END
