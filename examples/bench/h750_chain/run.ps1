<#
.SYNOPSIS
    Run the same-workload chain A/B test (Async vs AsyncFast frame placement).
#>
[CmdletBinding()]
param(
    [int] $TaskCount = 4,
    [int] $TaskDepth = 1,
    [int] $TaskSize = 64,
    [switch] $Fast,
    [int] $Port = 61234,
    [int] $TimeoutSeconds = 90,
    [switch] $NoBuild
)
$ErrorActionPreference = 'Stop'
function Stop-Run { param([string] $Message, [int] $Code = 1) Write-Host ('run.ps1: error: ' + $Message); exit $Code }
function Invoke-Native {
    param([string] $Exe, [string[]] $Arguments)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    $q = { param($a) if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }
    $psi.Arguments = (($Arguments | ForEach-Object { & $q $_ }) -join ' ')
    $p = [System.Diagnostics.Process]::Start($psi)
    $o = $p.StandardOutput.ReadToEndAsync()
    $e = $p.StandardError.ReadToEndAsync()
    $p.WaitForExit()
    [pscustomobject]@{ ExitCode = $p.ExitCode; Stdout = $o.Result; Stderr = $e.Result }
}
$scriptDir = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$elf = Join-Path $scriptDir 'chain.elf'
if (-not $NoBuild) {
    Remove-Item -LiteralPath $elf -ErrorAction SilentlyContinue
    & (Join-Path $scriptDir 'build.ps1') -TaskCount $TaskCount -TaskDepth $TaskDepth -TaskSize $TaskSize -Fast:$Fast
    if (-not (Test-Path -LiteralPath $elf)) { Stop-Run 'build failed' }
}
$cub = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins'
$gs = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' | Select-Object -First 1).FullName + '\tools\bin\ST-LINK_gdbserver.exe'
$cpDir = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' | Select-Object -First 1).FullName + '\tools\bin'
$gdb = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' | Select-Object -First 1).FullName + '\tools\bin\arm-none-eabi-gdb.exe'
$outDir = Join-Path $scriptDir 'out'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$gdbScript = Join-Path $outDir 'run.gdb'
$gdbText = @"
set pagination off
set confirm off
set remotetimeout $TimeoutSeconds
target remote 127.0.0.1:$Port
load
set `$sp = 0x24080000
set `$pc = (unsigned int)Reset_Handler | 1
break bench_done
commands
silent
printf "RES magic=%08x cfsr=%08x tcb=%u n=%u depth=%u size=%u fast=%u started=%u current=%u peak=%u allocs=%u maxalloc=%u stack=%u limit=%08x expected=%u sb_before=%08x sb_after=%08x mismatch=%u local_ok=%u\n", *(unsigned int*)0x24040000,*(unsigned int*)0x24040004,*(unsigned int*)0x24040008,*(unsigned int*)0x2404000c,*(unsigned int*)0x24040010,*(unsigned int*)0x24040014,*(unsigned int*)0x24040018,*(unsigned int*)0x2404001c,*(unsigned int*)0x24040020,*(unsigned int*)0x24040024,*(unsigned int*)0x24040028,*(unsigned int*)0x2404002c,*(unsigned int*)0x24040030,*(unsigned int*)0x24040034,*(unsigned int*)0x24040040,*(unsigned int*)0x24040044,*(unsigned int*)0x24040048,*(unsigned int*)0x2404004c,*(unsigned int*)0x24040050
quit
end
break HardFault_Handler
commands
silent
printf "FAULT CFSR=%08x magic=%08x\n", *(unsigned int*)0xE000ED28, *(unsigned int*)0x24040000
quit
end
continue
printf "TIMEOUT magic=%08x\n", *(unsigned int*)0x24040000
quit
"@
[System.IO.File]::WriteAllText($gdbScript, $gdbText, [System.Text.Encoding]::ASCII)
Get-Process ST-LINK_gdbserver,arm-none-eabi-gdb -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
$gsLog = Join-Path $outDir 'gdbserver.log'
$gsErr = Join-Path $outDir 'gdbserver.err'
Remove-Item $gsLog,$gsErr -ErrorAction SilentlyContinue
$server = Start-Process -FilePath $gs -ArgumentList "-p $Port -l 1 -d -z $($Port+1) -m 0 -k -cp `"$cpDir`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $gsLog -RedirectStandardError $gsErr
$deadline = (Get-Date).AddSeconds(40)
$ready = $false
while ((Get-Date) -lt $deadline) {
    if ($server.HasExited) { break }
    if ((Test-Path $gsLog) -and ((Get-Content $gsLog -Raw) -match 'Waiting for debugger connection')) { $ready = $true; break }
    Start-Sleep -Milliseconds 250
}
if (-not $ready) { if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }; Stop-Run 'gdbserver not ready' 2 }
try {
    $g = Invoke-Native -Exe $gdb -Arguments @('-q','-batch',($elf -replace '\\','/'),'-x',($gdbScript -replace '\\','/'))
    $text = $g.Stdout + $g.Stderr
    Set-Content (Join-Path $outDir 'gdb.out') $text -Encoding UTF8
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
$fault = [regex]::Match($text, 'FAULT CFSR=([0-9a-fA-F]+)')
if ($fault.Success) { Write-Host $text; Stop-Run ('target fault CFSR=0x' + $fault.Groups[1].Value) }
$m = [regex]::Match($text, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) tcb=(\d+) n=(\d+) depth=(\d+) size=(\d+) fast=(\d+) started=(\d+) current=(\d+) peak=(\d+) allocs=(\d+) maxalloc=(\d+) stack=(\d+) limit=([0-9a-fA-F]+) expected=(\d+) sb_before=([0-9a-fA-F]+) sb_after=([0-9a-fA-F]+) mismatch=(\d+) local_ok=(\d+)')
if (-not $m.Success) { Write-Host $text; Stop-Run 'could not parse RES' 2 }
$magic = [Convert]::ToUInt32($m.Groups[1].Value, 16)
if ($magic -ne 0x43484149) { Write-Host $text; Stop-Run ('benchmark did not complete magic=0x' + $magic.ToString('X8')) }
$lines = @(
    ('chain A/B: ' + $(if ([int]$m.Groups[7].Value -ne 0) { 'AsyncFast' } else { 'Async' }) + '  N=' + $m.Groups[4].Value + ' depth=' + $m.Groups[5].Value + ' size=' + $m.Groups[6].Value),
    ('  started/local_ok     : ' + $m.Groups[8].Value + ' / ' + $m.Groups[19].Value),
    ('  heap current/peak    : ' + $m.Groups[9].Value + ' / ' + $m.Groups[10].Value + ' B   expected peak: ' + $m.Groups[15].Value + ' B'),
    ('  heap allocs/maxalloc : ' + $m.Groups[11].Value + ' / ' + $m.Groups[12].Value + ' B'),
    ('  shared stack used    : ' + $m.Groups[13].Value + ' B   (painted 16384 B)'),
    ('  stack_base before/after: 0x' + $m.Groups[16].Value + ' / 0x' + $m.Groups[17].Value),
    ('  mismatch             : ' + $m.Groups[18].Value),
    ('  CFSR                 : 0x' + $m.Groups[2].Value)
)
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
$resLine = 'CHAIN_RES fast=' + $m.Groups[7].Value + ' n=' + $m.Groups[4].Value + ' depth=' + $m.Groups[5].Value + ' size=' + $m.Groups[6].Value + ' current=' + $m.Groups[9].Value + ' peak=' + $m.Groups[10].Value + ' expected=' + $m.Groups[15].Value + ' stack=' + $m.Groups[13].Value + ' mismatch=' + $m.Groups[18].Value
Write-Host $resLine
$lines + $resLine | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8
Write-Host ''
Write-Host '[chain] PASS: chain A/B captured'
exit 0
