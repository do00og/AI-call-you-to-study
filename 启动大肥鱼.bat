@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules" (
  echo [大肥鱼] 首次运行，正在安装依赖...
  call npm install
)
echo [大肥鱼] 正在启动大肥鱼桌面宠物与专注守护 (端口 17430 / 17435)...
start "" /b node src/whale-pet-daemon.mjs --auto-window --with-guard
echo [大肥鱼] 已在后台启动！双击屏幕底边的大肥鱼即可聊天~
timeout /t 3 >nul
