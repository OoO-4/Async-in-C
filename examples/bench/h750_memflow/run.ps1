<#
.SYNOPSIS
    Run the measured memory-flow demo (Async vs AsyncFast).
#>
[CmdletBinding()]
param(
    [switch] $Fast,
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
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
$elf = Join-Path $scriptDir 'memflow.elf'
if (-not $NoBuild) {
    Remove-Item -LiteralPath $elf -ErrorAction SilentlyContinue
    & (Join-Path $scriptDir 'build.ps1') -GccPath $GccPath -Fast:$Fast
    if (-not (Test-Path -LiteralPath $elf)) { Stop-Run 'build failed' }
}
$cub = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins'
$gs = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' | Select-Object -First 1).FullName + '\tools\bin\ST-LINK_gdbserver.exe'
$cpDir = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' | Select-Object -First 1).FullName + '\tools\bin'
$gdb = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' | Select-Object -First 1).FullName + '\tools\bin\arm-none-eabi-gdb.exe'
$outDir = Join-Path $scriptDir 'out'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$gdbScript = Join-Path $outDir 'run.gdb'
$base = 0x24040028
$snapLines = @()
for ($i = 0; $i -lt 13; $i++) {
    $b = $base + $i * 0x1c
    $fmt = 'S{0:D2} sp=%08x fp=%08x sb=%08x heap=%u peak=%u tcb=%08x phase=%u\n' -f $i
    $snapLines += ('printf "' + $fmt + '", *(unsigned int*)0x{0:x},*(unsigned int*)0x{1:x},*(unsigned int*)0x{2:x},*(unsigned int*)0x{3:x},*(unsigned int*)0x{4:x},*(unsigned int*)0x{5:x},*(unsigned int*)0x{6:x}' -f $b, ($b+4), ($b+8), ($b+12), ($b+16), ($b+20), ($b+24))
}
$snapPrint = $snapLines -join "`n"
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
printf "RES magic=%08x cfsr=%08x fast=%u local_ok=%u mismatch=%u baseline=%u current=%u sb_before=%08x sb_after=%08x\n", *(unsigned int*)0x24040000,*(unsigned int*)0x24040004,*(unsigned int*)0x24040008,*(unsigned int*)0x2404000c,*(unsigned int*)0x24040010,*(unsigned int*)0x24040014,*(unsigned int*)0x24040018,*(unsigned int*)0x2404001c,*(unsigned int*)0x24040020
$snapPrint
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
$m = [regex]::Match($text, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) fast=(\d+) local_ok=(\d+) mismatch=(\d+) baseline=(\d+) current=(\d+) sb_before=([0-9a-fA-F]+) sb_after=([0-9a-fA-F]+)')
if (-not $m.Success) { Write-Host $text; Stop-Run 'could not parse RES' 2 }
$magic = [Convert]::ToUInt32($m.Groups[1].Value, 16)
if ($magic -ne 0x4D454D46) { Write-Host $text; Stop-Run ('benchmark did not complete magic=0x' + $magic.ToString('X8')) }
$lines = @(
    ('memflow: ' + $(if ([int]$m.Groups[3].Value -ne 0) { 'AsyncFast' } else { 'Async' })),
    ('  local_ok/mismatch : ' + $m.Groups[4].Value + ' / ' + $m.Groups[5].Value),
    ('  baseline/current  : ' + $m.Groups[6].Value + ' / ' + $m.Groups[7].Value + ' B'),
    ('  stack_base before/after: 0x' + $m.Groups[8].Value + ' / 0x' + $m.Groups[9].Value),
    ('  CFSR              : 0x' + $m.Groups[2].Value)
)
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
Write-Host ''
$text -split "`r?`n" | Where-Object { $_ -match '^S\d\d ' } | ForEach-Object { Write-Host ('  ' + $_) }
$lines + ($text -split "`r?`n" | Where-Object { $_ -match '^S\d\d ' }) | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8
Write-Host ''
Write-Host '[memflow] PASS: measured snapshots captured'
exit 0
