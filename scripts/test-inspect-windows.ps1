# No Pester, installed Wails or registry writes required. Run in Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$machine32 = "HKLM:\SOFTWARE\WOW6432Node\$client"
$machine = "HKLM:\SOFTWARE\$client"
$user = "HKCU:\SOFTWARE\$client"

function Test-Report($label, $entries, $expected) {
  # Limit these stubs to one invocation of the real report script.
  function Get-ItemProperty($LiteralPath, $Name, $ErrorAction) {
    if ($Name -eq 'pv' -and $entries.ContainsKey($LiteralPath)) {
      return @{ pv = $entries[$LiteralPath] }
    }
  }
  function Get-CimInstance { return @{} }
  function Get-PSDrive { return @() }
  function Get-Command($name, $ErrorAction) {
    if ($name -eq 'cmd.exe') { return @{ Source = "$env:SystemRoot\System32\cmd.exe" } }
    return $null
  }
  $file = [IO.Path]::GetTempFileName()
  try {
    . "$PSScriptRoot/inspect-windows.ps1" -OutputPath $file
    $ErrorActionPreference = 'Stop'
    $report = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json
    if ($null -eq $report -or $expected -ne $report.webview2_registry_version) {
      throw "${label}: expected '$expected', got '$($report.webview2_registry_version)'"
    }
    if ($report.tools.makensis.found -ne $false -or $null -ne $report.tools.makensis.path) {
      throw 'missing command reported as installed'
    }
    if ($label -eq 'WOW6432Node') {
      # Exercise the same native stderr conversion as wails3 version, even without Wails.
      $ErrorActionPreference = 'Continue'
      $native = Get-CmdInfo 'cmd.exe' @('/d', '/c', 'echo v3.0.0 1>&2')
      if ($native.version_output.Trim() -ne 'v3.0.0') { throw "stderr: $($native.version_output)" }
      Write-Host 'PASS native stderr'
    }
    Write-Host "PASS $label and missing command"
  } finally {
    Remove-Item -LiteralPath $file
  }
}
Test-Report 'WOW6432Node' @{$machine32='159.0.0.1'; $machine='158.0.0.1'; $user='157.0.0.1'} '159.0.0.1'
Test-Report 'machine fallback' @{$machine32='invalid'; $machine='158.0.0.1'; $user='157.0.0.1'} '158.0.0.1'
Test-Report 'user fallback' @{$machine='0.0.0.0'; $user='157.0.0.1'} '157.0.0.1'
Test-Report 'invalid versions' @{$machine32='0.0.0.0'; $machine='invalid'; $user=''} $null
Test-Report 'absent' @{} $null
