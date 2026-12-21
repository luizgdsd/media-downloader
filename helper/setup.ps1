# media downloader - instalador "um clique"
# 1) copia os arquivos para %LOCALAPPDATA%\media-downloader
# 2) instala o helper (yt-dlp, ffmpeg, runtime JS) e registra nos navegadores
# 3) abre uma janela que guia a adicao da extensao no navegador e confirma quando ela conecta
param([switch]$InPlace, [switch]$HelperOnly)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$SrcRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)   # pasta com extension\ helper\
$AppRoot = if ($InPlace) { $SrcRoot } else { Join-Path $env:LOCALAPPDATA 'media-downloader' }

function Say($t, $c = 'Gray') { Write-Host "  $t" -ForegroundColor $c }

# log de tudo o que aparece na tela (para descobrir o que deu errado em outro PC)
New-Item -ItemType Directory -Force -Path $AppRoot -ErrorAction SilentlyContinue | Out-Null
$LogFile = Join-Path $AppRoot 'install-log.txt'
try { Start-Transcript -Path $LogFile -Force | Out-Null } catch {}
Write-Host "  windows $([Environment]::OSVersion.Version)  powershell $($PSVersionTable.PSVersion)  pasta $SrcRoot" -ForegroundColor DarkGray

# Qualquer erro inesperado: explica o passo manual em vez de fechar com texto vermelho.
trap {
  Write-Host ''
  Write-Host "  Algo deu errado: $($_.Exception.Message)" -ForegroundColor Yellow
  $ext = Join-Path $AppRoot 'extension'
  if (-not $HelperOnly -and (Test-Path $ext)) {
    Write-Host ''
    Write-Host '  Para terminar manualmente:' -ForegroundColor White
    Write-Host '   1. Abra a pagina de extensoes do navegador (chrome://extensions, edge://extensions, vivaldi://extensions...)'
    Write-Host '   2. Ative o "Modo do desenvolvedor"'
    Write-Host '   3. Clique em "Carregar sem compactacao" e escolha esta pasta:'
    Write-Host "      $ext" -ForegroundColor Cyan
    try { Start-Process explorer.exe "`"$ext`"" } catch {}
  }
  Write-Host ''
  Write-Host "  Se precisar de ajuda, mande este arquivo: $LogFile" -ForegroundColor Gray
  try { Stop-Transcript | Out-Null } catch {}
  Read-Host '  Enter para fechar' | Out-Null
  exit 2
}

Clear-Host
Write-Host ''
Write-Host $(if ($HelperOnly) { '  media downloader - instalando o helper' } else { '  media downloader' }) -ForegroundColor White
Write-Host '  ----------------' -ForegroundColor DarkGray
Write-Host ''

# ---------------------------------------------------------------- 1) arquivos
if ($AppRoot -ne $SrcRoot) {
  Say "Copiando arquivos para $AppRoot ..."
  New-Item -ItemType Directory -Force -Path $AppRoot | Out-Null
  $dirs = if ($HelperOnly) { @('helper') } else { @('extension', 'helper', 'firefox') }
  foreach ($d in $dirs) {
    $from = Join-Path $SrcRoot $d
    if (-not (Test-Path $from)) { continue }
    $to = Join-Path $AppRoot $d
    if ($d -eq 'extension' -and (Test-Path $to)) { Remove-Item -Recurse -Force $to }
    New-Item -ItemType Directory -Force -Path $to | Out-Null
    # helper\bin (yt-dlp/deno) e helper\jobs ficam onde estao
    Get-ChildItem -Force $from | Where-Object { $_.Name -notin @('bin', 'jobs') } | ForEach-Object {
      Copy-Item -Recurse -Force $_.FullName $to
    }
  }
  foreach ($f in $(if ($HelperOnly) { @('README.md', 'LICENSE') } else { @('README.md', 'LICENSE', 'build-firefox.ps1', 'INSTALAR.bat') })) {
    $p = Join-Path $SrcRoot $f
    if (Test-Path $p) { Copy-Item -Force $p $AppRoot }
  }
  Say 'ok  arquivos copiados' 'Green'
}

# ---------------------------------------------------------------- 2) helper
$env:MD_NO_PAUSE = '1'
# o registro do helper vem primeiro e e o que importa; downloads que falharem so geram aviso
& (Join-Path $AppRoot 'helper\install.ps1')
try { Stop-Transcript | Out-Null } catch {}

$ExtDir = Join-Path $AppRoot 'extension'
$Marker = Join-Path $AppRoot 'helper\connected.json'
Remove-Item -Force $Marker -ErrorAction SilentlyContinue

# ---------------------------------------------------------------- so o helper (chamado pela pagina de boas-vindas da extensao)
if ($HelperOnly) {
  Write-Host ''
  Write-Host '  Pronto! O helper esta instalado.' -ForegroundColor Green
  Write-Host '  Volte ao navegador: a pagina de boas-vindas ja vai liberar o proximo passo.' -ForegroundColor White
  Write-Host ''
  Write-Host '  (esta janela fecha sozinha)' -ForegroundColor DarkGray
  if (-not $env:MD_NO_GUI) { Start-Sleep -Seconds 6 }
  exit 0
}

# ---------------------------------------------------------------- 3) janela guiada
if ($env:MD_NO_GUI) { exit 0 }   # testes automaticos
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

# Copiar para a area de transferencia nunca pode derrubar o instalador (ela pode estar ocupada por outro app).
function Set-Clip([string]$text) {
  for ($i = 0; $i -lt 5; $i++) {
    try { [System.Windows.Forms.Clipboard]::SetText($text); return $true } catch { Start-Sleep -Milliseconds 150 }
  }
  try { $text | clip.exe; return $true } catch { return $false }
}
[System.Windows.Forms.Application]::EnableVisualStyles()

$browsers = @(
  @{ Name = 'Google Chrome'; Exe = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"); Url = 'chrome://extensions' },
  @{ Name = 'Microsoft Edge'; Exe = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"); Url = 'edge://extensions' },
  @{ Name = 'Brave'; Exe = @("$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe", "$env:LOCALAPPDATA\BraveSoftware\Brave-Browser\Application\brave.exe"); Url = 'brave://extensions' },
  @{ Name = 'Opera'; Exe = @("$env:LOCALAPPDATA\Programs\Opera\opera.exe", "$env:LOCALAPPDATA\Programs\Opera GX\opera.exe"); Url = 'opera://extensions' },
  @{ Name = 'Vivaldi'; Exe = @("$env:LOCALAPPDATA\Vivaldi\Application\vivaldi.exe", "$env:ProgramFiles\Vivaldi\Application\vivaldi.exe"); Url = 'vivaldi://extensions' }
) | ForEach-Object {
  $e = $_.Exe | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($e) { [pscustomobject]@{ Name = $_.Name; Exe = $e; Url = $_.Url } }
}

$bg = [System.Drawing.Color]::FromArgb(10, 10, 10)
$card = [System.Drawing.Color]::FromArgb(22, 22, 22)
$fg = [System.Drawing.Color]::FromArgb(245, 245, 245)
$muted = [System.Drawing.Color]::FromArgb(150, 150, 150)
$font = New-Object System.Drawing.Font('Segoe UI', 10)
$bold = New-Object System.Drawing.Font('Segoe UI Semibold', 10.5)
$title = New-Object System.Drawing.Font('Segoe UI Semibold', 15)

$form = New-Object System.Windows.Forms.Form
$form.Text = 'media downloader'
$form.ClientSize = New-Object System.Drawing.Size(560, 520)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false
$form.BackColor = $bg
$form.ForeColor = $fg
$form.Font = $font
$form.TopMost = $true
$iconPath = Join-Path $ExtDir 'icons\icon48.png'
if (Test-Path $iconPath) { $form.Icon = [System.Drawing.Icon]::FromHandle(([System.Drawing.Bitmap]::FromFile($iconPath)).GetHicon()) }

function New-Label($text, $x, $y, $w, $h, $f = $font, $color = $fg) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $text; $l.Location = New-Object System.Drawing.Point($x, $y); $l.Size = New-Object System.Drawing.Size($w, $h)
  $l.Font = $f; $l.ForeColor = $color; $l.BackColor = [System.Drawing.Color]::Transparent
  $form.Controls.Add($l); return $l
}
function New-Button($text, $x, $y, $w, $primary = $false) {
  $b = New-Object System.Windows.Forms.Button
  $b.Text = $text; $b.Location = New-Object System.Drawing.Point($x, $y); $b.Size = New-Object System.Drawing.Size($w, 34)
  $b.FlatStyle = 'Flat'; $b.Cursor = 'Hand'; $b.Font = $bold
  if ($primary) { $b.BackColor = $fg; $b.ForeColor = $bg; $b.FlatAppearance.BorderColor = $fg }
  else { $b.BackColor = $card; $b.ForeColor = $fg; $b.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(60, 60, 60) }
  $form.Controls.Add($b); return $b
}

New-Label 'Falta so adicionar ao navegador' 28 22 500 32 $title | Out-Null
New-Label 'O helper ja foi instalado. Siga os 3 passos abaixo (leva 30 segundos).' 28 56 500 22 $font $muted | Out-Null

New-Label 'Navegador' 28 92 200 20 $font $muted | Out-Null
$combo = New-Object System.Windows.Forms.ComboBox
$combo.DropDownStyle = 'DropDownList'
$combo.Location = New-Object System.Drawing.Point(28, 114); $combo.Size = New-Object System.Drawing.Size(504, 28)
$combo.BackColor = $card; $combo.ForeColor = $fg; $combo.FlatStyle = 'Flat'
foreach ($b in $browsers) { [void]$combo.Items.Add($b.Name) }
# navegador padrao do Windows primeiro
$progId = try { (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice' -ErrorAction Stop).ProgId } catch { '' }
$defName = switch -Regex ($progId) { '^ChromeHTML' { 'Google Chrome' } '^MSEdge' { 'Microsoft Edge' } '^Brave' { 'Brave' } '^Opera' { 'Opera' } '^Vivaldi' { 'Vivaldi' } default { '' } }
if ($combo.Items.Count -and $defName -and $combo.Items.Contains($defName)) { $combo.SelectedItem = $defName }
elseif ($combo.Items.Count) { $combo.SelectedIndex = 0 } else { [void]$combo.Items.Add('Nenhum navegador Chromium encontrado'); $combo.SelectedIndex = 0 }
$form.Controls.Add($combo)

New-Label '1   Abra a pagina de extensoes do navegador' 28 160 380 24 $bold | Out-Null
$open = New-Button 'Abrir extensoes' 392 154 140

New-Label '2   Ative o "Modo do desenvolvedor"' 28 206 500 24 $bold | Out-Null
New-Label 'E uma chave no canto superior direito da pagina.' 50 230 480 20 $font $muted | Out-Null

New-Label '3   Clique em "Carregar sem compactacao"' 28 266 500 24 $bold | Out-Null
New-Label 'Na janela que abrir, cole o caminho (Ctrl+V) na barra de endereco e clique em "Selecionar pasta".' 50 290 480 38 $font $muted | Out-Null
$pathBox = New-Object System.Windows.Forms.TextBox
$pathBox.Text = $ExtDir; $pathBox.ReadOnly = $true
$pathBox.Location = New-Object System.Drawing.Point(50, 334); $pathBox.Size = New-Object System.Drawing.Size(330, 28)
$pathBox.BackColor = $card; $pathBox.ForeColor = $fg; $pathBox.BorderStyle = 'FixedSingle'
$form.Controls.Add($pathBox)
$copy = New-Button 'Copiar caminho' 392 330 140

$statusPanel = New-Object System.Windows.Forms.Panel
$statusPanel.Location = New-Object System.Drawing.Point(28, 388); $statusPanel.Size = New-Object System.Drawing.Size(504, 48)
$statusPanel.BackColor = $card
$form.Controls.Add($statusPanel)
$status = New-Object System.Windows.Forms.Label
$status.Text = '...  Aguardando a extensao ser adicionada'
$status.Location = New-Object System.Drawing.Point(14, 14); $status.Size = New-Object System.Drawing.Size(480, 22)
$status.ForeColor = [System.Drawing.Color]::FromArgb(245, 158, 11); $status.Font = $bold
$statusPanel.Controls.Add($status)

$done = New-Button 'Concluir' 392 456 140 $true
$done.Enabled = $false
$skip = New-Button 'Fechar' 244 456 140
New-Label 'Firefox: veja o README (versao em dist\firefox).' 28 464 210 40 (New-Object System.Drawing.Font('Segoe UI', 8.5)) $muted | Out-Null

$open.Add_Click({
  $b = $browsers | Where-Object { $_.Name -eq $combo.SelectedItem } | Select-Object -First 1
  [void](Set-Clip $ExtDir)
  if ($b) { Start-Process -FilePath $b.Exe -ArgumentList $b.Url }
  else { [System.Windows.Forms.MessageBox]::Show('Abra chrome://extensions no seu navegador.') | Out-Null }
})
$copy.Add_Click({
  [void](Set-Clip $ExtDir)
  $copy.Text = 'Copiado!'
})
$done.Add_Click({ $form.Close() })
$skip.Add_Click({ $form.Close() })

# a extensao chama o helper assim que e instalada; o helper grava connected.json
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 1000
$timer.Add_Tick({
  if (Test-Path $Marker) {
    $timer.Stop()
    $status.Text = 'Pronto! A extensao foi adicionada e esta conectada.'
    $status.ForeColor = [System.Drawing.Color]::FromArgb(34, 197, 94)
    $done.Enabled = $true
    $skip.Visible = $false
    $form.Activate()
  }
})
$timer.Start()
# ja abre a pagina de extensoes do navegador escolhido (o caminho fica copiado para o passo 3)
$form.Add_Shown({ if ($browsers) { $open.PerformClick(); $form.Activate() } })
[void](Set-Clip $ExtDir)
[void]$form.ShowDialog()
