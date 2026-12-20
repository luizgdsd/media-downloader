# Publish a new version: bumps the manifests, commits, tags and pushes.
# GitHub Actions then builds the zips and creates the Release; installed copies update themselves.
#   powershell -ExecutionPolicy Bypass -File .\release.ps1 -Version 1.2.0 -Message "o que mudou"
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$Message = ''
)
$ErrorActionPreference = 'Stop'
if ($Version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use o formato 1.2.3' }
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

foreach ($f in 'extension\manifest.json', 'firefox\manifest.firefox.json') {
  $p = Join-Path $Root $f
  $text = [IO.File]::ReadAllText($p)
  $text = [regex]::Replace($text, '"version":\s*"[^"]+"', "`"version`": `"$Version`"", 1)
  [IO.File]::WriteAllText($p, $text, (New-Object Text.UTF8Encoding $false))
}

git add -A
$msg = if ($Message) { "v${Version}: $Message" } else { "v$Version" }
git commit -m $msg
git tag "v$Version"
git push
git push origin "v$Version"
Write-Host ""
Write-Host "  v$Version enviada. O GitHub Actions vai criar a Release em ~1 minuto." -ForegroundColor Green
Write-Host "  Quem tem a extensao instalada recebe a atualizacao em ate 6 horas (ou em 'Verificar agora')." -ForegroundColor Gray
