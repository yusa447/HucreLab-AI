@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo === HucreLab AI Servisleri ve Tunel Durduruluyor ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\STOP.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Durdurma sirasinda bir sorun olustu.
  pause
  exit /b 1
)
pause
exit /b 0
