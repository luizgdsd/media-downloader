# Compila o instalador .exe com o pacote dentro (usa o csc do .NET Framework, que ja vem no Windows).
#   .\installer\build.ps1 -Zip media-downloader.zip -Out media-downloader-instalador.exe
#   .\installer\build.ps1 -HelperOnly -Out media-downloader-helper.exe   (sem pacote dentro: baixa o mais recente)
param([string]$Zip = '', [string]$Out = 'media-downloader-instalador.exe', [switch]$HelperOnly)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$a = @('/nologo', '/target:exe', '/optimize+', "/out:$Out", "/win32icon:$here\icon.ico",
  '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll')
if ($HelperOnly) { $a += '/define:HELPER' }
if ($Zip) { $a += "/resource:$((Resolve-Path $Zip).Path),payload.zip" }
$a += "$here\Instalador.cs"
& $csc @a
if ($LASTEXITCODE -ne 0) { throw "csc falhou ($LASTEXITCODE)" }
Get-Item $Out | Select-Object Name, Length
