Set WshShell = CreateObject("WScript.Shell")
WshShell.CurrentDirectory = "D:\Labs\novagravity"
WshShell.Run "node server.mjs", 0, False
