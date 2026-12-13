<#
.SYNOPSIS
    Build (Zig/clang) and run the v2.2 QEMU runtime test.
#>
[CmdletBinding()]
param(
    [int] $TimeoutSeconds = 60,
    [switch] $Clean
)
$ErrorActionPreference = 'Stop'
$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir)) { $scriptDir = (Get-Location).ProviderPath }
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path

$envFile = Join-Path $repoRoot '.tools\env.ps1'
if (Test-Path -LiteralPath $envFile -PathType Leaf) { . $envFile }
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $repoRoot '.tools\zig-cache-global'
$env:ZIG_LOCAL_CACHE_DIR = Join-Path $repoRoot '.tools\zig-cache-local'
$qemu = Join-Path $repoRoot '.tools\xpack-qemu-arm-9.2.4-1\bin\qemu-system-arm.exe'
if (-not (Test-Path -LiteralPath $qemu -PathType Leaf)) { throw ('qemu-system-arm not found: ' + $qemu) }

& (Join-Path $scriptDir 'build-zig.ps1') -Clean:$Clean
if ($LASTEXITCODE -ne 0) { throw 'build-zig failed' }

$elf = Join-Path $scriptDir 'out-zig\firmware.elf'
$argv = @('-M', 'mps2-an385', '-nographic', '-monitor', 'none', '-semihosting', '-kernel', $elf)
Write-Host ('[run-zig] ' + $qemu + ' ' + ($argv -join ' '))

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
Write-Host ('[run-zig] QEMU exit code: ' + $exitCode)
($output -split "`r?`n") | Where-Object { $_ -ne '' } | Select-Object -Last 6 | ForEach-Object { Write-Host ('  ' + $_) }
if ($exitCode -ne 0) { throw ('QEMU exited with ' + $exitCode) }
if ($output -notmatch 'V2-SIM-PASS') { throw 'expected V2-SIM-PASS in output' }
Write-Host '[run-zig] PASS: clang/Zig-built runtime test succeeded'
exit 0
