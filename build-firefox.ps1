# Builds the Firefox version of the extension into .\dist\firefox (and a .zip for about:addons).
# The Chromium version is the .\extension folder itself (load it unpacked).
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src = Join-Path $Root 'extension'
$out = Join-Path $Root 'dist\firefox'
if (Test-Path $out) { Remove-Item -Recurse -Force $out }
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item -Recurse -Force (Join-Path $src '*') $out
Copy-Item -Force (Join-Path $Root 'firefox\manifest.firefox.json') (Join-Path $out 'manifest.json')
Remove-Item -Recurse -Force (Join-Path $out 'offscreen')
$zip = Join-Path $Root 'dist\media-downloader-firefox.zip'
if (Test-Path $zip) { Remove-Item -Force $zip }
Compress-Archive -Path (Join-Path $out '*') -DestinationPath $zip
Write-Host "Firefox: $out"
Write-Host "Zip:     $zip"
