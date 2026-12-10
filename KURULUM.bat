@echo off
chcp 65001 >nul
title HucreLab AI - Kurulum
echo ====================================================
echo   HucreLab AI - Otomatik Kurulum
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
echo [TAMAM] Kurulum basariyla tamamlandi. Artik BASLAT_YEREL.bat ile baslatabilirsiniz.
pause
