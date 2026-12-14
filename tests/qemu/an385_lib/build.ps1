<#
.SYNOPSIS
    Builds the v2 library runtime test for QEMU MPS2-AN385 using arm-none-eabi-gcc.

.DESCRIPTION
    Sources: startup.c + lib_main.c + ../an385/semihosting.c + src/*.c +
    port/cortex-m/async_port_cm.c. Linked with link.ld (FLASH 0x0, SRAM 0x20000000).

    Default gcc path is the STM32CubeIDE 1.15.1 bundled toolchain; override with -GccPath.

.PARAMETER Clean
    Remove out/ and firmware.elf first.
#>
[CmdletBinding()]
param(
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [switch] $NoHeap,
    [switch] $Clean
)

$ErrorActionPreference = 'Stop'

function Stop-Build {
    param([string] $Message, [int] $Code = 1)
    Write-Host ''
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
$harnessDir = (Resolve-Path -LiteralPath (Join-Path $scriptDir '..\an385')).Path

if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) { Stop-Build ('arm-none-eabi-gcc not found: ' + $GccPath) 2 }

$outRoot = Join-Path $scriptDir $(if ($NoHeap) { 'out-noheap' } else { 'out' })
$objDir = Join-Path $outRoot 'obj'
$elfPath = Join-Path $scriptDir $(if ($NoHeap) { 'firmware_noheap.elf' } else { 'firmware.elf' })
$linkerScript = Join-Path $scriptDir 'link.ld'

if ($Clean -and (Test-Path -LiteralPath $outRoot)) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null

$sources = @(
    (Join-Path $scriptDir 'startup.c'),
    (Join-Path $scriptDir $(if ($NoHeap) { 'lib_main_noheap.c' } else { 'lib_main.c' })),
    (Join-Path $harnessDir 'semihosting.c')
)
$sources += @(Get-ChildItem -Path (Join-Path $repoRoot 'src') -Filter '*.c' -File | ForEach-Object { $_.FullName })
$sources += (Join-Path $repoRoot 'port\cortex-m\async_port_cm.c')

$compileFlags = @(
    '-mcpu=cortex-m3', '-mthumb', '-mfloat-abi=soft',
    '-Os', '-g', '-ffreestanding', '-fno-omit-frame-pointer', '-std=gnu11',
    '-Wall', '-Wextra',
    '-I', (Join-Path $repoRoot 'include'),
    '-I', (Join-Path $repoRoot 'src'),
    '-I', $harnessDir,
    '-I', (Join-Path $repoRoot 'tests\qemu\shim')
)
if ($NoHeap) { $compileFlags += '-DASYNC_ENABLE_HEAP=0' }

$objects = @()
foreach ($source in $sources) {
    $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
    $object = Join-Path $objDir ($name + '.o')
    Write-Host ('[build] cc   ' + $name + '.c')
    $result = Invoke-Native -Exe $GccPath -Arguments ($compileFlags + @('-c', $source, '-o', $object))
    if ($result.ExitCode -ne 0) {
        Stop-Build ('compiling {0} failed:`n{1}{2}' -f $source, $result.Stdout, $result.Stderr) 1
    }
    if (-not [string]::IsNullOrWhiteSpace($result.Stderr)) { Write-Host $result.Stderr.TrimEnd() }
    $objects += $object
}

$linkFlags = @('-mcpu=cortex-m3', '-mthumb', '-mfloat-abi=soft', '-nostdlib', '-g0')
$linkFlags += $objects
$linkFlags += @(
    '-Wl,-e,Reset_Handler',
    ('-Wl,-T,' + $linkerScript),
    '-Wl,--gc-sections',
    '-Wl,-z,max-page-size=4',
    '-o', $elfPath,
    '-lgcc'
)
Write-Host ('[build] link ' + $(if ($NoHeap) { 'firmware_noheap.elf' } else { 'firmware.elf' }))
$linkResult = Invoke-Native -Exe $GccPath -Arguments $linkFlags
if ($linkResult.ExitCode -ne 0) { Stop-Build ('linking failed:`n{0}{1}' -f $linkResult.Stdout, $linkResult.Stderr) 1 }
if (-not (Test-Path -LiteralPath $elfPath -PathType Leaf)) { Stop-Build 'firmware missing after link' 1 }
Write-Host ''
Write-Host ('[build] OK   ' + $elfPath)
Write-Host ('[build]      size = {0} bytes' -f (Get-Item -LiteralPath $elfPath).Length)
exit 0
