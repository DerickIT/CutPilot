# Run in PowerShell. Safe: only checks requirements, never downloads or modifies global config.
$ErrorActionPreference = 'Continue'
Write-Host '== CutPilot prereqs =='
foreach ($tool in @('go','node','pnpm','ffmpeg','ffprobe','wails3','git')) {
  $c = Get-Command $tool -ErrorAction SilentlyContinue
  if ($null -eq $c) { Write-Host "MISSING: $tool" } else { Write-Host "FOUND: $tool => $($c.Source)" }
}
Write-Host 'Read docs/BOOTSTRAP-WAILS.md before generating official Wails shell.'
