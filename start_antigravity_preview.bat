@echo off
cd /d "%~dp0"
echo Starting Spatial Lab V11 Preview Server on http://127.0.0.1:8000/ ...
start "" "http://127.0.0.1:8000/"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve_antigravity.ps1" -Port 8000
pause
