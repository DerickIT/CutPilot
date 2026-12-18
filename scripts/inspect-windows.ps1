param([string]$OutputPath = ".\evidence\environment.json")
$ErrorActionPreference = 'Continue'
function Get-CmdInfo([string]$name, [string[]]$argv) {
  $cmd = Get-Command $name -ErrorAction SilentlyContinue
  if (-not $cmd) { return @{ found = $false; path = $null; version_output = $null } }
  $out = $null
  try { $out = (& $cmd.Source @argv 2>&1 | Select-Object -First 3 | Out-String).Trim() } catch { $out = "ERROR: $($_.Exception.Message)" }
  return @{ found = $true; path = $cmd.Source; version_output = $out }
}
$os = Get-CimInstance Win32_OperatingSystem
$gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object Name,DriverVersion
$disk = Get-PSDrive -PSProvider FileSystem | Select-Object Name,Free,Used
$webview = $null
foreach ($p in @('HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F1E7E12F-6EB4-4A46-B2A6-3DB33BA4DE7B}', 'HKCU:\Software\Microsoft\EdgeUpdate\Clients\{F1E7E12F-6EB4-4A46-B2A6-3DB33BA4DE7B}')) {
  try { $x = Get-ItemProperty -Path $p -ErrorAction Stop; if ($x.pv) { $webview = $x.pv; break } } catch {}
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
