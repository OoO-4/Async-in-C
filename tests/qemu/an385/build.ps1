<#
.SYNOPSIS
    Builds the minimal Cortex-M3 bare-metal firmware for QEMU MPS2-AN385.

.DESCRIPTION
    Compiles tests/qemu/an385/{startup.c,semihosting.c,main.c} with the
    bundled Zig clang for arm-freestanding-eabi / Cortex-M3 / Thumb and links
    them with lld (zig cc) using link.ld:

        FLASH (ZBT SSRAM1) : 0x00000000, 4 MiB   vector table + code
        SRAM               : 0x20000000, 4 MiB   .data / .bss / stack

    Output: tests/qemu/an385/firmware.elf

    Toolchain notes (verified on this machine):
      * arm-none-eabi-gcc is not installed; the bundled Zig clang is used.
      * The C sources are compiled in stage 1 with -mcpu=cortex_m3 -mthumb but
        linked in stage 2 without those flags.  Reason: the compiler_rt
        bundled with Zig 0.14.0-dev.2456 contains ARM-state inline asm for
        __clzsi2 ("movne r0, r2").  When zig cc is asked to link a Thumb2
        target it re-builds compiler_rt for Thumb and its integrated assembler
        fails with "predicated instructions must be in IT block".  Linking
        against the triple's default (ARM-state) CPU lets compiler_rt
        assemble; its unused objects are then discarded by --gc-sections.
        zig cc does not forward zig's -fno-compiler-rt switch.
      * Zig caches are redirected to tests/qemu/an385/out/zig-cache-* so
        nothing is written to the user profile.

    Exit codes:
        0  firmware.elf built
        1  compile or link failure
        2  configuration / toolchain error (missing source, zig, ...)

.PARAMETER Clean
    Remove out/ and firmware.elf first (cold build).

.EXAMPLE
    .\build.ps1

.EXAMPLE
    .\build.ps1 -Clean
#>
[CmdletBinding()]
param(
    [switch] $Clean
)

$ErrorActionPreference = 'Stop'

function Stop-Build
{
    param(
        [Parameter(Mandatory = $true)][string] $Message,
        [int] $Code = 1
    )

    Write-Host ''
    Write-Host ('build.ps1: error: ' + $Message)
    exit $Code
}

# Runs a native command, captures merged stdout/stderr and returns its exit
# code, without letting native stderr abort the script under 'Stop' mode.
function Invoke-Native
{
    param(
        [Parameter(Mandatory = $true)][string] $Exe,
        [Parameter(Mandatory = $true)][object[]] $Arguments
    )

    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try
    {
        $output = & $Exe @Arguments 2>&1 | Out-String
        $exitCode = $LASTEXITCODE
    }
    finally
    {
        $ErrorActionPreference = $previous
    }

    return [pscustomobject]@{
        ExitCode = $exitCode
        Output   = $output
    }
}

# ---------------------------------------------------------------------------
# Locations
# ---------------------------------------------------------------------------

$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir))
{
    $scriptDir = (Get-Location).ProviderPath
}
$scriptDir = (Resolve-Path -LiteralPath $scriptDir).Path
$repoRoot = (Resolve-Path -LiteralPath (Join-Path -Path $scriptDir -ChildPath '..\..\..')).Path

$outRoot = Join-Path -Path $scriptDir -ChildPath 'out'
$objDir = Join-Path -Path $outRoot -ChildPath 'obj'
$elfPath = Join-Path -Path $scriptDir -ChildPath 'firmware.elf'
$linkerScript = Join-Path -Path $scriptDir -ChildPath 'link.ld'

$sourceNames = @('startup.c', 'semihosting.c', 'main.c')
$sources = @()
foreach ($name in $sourceNames)
{
    $path = Join-Path -Path $scriptDir -ChildPath $name
    if (-not (Test-Path -LiteralPath $path -PathType Leaf))
    {
        Stop-Build ('missing source file: ' + $path) 2
    }
    $sources += $path
}

if (-not (Test-Path -LiteralPath $linkerScript -PathType Leaf))
{
    Stop-Build ('missing linker script: ' + $linkerScript) 2
}

# ---------------------------------------------------------------------------
# Toolchain environment
# ---------------------------------------------------------------------------

# Adds the bundled zig / qemu / cmake / ninja to PATH when present.
$envFile = Join-Path -Path $repoRoot -ChildPath '.tools\env.ps1'
if (Test-Path -LiteralPath $envFile -PathType Leaf)
{
    . $envFile
}

$zigExe = Join-Path -Path $repoRoot -ChildPath '.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe'
if (-not (Test-Path -LiteralPath $zigExe -PathType Leaf))
{
    $zigCommand = Get-Command -Name 'zig' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $zigCommand)
    {
        if ((-not [string]::IsNullOrEmpty($zigCommand.Path)) -and (Test-Path -LiteralPath $zigCommand.Path -PathType Leaf))
        {
            $zigExe = $zigCommand.Path
        }
        elseif ((-not [string]::IsNullOrEmpty($zigCommand.Source)) -and (Test-Path -LiteralPath $zigCommand.Source -PathType Leaf))
        {
            $zigExe = $zigCommand.Source
        }
        elseif (Test-Path -LiteralPath $zigCommand.Definition -PathType Leaf)
        {
            $zigExe = $zigCommand.Definition
        }
    }
}

if ([string]::IsNullOrEmpty($zigExe) -or (-not (Test-Path -LiteralPath $zigExe -PathType Leaf)))
{
    Stop-Build ('zig.exe not found: expected ''{0}'' or ''zig'' on PATH' -f (Join-Path -Path $repoRoot -ChildPath '.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe')) 2
}

$versionResult = Invoke-Native -Exe $zigExe -Arguments @('version')
if ($versionResult.ExitCode -ne 0)
{
    Stop-Build ('zig.exe version failed (exit code {0}):`n{1}' -f $versionResult.ExitCode, $versionResult.Output) 2
}
$zigVersion = ([string]$versionResult.Output).Trim()
Write-Host ('[build] zig ' + $zigVersion)

# ---------------------------------------------------------------------------
# Output directories and Zig caches
# ---------------------------------------------------------------------------

if ($Clean)
{
    if (Test-Path -LiteralPath $outRoot)
    {
        Remove-Item -LiteralPath $outRoot -Recurse -Force
    }
    if (Test-Path -LiteralPath $elfPath)
    {
        Remove-Item -LiteralPath $elfPath -Force
    }
}

$cacheGlobal = Join-Path -Path $outRoot -ChildPath 'zig-cache-global'
$cacheLocal = Join-Path -Path $outRoot -ChildPath 'zig-cache-local'
foreach ($dir in @($outRoot, $objDir, $cacheGlobal, $cacheLocal))
{
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

$env:NO_COLOR = '1'
$env:ZIG_GLOBAL_CACHE_DIR = $cacheGlobal
$env:ZIG_LOCAL_CACHE_DIR = $cacheLocal

# ---------------------------------------------------------------------------
# Stage 1: compile each C file for Cortex-M3 / Thumb
# ---------------------------------------------------------------------------

$compileFlags = @(
    'cc',
    '-target', 'arm-freestanding-eabi',
    '-mcpu=cortex_m3',
    '-mthumb',
    '-Os',
    '-nostdlib',
    '-g0',
    '-ffreestanding',
    '-Wall',
    '-Wextra'
)

$objects = @()
foreach ($source in $sources)
{
    $object = Join-Path -Path $objDir -ChildPath (([System.IO.Path]::GetFileNameWithoutExtension($source)) + '.o')
    Write-Host ('[build] cc   ' + [System.IO.Path]::GetFileName($source))

    $arguments = $compileFlags + @('-c', $source, '-o', $object)
    $result = Invoke-Native -Exe $zigExe -Arguments $arguments
    if ($result.ExitCode -ne 0)
    {
        Stop-Build ('compiling {0} failed (exit code {1}):`n{2}' -f $source, $result.ExitCode, $result.Output) 1
    }
    if (-not [string]::IsNullOrWhiteSpace($result.Output))
    {
        Write-Host $result.Output.TrimEnd()
    }
    $objects += $object
}

# ---------------------------------------------------------------------------
# Stage 2: link firmware.elf
# ---------------------------------------------------------------------------
# -e Reset_Handler          -> ELF e_entry = Reset_Handler (Thumb bit set)
# --gc-sections             -> drop unused compiler_rt objects
# --strip-debug             -> drop compiler_rt DWARF sections
# -z,max-page-size=4        -> no 64 KiB file padding from lld defaults
# No -mcpu/-mthumb here, see the header comment about compiler_rt.

$linkFlags = @(
    'cc',
    '-target', 'arm-freestanding-eabi',
    '-nostdlib',
    '-g0'
)
$linkFlags += $objects
$linkFlags += @(
    '-Wl,-e,Reset_Handler',
    ('-Wl,-T,' + $linkerScript),
    '-Wl,--gc-sections',
    '-Wl,--strip-debug',
    '-Wl,-z,max-page-size=4',
    '-o', $elfPath
)

Write-Host '[build] link firmware.elf'
$linkResult = Invoke-Native -Exe $zigExe -Arguments $linkFlags
if ($linkResult.ExitCode -ne 0)
{
    Stop-Build ('linking firmware.elf failed (exit code {0}):`n{1}' -f $linkResult.ExitCode, $linkResult.Output) 1
}
if (-not [string]::IsNullOrWhiteSpace($linkResult.Output))
{
    Write-Host $linkResult.Output.TrimEnd()
}

# ---------------------------------------------------------------------------
# Sanity-check the produced ELF
# ---------------------------------------------------------------------------

if (-not (Test-Path -LiteralPath $elfPath -PathType Leaf))
{
    Stop-Build ('link step reported success but firmware.elf is missing: ' + $elfPath) 1
}

$elfBytes = [System.IO.File]::ReadAllBytes($elfPath)
if ($elfBytes.Length -lt 52)
{
    Stop-Build ('firmware.elf is too small to be a valid ELF file (' + $elfBytes.Length + ' bytes)') 1
}

$elfMagic = [System.BitConverter]::ToUInt32($elfBytes, 0)
$elfType = [System.BitConverter]::ToUInt16($elfBytes, 16)
$elfMachine = [System.BitConverter]::ToUInt16($elfBytes, 18)
$elfEntry = [System.BitConverter]::ToUInt32($elfBytes, 24)

if ($elfMagic -ne 0x464C457F)
{
    Stop-Build 'firmware.elf does not start with the ELF magic number' 1
}
if (($elfType -ne 2) -or ($elfMachine -ne 40))
{
    Stop-Build ('firmware.elf is not an ELF executable for ARM (e_type={0}, e_machine={1})' -f $elfType, $elfMachine) 1
}
if ($elfEntry -eq 0)
{
    Stop-Build 'firmware.elf has no entry point (e_entry == 0)' 1
}

$elfSize = (Get-Item -LiteralPath $elfPath).Length
Write-Host ''
Write-Host ('[build] OK   ' + $elfPath)
Write-Host ('[build]      size = {0} bytes, e_entry = 0x{1:X8}' -f $elfSize, $elfEntry)
exit 0
