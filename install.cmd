@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js 24 LTS from https://nodejs.org/ && pause && exit /b 1)
node install.mjs
if errorlevel 1 (echo Installation failed. Please check the log above. && pause && exit /b 1)
pause
