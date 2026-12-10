# Run in PowerShell. Safe: only checks requirements, never downloads or modifies global config.
$ErrorActionPreference = 'Continue'
Write-Host '== CutPilot prereqs =='
foreach ($tool in @('go','node','pnpm','ffmpeg','ffprobe','wails3','git')) {
  $c = Get-Command $tool -ErrorAction SilentlyContinue
  if ($null -eq $c) { Write-Host "MISSING: $tool" } else { Write-Host "FOUND: $tool => $($c.Source)" }
}
Write-Host 'Read CLAUDE.md, AGENTS.md, and docs/架构与详细设计-P0.md before generating official Wails bindings.'
