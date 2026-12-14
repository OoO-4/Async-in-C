<#
.SYNOPSIS
    Build and run the v2 library runtime test under QEMU (MPS2-AN385).
#>
[CmdletBinding()]
param(
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [int] $TimeoutSeconds = 30,
    [switch] $NoHeap,
    [switch] $Clean
)

$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir)) { $scriptDir = (Get-Location).ProviderPath }
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path

$envFile = Join-Path $repoRoot '.tools\env.ps1'
if (Test-Path -LiteralPath $envFile -PathType Leaf) { . $envFile }
$qemu = Join-Path $repoRoot '.tools\xpack-qemu-arm-9.2.4-1\bin\qemu-system-arm.exe'
if (-not (Test-Path -LiteralPath $qemu -PathType Leaf)) { throw ('qemu-system-arm not found: ' + $qemu) }

& (Join-Path $scriptDir 'build.ps1') -GccPath $GccPath -NoHeap:$NoHeap -Clean:$Clean
if ($LASTEXITCODE -ne 0) { throw 'build failed' }

$elf = Join-Path $scriptDir $(if ($NoHeap) { 'firmware_noheap.elf' } else { 'firmware.elf' })
$argv = @('-M', 'mps2-an385', '-nographic', '-monitor', 'none', '-semihosting', '-kernel', $elf)
Write-Host ('[run] ' + $qemu + ' ' + ($argv -join ' '))

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $qemu
$psi.UseShellExecute = $false
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true
$psi.CreateNoWindow = $true
$quote = { param($a) if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }
$psi.Arguments = (($argv | ForEach-Object { & $quote $_ }) -join ' ')
$proc = [System.Diagnostics.Process]::Start($psi)
$stdout = $proc.StandardOutput.ReadToEndAsync()
$stderr = $proc.StandardError.ReadToEndAsync()
if (-not $proc.WaitForExit($TimeoutSeconds * 1000)) {
    try { $proc.Kill() } catch { }
    throw ('QEMU timeout after ' + $TimeoutSeconds + 's')
}
$proc.WaitForExit()
$exitCode = $proc.ExitCode
$output = [string]$stdout.Result + [string]$stderr.Result

Write-Host ('[run] QEMU exit code: ' + $exitCode)
Write-Host '[run] output:'
($output -split "`r?`n") | Where-Object { $_ -ne '' } | ForEach-Object { Write-Host ('  ' + $_) }

if ($exitCode -ne 0) { throw ('QEMU exited with ' + $exitCode) }
if ($NoHeap) {
    if ($output -notmatch 'NOHEAP-PASS') { throw 'expected NOHEAP-PASS in output' }
    Write-Host '[run] PASS: no-heap simulation test succeeded'
} else {
    if ($output -notmatch 'V2-SIM-PASS') { throw 'expected V2-SIM-PASS in output' }
    Write-Host '[run] PASS: v2 simulation test succeeded'
}
exit 0
