' ============================================================
'  AI Bridge - silent start (no window)
'  Dvojklik = bridge bezi na pozadi, zadne cerne okno.
'  Ukonceni: Task Manager -> node.exe, nebo restart PC.
' ============================================================
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
sh.CurrentDirectory = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "cmd /c node src\server.js", 0, False
