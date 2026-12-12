' Starts Expense Tracker with no console window. If it's already running, the
' server just opens the app window again. Logs: %LOCALAPPDATA%\ExpenseTracker\logs\
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
Set env = sh.Environment("PROCESS")
env("ET_PACKAGED") = "1"
env("ET_APP_WINDOW") = "1"
sh.CurrentDirectory = appDir
sh.Run """" & appDir & "\node.exe"" """ & appDir & "\server.mjs""", 0, False
