# ============================================================
#  Vyrobi zastupce "AI Bridge" na plose.
#
#  Zastupce miri PRIMO na electron.exe. Zadny .vbs, zadny cmd, zadne npm.
#  Puvodni retezec (zastupce -> wscript -> VBS -> cmd -> electron.cmd -> node
#  -> electron.exe) mel pet clanku, z nichz kazdy mohl tise selhat, a protoze
#  VBS bezel se skrytym oknem, nebylo videt proc. Takhle je to jeden krok
#  a nezavisi to ani na PATH.
#
#  Spusteni:  pravy klik na soubor -> "Spustit pomocí PowerShellu"
#         nebo:  powershell -ExecutionPolicy Bypass -File create-desktop-shortcut.ps1
# ============================================================

$ErrorActionPreference = 'Stop'

# Okno drzime otevrene jen kdyz skript spustil clovek dvojklikem. Pri volani
# ze skriptu by Read-Host spadl na "PowerShell je v neinteraktivnim rezimu".
function Wait-Enter {
    if ([Environment]::UserInteractive -and -not [Console]::IsInputRedirected) {
        try { Read-Host "Press Enter" | Out-Null } catch { }
    }
}

$dir = $PSScriptRoot
$exe = Join-Path $dir 'node_modules\electron\dist\electron.exe'
$ico = Join-Path $dir 'electron\icon.ico'

if (-not (Test-Path $exe)) {
    Write-Host "[ERROR] electron.exe not found:" -ForegroundColor Red
    Write-Host "        $exe"
    Write-Host ""
    Write-Host "Dependencies are missing. Run in the project folder:  npm install"
    Wait-Enter
    exit 1
}

# Skutecna plocha - pri zapnutem OneDrive je jinde nez %USERPROFILE%\Desktop
$desktop = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desktop 'AI Bridge.lnk'

# Zastupce pod drivejsim nazvem uz nema co delat.
Remove-Item -LiteralPath (Join-Path $desktop 'Claude Code Bridge.lnk') -ErrorAction SilentlyContinue

$s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
$s.TargetPath       = $exe
$s.Arguments        = "`"$dir`" --ccb-show"   # absolutni cesta k appce + ukaz okno
$s.WorkingDirectory = $dir
if (Test-Path $ico) { $s.IconLocation = "$ico,0" }
$s.Description      = 'AI Bridge - bridge between your apps and AI CLIs'
$s.Save()

Write-Host "[OK] Shortcut created:" -ForegroundColor Green
Write-Host "     $lnk"
Write-Host ""
Write-Host "Double-click starts the app and opens the panel. It then keeps running in the tray"
Write-Host "next to the clock. Closing the window does not quit it, use the tray menu."
Wait-Enter
