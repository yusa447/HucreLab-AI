@echo off
chcp 65001 >nul
title Hasta Sesi - Baslatiliyor
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\START.ps1"
if errorlevel 1 (
  echo.
  echo [HATA] Servisler baslatilamadi. Once KURULUM.bat calistirdiginizdan emin olun.
  echo Log dosyalari: "%~dp0.local\logs"
  pause
  exit /b 1
)
exit /b 0
