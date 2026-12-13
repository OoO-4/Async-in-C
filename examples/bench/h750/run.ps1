<#
.SYNOPSIS
    Build and run the STM32H750 DWT benchmark over ST-LINK/GDB (RAM load, flash untouched).

.DESCRIPTION
    - Builds bench.elf (AXI SRAM image).
    - Starts ST-LINK_gdbserver (connect under reset), loads the image via GDB,
      runs ~3 s, reads the fixed result block at 0x24040000, restores the original
      flash reset vector and detaches (flash firmware runs again; flash never written).
    - Parses and prints measured DWT values; exits non-zero if the benchmark did
      not complete or reported a rollback.

.PARAMETER Port
    GDB server port (default 61234).

.PARAMETER TimeoutSeconds
    Overall GDB run timeout (default 120).
#>
[CmdletBinding()]
param(
    [int] $Port = 61234,
    [int] $TimeoutSeconds = 120,
[switch] $Clock480
)
$ErrorActionPreference = 'Stop'

function Stop-Run {
    param([string] $Message, [int] $Code = 1)
    Write-Host ''
    Write-Host ('run.ps1: error: ' + $Message)
    exit $Code
}
function Find-PluginTool {
    param([string] $PluginPattern, [string] $ExeRelative)
    $plugins = Join-Path $env:CUBEIDE_ROOT 'STM32CubeIDE\plugins'
    if (-not (Test-Path $plugins)) { Stop-Run ('CubeIDE plugins not found: ' + $plugins) 2 }
    $dir = Get-ChildItem $plugins -Directory -Filter $PluginPattern | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $dir) { Stop-Run ('plugin not found: ' + $PluginPattern) 2 }
    $exe = Join-Path $dir.FullName $ExeRelative
    if (-not (Test-Path $exe)) { Stop-Run ('tool not found: ' + $exe) 2 }
    return $exe
}

$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir)) { $scriptDir = (Get-Location).ProviderPath }
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path
if (-not $env:CUBEIDE_ROOT) { $env:CUBEIDE_ROOT = 'C:\Program Files\ST\STM32CubeIDE_1.15.1' }
$envFile = Join-Path $repoRoot '.tools\env.ps1'
if (Test-Path -LiteralPath $envFile -PathType Leaf) { . $envFile }

$gdbserver = Find-PluginTool 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' 'tools\bin\ST-LINK_gdbserver.exe'
$gdb = Find-PluginTool 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' 'tools\bin\arm-none-eabi-gdb.exe'
$programmerCli = Find-PluginTool 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' 'tools\bin\STM32_Programmer_CLI.exe'
$programmerBin = Split-Path $programmerCli -Parent

Write-Host ('[bench] ' + $scriptDir)
& (Join-Path $scriptDir 'build.ps1') -Clean:$false -Clock480:$Clock480
if ($LASTEXITCODE -ne 0) { Stop-Run 'build failed' 1 }

$elf = Join-Path $scriptDir 'bench.elf'
$gdbScript = Join-Path $scriptDir 'bench.gdb'
$outDir = Join-Path $scriptDir 'out'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$serverLog = Join-Path $outDir 'gdbserver.log'
$serverErr = Join-Path $outDir 'gdbserver.err'
$gdbOut = Join-Path $outDir 'gdb.out'
$gdbErr = Join-Path $outDir 'gdb.err'
Remove-Item $serverLog, $serverErr, $gdbOut, $gdbErr -ErrorAction SilentlyContinue

Get-Process ST-LINK_gdbserver, arm-none-eabi-gdb -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$serverArgs = "-p $Port -l 1 -d -z $($Port + 1) -m 0 -k -cp `"$programmerBin`""
$server = Start-Process -FilePath $gdbserver -ArgumentList $serverArgs -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $serverLog -RedirectStandardError $serverErr
try {
    $deadline = (Get-Date).AddSeconds(60)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        if ($server.HasExited) { Stop-Run ('GDB server exited: ' + ((Get-Content $serverLog, $serverErr -ErrorAction SilentlyContinue) -join "`n")) 1 }
        if ((Test-Path $serverLog) -and ((Get-Content $serverLog -Raw) -match 'Waiting for debugger connection')) { $ready = $true; break }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) { Stop-Run 'GDB server not ready (timeout)' 1 }
    Write-Host ('[bench] gdbserver ready on 127.0.0.1:' + $Port)

    $gdbProc = Start-Process -FilePath $gdb `
        -ArgumentList @('-q', '-batch', $elf, '-x', $gdbScript) `
        -PassThru -RedirectStandardOutput $gdbOut -RedirectStandardError $gdbErr
    if (-not $gdbProc.WaitForExit($TimeoutSeconds * 1000)) {
        try { $gdbProc.Kill() } catch { }
        Stop-Run ('GDB timeout after ' + $TimeoutSeconds + 's') 1
    }
    $gdbText = ((Get-Content $gdbOut -Raw -ErrorAction SilentlyContinue) + "`n" + (Get-Content $gdbErr -Raw -ErrorAction SilentlyContinue))
    Write-Host '[bench] GDB output:'
    ($gdbText -split "`r?`n") | Where-Object { $_ -match '^(ORIG|BENCH_PC|MAGIC|RES|0x2404)' } | ForEach-Object { Write-Host ('  ' + $_) }
}
finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}

$match = [regex]::Match($gdbText, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) cpu=(\d+) isr_min=(\d+) isr_max=(\d+) now_min0=(\d+) now_min1=(\d+) now_avg0=(\d+) now_avg1=(\d+) yield0=(\d+) yield1=(\d+) notify0=(\d+) notify1=(\d+) timeout0=(\d+) timeout1=(\d+) combo0=(\d+) combo1=(\d+) cc0=([0-9a-fA-F]+) cc1=([0-9a-fA-F]+) ticks=(\d+) reads=(\d+) rollbacks=(\d+) max_back=(\d+) retries=(\d+) fallbacks=(\d+) orig_pc=([0-9a-fA-F]+)')
if (-not $match.Success) { Stop-Run 'could not parse RES line from GDB output' 1 }

function Num([int]$i) { return [Convert]::ToUInt32($match.Groups[$i].Value) }
function HexVal([int]$i) { return $match.Groups[$i].Value }
$r = @{
    magic = [Convert]::ToUInt32($match.Groups[1].Value, 16)
    cfsr = HexVal 2
    cpu_khz = Num 3
    isr_min = Num 4
    isr_max = Num 5
    now_min0 = Num 6
    now_min1 = Num 7
    now_avg0 = Num 8
    now_avg1 = Num 9
    yield0 = Num 10
    yield1 = Num 11
    notify0 = Num 12
    notify1 = Num 13
    timeout0 = Num 14
    timeout1 = Num 15
    combo0 = Num 16
    combo1 = Num 17
    cc0 = HexVal 18
    cc1 = HexVal 19
    ticks = Num 20
    reads = Num 21
    rollbacks = Num 22
    max_back = Num 23
    retries = Num 24
    fallbacks = Num 25
    orig_pc = HexVal 26
}
$yn = [regex]::Match($gdbText, 'YN ' + (('([0-9]+) ' * 18).TrimEnd()))
$ynv = @()
if ($yn.Success) {
    for ($i = 1; $i -le 18; $i++) { $ynv += [Convert]::ToUInt32($yn.Groups[$i].Value) }
}
$tm = [regex]::Match($gdbText, 'TIMER ' + (('([0-9]+) ' * 8).TrimEnd()))
$tmv = @()
if ($tm.Success) { for ($i = 1; $i -le 8; $i++) { $tmv += [Convert]::ToUInt32($tm.Groups[$i].Value) } }
$jt = [regex]::Match($gdbText, 'JIT ' + (('([0-9]+) ' * 4).TrimEnd()))
$jtv = @()
if ($jt.Success) { for ($i = 1; $i -le 4; $i++) { $jtv += [Convert]::ToUInt32($jt.Groups[$i].Value) } }
$cc0 = [Convert]::ToUInt32($r.cc0, 16)
$cc1 = [Convert]::ToUInt32($r.cc1, 16)
$dc0 = if (($cc0 -band 0x10000) -ne 0) { 'on' } else { 'off' }
$ic0 = if (($cc0 -band 0x20000) -ne 0) { 'on' } else { 'off' }
$dc1 = if (($cc1 -band 0x10000) -ne 0) { 'on' } else { 'off' }
$ic1 = if (($cc1 -band 0x20000) -ne 0) { 'on' } else { 'off' }
function Us([uint32]$cycles, [uint32]$khz) { if ($khz -eq 0) { return 0 } return [math]::Round($cycles * 1000.0 / $khz, 1) }

$lines = @(
    ('DWT benchmark on STM32H750 (Cortex-M7, HSI 64MHz, RAM load; flash untouched)'),
    ('  gdbserver            : ' + $gdbserver),
    ('  gcc                  : ' + ((& (Join-Path (Split-Path $gdb -Parent) 'arm-none-eabi-gcc.exe') --version) | Select-Object -First 1)),
    ('  original reset PC    : 0x' + $r.orig_pc + '  (restored before detach)'),
    ('  result magic         : 0x' + $r.magic.ToString('X8') + '  (0x44575442 = DWTB)'),
    ('  CFSR                 : 0x' + $r.cfsr),
    ('  cycles per 1ms tick  : ' + $r.cpu_khz + '  (DWT CYCCNT; == CPU MHz if TIM2 clock == CPU clock)'),
    ('  TIM2 ISR             : min ' + $r.isr_min + ' / max ' + $r.isr_max + ' cycles'),
    '',
    ('  项目                          | Cache off            | Cache on'),
    ('  ------------------------------+----------------------+----------------------'),
    ('  I-Cache / D-Cache             | ' + $ic0.PadRight(5) + ' / ' + $dc0.PadRight(12) + ' | ' + $ic1.PadRight(5) + ' / ' + $dc1),
    ('  Async_Now() min/avg           | ' + (($r.now_min0.ToString() + ' / ' + $r.now_avg0.ToString()).PadRight(20)) + ' | ' + (($r.now_min1.ToString() + ' / ' + $r.now_avg1.ToString()).PadRight(20))),
    ('  任务切换（每 Yield）          | ' + (($r.yield0.ToString() + ' (' + (Us $r.yield0 $r.cpu_khz) + 'us)').PadRight(20)) + ' | ' + (($r.yield1.ToString() + ' (' + (Us $r.yield1 $r.cpu_khz) + 'us)').PadRight(20))),
    ('  条件等待（Notify 唤醒）       | ' + (($r.notify0.ToString() + ' (' + (Us $r.notify0 $r.cpu_khz) + 'us)').PadRight(20)) + ' | ' + (($r.notify1.ToString() + ' (' + (Us $r.notify1 $r.cpu_khz) + 'us)').PadRight(20))),
    ('  延时等待（2ms）               | ' + (($r.timeout0.ToString() + ' (' + (Us $r.timeout0 $r.cpu_khz) + 'us)').PadRight(20)) + ' | ' + (($r.timeout1.ToString() + ' (' + (Us $r.timeout1 $r.cpu_khz) + 'us)').PadRight(20))),
    ('  组合等待（1ms 通知/10ms 超时）| ' + (($r.combo0.ToString() + ' (' + (Us $r.combo0 $r.cpu_khz) + 'us)').PadRight(20)) + ' | ' + (($r.combo1.ToString() + ' (' + (Us $r.combo1 $r.cpu_khz) + 'us)').PadRight(20))),
    '',
    ('  monotonic reads      : ' + $r.reads + '  rollbacks=' + $r.rollbacks + '  max_back_lsb=' + $r.max_back),
    ('  timestamp retries    : ' + $r.retries + '   fallbacks=' + $r.fallbacks),
    ('  ticks                : ' + $r.ticks),
    '',
    ('  N-task Yield cycles (n=2..10, off/on):')
)
if ($ynv.Count -eq 18) {
    for ($n = 2; $n -le 10; $n++) {
        $lines += ('    n=' + $n + ' : ' + $ynv[2*($n-2)] + ' / ' + $ynv[2*($n-2)+1])
    }
}
if ($tmv.Count -eq 8) {
    $lines += @('', '  软件定时器（32 节点乱序增删，Cache 关/开）:',
        ('    插入/节点     : ' + $tmv[0] + ' / ' + $tmv[4]),
        ('    删除/节点     : ' + $tmv[1] + ' / ' + $tmv[5]),
        ('    到期/节点     : ' + $tmv[2] + ' / ' + $tmv[6]),
        ('    NextDeadline  : ' + $tmv[3] + ' / ' + $tmv[7]))
}
if ($jtv.Count -eq 4) {
    $lines += @('', '  2ms 延时抖动（8 次 min/max）:',
        ('    Cache 关 : ' + $jtv[0] + ' / ' + $jtv[2] + ' cycles'),
        ('    Cache 开 : ' + $jtv[1] + ' / ' + $jtv[3] + ' cycles'))
}
$lines += @('','')
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
$lines | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8

if ($r.magic -ne 0x44575442) { Stop-Run ('benchmark did not complete (magic=0x' + $r.magic.ToString('X8') + ')') 1 }
if ($r.rollbacks -ne 0) { Stop-Run ('timestamp rollbacks detected: ' + $r.rollbacks) 1 }
Write-Host ''
Write-Host '[bench] PASS: hardware DWT benchmark completed (switch/wait/cache measured)'
exit 0
