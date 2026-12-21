# media downloader - helper installer (no admin needed)
# - downloads yt-dlp.exe into .\bin
# - installs ffmpeg with winget if missing
# - registers the native messaging host for Chrome, Edge, Brave, Vivaldi, Opera, Chromium and Firefox
param(
  [string[]]$ExtraChromeIds = @(),
  [switch]$SkipFfmpeg
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Name = 'com.mediadownloader.helper'
$ChromeId = 'dhggbabljmomaapdbikhcopgmgnoggoj'
$GeckoId = 'media-downloader@local'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Bin = Join-Path $Root 'bin'
New-Item -ItemType Directory -Force -Path $Bin | Out-Null

function Step($t) { Write-Host "  > $t" -ForegroundColor Gray }
function Ok($t) { Write-Host "  ok $t" -ForegroundColor Green }

Write-Host ''
Write-Host '  media downloader - helper' -ForegroundColor White
Write-Host ''

# Register first: it's instant and it's what makes the extension find the helper.
# 3) host manifests
$hostPath = Join-Path $Root 'host.bat'
$origins = @("chrome-extension://$ChromeId/") + ($ExtraChromeIds | ForEach-Object { "chrome-extension://$_/" })

$chromeManifest = [ordered]@{
  name = $Name
  description = 'media downloader helper'
  path = $hostPath
  type = 'stdio'
  allowed_origins = $origins
}
$firefoxManifest = [ordered]@{
  name = $Name
  description = 'media downloader helper'
  path = $hostPath
  type = 'stdio'
  allowed_extensions = @($GeckoId)
}
$chromeFile = Join-Path $Root "$Name.chrome.json"
$firefoxFile = Join-Path $Root "$Name.firefox.json"
[IO.File]::WriteAllText($chromeFile, ($chromeManifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding $false))
[IO.File]::WriteAllText($firefoxFile, ($firefoxManifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding $false))

# 4) registry (HKCU)
$chromium = @(
  'Software\Google\Chrome',
  'Software\Chromium',
  'Software\Microsoft\Edge',
  'Software\BraveSoftware\Brave-Browser',
  'Software\Vivaldi',
  'Software\Opera Software'
)
foreach ($k in $chromium) {
  $key = "HKCU:\$k\NativeMessagingHosts\$Name"
  New-Item -Force -Path $key | Out-Null
  Set-Item -Path $key -Value $chromeFile
}
foreach ($k in @('Software\Mozilla', 'Software\LibreWolf', 'Software\Waterfox', 'Software\Zen')) {
  $key = "HKCU:\$k\NativeMessagingHosts\$Name"
  New-Item -Force -Path $key | Out-Null
  Set-Item -Path $key -Value $firefoxFile
}
Ok 'helper registrado para navegadores Chromium e Firefox'

# Downloads: several ways, because antivirus / proxies / old TLS setups break one or another.
function Get-File([string]$url, [string]$out) {
  $tmp = "$out.part"
  for ($try = 1; $try -le 2; $try++) {
    try { Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $tmp -TimeoutSec 180; if ((Get-Item $tmp).Length -gt 0) { Move-Item -Force $tmp $out; return } } catch { Write-Host "    tentativa $try falhou: $($_.Exception.Message)" -ForegroundColor DarkYellow }
  }
  $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
  if (Test-Path $curl) {
    & $curl -fsSL --retry 2 -o $tmp $url 2>$null
    if ($LASTEXITCODE -eq 0 -and (Test-Path $tmp) -and (Get-Item $tmp).Length -gt 0) { Move-Item -Force $tmp $out; return }
  }
  try { Start-BitsTransfer -Source $url -Destination $tmp -ErrorAction Stop; Move-Item -Force $tmp $out; return } catch {}
  Remove-Item -Force $tmp -ErrorAction SilentlyContinue
  throw "nao consegui baixar $url"
}

# 1) yt-dlp (YouTube; TikTok so como reserva). Se falhar aqui, o helper baixa sozinho no primeiro uso.
$yt = Join-Path $Bin 'yt-dlp.exe'
Step 'baixando yt-dlp (versao mais recente)...'
try {
  Get-File 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' $yt
  $ytVer = (& $yt --version)
  if (-not $ytVer) { throw 'o yt-dlp.exe baixado nao abriu (antivirus?)' }
  Set-Content -NoNewline -Path (Join-Path $Bin 'yt-dlp.version') -Value $ytVer
  Ok ("yt-dlp " + $ytVer)
} catch {
  Write-Host "  ! yt-dlp nao instalado agora ($($_.Exception.Message)). Ele sera baixado no primeiro download do YouTube." -ForegroundColor Yellow
}

# 2) ffmpeg (so para juntar video+audio do YouTube em alta qualidade; sem ele o YouTube baixa ate 720p)
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($ff) { Ok "ffmpeg encontrado: $($ff.Source)" }
elseif (-not $SkipFfmpeg) {
  $wg = Get-Command winget -ErrorAction SilentlyContinue
  if ($wg) {
    Step 'instalando ffmpeg com winget (pode levar alguns minutos)...'
    try {
      $p = Start-Process -FilePath $wg.Source -ArgumentList 'install', '--id', 'Gyan.FFmpeg', '-e', '--accept-source-agreements', '--accept-package-agreements', '--silent', '--disable-interactivity' -NoNewWindow -PassThru
      if (-not $p.WaitForExit(420000)) { try { $p.Kill() } catch {}; throw 'winget demorou demais' }
      Ok 'ffmpeg instalado'
    } catch { Write-Host "  ! ffmpeg nao instalado ($($_.Exception.Message)). O YouTube vai baixar ate 720p; o resto funciona normal." -ForegroundColor Yellow }
  } else {
    Write-Host '  ! winget nao encontrado: sem ffmpeg o YouTube baixa ate 720p; o resto funciona normal.' -ForegroundColor Yellow
  }
}

# 2b) JavaScript runtime for YouTube (yt-dlp needs deno or node)
$haveJs = (Test-Path (Join-Path $Bin 'deno.exe')) -or (Get-Command deno -ErrorAction SilentlyContinue) -or (Get-Command node -ErrorAction SilentlyContinue)
if ($haveJs) { Ok 'runtime JavaScript encontrado (deno/node)' }
else {
  Step 'baixando deno (necessario para o YouTube)...'
  try {
    $zip = Join-Path $env:TEMP 'md-deno.zip'
    Get-File 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' $zip
    Expand-Archive -Force -Path $zip -DestinationPath $Bin
    Remove-Item -Force $zip
    Ok 'deno instalado'
  } catch { Write-Host "  ! deno nao instalado ($($_.Exception.Message)). Alguns videos do YouTube podem falhar." -ForegroundColor Yellow }
}



Write-Host ''
Write-Host '  Pronto! Feche e abra o navegador e clique em "Verificar" nas configuracoes da extensao.' -ForegroundColor White
Write-Host '  Para atualizar o yt-dlp no futuro, rode este script de novo.' -ForegroundColor Gray
Write-Host ''
if ($Host.Name -eq 'ConsoleHost' -and -not $env:MD_NO_PAUSE) { Read-Host '  Enter para fechar' | Out-Null }
