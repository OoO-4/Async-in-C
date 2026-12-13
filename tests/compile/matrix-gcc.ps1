#Requires -Version 5.1
<#
.SYNOPSIS
    Thumb compile matrix using arm-none-eabi-gcc (STM32CubeIDE toolchain).

.DESCRIPTION
    Compiles the v2 library sources for Cortex-M0 / M0+ / M3 / M4F / M7
    with -Os -fno-omit-frame-pointer -Wall -Wextra and reports OK/FAIL
    per (target, source) pair.

    Default gcc path is the one bundled with STM32CubeIDE 1.15.1; override
    with -GccPath when installed elsewhere.

.PARAMETER Sources
    Source files (paths relative to repo root, wildcards allowed).
    Default: src/*.c + port/cortex-m/*.c

.PARAMETER IncludeDirs
    Include directories relative to repo root. Default: include, src

.PARAMETER GccPath
    arm-none-eabi-gcc.exe path.

.PARAMETER NoClean
    Reuse the output directory (incremental compile).

.EXAMPLE
    powershell -File tests/compile/matrix-gcc.ps1
#>
[CmdletBinding()]
param(
    [string[]] $Sources = @('src\*.c', 'port\cortex-m\*.c'),
    [string[]] $IncludeDirs = @('include', 'src'),
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [switch] $NoClean
)

$ErrorActionPreference = 'Stop'

$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir)) { $scriptDir = (Get-Location).ProviderPath }
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..')).Path

if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) {
    Write-Host ('matrix-gcc: error: arm-none-eabi-gcc not found: ' + $GccPath)
    exit 2
}
$version = & $GccPath --version 2>&1 | Select-Object -First 1
Write-Host 'Thumb compile matrix (arm-none-eabi-gcc)'
Write-Host ('  gcc        : ' + $GccPath)
Write-Host ('  version    : ' + $version)
Write-Host '  flags      : -Os -fno-omit-frame-pointer -Wall -Wextra -std=gnu11'
Write-Host ''

$outRoot = Join-Path $scriptDir 'out-gcc'
$logRoot = Join-Path $outRoot 'logs'
if (-not $NoClean -and (Test-Path -LiteralPath $outRoot)) {
    Remove-Item -LiteralPath $outRoot -Recurse -Force
}
New-Item -ItemType Directory -Force -Path $outRoot, $logRoot | Out-Null

$targets = @(
    @{ Name = 'cortex-m0';     Cpu = 'cortex-m0';     Fpu = $null;           FloatAbi = 'soft' },
    @{ Name = 'cortex-m0plus'; Cpu = 'cortex-m0plus'; Fpu = $null;           FloatAbi = 'soft' },
    @{ Name = 'cortex-m3';     Cpu = 'cortex-m3';     Fpu = $null;           FloatAbi = 'soft' },
    @{ Name = 'cortex-m4';     Cpu = 'cortex-m4';     Fpu = 'fpv4-sp-d16';   FloatAbi = 'hard' },
    @{ Name = 'cortex-m7';     Cpu = 'cortex-m7';     Fpu = 'fpv5-d16';      FloatAbi = 'hard' }
)

# Resolve sources (repo-relative patterns -> absolute files)
$sourceFiles = @()
foreach ($pattern in $Sources) {
    $abs = Join-Path $repoRoot $pattern
    $matched = @(Get-ChildItem -Path $abs -File -ErrorAction SilentlyContinue)
    if ($matched.Count -eq 0) {
        Write-Host ('matrix-gcc: error: no source matched: ' + $pattern)
        exit 2
    }
    $sourceFiles += $matched
}

$includeArgs = @()
foreach ($dir in $IncludeDirs) {
    $path = Join-Path $repoRoot $dir
    if (Test-Path -LiteralPath $path -PathType Container) {
        $includeArgs += @('-I', $path)
    }
}

# Native command runner that keeps raw stdout/stderr separate (PS 5.1 safe).
function Invoke-Native {
    param([string] $Exe, [string[]] $Arguments)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $Exe
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true
    # PowerShell 5.1 / .NET Framework has no ProcessStartInfo.ArgumentList: build one quoted string.
    $quote = { param($a) if ($a -match '[\s"]') { '"' + ($a -replace '"', '\"') + '"' } else { $a } }
    $psi.Arguments = (($Arguments | ForEach-Object { & $quote $_ }) -join ' ')
    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    return [pscustomobject]@{ ExitCode = $proc.ExitCode; Stdout = $stdout; Stderr = $stderr }
}

$pass = 0
$fail = 0
$failedList = @()

foreach ($target in $targets) {
    $targetDir = Join-Path $outRoot $target.Name
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    $archArgs = @(('-mcpu=' + $target.Cpu), '-mthumb', ('-mfloat-abi=' + $target.FloatAbi))
    if ($target.Fpu) { $archArgs += ('-mfpu=' + $target.Fpu) }
    $common = @('-Os', '-fno-omit-frame-pointer', '-Wall', '-Wextra', '-std=gnu11', '-ffreestanding')
    Write-Host ('[' + $target.Name + '] ' + ($archArgs -join ' '))
    foreach ($source in $sourceFiles) {
        $obj = Join-Path $targetDir ($source.BaseName + '.o')
        $arguments = $archArgs + $common + $includeArgs + @('-c', $source.FullName, '-o', $obj)
        $result = Invoke-Native -Exe $GccPath -Arguments $arguments
        $logDir = Join-Path $logRoot $target.Name
        New-Item -ItemType Directory -Force -Path $logDir | Out-Null
        [System.IO.File]::WriteAllText((Join-Path $logDir ($source.BaseName + '.stdout.txt')), $result.Stdout)
        [System.IO.File]::WriteAllText((Join-Path $logDir ($source.BaseName + '.stderr.txt')), $result.Stderr)
        if ($result.ExitCode -ne 0) {
            ++$fail
            $failedList += ('{0}/{1}' -f $target.Name, $source.Name)
            Write-Host ('  FAIL ' + $target.Name.PadRight(13) + ' ' + $source.Name)
            ($result.Stderr -split "`r?`n") | Where-Object { $_ -match 'error:' } | Select-Object -First 6 | ForEach-Object { Write-Host ('       ' + $_.Trim()) }
        } else {
            ++$pass
            Write-Host ('  OK   ' + $target.Name.PadRight(13) + ' ' + $source.Name)
            $warn = @(($result.Stderr -split "`r?`n") | Where-Object { $_ -match 'warning:' })
            if ($warn.Count -gt 0) {
                Write-Host ('       ' + $warn.Count + ' warning(s), e.g.: ' + $warn[0].Trim())
            }
        }
    }
}

Write-Host ''
if ($fail -eq 0) {
    Write-Host ('RESULT: PASS - {0} of {1} combinations compiled ({2} targets x {3} sources)' -f $pass, ($pass + $fail), $targets.Count, $sourceFiles.Count)
    exit 0
}
Write-Host ('RESULT: FAIL - {0} failed: {1}' -f $fail, ($failedList -join ', '))
exit 1
