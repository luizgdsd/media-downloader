# media downloader - instala so o helper por um comando (alternativa ao botao da pagina de boas-vindas):
#   Win+R  ->  powershell -ExecutionPolicy Bypass -c "irm https://github.com/luizgdsd/media-downloader/releases/latest/download/instalar-helper.ps1 | iex"
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Host.UI.RawUI.WindowTitle = 'media downloader - helper'
Write-Host ''
Write-Host '  media downloader - baixando o helper...' -ForegroundColor White
$tmp = Join-Path $env:TEMP ('media-downloader-setup-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
try {
  $zip = Join-Path $tmp 'media-downloader.zip'
  $url = 'https://github.com/luizgdsd/media-downloader/releases/latest/download/media-downloader.zip'
  if ($env:MD_PACKAGE -and (Test-Path $env:MD_PACKAGE)) { Copy-Item $env:MD_PACKAGE $zip }   # testes: pacote local
  else { try { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $zip -TimeoutSec 300 }
  catch {
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    if (Test-Path $curl) { & $curl -fsSL -o $zip $url }
    if (-not (Test-Path $zip)) { throw "nao consegui baixar ($($_.Exception.Message))" }
  } }
  Expand-Archive -Force -Path $zip -DestinationPath $tmp
  & powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File (Join-Path $tmp 'media-downloader\helper\setup.ps1') -HelperOnly
} catch {
  Write-Host "  Algo deu errado: $($_.Exception.Message)" -ForegroundColor Yellow
  Read-Host '  Enter para fechar' | Out-Null
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}
