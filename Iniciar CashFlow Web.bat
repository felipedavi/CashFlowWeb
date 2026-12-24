@echo off
chcp 65001 >nul
title Iniciar Fluxo de Caixa do MEI
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Action start
if errorlevel 1 (
  echo.
  echo Ocorreu um erro ao iniciar o servidor local.
  pause
)
