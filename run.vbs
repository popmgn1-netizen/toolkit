' Toolkit silent launcher.
' Starts Electron without a console window. Logs still go to the Toolkit
' application data folder.
Option Explicit

Dim shell, fso, root, command
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

root = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = root
command = "node """ & root & "\scripts\start.js"""
shell.Run command, 0, False
