@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo === HucreLab AI Servis ve Tunel Durumu ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\STATUS.ps1" %*
echo.
pause
exit /b 0
