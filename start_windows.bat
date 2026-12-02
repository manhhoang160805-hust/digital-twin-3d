@echo off
setlocal
cd /d "%~dp0"
where py >nul 2>nul
if errorlevel 1 (
  echo Install Python 3.11 or 3.12 from python.org with the Python launcher.
  pause
  exit /b 1
)
if not exist ".venv\Scripts\python.exe" (
  py -3.11 -m venv .venv
  if errorlevel 1 py -3.12 -m venv .venv
  if errorlevel 1 (
    echo Python 3.11 or 3.12 is required.
    pause
    exit /b 1
  )
)
if not exist ".venv\spatial-installed-v1" (
  .venv\Scripts\python.exe -m pip install -r local-server\requirements.txt
  if errorlevel 1 (
    echo Install failed. Check Internet and read README-EXPERIMENT.md.
    pause
    exit /b 1
  )
  type nul > .venv\spatial-installed-v1
)
echo Open http://127.0.0.1:8765/experiment.html in Chrome or Edge.
echo Keep this window open. Press Ctrl+C to stop the server.
.venv\Scripts\python.exe local-server\app.py
pause
