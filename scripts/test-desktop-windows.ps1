# Run against a local developer build with no bundled ffprobe next to the EXE.
# The optional runtime directory must contain the trusted developer ffprobe.exe.
# OfflineFlow builds a separate test host with a synthetic-only picker and
# in-memory providers. Never send selection/consent actions to the normal EXE.
[CmdletBinding(DefaultParameterSetName='Smoke')]
param(
    [Parameter(Mandatory=$true,ParameterSetName='Smoke')][string]$Executable,
    [Parameter(ParameterSetName='Smoke')][string]$RuntimeDir,
    [string]$ScreenshotDir,
    [Parameter(ParameterSetName='Smoke')][switch]$SyntheticProject,
    [Parameter(Mandatory=$true,ParameterSetName='Flow')][switch]$OfflineFlow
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
if (!$OfflineFlow) {$info.FileName = (Resolve-Path -LiteralPath $Executable).Path}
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
function Element($label, $tries=40, $enabled=$false) {
    $condition = [Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::NameProperty,$label)
    for ($i=0;$i -lt $tries;$i++) {
        $el = $root.FindFirst([Windows.Automation.TreeScope]::Descendants,$condition)
        if ($null -ne $el -and (!$enabled -or $el.Current.IsEnabled)) {return $el}
        Start-Sleep -Milliseconds 200
    }
    if ($SyntheticProject -or $OfflineFlow) {
        Capture 'missing-control'
        Write-Host 'Captured isolated synthetic project window for diagnosis.'
    }
    throw ('Missing control: '+$label)
}
function InvokeControl($label) {
    $item = Element $label 60 $true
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
$title = 'CutPilot'
if ($OfflineFlow) {
    $title = 'CutPilot Offline Test'
    $info.FileName = Join-Path $dir 'desktop-flow.test.exe'
    go test -mod=readonly -tags 'integration production desktopflow' -c -o $info.FileName ./internal/app
    if ($LASTEXITCODE -ne 0) {throw 'Offline test host build failed'}
    $info.WorkingDirectory = (Resolve-Path './internal/app').Path
    $info.Arguments = '-test.run=^TestOfflineDesktopFlow$ -test.v -test.timeout=4m'
    $info.CreateNoWindow = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
}
function Toggle($label) {
    $item = Element $label 60 $true
    $item.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern).Toggle()
}
function TestOfflineReview {
    if (!$OfflineFlow -or $p.MainWindowTitle -ne 'CutPilot Offline Test' -or $p.MainWindowHandle -ne $hwnd -or $root.Current.ProcessId -ne $p.Id) {throw 'Expected isolated offline test host'}
    InvokeControl $import
    InvokeControl (Label '\u9009\u62e9\u89c6\u9891\u6587\u4ef6')
    [void](Element (Label '\u79bb\u7ebf \u5408\u6210.mp4'))
    Capture 'selection'
    InvokeControl (Label '\u521b\u5efa\u9879\u76ee')
    [void](Element (Label '\u65f6\u957f 00:30'))
    TestPlayer (Label '\u539f\u7247\u9884\u89c8\u533a') 'original'
    InvokeControl (Label '\u5206\u6790\u5e76\u83b7\u53d6\u5efa\u8bae')
    foreach ($provider in @('whisper-large-v3-turbo','offline-model')) {
        [void](Element $provider)
        $accept = Label '\u786e\u8ba4\u6388\u6743'
        if ((Element $accept).Current.IsEnabled) {throw 'Consent preselected'}
        Capture $provider
        Toggle (Label '\u6211\u5df2\u4e86\u89e3\u672c\u6b21\u4e91\u7aef\u5904\u7406\u65b9\u5f0f\uff0c\u5e76\u540c\u610f\u4e0a\u8ff0\u6570\u636e\u4f20\u8f93')
        InvokeControl $accept
    }
    InvokeControl (Label '\u786e\u8ba4\u5206\u6790\uff08\u53ef\u80fd\u8ba1\u8d39\uff09')
    $confirm = Label '\u786e\u8ba4\u5236\u4f5c \u00b7 \u7b2c '
    $version = Label ' \u7248'
    [void](Element ($confirm+'1'+$version) 180 $true)
    Capture 'review'
    $captions = Label '\u6dfb\u52a0\u5168\u7247\u5b57\u5e55 \u00b7 basic-ass'
    $save = Label '\u4fdd\u5b58\u9009\u62e9\uff08\u4e0d\u8c03\u7528\u6a21\u578b\uff09'
    $refresh = Label '\u5237\u65b0\u72b6\u6001'
    # Exercise local draft input even when a focus change refreshes the snapshot.
    $checkbox = Element $captions 60 $true
    $pattern = $checkbox.GetCurrentPattern([Windows.Automation.TogglePattern]::Pattern)
    if ($pattern.Current.ToggleState -ne [Windows.Automation.ToggleState]::On) {throw 'Expected captions in v1'}
    $pattern.Toggle()
    for ($i=0; $i -lt 40; $i++) {
        if ($pattern.Current.ToggleState -eq [Windows.Automation.ToggleState]::Off) {break}
        Start-Sleep -Milliseconds 100
    }
    if ($i -eq 40) {Capture 'toggle-failed'; throw 'Captions never switched off'}
    [void](Element $save 40 $true)
    if ((Element ($confirm+'1'+$version)).Current.IsEnabled) {throw 'Dirty draft could be confirmed'}
    # WebView2 can refocus the window during Toggle, starting an asynchronous
    # snapshot read. Wait for both controls before and after explicit refresh.
    function WaitDraft {
        $ready = 0
        for ($i=0; $i -lt 60; $i++) {
            Start-Sleep -Milliseconds 100
            if ((Element $refresh).Current.IsEnabled -and (Element $save).Current.IsEnabled) {
                $ready++
                if ($ready -ge 5) {return}
            } else {$ready = 0}
        }
        Capture 'refresh-failed'
        throw 'Review did not settle with an editable draft'
    }
    WaitDraft
    InvokeControl $refresh
    WaitDraft
    Capture 'draft'
    if ($pattern.Current.ToggleState -ne [Windows.Automation.ToggleState]::Off -or (Element ($confirm+'1'+$version)).Current.IsEnabled) {throw 'Refresh lost the draft or unlocked confirmation'}
    Write-Output 'PASS caption draft retained after refresh; v1 approval blocked'
    InvokeControl $save
    [void](Element ($confirm+'2'+$version) 80 $true)
    Capture 'v2'
    InvokeControl ($confirm+'2'+$version)
    [void](Element (Label 'AI \u6b63\u5728\u5904\u7406\u4f60\u7684\u4f5c\u54c1') 100)
    # Leave while production runs. Re-enter via the stored run ID rather
    # than submitting a second command; the new page must replay from zero.
    InvokeControl (Label '\u8fd4\u56de\u5de5\u4f5c\u53f0')
    InvokeControl (Label '\u67e5\u770b\u6700\u8fd1\u4efb\u52a1')
    [void](Element (Label '\u89c6\u9891\u5408\u6210\u8fdb\u5ea6') 450)
    Capture 'composing'
    [void](Element (Label '\u6210\u7247\u5bfc\u51fa\u8bb0\u5f55') 600)
}
$p = [Diagnostics.Process]::Start($info)
if ($OfflineFlow) {
    $flowOutput = $p.StandardOutput.ReadToEndAsync()
    $flowErrors = $p.StandardError.ReadToEndAsync()
}
try {
    for ($i=0;$i -lt 80;$i++) {
        $p.Refresh()
        if ($p.HasExited) {throw 'Unexpected exit'}
        if ($p.MainWindowHandle -ne [IntPtr]::Zero) {break}
        Start-Sleep -Milliseconds 150
    }
    $hwnd = $p.MainWindowHandle
    if ($p.MainWindowTitle -ne $title) {throw 'Unexpected main window'}
    $root = [Windows.Automation.AutomationElement]::FromHandle($hwnd)
    if ($root.Current.ProcessId -ne $p.Id) {throw 'Window PID mismatch'}
    [void](Element $ai)
    $count = if ($OfflineFlow) {'5'} elseif (!$RuntimeDir) {'1'} elseif (Test-Path -LiteralPath (Join-Path $RuntimeDir 'ffmpeg.exe')) {'3'} else {'2'}
    [void](Element (Label ('\u672c\u673a\u7ec4\u4ef6 '+$count+' / 5 \u53ef\u7528')))
    if ((Element $import).Current.IsEnabled -ne ($OfflineFlow -or [bool]$RuntimeDir)) {throw 'Incorrect import availability'}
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
    }
    if ($OfflineFlow) {TestOfflineReview}
    if ($SyntheticProject -or $OfflineFlow) {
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
    if ($OfflineFlow) {
        Write-Output $flowOutput.Result
        Write-Output $flowErrors.Result
    }
    $p.Dispose()
    Write-Output ('Exit '+$code+'; isolated test data '+$dir)
}
if ($code -ne 0) {throw 'Unexpected application exit code'}
