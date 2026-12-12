@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=node"
if exist "D:\work\teacher-agent\.tools\node-v24.24.0-win-x64\node.exe" set "NODE=D:\work\teacher-agent\.tools\node-v24.24.0-win-x64\node.exe"
start "个人主页预览" "%NODE%" serve.mjs
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8080/
