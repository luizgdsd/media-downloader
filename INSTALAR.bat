@echo off
title media downloader - instalador
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0helper\setup.ps1" %*
