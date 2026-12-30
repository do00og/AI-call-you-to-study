@echo off
cd /d "%~dp0"
call npm.cmd run console
if errorlevel 1 pause
