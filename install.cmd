@echo off
:: Installs to C:\Program Files\ssh-terminal\mcp-server.exe as a Windows service.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
echo.
pause
