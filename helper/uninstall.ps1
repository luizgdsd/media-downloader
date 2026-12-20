# media downloader - remove helper registration
$Name = 'com.mediadownloader.helper'
$keys = @(
  'Software\Google\Chrome', 'Software\Chromium', 'Software\Microsoft\Edge',
  'Software\BraveSoftware\Brave-Browser', 'Software\Vivaldi', 'Software\Opera Software',
  'Software\Mozilla', 'Software\LibreWolf', 'Software\Waterfox', 'Software\Zen'
)
foreach ($k in $keys) {
  $key = "HKCU:\$k\NativeMessagingHosts\$Name"
  if (Test-Path $key) { Remove-Item -Force $key }
}
Write-Host 'Helper removido. A pasta bin\ (yt-dlp) pode ser apagada manualmente.'
