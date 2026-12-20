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

# 1) yt-dlp
$yt = Join-Path $Bin 'yt-dlp.exe'
Step 'baixando yt-dlp (versao mais recente)...'
Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile "$yt.new"
Move-Item -Force "$yt.new" $yt
$ytVer = (& $yt --version)
Set-Content -NoNewline -Path (Join-Path $Bin 'yt-dlp.version') -Value $ytVer
Ok ("yt-dlp " + $ytVer)

# 2) ffmpeg
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$ff = Get-Command ffmpeg -ErrorAction SilentlyContinue
if ($ff) { Ok "ffmpeg encontrado: $($ff.Source)" }
elseif (-not $SkipFfmpeg) {
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Step 'instalando ffmpeg com winget...'
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements --silent | Out-Host
    Ok 'ffmpeg instalado'
  } else {
    Write-Host '  ! winget nao encontrado. Instale o ffmpeg manualmente e coloque ffmpeg.exe em' $Bin -ForegroundColor Yellow
  }
}

# 2b) JavaScript runtime for YouTube (yt-dlp needs deno or node)
$haveJs = (Test-Path (Join-Path $Bin 'deno.exe')) -or (Get-Command deno -ErrorAction SilentlyContinue) -or (Get-Command node -ErrorAction SilentlyContinue)
if ($haveJs) { Ok 'runtime JavaScript encontrado (deno/node)' }
else {
  Step 'baixando deno (necessario para o YouTube)...'
  $zip = Join-Path $env:TEMP 'md-deno.zip'
  Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip' -OutFile $zip
  Expand-Archive -Force -Path $zip -DestinationPath $Bin
  Remove-Item -Force $zip
  Ok 'deno instalado'
}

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

Write-Host ''
Write-Host '  Pronto! Feche e abra o navegador e clique em "Verificar" nas configuracoes da extensao.' -ForegroundColor White
Write-Host '  Para atualizar o yt-dlp no futuro, rode este script de novo.' -ForegroundColor Gray
Write-Host ''
if ($Host.Name -eq 'ConsoleHost' -and -not $env:MD_NO_PAUSE) { Read-Host '  Enter para fechar' | Out-Null }
