' ============================================================
'  AI Bridge - zalozni spousteci skript
'
'  POZOR: Zastupce na plose tenhle soubor UZ NEPOUZIVA. Miri primo na
'  electron.exe, protoze retezec zastupce -> wscript -> VBS -> cmd ->
'  electron.cmd -> node mel pet clanku a tise selhaval. Zastupce vyrobis
'  skriptem create-desktop-shortcut.ps1.
'
'  Tenhle soubor zustava jen pro pripad, ze by nekdo chtel appku spustit
'  bez zastupce. Spousti electron.exe primo, bez cmd a bez npm.
' ============================================================
Option Explicit

Dim sh, fso, dir, exe

Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir

exe = dir & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(exe) Then
  MsgBox "Application dependencies are missing." & vbCrLf & vbCrLf & _
         "Open a command prompt in:" & vbCrLf & dir & vbCrLf & _
         "and run:  npm install", vbCritical, "AI Bridge"
  WScript.Quit 1
End If

' --ccb-show = spustil clovek, ukaz okno (autostart tenhle prepinac neposila)
sh.Run """" & exe & """ """ & dir & """ --ccb-show", 1, False
