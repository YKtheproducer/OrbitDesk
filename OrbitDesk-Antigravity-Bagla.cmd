@echo off
setlocal
set "APPDIR=%~dp0"
if exist "%~dp0resources\app\scripts\connect-antigravity.cjs" set "APPDIR=%~dp0resources\app\"
set "ORBITDESK_ANTIGRAVITY_RECEIPT=%~dp0antigravity-live-receipt.json"
"%APPDIR%node_modules\node-win-x64\bin\node.exe" "%APPDIR%scripts\connect-antigravity.cjs" %*
if not "%~1"=="--help" pause
