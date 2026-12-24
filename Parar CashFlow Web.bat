@echo off
chcp 65001 >nul
title Parar Fluxo de Caixa do MEI
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Action stop
timeout /t 2 /nobreak >nul
