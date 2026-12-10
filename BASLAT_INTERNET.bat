@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo === HucreLab AI Internet (Public) Mod Baslatiliyor ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\START_PUBLIC.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Internet modu baslatilamadi; tunel acilmadi. Log klasoru: %~dp0.local\logs
  pause
  exit /b 1
)
echo.
echo Internet modu hazir. Kapatmak icin DURDUR.bat dosyasini calistirin.
pause
exit /b 0
