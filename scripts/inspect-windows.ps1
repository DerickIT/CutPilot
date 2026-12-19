param([string]$OutputPath = ".\evidence\environment.json")
$ErrorActionPreference = 'Continue'
function Get-CmdInfo([string]$name, [string[]]$argv) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if (-not $cmd) { return @{ found = $false; path = $null; version_output = $null } }
  $out = $null
  # Windows PowerShell wraps native stderr (including wails3 version) in ErrorRecord.
  try {
    $lines = & $cmd.Source @argv 2>&1 | ForEach-Object { $_.ToString() }
    $out = ($lines | Select-Object -First 3) -join "`n"
  } catch { $out = "ERROR: $($_.Exception.Message)" }
  return @{ found = $true; path = $cmd.Source; version_output = $out }
}
$os = Get-CimInstance Win32_OperatingSystem
$gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object Name,DriverVersion
$disk = Get-PSDrive -PSProvider FileSystem | Select-Object Name,Free,Used
$webview = $null
# Evergreen WebView2 Runtime: https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
$client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
foreach ($base in @('HKLM:\SOFTWARE\WOW6432Node', 'HKLM:\SOFTWARE', 'HKCU:\SOFTWARE')) {
  $pv = (Get-ItemProperty -LiteralPath "$base\$client" -Name pv -ErrorAction SilentlyContinue).pv
  $version = $pv -as [version]
  if ($version -and $version -gt [version]'0.0.0.0') { $webview = $pv; break }
}
$data = [ordered]@{
  collected_at = (Get-Date).ToString('o')
  platform = [ordered]@{ caption = $os.Caption; version = $os.Version; build = $os.BuildNumber; architecture = $env:PROCESSOR_ARCHITECTURE; memory_bytes = [int64]$os.TotalVisibleMemorySize * 1024 }
  tools = [ordered]@{
    go = Get-CmdInfo 'go' @('version')
    wails3 = Get-CmdInfo 'wails3' @('version')
    node = Get-CmdInfo 'node' @('--version')
    bun = Get-CmdInfo 'bun' @('--version')
    npm = Get-CmdInfo 'npm' @('--version')
    ffmpeg = Get-CmdInfo 'ffmpeg' @('-version')
    ffprobe = Get-CmdInfo 'ffprobe' @('-version')
    makensis = Get-CmdInfo 'makensis' @('/VERSION')
  }
  gpu = @($gpu)
  disks = @($disk)
  webview2_registry_version = $webview
  notes = 'This does not prove Chromium bundled runtime or installer portability; perform clean-VM validation.'
}
$dir = Split-Path -Parent $OutputPath
if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$data | ConvertTo-Json -Depth 12 | Set-Content -Path $OutputPath -Encoding UTF8
Write-Host "Environment report saved to $OutputPath"
