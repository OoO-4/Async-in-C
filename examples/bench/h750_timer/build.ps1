<#
.SYNOPSIS
    Build the isolated old/new timer-queue microbenchmark for STM32H750.
#>
[CmdletBinding()]
param(
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [switch] $OldTimer,
    [switch] $CacheOn,
    [int] $Nodes = 32,
    [int] $Reps = 8,
    [switch] $Clean
)
$ErrorActionPreference = 'Stop'
function Stop-Build { param([string] $Message, [int] $Code = 1) Write-Host ('build.ps1: error: ' + $Message); exit $Code }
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
    [pscustomobject]@{ ExitCode = $p.ExitCode; Stdout = $o.Result; Stderr = $e.Result }
}
$scriptDir = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path
if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) { Stop-Build ('arm-none-eabi-gcc not found: ' + $GccPath) 2 }
$cmsisDevice = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Device\ST\STM32H7xx\Include'
$cmsisCore = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Include'
$outRoot = Join-Path $scriptDir 'out'
$objDir = Join-Path $outRoot 'obj'
$elfPath = Join-Path $scriptDir 'timer_bench.elf'
if ($Clean -and (Test-Path -LiteralPath $outRoot)) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null

$sources = @((Join-Path $scriptDir 'startup.c'), (Join-Path $scriptDir 'main.c'))
if ($OldTimer) {
    $sources += (Join-Path $scriptDir 'old\async_timer.c')
} else {
    $sources += (Join-Path $repoRoot 'src\async_timer.c')
}
$compileFlags = @(
    '-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=soft', '-DSTM32H750xx',
    ('-DCACHE_ON=' + [int][bool]$CacheOn), ('-DTIMER_NODES=' + $Nodes), ('-DTIMER_REPS=' + $Reps),
    '-Os', '-g', '-ffreestanding', '-fno-omit-frame-pointer', '-std=gnu11',
    '-Wall', '-Wextra', '-ffunction-sections', '-fdata-sections',
    '-I', (Join-Path $repoRoot 'include'),
    '-I', (Join-Path $repoRoot 'src'),
    '-I', $cmsisDevice,
    '-I', $cmsisCore
)
if ($OldTimer) { $compileFlags = @('-I', (Join-Path $scriptDir 'old')) + $compileFlags }
$objects = @()
foreach ($source in $sources) {
    $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
    $object = Join-Path $objDir ($name + '.o')
    Write-Host ('[build] cc   ' + $name + '.c')
    $result = Invoke-Native -Exe $GccPath -Arguments ($compileFlags + @('-c', $source, '-o', $object))
    if ($result.ExitCode -ne 0) { Stop-Build ('compiling {0} failed:`n{1}{2}' -f $source, $result.Stdout, $result.Stderr) 1 }
    if (-not [string]::IsNullOrWhiteSpace($result.Stderr)) { Write-Host $result.Stderr.TrimEnd() }
    $objects += $object
}
$linkFlags = @('-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=soft', '-nostdlib', '-g0') + $objects + @(
    '-Wl,-e,Reset_Handler',
    ('-Wl,-T,' + (Join-Path $scriptDir 'link_ram.ld')),
    '-Wl,--gc-sections',
    '-Wl,-z,max-page-size=4',
    '-o', $elfPath,
    '-lgcc'
)
Write-Host '[build] link timer_bench.elf'
$linkResult = Invoke-Native -Exe $GccPath -Arguments $linkFlags
if ($linkResult.ExitCode -ne 0) { Stop-Build ('linking failed:`n{0}{1}' -f $linkResult.Stdout, $linkResult.Stderr) 1 }
Write-Host ''
Write-Host ('[build] OK   ' + $elfPath)
Write-Host ('[build]      size = {0} bytes' -f (Get-Item -LiteralPath $elfPath).Length)
