@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title HücreLab AI - Başlatıcı
echo === HücreLab AI Yerel Servisleri Baslatiliyor ===
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\START.ps1" %*
if errorlevel 1 (
  echo.
  echo [HATA] Baslatma sirasinda bir sorun olustu. Log klasoru: %~dp0.local\logs
  if "%~1"=="" pause
  exit /b 1
)
exit /b 0
