@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title HücreLab AI - Kurulum
echo ====================================================
echo   HücreLab AI - Otomatik Kurulum
echo ====================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\KURULUM.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Kurulum tamamlanamadi. Yukaridaki hata mesajini inceleyin.
  if "%~1"=="" pause
  exit /b 1
)
echo.
echo [TAMAM] Kurulum basariyla tamamlandi. Artik BAŞLAT.bat ile baslatabilirsiniz.
if "%~1"=="" pause
exit /b 0
