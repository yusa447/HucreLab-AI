@echo off
chcp 65001 >nul
title Hasta Sesi - Kurulum
echo ====================================================
echo   Hasta Sesi (CellposeDINO V1.0) - Otomatik Kurulum
echo ====================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\KURULUM.ps1"
if errorlevel 1 (
  echo.
  echo [HATA] Kurulum tamamlanamadi. Yukaridaki hata mesajini inceleyin.
  pause
  exit /b 1
)
echo.
echo [TAMAM] Kurulum basariyla tamamlandi. Artik BASLAT.bat ile baslatabilirsiniz.
pause
