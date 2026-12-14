<#
.SYNOPSIS
    Builds the STM32H750 DWT benchmark as a RAM-only ELF (loaded via GDB, flash untouched).

.DESCRIPTION
    Compiles startup.c + main.c + v2 library sources + Cortex-M port for
    Cortex-M7 (soft float, no HAL/CMSIS-HAL dependency) and links with
    link_ram.ld (AXI SRAM 0x24000000, stack top 0x24080000, results at 0x24040000).

    Default gcc path is the STM32CubeIDE 1.15.1 bundled toolchain.
#>
[CmdletBinding()]
param(
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [int] $TaskCount = 4,
    [int] $TaskDepth = 1,
    [int] $TaskSize = 64,
    [switch] $Fast,
    [switch] $Alternate,
    [switch] $Clean
)
$ErrorActionPreference = 'Stop'

function Stop-Build {
    param([string] $Message, [int] $Code = 1)
    Write-Host ('build.ps1: error: ' + $Message)
    exit $Code
}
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
    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEndAsync()
    $stderr = $proc.StandardError.ReadToEndAsync()
    $proc.WaitForExit()
    return [pscustomobject]@{ ExitCode = $proc.ExitCode; Stdout = $stdout.Result; Stderr = $stderr.Result }
}

$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir)) { $scriptDir = (Get-Location).ProviderPath }
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\..\..')).Path

if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) { Stop-Build ('arm-none-eabi-gcc not found: ' + $GccPath) 2 }

$cmsisDevice = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Device\ST\STM32H7xx\Include'
$cmsisCore = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Include'
if (-not (Test-Path -LiteralPath (Join-Path $cmsisDevice 'stm32h750xx.h'))) { Stop-Build 'CMSIS device header not found' 2 }

$outRoot = Join-Path $scriptDir 'out'
$objDir = Join-Path $outRoot 'obj'
$elfPath = Join-Path $scriptDir 'ram.elf'
if ($Clean -and (Test-Path -LiteralPath $outRoot)) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null

$sources = @(
    (Join-Path $scriptDir 'startup.c'),
    (Join-Path $scriptDir 'main.c')
)
$sources += @(Get-ChildItem -Path (Join-Path $repoRoot 'src') -Filter '*.c' -File | ForEach-Object { $_.FullName })
$sources += (Join-Path $repoRoot 'port\cortex-m\async_port_cm.c')

$compileFlags = @(
    '-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=soft', '-DSTM32H750xx',
    ('-DTASK_COUNT=' + $TaskCount), ('-DTASK_DEPTH=' + $TaskDepth), ('-DTASK_SIZE=' + $TaskSize), ('-DFAST_MODE=' + [int][bool]$Fast), ('-DALT_MODE=' + [int][bool]$Alternate),
    '-Os', '-g', '-ffreestanding', '-fno-omit-frame-pointer', '-std=gnu11',
    '-Wall', '-Wextra', '-ffunction-sections', '-fdata-sections',
    '-I', (Join-Path $repoRoot 'include'),
    '-I', (Join-Path $repoRoot 'src'),
    '-I', $cmsisDevice,
    '-I', $cmsisCore
)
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

$linkFlags = @('-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=soft', '-nostdlib', '-g0')
$linkFlags += $objects
$linkFlags += @(
    '-Wl,-e,Reset_Handler',
    ('-Wl,-T,' + (Join-Path $scriptDir 'link_ram.ld')),
    '-Wl,--gc-sections',
    '-Wl,-z,max-page-size=4',
    '-o', $elfPath,
    '-lgcc'
)
Write-Host '[build] link ram.elf'
$linkResult = Invoke-Native -Exe $GccPath -Arguments $linkFlags
if ($linkResult.ExitCode -ne 0) { Stop-Build ('linking failed:`n{0}{1}' -f $linkResult.Stdout, $linkResult.Stderr) 1 }
Write-Host ''
Write-Host ('[build] OK   ' + $elfPath)
Write-Host ('[build]      size = {0} bytes' -f (Get-Item -LiteralPath $elfPath).Length)
exit 0
