#Requires -Version 5.1
<#
.SYNOPSIS
    Build the v2.2 QEMU runtime test with Zig/clang code generation (link with arm-none-eabi-gcc).
.DESCRIPTION
    Compiles all C sources with `zig cc` (clang frontend, Cortex-M3, -Os -fno-omit-frame-pointer),
    then links with arm-none-eabi-gcc (newlib/libgcc only for linker helpers). This validates that
    the suspension path is compiler-independent (no requirement that locals are r7-relative).
#>
[CmdletBinding()]
param(
    [string] $ZigPath = '',
    [string] $GccPath = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe',
    [switch] $Clean
)
$ErrorActionPreference = 'Stop'

function Stop-Build { param([string] $Message, [int] $Code = 1) Write-Host ('build-zig: error: ' + $Message); exit $Code }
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

if ([string]::IsNullOrEmpty($ZigPath)) {
    $envFile = Join-Path $repoRoot '.tools\env.ps1'
    if (Test-Path -LiteralPath $envFile) { . $envFile }
    $cmd = Get-Command zig -ErrorAction SilentlyContinue
    if ($cmd) { $ZigPath = $cmd.Source } else {
        $ZigPath = Join-Path $repoRoot '.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe'
    }
}
if (-not (Test-Path -LiteralPath $ZigPath -PathType Leaf)) { Stop-Build ('zig not found: ' + $ZigPath) 2 }
if (-not (Test-Path -LiteralPath $GccPath -PathType Leaf)) { Stop-Build ('arm-none-eabi-gcc not found: ' + $GccPath) 2 }
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $repoRoot '.tools\zig-cache-global'
$env:ZIG_LOCAL_CACHE_DIR = Join-Path $repoRoot '.tools\zig-cache-local'

$outRoot = Join-Path $scriptDir 'out-zig'
$objDir = Join-Path $outRoot 'obj'
$elfPath = Join-Path $outRoot 'firmware.elf'
if ($Clean -and (Test-Path -LiteralPath $outRoot)) { Remove-Item -LiteralPath $outRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $outRoot, $objDir | Out-Null

$sources = @(
    (Join-Path $scriptDir 'startup.c'),
    (Join-Path $scriptDir 'lib_main.c'),
    (Join-Path $harnessDir 'semihosting.c')
)
$sources += @(Get-ChildItem -Path (Join-Path $repoRoot 'src') -Filter '*.c' -File | ForEach-Object { $_.FullName })
$sources += (Join-Path $repoRoot 'port\cortex-m\async_port_cm.c')

$compileFlags = @(
    'cc', '-target', 'arm-freestanding-eabi', '-mcpu=cortex_m3', '-mthumb',
    '-Os', '-fno-omit-frame-pointer', '-ffreestanding', '-std=gnu11',
    '-fno-exceptions', '-fno-unwind-tables', '-fno-asynchronous-unwind-tables',
    '-I', (Join-Path $repoRoot 'include'),
    '-I', (Join-Path $repoRoot 'src'),
    '-I', $harnessDir,
    '-I', (Join-Path $repoRoot 'tests\qemu\shim')
)

$objects = @()
foreach ($source in $sources) {
    $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
    $object = Join-Path $objDir ($name + '.o')
    Write-Host ('[build-zig] cc   ' + $name + '.c')
    $result = Invoke-Native -Exe $ZigPath -Arguments ($compileFlags + @('-c', $source, '-o', $object))
    if ($result.ExitCode -ne 0) { Stop-Build ("compiling $source failed:`n" + $result.Stdout + $result.Stderr) }
    if (-not [string]::IsNullOrWhiteSpace($result.Stderr)) { Write-Host $result.Stderr.TrimEnd() }
    $objects += $object
}

$linkArgs = @(
    '-mcpu=cortex-m3', '-mthumb', '-mfloat-abi=soft', '-nostdlib'
) + $objects + @(
    '-Wl,-e,Reset_Handler', ('-Wl,-T,' + (Join-Path $scriptDir 'link.ld')),
    '-Wl,--gc-sections', '-Wl,-z,max-page-size=4', '-o', $elfPath, '-lgcc'
)
Write-Host '[build-zig] link firmware.elf (arm-none-eabi-gcc)'
$link = Invoke-Native -Exe $GccPath -Arguments $linkArgs
if ($link.ExitCode -ne 0) { Stop-Build ('link failed:`n' + $link.Stdout + $link.Stderr) }
Write-Host ''
Write-Host ('[build-zig] OK   ' + $elfPath)
exit 0
