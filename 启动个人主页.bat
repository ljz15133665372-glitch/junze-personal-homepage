@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE_EXE=node"
where node >nul 2>nul
if errorlevel 1 set "NODE_EXE=C:\Users\ljz15\AppData\Local\nodejs\node-v22.23.5-win-x64\node.exe"

powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -WindowStyle Hidden -FilePath '%NODE_EXE%' -ArgumentList 'server/server.mjs' -WorkingDirectory '%~dp0' }"

timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:8787"
endlocal
