@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title HucreLab AI - Kurulum
echo ====================================================
echo   HucreLab AI - Otomatik Kurulum
echo ====================================================
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\KURULUM.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Kurulum tamamlanamadi. Yukaridaki hata mesajini inceleyin.
  if not defined HUCRELAB_NO_PAUSE pause
  exit /b 1
)
echo.
echo [TAMAM] Kurulum basariyla tamamlandi. Artik BASLAT.bat ile uygulamayi baslatabilirsiniz.
if not defined HUCRELAB_NO_PAUSE pause
exit /b 0
