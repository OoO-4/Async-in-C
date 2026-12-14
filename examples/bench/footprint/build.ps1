<#
.SYNOPSIS
    Build minimal same-workload footprint images for Async and FreeRTOS.
#>
[CmdletBinding()]
param(
    [ValidateSet('async','rtos','all')]
    [string] $Target = 'all',
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe'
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
$frRoot = Join-Path $repoRoot 'third_party\FreeRTOS-Kernel'
$cmsisDevice = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Device\ST\STM32H7xx\Include'
$cmsisCore = Join-Path $repoRoot 'examples\STM32H750VBTX\Drivers\CMSIS\Include'
$sizeExe = Join-Path (Split-Path $GccPath) 'arm-none-eabi-size.exe'

function Build-One {
    param([string] $Kind)
    $outRoot = Join-Path $scriptDir ('out-' + $Kind)
    $objDir = Join-Path $outRoot 'obj'
    $elfPath = Join-Path $scriptDir ('footprint_' + $Kind + '.elf')
    New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null
    if ($Kind -eq 'async') {
        $sources = @(
            (Join-Path $scriptDir 'startup_async.c'),
            (Join-Path $scriptDir 'main_async.c')
        )
        $sources += @(Get-ChildItem -Path (Join-Path $repoRoot 'src') -Filter '*.c' -File | ForEach-Object { $_.FullName })
        $sources += (Join-Path $repoRoot 'port\cortex-m\async_port_cm.c')
        $flags = @('-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=soft', '-DSTM32H750xx')
        $incs = @('-I', (Join-Path $repoRoot 'include'), '-I', (Join-Path $repoRoot 'src'))
    } else {
        $sources = @(
            (Join-Path $scriptDir 'startup_rtos.c'),
            (Join-Path $scriptDir 'main_rtos.c'),
            (Join-Path $frRoot 'tasks.c'),
            (Join-Path $frRoot 'list.c'),
            (Join-Path $frRoot 'queue.c'),
            (Join-Path $frRoot 'portable\GCC\ARM_CM7\r0p1\port.c'),
            (Join-Path $frRoot 'portable\MemMang\heap_4.c')
        )
        $flags = @('-mcpu=cortex-m7', '-mthumb', '-mfloat-abi=softfp', '-mfpu=fpv5-d16', '-DSTM32H750xx')
        $incs = @('-I', $scriptDir, '-I', (Join-Path $frRoot 'include'), '-I', (Join-Path $frRoot 'portable\GCC\ARM_CM7\r0p1'))
    }
    $flags += @('-Os', '-g', '-ffreestanding', '-fno-omit-frame-pointer', '-std=gnu11', '-Wall', '-Wextra', '-ffunction-sections', '-fdata-sections')
    $flags += $incs
    $flags += @('-I', $cmsisDevice, '-I', $cmsisCore)
    $objects = @()
    foreach ($source in $sources) {
        $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
        $object = Join-Path $objDir ($name + '.o')
        $result = Invoke-Native -Exe $GccPath -Arguments ($flags + @('-c', $source, '-o', $object))
        if ($result.ExitCode -ne 0) { Stop-Build ('compiling {0} failed:`n{1}{2}' -f $source, $result.Stdout, $result.Stderr) 1 }
        $objects += $object
    }
    $linkFlags = @('-mcpu=cortex-m7', '-mthumb') + $objects + @(
        '-Wl,-e,Reset_Handler', ('-Wl,-T,' + (Join-Path $scriptDir 'link_ram.ld')),
        '-Wl,--gc-sections', '-Wl,-z,max-page-size=4', '-o', $elfPath, '-lgcc', '-nostdlib'
    )
    $link = Invoke-Native -Exe $GccPath -Arguments $linkFlags
    if ($link.ExitCode -ne 0) { Stop-Build ('linking failed:`n{0}{1}' -f $link.Stdout, $link.Stderr) 1 }
    Write-Host ('[build] ' + $Kind + ': ' + $elfPath)
    & $sizeExe $elfPath
}

if ($Target -eq 'all' -or $Target -eq 'async') { Build-One 'async' }
if ($Target -eq 'all' -or $Target -eq 'rtos') { Build-One 'rtos' }
