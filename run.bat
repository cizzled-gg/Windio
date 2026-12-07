@echo off
rem Feature Tracker launcher (Windows 11). Serves this folder on localhost and opens it in Edge/Chrome.
rem Needs Python 3 (python.org or Microsoft Store). Close this window to stop the server.
cd /d "%~dp0"
set PORT=8765
where python >nul 2>nul
if %errorlevel%==0 (set PY=python) else (where py >nul 2>nul && set PY=py -3)
if not defined PY (
  echo Python 3 was not found. Install it, or open index.html directly in Edge/Chrome.
  pause
  exit /b 1
)
rem --app opens it in its own window (no tabs / address bar), like an installed program; the fixed address keeps your recent projects and settings.
start "" msedge --app=http://127.0.0.1:%PORT%/index.html 2>nul || start "" "http://127.0.0.1:%PORT%/index.html"
%PY% -m http.server %PORT% --bind 127.0.0.1
