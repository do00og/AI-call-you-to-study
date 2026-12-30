@echo off
chcp 65001 >nul
cd /d "%~dp0"
node install.mjs %*
if errorlevel 1 (
  echo.
  echo [安装失败] 请确认已安装 Node.js 22.12.0 或以上版本后重试。
  pause
  exit /b 1
)
echo.
pause
