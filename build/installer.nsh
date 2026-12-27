; ──────────────────────────────────────────────────────────────────────────────
; Custom NSIS skript pro AI Bridge instalator.
; Pripojen pres `nsis.include` v package.json.
;
; Cely flow:
;   1) Pre-install kontroly:
;      - Node.js >= 20 (pokud chybi, stahne a spusti official MSI installer)
;      - `claude` CLI v PATH (pokud chybi, npm i -g @anthropic-ai/claude-code)
;      - Volne porty 7777 + 7778 (pokud obsazene, zepta se na alternativni)
;      - Firewall pravidlo pro ext port (auto-add)
;   2) Po installaci: spusti aplikaci (runAfterFinish)
;   3) Pri uninstallu: zachovat config v %APPDATA%\AIBridge
; ──────────────────────────────────────────────────────────────────────────────

!include "LogicLib.nsh"
!include "MUI2.nsh"
!include "FileFunc.nsh"

Var NodeInstalled
Var ClaudeInstalled
Var ChosenExtPort
Var ChosenGuiPort

; ──────────────────────────────────────────────────────────────────────────────
; Helper: zkontroluje verzi Node.js
;   Vystup: $0 = "OK" / "MISSING" / "TOO_OLD"
;   $1 = nalezena verze (pri TOO_OLD)
; ──────────────────────────────────────────────────────────────────────────────
Function CheckNode
  ClearErrors
  nsExec::ExecToStack 'cmd /c node --version'
  Pop $0  ; exit code
  Pop $1  ; output
  ${If} $0 != 0
    StrCpy $0 "MISSING"
    Return
  ${EndIf}
  ; $1 obsahuje napr. "v22.13.0\r\n" — overime ze major >= 20
  StrCpy $2 $1 3 1   ; preskoc "v" a vezmi 2 znaky (major)
  ; Pokud je major >= 20 → OK; jinak TOO_OLD
  ${If} $2 < "20"
    StrCpy $0 "TOO_OLD"
  ${Else}
    StrCpy $0 "OK"
  ${EndIf}
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: zkontroluje claude CLI v PATH
;   Vystup: $0 = "OK" / "MISSING"
; ──────────────────────────────────────────────────────────────────────────────
Function CheckClaude
  ClearErrors
  nsExec::ExecToStack 'cmd /c where claude'
  Pop $0
  Pop $1
  ${If} $0 != 0
    StrCpy $0 "MISSING"
  ${Else}
    StrCpy $0 "OK"
  ${EndIf}
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: zkontroluje zda je TCP port volny pomoci netstat
;   $1 = port (string), Vystup: $0 = "FREE" / "BUSY"
; ──────────────────────────────────────────────────────────────────────────────
Function CheckPort
  Pop $1
  ClearErrors
  nsExec::ExecToStack 'cmd /c netstat -an -p TCP | findstr /R /C:":$1 .*LISTENING"'
  Pop $0
  Pop $2
  ${If} $0 == 0
    StrCpy $0 "BUSY"
  ${Else}
    StrCpy $0 "FREE"
  ${EndIf}
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: stahne a nainstaluje Node.js (online)
;   Pouzije inetc plugin (soucasti electron-builder NSIS).
; ──────────────────────────────────────────────────────────────────────────────
Function InstallNodeJs
  DetailPrint "Downloading Node.js 22 LTS..."
  StrCpy $1 "$TEMP\node-installer.msi"
  inetc::get /CAPTION "Node.js installer" /POPUP "Downloading Node.js" \
    "https://nodejs.org/dist/v22.13.0/node-v22.13.0-x64.msi" "$1" /END
  Pop $0
  ${If} $0 != "OK"
    MessageBox MB_ICONSTOP "Downloading Node.js failed: $0$\n$\nCheck your connection and try again, or install Node.js from https://nodejs.org and run this installer again."
    Abort
  ${EndIf}
  DetailPrint "Running the Node.js installer (msi)..."
  ExecWait 'msiexec /i "$1" /qn /norestart' $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "The Node.js installer exited with code $0. Continuing, but Claude Code may not work."
  ${EndIf}
  Delete "$1"
  ; Node MSI prida do PATH, ale jen pro nove procesy. Donutime aktualizaci env vars.
  System::Call 'kernel32::SendMessageTimeoutA(i 0xffff, i 0x1a, i 0, t "Environment", i 0, i 5000, *i .r0)'
  StrCpy $NodeInstalled "YES"
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: nainstaluje claude CLI pres npm
; ──────────────────────────────────────────────────────────────────────────────
Function InstallClaudeCli
  DetailPrint "Installing @anthropic-ai/claude-code..."
  ; Pouzijeme cestu k npm pres prostredi (PATH muze byt zastarale, takze najdeme primo)
  ReadEnvStr $1 "ProgramFiles"
  StrCpy $2 "$1\nodejs\npm.cmd"
  ${IfNot} ${FileExists} "$2"
    StrCpy $2 "npm" ; fallback na PATH
  ${EndIf}
  nsExec::ExecToLog '"$2" install -g @anthropic-ai/claude-code'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Installing the claude CLI failed (exit $0). You can run it later in cmd: npm i -g @anthropic-ai/claude-code"
  ${Else}
    StrCpy $ClaudeInstalled "YES"
  ${EndIf}
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: prida firewall pravidlo pro bridge port
;   $1 = port
; ──────────────────────────────────────────────────────────────────────────────
Function AddFirewallRule
  Pop $1
  DetailPrint "Adding a firewall rule for port $1..."
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="AI Bridge ($1)"'
  Pop $0
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="AI Bridge ($1)" dir=in action=allow protocol=TCP localport=$1'
  Pop $0
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; Helper: ulozi vybrane porty do bridge-config.json v %APPDATA%
; ──────────────────────────────────────────────────────────────────────────────
Function SaveChosenPort
  ClearErrors
  ReadEnvStr $1 "APPDATA"
  StrCpy $2 "$1\AIBridge"
  CreateDirectory "$2"
  StrCpy $3 "$2\bridge-config.json"
  ; Pokud config existuje, jen aktualizujeme port pomoci PowerShell.
  ; Pokud neexistuje, electron app si ho vytvori sam — staci aby slozka existovala
  ; a my mu predame chteny port pres ENV variable nebo argv.
  ; Pro jednoduchost: zapiseme port do souboru "preferred-port.txt" ktery
  ; bridge bude cist pri prvnim spusteni.
  StrCpy $4 "$2\preferred-port.txt"
  FileOpen $5 "$4" w
  FileWrite $5 "$ChosenExtPort"
  FileClose $5
FunctionEnd

; ──────────────────────────────────────────────────────────────────────────────
; HOOK: pred zacatkem instalace → kontroly + remediace
; ──────────────────────────────────────────────────────────────────────────────
!macro customInit
  StrCpy $NodeInstalled "NO"
  StrCpy $ClaudeInstalled "NO"
  StrCpy $ChosenExtPort "7777"
  StrCpy $ChosenGuiPort "7778"

  ; ── 1) Node.js check ────────────────────────────────────────────────
  Call CheckNode
  ${If} $0 == "MISSING"
    MessageBox MB_YESNO|MB_ICONQUESTION "Node.js was not found.$\n$\nAI Bridge needs it to run.$\n$\nInstall Node.js 22 LTS automatically?$\n(downloads about 30 MB from nodejs.org)" IDYES installNode IDNO skipNode
    installNode:
      Call InstallNodeJs
      Goto nodeChecked
    skipNode:
      MessageBox MB_ICONEXCLAMATION "The bridge does not run without Node.js. Install it from https://nodejs.org and run the installer again."
      Abort
    nodeChecked:
  ${ElseIf} $0 == "TOO_OLD"
    MessageBox MB_YESNO|MB_ICONQUESTION "Your Node.js is too old. The bridge needs Node 20+.$\n$\nInstall Node.js 22 LTS now?" IDYES upgradeNode IDNO skipUpgrade
    upgradeNode:
      Call InstallNodeJs
      Goto nodeChecked2
    skipUpgrade:
      MessageBox MB_ICONEXCLAMATION "An old Node.js may cause problems. Continuing, but an upgrade is recommended."
    nodeChecked2:
  ${EndIf}

  ; ── 2) claude CLI check ─────────────────────────────────────────────
  Call CheckClaude
  ${If} $0 == "MISSING"
    MessageBox MB_YESNO|MB_ICONQUESTION "Claude Code CLI is not installed.$\n$\nInstall it with npm now?$\n(npm install -g @anthropic-ai/claude-code)" IDYES installClaude IDNO skipClaude
    installClaude:
      Call InstallClaudeCli
      Goto claudeChecked
    skipClaude:
      MessageBox MB_ICONEXCLAMATION "Without the claude CLI no requests to Claude will work. Run: npm install -g @anthropic-ai/claude-code"
    claudeChecked:
  ${EndIf}

  ; ── 3) Port 7777 check ──────────────────────────────────────────────
  Push "7777"
  Call CheckPort
  ${If} $0 == "BUSY"
    MessageBox MB_OK|MB_ICONINFORMATION "Port 7777 is taken by another program.$\n$\nThe bridge will use another free port (7780). You can change it later."
    StrCpy $ChosenExtPort "7780"
    StrCpy $ChosenGuiPort "7781"
    Push "7780"
    Call CheckPort
    ${If} $0 == "BUSY"
      ; I 7780 obsazeno → zkusime 7790
      StrCpy $ChosenExtPort "7790"
      StrCpy $ChosenGuiPort "7791"
    ${EndIf}
  ${EndIf}
  Call SaveChosenPort

  ; ── 4) Firewall pravidlo ────────────────────────────────────────────
  Push "$ChosenExtPort"
  Call AddFirewallRule
!macroend

; ──────────────────────────────────────────────────────────────────────────────
; HOOK: pri uninstallu — zachovat user data (config, state, log)
;   electron-builder ma `nsis.deleteAppDataOnUninstall: false`, tahle macro
;   to jen zalohuje zpravu pro uzivatele.
; ──────────────────────────────────────────────────────────────────────────────
!macro customUnInstall
  MessageBox MB_OK|MB_ICONINFORMATION "Your configuration stays in $APPDATA\AIBridge.$\n$\nDelete it manually if you want to remove it."
!macroend
