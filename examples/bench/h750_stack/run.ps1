<#
.SYNOPSIS
    Run the H750 shared-stack benchmark with AXI (cacheable) or DTCM stack.
#>
[CmdletBinding()]
param(
    [ValidateSet('axi','dtcm')]
    [string] $Stack = 'axi',
    [int] $Port = 61234,
    [int] $TimeoutSeconds = 120,
    [switch] $StaticTcm,
    [switch] $CodeItcm,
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
    $quote = { param($a) if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }
    $psi.Arguments = (($Arguments | ForEach-Object { & $quote $_ }) -join ' ')
    $p = [System.Diagnostics.Process]::Start($psi)
    $o = $p.StandardOutput.ReadToEndAsync()
    $e = $p.StandardError.ReadToEndAsync()
    $p.WaitForExit()
    return [pscustomobject]@{ ExitCode = $p.ExitCode; Stdout = $o.Result; Stderr = $e.Result }
}

$scriptDir = $PSScriptRoot
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path
if (-not $NoBuild) {
    & (Join-Path $scriptDir 'build.ps1') -StaticTcm:$StaticTcm -CodeItcm:$CodeItcm
    if ($LASTEXITCODE -ne 0) { Stop-Run 'build failed' }
}
$elf = Join-Path $scriptDir 'stack_bench.elf'
if (-not (Test-Path -LiteralPath $elf)) { Stop-Run ('missing ELF: ' + $elf) }

$cub = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins'
$gs = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' | Select-Object -First 1).FullName + '\tools\bin\ST-LINK_gdbserver.exe'
$cp = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' | Select-Object -First 1).FullName + '\tools\bin'
$gdb = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' | Select-Object -First 1).FullName + '\tools\bin\arm-none-eabi-gdb.exe'
foreach ($p in @($gs, $gdb)) { if (-not (Test-Path -LiteralPath $p)) { Stop-Run ('missing tool: ' + $p) } }

if ($StaticTcm -and $Stack -ne 'dtcm') { Stop-Run '-StaticTcm requires -Stack dtcm' 2 }
$stackTop = if ($Stack -eq 'dtcm') { '0x20020000' } else { '0x24080000' }
$outDir = Join-Path $scriptDir $(if ($CodeItcm -and $StaticTcm) { 'out-itcm-dtcm-static' } elseif ($CodeItcm) { 'out-itcm-' + $Stack } elseif ($StaticTcm) { 'out-dtcm-static' } else { 'out-' + $Stack })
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
set `$sp = $stackTop
set `$pc = (unsigned int)Reset_Handler | 1
printf "STACK_TOP=%08x\n", `$sp
break bench_done
commands
silent
printf "MAGIC=%08x\n", *(unsigned int*)0x24040000
x/20xw 0x24040000
printf "RES magic=%08x cfsr=%08x cpu=%u isr_min=%u isr_max=%u stack=%08x cc0=%08x cc1=%08x fast0=%u fast1=%u frame0=%u frame1=%u tramp0=%u tramp1=%u hits0=%u hits1=%u status0=%u status1=%u ticks=%u orig_pc=%08x maint0=%u maint1=%u\n", *(unsigned int*)0x24040000, *(unsigned int*)0x24040004, *(unsigned int*)0x24040008, *(unsigned int*)0x2404000c, *(unsigned int*)0x24040010, *(unsigned int*)0x24040014, *(unsigned int*)0x24040018, *(unsigned int*)0x2404001c, *(unsigned int*)0x24040020, *(unsigned int*)0x24040024, *(unsigned int*)0x24040028, *(unsigned int*)0x2404002c, *(unsigned int*)0x24040030, *(unsigned int*)0x24040034, *(unsigned int*)0x24040038, *(unsigned int*)0x2404003c, *(unsigned int*)0x24040040, *(unsigned int*)0x24040044, *(unsigned int*)0x24040048, *(unsigned int*)0x2404004c, *(unsigned int*)0x24040050, *(unsigned int*)0x24040054
set `$sp = `$orig_sp
set `$pc = `$orig_pc
detach
quit
end
break HardFault_Handler
commands
silent
printf "FAULT CFSR=%08x magic=%08x\n", *(unsigned int*)0xE000ED28, *(unsigned int*)0x24040000
info registers
x/8xw $msp
bt
x/20xw 0x24040000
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
Remove-Item -LiteralPath $gsLog,$gsErr -ErrorAction SilentlyContinue
$server = Start-Process -FilePath $gs -ArgumentList "-p $Port -l 1 -d -z $($Port+1) -m 0 -k -cp `"$cp`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $gsLog -RedirectStandardError $gsErr
$deadline = (Get-Date).AddSeconds(40)
$ready = $false
while ((Get-Date) -lt $deadline) {
    if ($server.HasExited) { break }
    if ((Test-Path -LiteralPath $gsLog) -and ((Get-Content -LiteralPath $gsLog -Raw) -match 'Waiting for debugger connection')) { $ready = $true; break }
    Start-Sleep -Milliseconds 250
}
if (-not $ready) {
    if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
    Stop-Run ('gdbserver not ready: ' + (Get-Content -LiteralPath $gsErr -Raw -ErrorAction SilentlyContinue)) 2
}
$gdbOut = Join-Path $outDir 'gdb.out'
$gdbErr = Join-Path $outDir 'gdb.err'
Remove-Item -LiteralPath $gdbOut,$gdbErr -ErrorAction SilentlyContinue
try {
    $g = Invoke-Native -Exe $gdb -Arguments @('-q','-batch',($elf -replace '\\','/'),'-x',($gdbScript -replace '\\','/'))
    $text = $g.Stdout + $g.Stderr
    Set-Content -LiteralPath $gdbOut -Value $text -Encoding UTF8
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}
$fault = [regex]::Match($text, 'FAULT CFSR=([0-9a-fA-F]+)')
if ($fault.Success) { Write-Host $text; Stop-Run ('target fault: CFSR=0x' + $fault.Groups[1].Value) }
$m = [regex]::Match($text, 'RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) cpu=(\d+) isr_min=(\d+) isr_max=(\d+) stack=([0-9a-fA-F]+) cc0=([0-9a-fA-F]+) cc1=([0-9a-fA-F]+) fast0=(\d+) fast1=(\d+) frame0=(\d+) frame1=(\d+) tramp0=(\d+) tramp1=(\d+) hits0=(\d+) hits1=(\d+) status0=(\d+) status1=(\d+) ticks=(\d+) orig_pc=([0-9a-fA-F]+) maint0=(\d+) maint1=(\d+)')
if (-not $m.Success) { Write-Host $text; Stop-Run 'could not parse RES line' 2 }
function Val([int]$i) { return [Convert]::ToUInt32($m.Groups[$i].Value) }
function HexV([int]$i) { return [Convert]::ToUInt32($m.Groups[$i].Value,16) }
$magic = HexV 1
if ($magic -ne 0x44575442) { Write-Host $text; Stop-Run ('benchmark did not complete magic=0x' + $magic.ToString('X8')) 2 }
$cpu = Val 3
function Us([uint32]$c, [uint32]$khz) { if ($khz -eq 0) { 0 } else { [math]::Round($c * 1000.0 / $khz, 1) } }
$lines = @(
    ('H750 shared-stack benchmark: ' + $Stack.ToUpper() + ' stack top=0x' + (HexV 6).ToString('X8')),
    ('  CPU cycles/tick      : ' + $cpu),
    ('  TIM2 ISR min/max     : ' + (Val 4) + ' / ' + (Val 5)),
    ('  cache CCR [off/on]   : 0x' + (HexV 7).ToString('X8') + ' / 0x' + (HexV 8).ToString('X8')),
    ('  fast/async Yield     : ' + (Val 9) + ' / ' + (Val 10) + ' cycles'),
    ('  async frame entry+exit: ' + (Val 11) + ' / ' + (Val 12) + ' cycles'),
    ('  nested trampoline    : ' + (Val 13) + ' / ' + (Val 14) + ' cycles'),
    ('  trampoline hits      : ' + (Val 15) + ' / ' + (Val 16) + '   status: ' + (Val 17) + ' / ' + (Val 18)),
    ('  trampoline maintain  : ' + (Val 21) + ' / ' + (Val 22) + ' cycles'),
    ('  ticks                : ' + (Val 19))
)
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
$lines | Set-Content -LiteralPath (Join-Path $outDir 'result.txt') -Encoding UTF8
Write-Host ''
Write-Host ('[stack] PASS: ' + $Stack + ' stack benchmark completed')
exit 0
