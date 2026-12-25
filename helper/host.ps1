# media downloader - native messaging host (Chromium + Firefox)
# Protocol: 4-byte little-endian length + UTF-8 JSON, on stdin/stdout.
# Keep this file ASCII-only (Windows PowerShell 5.1 reads BOM-less scripts as ANSI).

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$VERSION = '1.2.0'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Bin = Join-Path $Root 'bin'

# Fresh PATH (the browser may have been started before ffmpeg/yt-dlp were installed)
$env:Path = @(
  $Bin,
  [Environment]::GetEnvironmentVariable('Path', 'Machine'),
  [Environment]::GetEnvironmentVariable('Path', 'User'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Links')
) -join ';'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$stdin = [Console]::OpenStandardInput()
$stdout = [Console]::OpenStandardOutput()

function Read-Exact([byte[]]$buf, [int]$n) {
  $off = 0
  while ($off -lt $n) {
    $r = $stdin.Read($buf, $off, $n - $off)
    if ($r -le 0) { return $false }
    $off += $r
  }
  return $true
}

function Read-Message {
  $len = New-Object byte[] 4
  if (-not (Read-Exact $len 4)) { return $null }
  $n = [BitConverter]::ToInt32($len, 0)
  $buf = New-Object byte[] $n
  if (-not (Read-Exact $buf $n)) { return $null }
  return ([Text.Encoding]::UTF8.GetString($buf) | ConvertFrom-Json)
}

# Next to the helper (not AppData: packaged apps get a virtualized AppData view that a
# WMI-started process wouldn't share).
$JobsRoot = Join-Path $Root 'jobs'
$script:JobDir = $null   # set when running as a detached job (see main)
$script:lastWrite = 0

function Write-Status($obj) {
  $tmp = Join-Path $script:JobDir 'status.tmp'
  [IO.File]::WriteAllText($tmp, ($obj | ConvertTo-Json -Compress -Depth 6), (New-Object Text.UTF8Encoding $false))
  Move-Item -Force -LiteralPath $tmp (Join-Path $script:JobDir 'status.json')
}

function Send-Message($obj) {
  if ($script:JobDir) {
    # detached job: report through status.json instead of stdout
    if ($obj.type -eq 'progress') {
      $now = [Environment]::TickCount
      if ($now - $script:lastWrite -lt 400) { return }
      $script:lastWrite = $now
      Write-Status @{ state = 'running'; pct = $obj.pct; pid = $PID }
    } elseif ($obj.type -eq 'done') { Write-Status @{ state = 'done'; file = $obj.file } }
    elseif ($obj.type -eq 'error') { Write-Status @{ state = 'error'; message = $obj.message } }
    return
  }
  $json = $obj | ConvertTo-Json -Compress -Depth 8
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  $stdout.Write([BitConverter]::GetBytes([int]$bytes.Length), 0, 4)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}

function Find-Tool([string]$name) {
  $local = Join-Path $Bin "$name.exe"
  if (Test-Path $local) { return $local }
  # direct PATH scan (Get-Command on a missing name searches every module: ~2 s)
  foreach ($dir in ($env:Path -split ';')) {
    if (-not $dir) { continue }
    $p = Join-Path $dir "$name.exe"
    if ([IO.File]::Exists($p)) { return $p }
  }
  if ($name -eq 'ffmpeg') {
    $pkg = Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages'
    if (Test-Path $pkg) {
      $f = Get-ChildItem $pkg -Recurse -Filter 'ffmpeg.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($f) { return $f.FullName }
    }
  }
  return $null
}

# YouTube needs a JavaScript runtime for yt-dlp (deno preferred, node works too)
function Find-JsRuntime {
  $deno = Find-Tool 'deno'
  if ($deno) { return "deno:$deno" }
  $node = Find-Tool 'node'
  if ($node) { return "node:$node" }
  return $null
}

function Get-DownloadsDir {
  try {
    $p = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
    if ($p) { return $p }
  } catch {}
  return (Join-Path $env:USERPROFILE 'Downloads')
}

function Resolve-OutDir($msg) {
  $base = if ($msg.outDir) { [string]$msg.outDir } else { Get-DownloadsDir }
  $dir = $base
  if ($msg.subDir) { $dir = Join-Path $base (([string]$msg.subDir) -replace '/', '\') }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  return $dir
}

function Quote-Arg([string]$a) {
  if ($a.Length -gt 0 -and $a -notmatch '[\s"]') { return $a }
  $escaped = $a -replace '(\\*)"', '$1$1\"'
  $escaped = $escaped -replace '(\\+)$', '$1$1'
  return '"' + $escaped + '"'
}

function Get-UniquePath([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $path }
  $dir = [IO.Path]::GetDirectoryName($path)
  $name = [IO.Path]::GetFileNameWithoutExtension($path)
  $ext = [IO.Path]::GetExtension($path)
  $i = 1
  while ($true) {
    $p = Join-Path $dir ("{0} ({1}){2}" -f $name, $i, $ext)
    if (-not (Test-Path -LiteralPath $p)) { return $p }
    $i++
  }
}

function Invoke-Tool([string]$exe, [string[]]$argList, [scriptblock]$onLine) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $exe
  $psi.Arguments = ($argList | ForEach-Object { Quote-Arg $_ }) -join ' '
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = [Text.Encoding]::UTF8
  $psi.StandardErrorEncoding = [Text.Encoding]::UTF8
  $psi.EnvironmentVariables['PYTHONIOENCODING'] = 'utf-8'
  $psi.EnvironmentVariables['PYTHONUTF8'] = '1'
  $p = [System.Diagnostics.Process]::Start($psi)
  $errTask = $p.StandardError.ReadToEndAsync()
  while ($null -ne ($line = $p.StandardOutput.ReadLine())) {
    if ($onLine) { & $onLine $line }
  }
  $p.WaitForExit()
  return @{ code = $p.ExitCode; stderr = $errTask.Result }
}

# ------------------------------------------------------------------ jobs

function Job-Ping {
  $yt = Find-Tool 'yt-dlp'
  $ver = $null
  $vf = Join-Path $Bin 'yt-dlp.version'
  if ($yt -and (Test-Path $vf) -and ((Get-Item $vf).LastWriteTime -ge (Get-Item $yt).LastWriteTime)) { $ver = (Get-Content -Raw $vf).Trim() }
  elseif ($yt) { try { $ver = (& $yt --version 2>$null | Select-Object -First 1); if ($ver -and $yt.StartsWith($Bin)) { Set-Content -NoNewline -Path $vf -Value $ver } } catch {} }
  $js = Find-JsRuntime
  Send-Message @{ ok = [bool]$yt; version = $VERSION; ytdlp = $ver; ffmpeg = [bool](Find-Tool 'ffmpeg'); js = $(if ($js) { ($js -split ':')[0] } else { $null }) }
}

# Extension self-update from a GitHub release zip (unpacked extensions don't auto-update by themselves).
# The browser may have loaded the extension from any folder (e.g. the extracted zip in Downloads), so we
# update every folder a Chromium profile points at for our extension id, plus the copy next to the helper.
$ExtId = 'dhggbabljmomaapdbikhcopgmgnoggoj'

function Find-LoadedExtensionDirs {
  $dirs = New-Object System.Collections.Generic.List[string]
  $la = $env:LOCALAPPDATA; $ra = $env:APPDATA
  $roots = @(
    "$la\Google\Chrome\User Data", "$la\Google\Chrome Beta\User Data", "$la\Google\Chrome SxS\User Data",
    "$la\Chromium\User Data", "$la\Microsoft\Edge\User Data", "$la\Microsoft\Edge Beta\User Data",
    "$la\Microsoft\Edge Dev\User Data", "$la\BraveSoftware\Brave-Browser\User Data", "$la\Vivaldi\User Data",
    "$la\Yandex\YandexBrowser\User Data", "$ra\Opera Software\Opera Stable", "$ra\Opera Software\Opera GX Stable"
  )
  foreach ($r in $roots) {
    if (-not (Test-Path -LiteralPath $r)) { continue }
    $files = Get-ChildItem -LiteralPath $r -Recurse -Depth 1 -File -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -eq 'Secure Preferences' -or $_.Name -eq 'Preferences' }
    foreach ($f in $files) {
      try {
        $t = [IO.File]::ReadAllText($f.FullName)
        $i = $t.IndexOf('"' + $ExtId + '":{')
        if ($i -lt 0) { continue }
        $seg = $t.Substring($i, [Math]::Min(40000, $t.Length - $i))
        $m = [regex]::Match($seg, '"path":"((?:[^"\\]|\\.)*)"')
        if (-not $m.Success) { continue }
        $path = ('"' + $m.Groups[1].Value + '"') | ConvertFrom-Json
        if ($path -and [IO.Path]::IsPathRooted($path)) { $dirs.Add($path) }
      } catch {}
    }
  }
  return $dirs
}

function Update-ExtensionDir($extDir, $srcDir) {
  Get-ChildItem -Force -LiteralPath $extDir | Remove-Item -Recurse -Force
  Copy-Item -Recurse -Force (Join-Path $srcDir '*') $extDir
}

function Job-Update($msg) {
  $url = [string]$msg.url
  if ($url -notmatch '^https://github\.com/[\w.-]+/[\w.-]+/releases/download/') { throw 'URL de atualizacao invalida.' }
  $appRoot = Split-Path -Parent $Root
  $tmp = Join-Path $env:TEMP ('md-update-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    $zip = Join-Path $tmp 'release.zip'
    $wc = New-Object System.Net.WebClient
    $wc.Headers.Add('User-Agent', 'media-downloader-updater')
    $wc.DownloadFile($url, $zip)
    Expand-Archive -Force -Path $zip -DestinationPath (Join-Path $tmp 'x')
    $newManifest = Get-ChildItem (Join-Path $tmp 'x') -Recurse -Filter manifest.json |
      Where-Object { $_.Directory.Name -eq 'extension' } | Select-Object -First 1
    if (-not $newManifest) { throw 'Pacote sem a pasta extension.' }
    $new = Get-Content -Raw $newManifest.FullName | ConvertFrom-Json
    if ($msg.version -and $new.version -ne [string]$msg.version) { throw 'Versao do pacote nao confere.' }
    $pkgRoot = Split-Path -Parent $newManifest.Directory.FullName

    # candidate folders: wherever a browser loaded us from + the copy next to the helper
    $cands = @(Find-LoadedExtensionDirs) + @(Join-Path $appRoot 'extension')
    $seen = @{}; $updated = @(); $skippedDev = @()
    foreach ($d in $cands) {
      if (-not $d) { continue }
      try { $full = [IO.Path]::GetFullPath($d).TrimEnd('\') } catch { continue }
      if ($seen.ContainsKey($full.ToLower())) { continue }
      $seen[$full.ToLower()] = $true
      $mf = Join-Path $full 'manifest.json'
      if (-not (Test-Path -LiteralPath $mf)) { continue }
      try { $cur = Get-Content -Raw -LiteralPath $mf | ConvertFrom-Json } catch { continue }
      if ($cur.key -ne $new.key) { continue }                       # some other extension
      $parent = Split-Path -Parent $full
      if (Test-Path -LiteralPath (Join-Path $parent '.git')) { $skippedDev += $full; continue }   # dev checkout
      Update-ExtensionDir $full $newManifest.Directory.FullName
      $updated += $full
    }
    if (-not $updated.Count) {
      if ($skippedDev.Count) { throw 'Pasta de desenvolvimento (git): use git pull para atualizar.' }
      throw 'Nao encontrei a pasta da extensao para atualizar. Rode o INSTALAR.bat da versao nova.'
    }

    # helper scripts (not bin\ / jobs\) + loose files of the helper's own install
    $newHelper = Join-Path $pkgRoot 'helper'
    if (Test-Path $newHelper) {
      Get-ChildItem -Force $newHelper | Where-Object { $_.Name -notin @('bin', 'jobs') -and -not $_.PSIsContainer } |
        ForEach-Object { Copy-Item -Force $_.FullName $Root }
    }
    if (-not (Test-Path (Join-Path $appRoot '.git'))) {
      foreach ($f in 'README.md', 'LICENSE', 'INSTALAR.bat', 'build-firefox.ps1') {
        $p = Join-Path $pkgRoot $f
        if (Test-Path $p) { Copy-Item -Force $p $appRoot }
      }
      $ff = Join-Path $pkgRoot 'firefox'
      if (Test-Path $ff) { Copy-Item -Recurse -Force $ff $appRoot }
    }
    Send-Message @{ ok = $true; version = $new.version; dirs = $updated }
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

function Job-UpdateYtDlp {
  $yt = Join-Path $Bin 'yt-dlp.exe'
  if (-not (Test-Path $yt)) { Send-Message @{ ok = $false; message = 'yt-dlp nao esta na pasta do helper.' }; return }
  $out = & $yt -U 2>&1 | Out-String
  $ver = (& $yt --version 2>$null | Select-Object -First 1)
  if ($ver) { Set-Content -NoNewline -Path (Join-Path $Bin 'yt-dlp.version') -Value $ver }
  Send-Message @{ ok = $true; ytdlp = $ver; log = ($out.Trim() -split "`n" | Select-Object -Last 1) }
}

# Same limits as shared/media-worker.js. $isVideo: ordinary video (scaled down) vs an X/Reddit "GIF" (full size).
$GifMaxSeconds = 60
function Convert-Gif([string]$ff, [string]$src, [string]$target, [bool]$isVideo) {
  $info = (Invoke-Tool $ff @('-hide_banner', '-i', $src) $null).stderr
  if ($info -notmatch 'Duration:\s*(\d+):(\d+):(\d+)') { throw 'Nao consegui ler o video para fazer o GIF.' }
  $sec = [int]$Matches[1] * 3600 + [int]$Matches[2] * 60 + [int]$Matches[3] + 1
  if ($sec -gt $GifMaxSeconds + 2) { throw 'GIF so para videos de ate 1 minuto. Baixe como video.' }
  $vf = ''
  if ($isVideo) {
    $cs = if ($sec -le 11) { 6 } elseif ($sec -le 21) { 8 } else { 10 }
    $perFrame = [int](45000000 * $cs / 100 / $sec)
    $k = "min(1,min(720/max(iw,ih),sqrt($perFrame/(iw*ih))))"
    $vf = "fps=100/$cs,scale=w='trunc(iw*$k/2)*2':h='trunc(ih*$k/2)*2':flags=lanczos,"
  }
  $vf += 'split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle'
  $r = Invoke-Tool $ff @('-y', '-loglevel', 'error', '-i', $src, '-an', '-vf', $vf, '-loop', '0', '-f', 'gif', $target) $null
  if ($r.code -ne 0) { Remove-Item -Force -LiteralPath $target -ErrorAction SilentlyContinue; throw 'O ffmpeg nao conseguiu fazer o GIF.' }
}

function Job-YtDlp($msg) {
  $yt = Find-Tool 'yt-dlp'
  if (-not $yt) {
    # the installer couldn't fetch it (antivirus / network at that moment): get it now, once
    Send-Message @{ type = 'progress'; pct = 0 }
    $yt = Join-Path $Bin 'yt-dlp.exe'
    New-Item -ItemType Directory -Force -Path $Bin | Out-Null
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    try { Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' -OutFile "$yt.part" -TimeoutSec 180; Move-Item -Force "$yt.part" $yt }
    catch {
      $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
      if (Test-Path $curl) { & $curl -fsSL -o "$yt.part" 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe' 2>$null; if ($LASTEXITCODE -eq 0) { Move-Item -Force "$yt.part" $yt } }
    }
    if (-not (Test-Path $yt)) { throw 'Nao consegui baixar o yt-dlp (internet ou antivirus bloqueando). Rode o INSTALAR.bat de novo.' }
  }
  $ff = Find-Tool 'ffmpeg'
  $out = Resolve-OutDir $msg
  $h = [string]$msg.quality
  $gif = [string]$msg.format -eq 'gif'
  $finalDir = $out
  if ($gif) {
    if (-not $ff) { throw 'Falta o ffmpeg para fazer o GIF. Rode de novo o comando de instalacao do helper.' }
    $out = Join-Path $script:JobDir 'src'   # the MP4 is only an intermediate
    New-Item -ItemType Directory -Force -Path $out | Out-Null
  }

  if ($h -and $h -ne 'max') {
    $format = "bv*[height<=$h]+ba/b[height<=$h]/bv*+ba/b"
  } else {
    $format = 'bv*+ba/b'
  }
  $res = 'res'
  if ([string]$msg.url -match '^https?://([\w-]+\.)?tiktok\.com/') {
    # TikTok: single-file renditions; never the watermarked "download" one.
    # Videos are portrait (720p = 720x1080), so a height filter would never match:
    # limit by the short side through the sort instead (res:H = best up to H, else smallest).
    $format = 'b[format_id!=download][format_note!*=?watermark]/b'
    if ($h -and $h -ne 'max') { $res = "res:$h" }
  }
  if ($gif) { $format = 'bv*[height<=720][ext=mp4]/b[height<=720]/bv*[height<=1280]/bv*/b' }
  # no ffmpeg: video+audio can't be merged, so take the best single file (up to 720p on YouTube)
  if (-not $ff) { $format = ($format -split '/' | Where-Object { $_ -notmatch '\+' }) -join '/'; if (-not $format) { $format = 'b' } }
  if ($msg.codec -eq 'h264') { $sort = "vcodec:h264,$res,fps,acodec:m4a" } else { $sort = "$res,fps,ext:mp4:m4a" }

  $a = @('--newline', '--progress', '--no-playlist', '--no-mtime', '--windows-filenames',
    '-f', $format, '-S', $sort,
    '--merge-output-format', 'mp4', '--remux-video', 'mp4',
    '-P', $out, '-o', $(if ($gif) { '%(title).80B [%(id)s].%(ext)s' } else { '%(title).150B [%(id)s].%(ext)s' }),
    '--progress-template', 'download:MDLP %(progress._percent_str)s',
    '--print', 'after_move:MDLF %(filepath)s')
  if ($ff) { $a += @('--ffmpeg-location', $ff) }
  $js = Find-JsRuntime
  if ($js) { $a += @('--js-runtimes', $js) }
  $a += @('--retries', '5', '--fragment-retries', '5', '--concurrent-fragments', '4')
  if ($gif) { $a += @('--match-filters', "duration <=? $($GifMaxSeconds + 1)") }
  $a += @('--', [string]$msg.url)

  $script:final = $null
  $script:stage = 0
  $r = Invoke-Tool $yt $a {
    param($line)
    if ($line -match '^MDLP\s+([\d.]+)%') {
      $pct = [double]$Matches[1]
      Send-Message @{ type = 'progress'; pct = [math]::Round($pct, 1) }
    } elseif ($line -match '^MDLF\s+(.+)$') {
      $script:final = $Matches[1].Trim()
    }
  }
  if ($gif -and $r.code -eq 0 -and -not $script:final) { throw 'GIF so para videos de ate 1 minuto. Baixe como video.' }
  if ($r.code -ne 0 -or -not $script:final) {
    $err = ($r.stderr -split "`n" | Where-Object { $_ -match 'ERROR' } | Select-Object -Last 1)
    if (-not $err) { $err = "yt-dlp terminou com codigo $($r.code)" }
    $err = ($err -replace '^ERROR:\s*', '') -replace ';\s*please report this issue.*$', ''
    # TikTok photo post (slideshow) sent here: yt-dlp has no video for it
    if ([string]$msg.url -match 'tiktok\.com/' -and ($err -match 'No video formats found' -or [string]$msg.url -match '/photo/\d')) {
      $err = 'Este post do TikTok nao tem video (post de fotos). Recarregue a pagina e tente de novo.'
    }
    throw $err.Trim()
  }
  if ($gif) {
    $target = Get-UniquePath (Join-Path $finalDir ([IO.Path]::GetFileNameWithoutExtension($script:final) + '.gif'))
    try { Convert-Gif $ff $script:final $target $true }
    finally { Remove-Item -Recurse -Force -LiteralPath $out -ErrorAction SilentlyContinue }
    $script:final = $target
  }
  Send-Message @{ type = 'done'; ok = $true; file = $script:final }
}

# Picture the browser has just downloaded -> the user's own folder.
function Job-Move($msg) {
  $src = [string]$msg.path
  if (-not (Test-Path -LiteralPath $src -PathType Leaf) -or [IO.Path]::GetExtension($src) -ne '.png') { throw 'Arquivo nao encontrado.' }
  $target = Get-UniquePath (Join-Path (Resolve-OutDir $msg) ([IO.Path]::GetFileName([string]$msg.filename)))
  Move-Item -LiteralPath $src -Destination $target
  Send-Message @{ type = 'done'; ok = $true; file = $target }
}

function Job-Url($msg) {
  $out = Resolve-OutDir $msg
  $target = Get-UniquePath (Join-Path $out ([string]$msg.filename))
  $tmp = "$target.part"
  $wc = New-Object System.Net.WebClient
  $wc.Headers.Add('User-Agent', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')
  if ($msg.referer) { $wc.Headers.Add('Referer', [string]$msg.referer) }
  $wc.DownloadFile([string]$msg.url, $tmp)

  $convert = [string]$msg.convert
  $ff = Find-Tool 'ffmpeg'
  if ($convert -eq 'gif') {
    try {
      if (-not $ff) { throw 'Falta o ffmpeg para fazer o GIF. Rode de novo o comando de instalacao do helper.' }
      Convert-Gif $ff $tmp $target ([bool]$msg.gifVideo)
    } finally { Remove-Item -Force -LiteralPath $tmp -ErrorAction SilentlyContinue }
    Send-Message @{ type = 'done'; ok = $true; file = $target }
    return
  }
  if ($convert -and $ff) {
    $r = Invoke-Tool $ff @('-y', '-loglevel', 'error', '-i', $tmp, '-frames:v', '1', $target) $null
    if ($r.code -eq 0) { Remove-Item -LiteralPath $tmp -Force }
    else {
      $fallback = [IO.Path]::ChangeExtension($target, '.jpg')
      Move-Item -LiteralPath $tmp (Get-UniquePath $fallback)
      $target = $fallback
    }
  } else {
    if ($convert) {
      $target = Get-UniquePath ([IO.Path]::ChangeExtension($target, '.jpg'))
    }
    Move-Item -LiteralPath $tmp $target
  }
  Send-Message @{ type = 'done'; ok = $true; file = $target }
}

function Job-Pick($msg) {
  Add-Type -AssemblyName System.Windows.Forms
  [System.Windows.Forms.Application]::EnableVisualStyles()
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true
  $owner.ShowInTaskbar = $false
  $owner.StartPosition = 'Manual'
  $owner.Location = New-Object System.Drawing.Point(-32000, -32000)
  $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Show()
  $owner.Activate()
  $d = New-Object System.Windows.Forms.FolderBrowserDialog
  $d.Description = 'Escolha a pasta onde o media downloader vai salvar os arquivos'
  $d.ShowNewFolderButton = $true
  if ($msg.initial -and (Test-Path ([string]$msg.initial))) { $d.SelectedPath = [string]$msg.initial }
  $res = $d.ShowDialog($owner)
  $owner.Close()
  if ($res -eq [System.Windows.Forms.DialogResult]::OK) { Send-Message @{ ok = $true; path = $d.SelectedPath } }
  else { Send-Message @{ ok = $true; path = $null; cancelled = $true } }
}

function Job-Open($msg) {
  $p = [string]$msg.path
  if (Test-Path -LiteralPath $p -PathType Leaf) { Start-Process explorer.exe "/select,`"$p`"" }
  elseif (Test-Path -LiteralPath $p) { Start-Process explorer.exe "`"$p`"" }
  Send-Message @{ ok = $true }
}

# ------------------------------------------------------------------ detached jobs
# Long downloads run in their own process (started through WMI so it is not tied to the
# browser's process/job object). The extension only polls status, so it survives the
# browser suspending the extension's service worker.
function Job-Start($msg) {
  New-Item -ItemType Directory -Force -Path $JobsRoot | Out-Null
  # housekeeping: drop finished jobs older than a day
  Get-ChildItem $JobsRoot -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-1) } |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $id = [guid]::NewGuid().ToString('N').Substring(0, 12)
  $dir = Join-Path $JobsRoot $id
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  [IO.File]::WriteAllText((Join-Path $dir 'request.json'), ($msg | ConvertTo-Json -Compress -Depth 6), (New-Object Text.UTF8Encoding $false))
  $script:JobDir = $dir
  Write-Status @{ state = 'running'; pct = 0 }
  $script:JobDir = $null
  $self = $MyInvocation.ScriptName
  if (-not $self) { $self = Join-Path $Root 'host.ps1' }
  $cmd = "powershell.exe -NoProfile -NoLogo -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$self`" -RunJob `"$dir`""
  $si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }
  $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd; ProcessStartupInformation = $si }
  if ($r.ReturnValue -ne 0) { throw "Nao foi possivel iniciar o download (codigo $($r.ReturnValue))" }
  Send-Message @{ ok = $true; started = $true; jobId = $id }
}

function Job-Status($msg) {
  $dir = Join-Path $JobsRoot ([string]$msg.jobId -replace '[^0-9a-f]', '')
  $file = Join-Path $dir 'status.json'
  if (-not (Test-Path $file)) { Send-Message @{ ok = $true; state = 'error'; message = 'Download nao encontrado.' }; return }
  $st = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
  if ($st.state -eq 'running' -and $st.pid) {
    if (-not (Get-Process -Id $st.pid -ErrorAction SilentlyContinue)) {
      Start-Sleep -Milliseconds 300
      $st = Get-Content -Raw -LiteralPath $file | ConvertFrom-Json
      if ($st.state -eq 'running') { $st = @{ state = 'error'; message = 'O download foi interrompido.' } }
    }
  }
  Send-Message @{ ok = $true; state = $st.state; pct = $st.pct; file = $st.file; message = $st.message }
}

# One long-lived process per download that tails status.json and pushes changes
# (instead of the extension spawning a new PowerShell for every status check).
function Job-Watch($msg) {
  $dir = Join-Path $JobsRoot ([string]$msg.jobId -replace '[^0-9a-f]', '')
  $file = Join-Path $dir 'status.json'
  $last = $null
  $deadline = (Get-Date).AddHours(6)
  while ((Get-Date) -lt $deadline) {
    if (Test-Path -LiteralPath $file) {
      $raw = $null
      try { $raw = [IO.File]::ReadAllText($file) } catch {}
      if ($raw -and $raw -ne $last) {
        $last = $raw
        $st = $raw | ConvertFrom-Json
        if ($st.state -eq 'done' -or $st.state -eq 'error') {
          if ($st.state -eq 'done') { Send-Message @{ type = 'done'; ok = $true; file = $st.file } }
          else { Send-Message @{ type = 'error'; ok = $false; message = $st.message } }
          # result delivered: remove the job folder right away
          Remove-Item -Recurse -Force -LiteralPath $dir -ErrorAction SilentlyContinue
          return
        }
        Send-Message @{ type = 'progress'; pct = $st.pct }
      }
      if ($st -and $st.pid -and -not (Get-Process -Id $st.pid -ErrorAction SilentlyContinue)) {
        Start-Sleep -Milliseconds 300
        $st2 = [IO.File]::ReadAllText($file) | ConvertFrom-Json
        if ($st2.state -eq 'done') { Send-Message @{ type = 'done'; ok = $true; file = $st2.file }; return }
        Send-Message @{ type = 'error'; ok = $false; message = $(if ($st2.message) { $st2.message } else { 'O download foi interrompido.' }) }
        return
      }
    } else {
      Send-Message @{ type = 'error'; ok = $false; message = 'Download nao encontrado.' }
      return
    }
    Start-Sleep -Milliseconds 700
  }
}

# ------------------------------------------------------------------ main
if ($args.Count -ge 2 -and $args[0] -eq '-RunJob') {
  $script:JobDir = [string]$args[1]
  try {
    $msg = Get-Content -Raw -LiteralPath (Join-Path $script:JobDir 'request.json') | ConvertFrom-Json
    Write-Status @{ state = 'running'; pct = 0; pid = $PID }
    Job-YtDlp $msg
  } catch {
    Write-Status @{ state = 'error'; message = $_.Exception.Message }
  }
  exit 0
}

try {
  $msg = Read-Message
  if ($null -eq $msg) { exit 0 }
  switch ([string]$msg.type) {
    'ping'  {
      # lets the installer window know the extension is connected
      try { [IO.File]::WriteAllText((Join-Path $Root 'connected.json'), (@{ at = (Get-Date).ToString('o'); origin = [string]$args[0] } | ConvertTo-Json -Compress)) } catch {}
      Job-Ping
    }
    'update' { Job-Update $msg }
    'update-ytdlp' { Job-UpdateYtDlp }
    'ytdlp' { Job-Start $msg }
    'status' { Job-Status $msg }
    'watch' { Job-Watch $msg }
    'url'   { Job-Url $msg }
    'move'  { Job-Move $msg }
    'pick'  { Job-Pick $msg }
    'open'  { Job-Open $msg }
    default { Send-Message @{ type = 'error'; ok = $false; message = "tipo desconhecido: $($msg.type)" } }
  }
} catch {
  Send-Message @{ type = 'error'; ok = $false; message = $_.Exception.Message }
}
