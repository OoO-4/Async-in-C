<#
.SYNOPSIS
    Build the FreeRTOS same-logic DWT benchmark for STM32H750 (RAM image, no flash writes).
#>
[CmdletBinding()]
param(
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [int] $TaskCount = 4,
[int] $TaskDepth = 1,
[int] $TaskSize = 64,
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
$frRoot = Join-Path $repoRoot 'third_party\FreeRTOS-Kernel'
$cmsisDevice = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Device\ST\STM32H7xx\Include'
$cmsisCore = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Include'
foreach ($p in @($frRoot, $cmsisDevice, $cmsisCore)) {
    if (-not (Test-Path -LiteralPath $p)) { Stop-Build ('missing path: ' + $p) 2 }
}
if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) { Stop-Build ('arm-none-eabi-gcc not found: ' + $GccPath) 2 }

$outRoot = Join-Path $scriptDir 'out'
$objDir = Join-Path $outRoot 'obj'
$elfPath = Join-Path $scriptDir 'rtos_ram.elf'
if ($Clean -and (Test-Path -LiteralPath $outRoot)) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null

$sources = @(
    (Join-Path $scriptDir 'startup.c'),
    (Join-Path $scriptDir 'main.c'),
    (Join-Path $frRoot 'tasks.c'),
    (Join-Path $frRoot 'list.c'),
    (Join-Path $frRoot 'queue.c'),
    (Join-Path $frRoot 'portable\GCC\ARM_CM7\r0p1\port.c'),
    (Join-Path $frRoot 'portable\MemMang\heap_4.c')
)

$flags = @(
    '-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=softfp', '-mfpu=fpv5-d16', '-DSTM32H750xx',
    ('-DTASK_COUNT=' + $TaskCount), ('-DTASK_DEPTH=' + $TaskDepth), ('-DTASK_SIZE=' + $TaskSize),
    '-Os', '-ffreestanding', '-fno-omit-frame-pointer', '-std=gnu11',
    '-Wall', '-Wextra', '-ffunction-sections', '-fdata-sections',
    '-I', $scriptDir,
    '-I', (Join-Path $frRoot 'include'),
    '-I', (Join-Path $frRoot 'portable\GCC\ARM_CM7\r0p1'),
    '-I', $cmsisDevice,
    '-I', $cmsisCore
)
$objects = @()
foreach ($source in $sources) {
    $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
    $object = Join-Path $objDir ($name + '.o')
    Write-Host ('[build] cc   ' + $name + '.c')
    $r = Invoke-Native -Exe $GccPath -Arguments ($flags + @('-c', $source, '-o', $object))
    if ($r.ExitCode -ne 0) { Stop-Build ("compiling $source failed:`n" + $r.Stdout + $r.Stderr) }
    if (-not [string]::IsNullOrWhiteSpace($r.Stderr)) { Write-Host $r.Stderr.TrimEnd() }
    $objects += $object
}

$linkFlags = @('-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=softfp', '-mfpu=fpv5-d16', '-nostdlib') + $objects + @(
    '-Wl,-e,Reset_Handler',
    ('-Wl,-T,' + (Join-Path $repoRoot 'examples\bench\h750\link_ram.ld')),
    '-Wl,--gc-sections', '-Wl,-z,max-page-size=4', '-o', $elfPath, '-lgcc'
)
Write-Host '[build] link rtos_ram.elf'
$lr = Invoke-Native -Exe $GccPath -Arguments $linkFlags
if ($lr.ExitCode -ne 0) { Stop-Build ('linking failed:`n' + $lr.Stdout + $lr.Stderr) }
Write-Host ''
Write-Host ('[build] OK   ' + $elfPath)
Write-Host ('[build]      size = {0} bytes' -f (Get-Item -LiteralPath $elfPath).Length)
exit 0
