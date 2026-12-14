<#
.SYNOPSIS
    Run the STM32H750 RAM allocation/watermark test.
#>
[CmdletBinding()]
param(
    [int] $TaskCount = 4,
    [int] $TaskDepth = 1,
    [int] $TaskSize = 64,
    [switch] $Fast,
    [switch] $Alternate,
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
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path
if (-not $NoBuild) {
    & (Join-Path $scriptDir 'build.ps1') -TaskCount $TaskCount -TaskDepth $TaskDepth -TaskSize $TaskSize -Fast:$Fast -Alternate:$Alternate
    if ($LASTEXITCODE -ne 0) { Stop-Run 'build failed' }
}
$elf = Join-Path $scriptDir 'ram.elf'
$cub = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins'
$gs = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' | Select-Object -First 1).FullName + '\tools\bin\ST-LINK_gdbserver.exe'
$cp = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' | Select-Object -First 1).FullName + '\tools\bin'
$gdb = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' | Select-Object -First 1).FullName + '\tools\bin\arm-none-eabi-gdb.exe'
$outDir = Join-Path $scriptDir 'out'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$gdbScript = Join-Path $outDir 'run.gdb'
$gdbText = @"
set pagination off
set confirm off
set remotetimeout $TimeoutSeconds
target remote 127.0.0.1:$Port
set `$orig_sp = *(unsigned int *)0x08000000
set `$orig_pc = *(unsigned int *)0x08000004
load
set `$sp = 0x24080000
set `$pc = (unsigned int)Reset_Handler | 1
break bench_done
commands
silent
printf "MAGIC=%08x\n", *(unsigned int*)0x24040000
x/16xw 0x24040000
printf "RES magic=%08x cfsr=%08x tcb=%u n=%u depth=%u size=%u ready=%u current=%u peak=%u allocs=%u maxalloc=%u stack=%u limit=%08x paint=%u ldr=%08x fast=%u\n", *(unsigned int*)0x24040000, *(unsigned int*)0x24040004, *(unsigned int*)0x24040008, *(unsigned int*)0x2404000c, *(unsigned int*)0x24040010, *(unsigned int*)0x24040014, *(unsigned int*)0x24040018, *(unsigned int*)0x2404001c, *(unsigned int*)0x24040020, *(unsigned int*)0x24040024, *(unsigned int*)0x24040028, *(unsigned int*)0x2404002c, *(unsigned int*)0x24040030, *(unsigned int*)0x24040034, *(unsigned int*)0x24040038, *(unsigned int*)0x2404003c
printf "ALT %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u\n", *(unsigned int*)0x24040040,*(unsigned int*)0x24040044,*(unsigned int*)0x24040048,*(unsigned int*)0x2404004c,*(unsigned int*)0x24040050,*(unsigned int*)0x24040054,*(unsigned int*)0x24040058,*(unsigned int*)0x2404005c,*(unsigned int*)0x24040060,*(unsigned int*)0x24040064,*(unsigned int*)0x24040068,*(unsigned int*)0x2404006c,*(unsigned int*)0x24040070,*(unsigned int*)0x24040074,*(unsigned int*)0x24040078,*(unsigned int*)0x2404007c
set `$sp = `$orig_sp
set `$pc = `$orig_pc
detach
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
$server = Start-Process -FilePath $gs -ArgumentList "-p $Port -l 1 -d -z $($Port+1) -m 0 -k -cp `"$cp`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $gsLog -RedirectStandardError $gsErr
$deadline = (Get-Date).AddSeconds(40)
$ready = $false
while ((Get-Date) -lt $deadline) {
    if ($server.HasExited) { break }
    if ((Test-Path $gsLog) -and ((Get-Content $gsLog -Raw) -match 'Waiting for debugger connection')) { $ready = $true; break }
    Start-Sleep -Milliseconds 250
}
if (-not $ready) { if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }; Stop-Run 'gdbserver not ready' 2 }
try {
    $g = Invoke-Native -Exe $gdb -Arguments @('-q','-batch',($elf -replace '\\','/'),'-x',($gdbScript -replace '\\','/'))
    $text = $g.Stdout + $g.Stderr
    Set-Content (Join-Path $outDir 'gdb.out') $text -Encoding UTF8
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
$fault = [regex]::Match($text, 'FAULT CFSR=([0-9a-fA-F]+)')
if ($fault.Success) { Write-Host $text; Stop-Run ('target fault CFSR=0x' + $fault.Groups[1].Value) }
$am = [regex]::Match($text, 'ALT ((?:[0-9]+ ){15}[0-9]+)')
$av = @()
if ($am.Success) { $av = $am.Groups[1].Value.Trim() -split '\s+' | ForEach-Object { [Convert]::ToUInt32($_) } }
$m = [regex]::Match($text, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) tcb=(\d+) n=(\d+) depth=(\d+) size=(\d+) ready=(\d+) current=(\d+) peak=(\d+) allocs=(\d+) maxalloc=(\d+) stack=(\d+) limit=([0-9a-fA-F]+) paint=(\d+) ldr=([0-9a-fA-F]+) fast=(\d+)')
if (-not $m.Success) { Write-Host $text; Stop-Run 'could not parse RES' 2 }
function V([int]$i) { [Convert]::ToUInt32($m.Groups[$i].Value) }
$magic=[Convert]::ToUInt32($m.Groups[1].Value,16)
if ($magic -ne 0x52414D31) { Write-Host $text; Stop-Run ('benchmark did not complete magic=0x' + $magic.ToString('X8')) }
$lines = @(
    'STM32H750 RAM allocation / watermark test',
    ('  task count/depth/size : ' + (V 4) + ' / ' + (V 5) + ' / ' + (V 6) + '   mode: ' + $(if ((V 16) -ne 0) { 'AsyncFast' } else { 'Async' })),
    ('  TCB size              : ' + (V 3) + ' bytes'),
    ('  ready workers         : ' + (V 7)),
    ('  heap current/peak     : ' + (V 8) + ' / ' + (V 9) + ' bytes'),
    ('  heap allocations      : ' + (V 10) + '   max single alloc: ' + (V 11) + ' bytes'),
    ('  shared stack used     : ' + (V 12) + ' bytes (painted ' + (V 14) + ' bytes, limit 0x' + ([Convert]::ToUInt32($m.Groups[13].Value,16).ToString('X8')) + ')'),
    ('  CFSR                  : 0x' + $m.Groups[2].Value)
)
Write-Host ''
if ($av.Count -eq 16 -and $av[0] -ne 0) {
    $lines += @('', '  Async/AsyncFast 同时挂起 + 交替退出:',
        ('    基线/结束后 current: ' + $av[1] + ' / ' + $av[2] + ' B'),
        ('    peak / 理论          : ' + $av[3] + ' / ' + $av[4] + ' B'),
        ('    stack r1/r2/used     : ' + $av[6] + ' / ' + $av[7] + ' / ' + $av[5] + ' B'),
        ('    stack_base 前/后     : 0x' + ([Convert]::ToUInt32($av[8])).ToString('X8') + ' / 0x' + ([Convert]::ToUInt32($av[9])).ToString('X8')),
        ('    非 FIFO fast 先运行次数: ' + $av[12] + '   fast runs: ' + $av[15]),
        ('    mismatch             : ' + $av[11]))
}
$lines | ForEach-Object { Write-Host $_ }
$lines | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8
Write-Host ''
Write-Host '[ram] PASS: allocator and stack watermark captured'
exit 0
