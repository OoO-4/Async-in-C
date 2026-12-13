<#
.SYNOPSIS
    Backup flash, load/run the simple async Flash image, read result, restore original flash.
#>
[CmdletBinding()]
param(
    [int] $Port = 61234,
    [int] $TimeoutSeconds = 60,
    [switch] $NoBuild,
    [switch] $KeepFlash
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
$outDir = Join-Path $scriptDir 'out'
New-Item -ItemType Directory -Force -Path $outDir | Out-Null
if (-not $NoBuild) {
    & (Join-Path $scriptDir 'build.ps1')
    if ($LASTEXITCODE -ne 0) { Stop-Run 'build failed' }
}
$elf = Join-Path $scriptDir 'flash.elf'
$cub = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins'
$gs = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' | Select-Object -First 1).FullName + '\tools\bin\ST-LINK_gdbserver.exe'
$cpDir = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' | Select-Object -First 1).FullName + '\tools\bin'
$cp = Join-Path $cpDir 'STM32_Programmer_CLI.exe'
$gdb = (Get-ChildItem -LiteralPath $cub -Directory -Filter 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' | Select-Object -First 1).FullName + '\tools\bin\arm-none-eabi-gdb.exe'
$backup = Join-Path $outDir 'h750_flash_backup.bin'
$python = 'C:\msys64\ucrt64\bin\python.exe'
if (-not (Test-Path $python)) { $python = (Get-Command python.exe).Source }

function Start-GdbServer {
    Get-Process ST-LINK_gdbserver,arm-none-eabi-gdb -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    $log = Join-Path $outDir 'gdbserver.log'
    $err = Join-Path $outDir 'gdbserver.err'
    Remove-Item $log,$err -ErrorAction SilentlyContinue
    $server = Start-Process -FilePath $gs -ArgumentList "-p $Port -l 1 -d -z $($Port+1) -m 0 -k -cp `"$cpDir`"" -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err
    $deadline = (Get-Date).AddSeconds(40)
    while ((Get-Date) -lt $deadline) {
        if ($server.HasExited) { break }
        if ((Test-Path $log) -and ((Get-Content $log -Raw) -match 'Waiting for debugger connection')) { return $server }
        Start-Sleep -Milliseconds 250
    }
    if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
    Stop-Run 'gdbserver not ready' 2
}

# 1) Backup original flash (128 KiB) if no backup yet.
if (-not (Test-Path $backup)) {
    $server = Start-GdbServer
    $g = Join-Path $outDir 'backup.gdb'
    [System.IO.File]::WriteAllText($g, "set pagination off`nset confirm off`ntarget remote 127.0.0.1:$Port`ndump binary memory $($backup -replace '\\','/') 0x08000000 0x08020000`ndetach`nquit`n", [System.Text.Encoding]::ASCII)
    try { (Invoke-Native -Exe $gdb -Arguments @('-q','-batch','-x',($g -replace '\\','/'))) | Out-Null } finally { if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue } }
    if (-not (Test-Path $backup) -or (Get-Item $backup).Length -ne 131072) { Stop-Run 'flash backup failed' 2 }
}

# 2) Load/run flash image.
$server = Start-GdbServer
$g = Join-Path $outDir 'run.gdb'
[System.IO.File]::WriteAllText($g, @"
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
printf "FLASH_RES magic=%08x cfsr=%08x yields=%u waiter=%u notify=%u ticks=%u ldr=%08x\n", *(unsigned int*)0x24040000, *(unsigned int*)0x24040004, *(unsigned int*)0x24040008, *(unsigned int*)0x2404000c, *(unsigned int*)0x24040010, *(unsigned int*)0x24040014, *(unsigned int*)0x24040018
quit
end
break HardFault_Handler
commands
silent
printf "FAULT CFSR=%08x\n", *(unsigned int*)0xE000ED28
quit
end
continue
printf "TIMEOUT PC=%08x\n", `$pc
quit
"@, [System.Text.Encoding]::ASCII)
try {
    $r = Invoke-Native -Exe $gdb -Arguments @('-q','-batch',($elf -replace '\\','/'),'-x',($g -replace '\\','/'))
    $text = $r.Stdout + $r.Stderr
    Set-Content (Join-Path $outDir 'gdb.out') $text -Encoding UTF8
} finally {
    if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
}

# 3) Restore original flash unless -KeepFlash.
if (-not $KeepFlash) {
    $restore = Invoke-Native -Exe $cp -Arguments @('-c','port=SWD','mode=UR','-w',$backup,'0x08000000','-v')
    if ($restore.ExitCode -ne 0) { Write-Host $restore.Stdout; Write-Host $restore.Stderr; Stop-Run 'flash restore failed' 3 }
    Write-Host '[flash] original flash restored and verified'
}

$m = [regex]::Match($text, 'FLASH_RES magic=([0-9a-fA-F]+) cfsr=([0-9a-fA-F]+) yields=(\d+) waiter=(\d+) notify=(\d+) ticks=(\d+) ldr=([0-9a-fA-F]+)')
if (-not $m.Success) { Write-Host $text; Stop-Run 'could not parse FLASH_RES' 2 }
$magic = [Convert]::ToUInt32($m.Groups[1].Value, 16)
if ($magic -ne 0x464C4153) { Write-Host $text; Stop-Run ('flash test did not complete magic=0x' + $magic.ToString('X8')) }
$lines = @(
    'STM32H750 Flash simple async test',
    ('  magic/cfsr            : 0x' + $magic.ToString('X8') + ' / 0x' + $m.Groups[2].Value),
    ('  yields                : ' + $m.Groups[3].Value),
    ('  waiter done           : ' + $m.Groups[4].Value),
    ('  notify done           : ' + $m.Groups[5].Value),
    ('  ticks                 : ' + $m.Groups[6].Value),
    ('  original reset PC     : 0x' + $m.Groups[7].Value),
    ('  flash backup/restore  : ' + $backup)
)
Write-Host ''
$lines | ForEach-Object { Write-Host $_ }
$lines | Set-Content (Join-Path $outDir 'result.txt') -Encoding UTF8
Write-Host ''
Write-Host '[flash] PASS: async scheduler/waits run from internal flash'
exit 0
