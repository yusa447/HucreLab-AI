@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title HücreLab AI - Durdur
echo === HücreLab AI Servisleri Durduruluyor ===
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\STOP.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Durdurma sirasinda bir sorun olustu.
  if "%~1"=="" pause
  exit /b 1
)
if "%~1"=="" pause
exit /b 0
