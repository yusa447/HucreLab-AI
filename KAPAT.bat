@echo off
chcp 65001 >nul
title Hasta Sesi - Kapat
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\STOP.ps1"
if errorlevel 1 (
  echo.
  echo [HATA] Durdurma sirasinda bir sorun olustu.
  pause
  exit /b 1
)
timeout /t 3 /nobreak >nul
