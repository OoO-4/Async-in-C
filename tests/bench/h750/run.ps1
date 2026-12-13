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
    [int] $TimeoutSeconds = 120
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
& (Join-Path $scriptDir 'build.ps1') -Clean:$false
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

$match = [regex]::Match($gdbText, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) cpu_khz=(\d+) now_min=(\d+) now_avg=(\d+) isr_min=(\d+) isr_max=(\d+) reads=(\d+) rollbacks=(\d+) max_back=(\d+) retries=(\d+) fallbacks=(\d+) ticks=(\d+) orig_pc=([0-9a-fA-F]+)')
if (-not $match.Success) { Stop-Run 'could not parse RES line from GDB output' 1 }

$r = @{
    magic = [Convert]::ToUInt32($match.Groups[1].Value, 16)
    cfsr = $match.Groups[2].Value
    cpu_khz = [Convert]::ToUInt32($match.Groups[3].Value)
    now_min = [Convert]::ToUInt32($match.Groups[4].Value)
    now_avg = [Convert]::ToUInt32($match.Groups[5].Value)
    isr_min = [Convert]::ToUInt32($match.Groups[6].Value)
    isr_max = [Convert]::ToUInt32($match.Groups[7].Value)
    reads = [Convert]::ToUInt32($match.Groups[8].Value)
    rollbacks = [Convert]::ToUInt32($match.Groups[9].Value)
    max_back = [Convert]::ToUInt32($match.Groups[10].Value)
    retries = [Convert]::ToUInt32($match.Groups[11].Value)
    fallbacks = [Convert]::ToUInt32($match.Groups[12].Value)
    ticks = [Convert]::ToUInt32($match.Groups[13].Value)
    orig_pc = $match.Groups[14].Value
}

$lines = @(
    ('DWT benchmark on STM32H750 (Cortex-M7, HSI 64MHz, RAM load; flash untouched)'),
    ('  gdbserver            : ' + $gdbserver),
    ('  gcc                  : ' + ((& (Join-Path (Split-Path $gdb -Parent) 'arm-none-eabi-gcc.exe') --version) | Select-Object -First 1)),
    ('  original reset PC    : 0x' + $r.orig_pc + '  (restored before detach)'),
    ('  result magic         : 0x' + $r.magic.ToString('X8') + '  (0x44575442 = DWTB)'),
    ('  CFSR                 : 0x' + $r.cfsr),
    ('  cycles per 1ms tick  : ' + $r.cpu_khz + '  (DWT CYCCNT; == CPU MHz if TIM2 clock == CPU clock)'),
    ('  Async_Now()          : min ' + $r.now_min + ' / avg ' + $r.now_avg + ' cycles'),
    ('  TIM2 ISR             : min ' + $r.isr_min + ' / max ' + $r.isr_max + ' cycles'),
    ('  monotonic reads      : ' + $r.reads + '  rollbacks=' + $r.rollbacks + '  max_back_lsb=' + $r.max_back),
    ('  seqlock retries      : ' + $r.retries + '   fallbacks=' + $r.fallbacks),
    ('  ticks                : ' + $r.ticks)
)
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
$lines | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8

if ($r.magic -ne 0x44575442) { Stop-Run ('benchmark did not complete (magic=0x' + $r.magic.ToString('X8') + ')') 1 }
if ($r.rollbacks -ne 0) { Stop-Run ('timestamp rollbacks detected: ' + $r.rollbacks) 1 }
if ($r.fallbacks -ne 0) { Stop-Run ('timestamp fallbacks detected: ' + $r.fallbacks) 1 }
Write-Host ''
Write-Host '[bench] PASS: hardware DWT benchmark completed, timestamp monotonic'
exit 0
