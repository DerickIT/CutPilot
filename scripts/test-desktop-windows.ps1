# Run against a local developer build with no bundled ffprobe next to the EXE.
# The optional runtime directory must contain the trusted developer ffprobe.exe.
# This test never opens a native picker, selects media or starts analysis.
param(
    [Parameter(Mandatory=$true)][string]$Executable,
    [string]$RuntimeDir,
    [string]$ScreenshotDir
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
    throw ('Missing control: '+$label)
}
function InvokeControl($label) {
    $item = Element $label
    $item.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
    Write-Output ('Invoked '+$label)
}
# Escapes keep labels readable by Windows PowerShell 5.1 without a UTF-8 BOM.
function Label($s) {return [regex]::Unescape($s)}
$import = Label '\u5bfc\u5165\u53e3\u64ad\u89c6\u9891'
$ai = Label 'AI \u6a21\u578b\u914d\u7f6e'
$runtime = Label '\u8fd0\u884c\u73af\u5883'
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
