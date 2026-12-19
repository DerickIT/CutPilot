# Run against a local developer build with no bundled ffprobe next to the EXE.
# The optional runtime directory must contain the trusted developer ffprobe.exe.
# This test never opens a native picker, selects media or starts analysis.
param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [string]$RuntimeDir,
    [string]$ScreenshotDir,
    [switch]$SyntheticProject
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class CutPilotWindow {
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd, IntPtr hdc, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out RECT r);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr ctx);
    public struct RECT {public int left,top,right,bottom;}
}
'@
[void][CutPilotWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$info = [Diagnostics.ProcessStartInfo]::new()
$info.FileName = (Resolve-Path -LiteralPath $Executable).Path
$info.UseShellExecute = $false
$info.EnvironmentVariables.Remove('CUTPILOT_DEV_RUNTIME_DIR')
$info.EnvironmentVariables.Remove('CUTPILOT_DEV_MODE')
if ($RuntimeDir) {
    $info.EnvironmentVariables['CUTPILOT_DEV_MODE'] = '1'
    $info.EnvironmentVariables['CUTPILOT_DEV_RUNTIME_DIR'] = (Resolve-Path -LiteralPath $RuntimeDir).Path
}
$dir = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('cutpilot-ui-'+[Guid]::NewGuid().ToString('N')))).FullName
$info.WorkingDirectory = $dir
$info.EnvironmentVariables['APPDATA'] = Join-Path $dir 'roaming'
$info.EnvironmentVariables['LOCALAPPDATA'] = Join-Path $dir 'local'
$info.EnvironmentVariables['WEBVIEW2_USER_DATA_FOLDER'] = Join-Path $dir 'local/CutPilot/webview2'
$info.EnvironmentVariables['WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'] = '--force-renderer-accessibility --disable-background-networking'
if ($ScreenshotDir) {
    $ScreenshotDir = (New-Item -ItemType Directory -Path $ScreenshotDir).FullName
}
function Capture($name) {
    if (!$ScreenshotDir) {return}
    # WebView2 updates its accessibility tree before the compositor presents.
    Start-Sleep -Milliseconds 450
    $p.Refresh()
    if ($p.HasExited -or $p.MainWindowHandle -ne $hwnd -or $root.Current.ProcessId -ne $p.Id) {throw 'Window changed'}
    $r = New-Object CutPilotWindow+RECT
    if (![CutPilotWindow]::GetWindowRect($hwnd,[ref]$r)) {throw 'Missing window'}
    $bitmap = [Drawing.Bitmap]::new(($r.right-$r.left),($r.bottom-$r.top))
    try {
        $g = [Drawing.Graphics]::FromImage($bitmap)
        $dc = $g.GetHdc()
        try {if (![CutPilotWindow]::PrintWindow($hwnd,$dc,2)) {throw 'PrintWindow failed'}}
        finally {$g.ReleaseHdc($dc); $g.Dispose()}
        $bitmap.Save((Join-Path $ScreenshotDir ($name+'.png')),[Drawing.Imaging.ImageFormat]::Png)
    } finally {$bitmap.Dispose()}
}
function Element($label) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label)
    for ($i=0;$i -lt 40;$i++) {
        $el = $root.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
        if ($null -ne $el) {return $el}
        Start-Sleep -Milliseconds 200
    }
    if ($SyntheticProject) {
        Capture 'missing-control'
        Write-Host 'Captured isolated synthetic project window for diagnosis.'
    }
    throw ('Missing control: '+$label)
}
function InvokeControl($label) {
    $item = Element $label
    $item.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    Write-Output ('Invoked '+$label)
}
# Chromium may replace the accessible name of <video>. Scope all actions to
# its labelled group and prove the native seek bar advances, not just metadata.
function TestPlayer($groupLabel, $name) {
    $group = Element $groupLabel
    function MediaChild($names) {
        for ($i=0; $i -lt 30; $i++) {
            foreach ($text in $names) {
                $cond = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$text)
                $child = $group.FindFirst([Windows.Automation.TreeScope]::Descendants,$cond)
                if ($null -ne $child) {return $child}
            }
            Start-Sleep -Milliseconds 150
        }
        Capture 'missing-media'
        throw ('Missing media control: '+$names[0])
    }
    function Press($names) {
        (MediaChild $names).GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    }
    Press @('mute',(Label '\u9759\u97f3'))
    $bar = MediaChild @('video time scrubber',(Label '\u89c6\u9891\u65f6\u95f4\u6ed1\u5757'))
    $range = $bar.GetCurrentPattern([Windows.Automation.RangeValuePattern]::Pattern)
    if ([Math]::Abs($range.Current.Maximum - 30) -gt 0.1) {throw 'Invalid media duration'}
    $range.SetValue(2.5)
    for ($i=0; $i -lt 30 -and [Math]::Abs($range.Current.Value - 2.5) -gt 0.2; $i++) {Start-Sleep -Milliseconds 100}
    if ($i -eq 30) {throw 'Seek failed'}
    Capture $name
    Press @('play',(Label '\u64ad\u653e'))
    # A focused Chromium seek bar can keep its previous UIA value during
    # playback. Read the player's actual timeupdate clock instead.
    $clock = MediaChild @((Label '\u5f53\u524d 00:04'),(Label '\u5f53\u524d 00:05'))
    Write-Output ($name+' '+$clock.Current.Name)
    Press @('pause',(Label '\u6682\u505c'))
    [void](MediaChild @('play',(Label '\u64ad\u653e')))
    Write-Output ('PASS '+$name+' muted, sought to 2.5s, played past 4s and paused')
}
# Escapes keep labels readable by Windows PowerShell 5.1 without a UTF-8 BOM.
function Label($s) {return [regex]::Unescape($s)}
$import = Label '\u5bfc\u5165\u53e3\u64ad\u89c6\u9891'
$ai = Label 'AI \u6a21\u578b\u914d\u7f6e'
$runtime = Label '\u8fd0\u884c\u73af\u5883'
if ($SyntheticProject) {
    if (!$RuntimeDir) {throw 'Synthetic playback requires developer media tools'}
    [void](New-Item -ItemType Directory -Path (Join-Path $dir 'local'))
    $prior = $env:CUTPILOT_TEST_DESKTOP_SEED
    try {
        $env:CUTPILOT_TEST_DESKTOP_SEED = $dir
        go test -mod=readonly -tags integration -count=1 -run '^TestGuidedOfflinePipeline$' -v ./internal/app
        if ($LASTEXITCODE -ne 0) {throw 'Synthetic project generation failed'}
    } finally { $env:CUTPILOT_TEST_DESKTOP_SEED = $prior }
}
$p = [Diagnostics.Process]::Start($info)
try {
    for ($i=0;$i -lt 80;$i++) {
        $p.Refresh()
        if ($p.HasExited) {throw 'Unexpected exit'}
        if ($p.MainWindowHandle -ne [IntPtr]::Zero) {break}
        Start-Sleep -Milliseconds 150
    }
    $hwnd = $p.MainWindowHandle
    if ($p.MainWindowTitle -ne 'CutPilot') {throw 'Unexpected main window'}
    $root = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if ($root.Current.ProcessId -ne $p.Id) {throw 'Window PID mismatch'}
    [void](Element $ai)
    $count = if (!$RuntimeDir) {'1'} elseif (Test-Path -LiteralPath (Join-Path $RuntimeDir 'ffmpeg.exe')) {'3'} else {'2'}
    [void](Element (Label ('\u672c\u673a\u7ec4\u4ef6 '+$count+' / 5 \u53ef\u7528')))
    if ((Element $import).Current.IsEnabled -ne [bool]$RuntimeDir) {throw 'Incorrect import availability'}
    Capture 'home'
    if ($RuntimeDir) {
        InvokeControl $import
        [void](Element (Label '\u9009\u62e9\u89c6\u9891\u6587\u4ef6'))
        Capture 'import'
        InvokeControl (Label '\u53d6\u6d88')
        [void](Element $import)
    }
    if ($SyntheticProject) {
        InvokeControl (Label '\u6253\u5f00\u9879\u76ee\uff1a\u79bb\u7ebf\u9a8c\u6536')
        [void](Element (Label '\u65f6\u957f 00:30'))
        TestPlayer (Label '\u539f\u7247\u9884\u89c8\u533a') 'original'
        InvokeControl (Label '\u67e5\u770b\u6700\u8fd1\u4efb\u52a1')
        [void](Element (Label '\u53ef\u9760\u4e8b\u4ef6\u8bb0\u5f55'))
        $history = Element (Label '\u5df2\u6301\u4e45\u5316\u7684\u4efb\u52a1\u4e8b\u4ef6')
        $text = $history.FindAll([Windows.Automation.TreeScope]::Descendants,[Windows.Automation.Condition]::TrueCondition) | ForEach-Object {$_.Current.Name}
        $historyText = $text -join ' '
        if (!$historyText.Contains((Label '\u5de5\u5177\u5b8c\u6210 \u00b7 \u63d0\u4ea4\u5236\u4f5c\u5efa\u8bae')) -or !$historyText.Contains('23 tokens')) {throw 'Missing tool completion or usage in event history'}
        $duration = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,(Label '\u65f6\u957f 00:30'))
        for ($i=0; $i -lt 40; $i++) {
            if ($root.FindAll([Windows.Automation.TreeScope]::Descendants,$duration).Count -ge 2) {break}
            Start-Sleep -Milliseconds 200
        }
        if ($i -eq 40) {throw 'Both videos must load 30-second metadata'}
        TestPlayer (Label '\u6210\u7247\u9884\u89c8\u533a') 'result'
        Write-Output 'PASS synthetic project, two media metadata reads and persisted tool history'
    }
    InvokeControl $ai
    [void](Element (Label '\u6d4b\u8bd5\u6a21\u578b\u8fde\u63a5'))
    Capture 'ai'
    InvokeControl $runtime
    [void](Element 'SQLite')
    InvokeControl (Label '\u91cd\u65b0\u68c0\u67e5')
    Start-Sleep -Milliseconds 500
    [void](Element 'Remotion')
    Capture 'runtime'
    Write-Output ('PASS desktop navigation and import gating; components '+$count+'/5')
} finally {
    if (!$p.HasExited) {
        [void]$p.CloseMainWindow()
        if (!$p.WaitForExit(5000)) {$p.Kill(); $p.WaitForExit()}
    }
    $code = $p.ExitCode
    $p.Dispose()
    Write-Output ('Exit '+$code+'; isolated test data '+$dir)
}
if ($code -ne 0) {throw 'Unexpected application exit code'}
