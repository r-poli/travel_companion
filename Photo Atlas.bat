@echo off
rem Starts Photo Atlas without leaving a console window open. The Desktop shortcut does the same.
cd /d "%~dp0"
start "" pythonw -m photoatlas
