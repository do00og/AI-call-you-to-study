@echo off
chcp 65001 >nul
set "PLUGIN_DIR=%~dp0"
powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command ^
  "try { Invoke-RestMethod -Uri 'http://127.0.0.1:17425/ctrl/window' -Method Post -ContentType 'application/json' -Body '{\"action\":\"start\"}' -TimeoutSec 2 | Out-Null } catch { Start-Process -FilePath 'node' -ArgumentList @('%PLUGIN_DIR%src\pet-daemon.mjs', '--auto-window') -WindowStyle Hidden }"
