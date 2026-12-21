@echo off
chcp 65001 >nul
title media downloader - instalador
set "MD_SETUP=%~dp0helper\setup.ps1"
if not exist "%MD_SETUP%" goto :nozip
rem arquivos baixados da internet: tira o bloqueio do Windows (sem isso alguns PCs barram os scripts)
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath '%~dp0.' -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue" >nul 2>&1
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "%MD_SETUP%" %*
rem 2 = erro ja explicado na tela pelo instalador
if errorlevel 2 exit /b
if errorlevel 1 (
  echo.
  echo   A instalacao nao terminou. O log esta em:
  echo   %LOCALAPPDATA%\media-downloader\install-log.txt
  echo.
  pause
)
exit /b

:nozip
echo.
echo   O INSTALAR.bat foi aberto de dentro do .zip, sem extrair.
echo.
echo   1. Feche esta janela
echo   2. Clique com o botao direito no media-downloader.zip  ^>  Extrair tudo...  ^>  Extrair
echo   3. Abra a pasta extraida e de dois cliques no INSTALAR.bat de la
echo.
pause
