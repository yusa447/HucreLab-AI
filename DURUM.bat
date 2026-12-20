@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title HücreLab AI - Durum
echo === HücreLab AI Bilesen ve Servis Durumu ===
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\STATUS.ps1" %*
set "STATUS_ERR=%ERRORLEVEL%"
echo.
if not "%STATUS_ERR%"=="0" (
  if "%~1"=="" pause
  exit /b %STATUS_ERR%
)
if "%~1"=="" pause
exit /b 0
