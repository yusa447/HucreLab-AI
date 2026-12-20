@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
echo === HucreLab AI Yerel Mod Baslatiliyor ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\START.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Yerel baslatma sirasinda bir sorun olustu. Log klasoru: %~dp0.local\logs
  if not defined HUCRELAB_NO_PAUSE pause
  exit /b 1
)
exit /b 0
