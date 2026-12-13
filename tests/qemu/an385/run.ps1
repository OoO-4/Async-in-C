<#
.SYNOPSIS
    Builds and runs the QEMU MPS2-AN385 bare-metal smoke test.

.DESCRIPTION
    Calls build.ps1 and then runs the firmware on QEMU:

        qemu-system-arm -M mps2-an385 -nographic -monitor none -semihosting -kernel firmware.elf

    The firmware prints "QEMU-HARNESS-OK" through ARM semihosting
    (SYS_WRITE0, bkpt 0xAB) and calls semihosting SYS_EXIT with
    ADP_Stopped_ApplicationExit, so QEMU itself must terminate with exit
    code 0.

    PASS requires BOTH:
      * the captured QEMU output contains "QEMU-HARNESS-OK"
      * QEMU terminates with process exit code 0

    Note: QEMU's semihosting console writes to stderr, so stdout and stderr
    are captured and asserted together (see out/qemu.*.log).

    Exit codes:
        0  PASS
        1  run or assertion failure (including a hung QEMU)
        2  configuration / toolchain error (missing QEMU, build script, ...)

.PARAMETER TimeoutSeconds
    How long QEMU may run before it is treated as hung. Default: 30.

.EXAMPLE
    .\run.ps1

.EXAMPLE
    .\run.ps1 -TimeoutSeconds 60
#>
[CmdletBinding()]
param(
    [int] $TimeoutSeconds = 30
)

$ErrorActionPreference = 'Stop'

function Stop-Run
{
    param(
        [Parameter(Mandatory = $true)][string] $Message,
        [int] $Code = 1
    )

    Write-Host ''
    Write-Host ('run.ps1: error: ' + $Message)
    exit $Code
}

function Get-LogText
{
    param([string] $Path)

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf))
    {
        return ''
    }

    $text = Get-Content -LiteralPath $Path -Raw -ErrorAction SilentlyContinue
    if ($null -eq $text)
    {
        return ''
    }
    return [string]$text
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

$buildScript = Join-Path -Path $scriptDir -ChildPath 'build.ps1'
$elfPath = Join-Path -Path $scriptDir -ChildPath 'firmware.elf'
$outRoot = Join-Path -Path $scriptDir -ChildPath 'out'
$stdoutLog = Join-Path -Path $outRoot -ChildPath 'qemu.stdout.log'
$stderrLog = Join-Path -Path $outRoot -ChildPath 'qemu.stderr.log'

if (-not (Test-Path -LiteralPath $buildScript -PathType Leaf))
{
    Stop-Run ('missing build script: ' + $buildScript) 2
}

# ---------------------------------------------------------------------------
# Build
# ---------------------------------------------------------------------------

& $buildScript
$buildExitCode = $LASTEXITCODE
if ($buildExitCode -ne 0)
{
    Write-Host ''
    Write-Host ('run.ps1: build failed (exit code ' + $buildExitCode + '), not running QEMU')
    exit $buildExitCode
}

if (-not (Test-Path -LiteralPath $elfPath -PathType Leaf))
{
    Stop-Run ('build succeeded but firmware.elf is missing: ' + $elfPath) 1
}

# ---------------------------------------------------------------------------
# Locate QEMU
# ---------------------------------------------------------------------------

$qemuExe = Join-Path -Path $repoRoot -ChildPath '.tools\xpack-qemu-arm-9.2.4-1\bin\qemu-system-arm.exe'
if (-not (Test-Path -LiteralPath $qemuExe -PathType Leaf))
{
    $qemuCommand = Get-Command -Name 'qemu-system-arm' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $qemuCommand)
    {
        if ((-not [string]::IsNullOrEmpty($qemuCommand.Path)) -and (Test-Path -LiteralPath $qemuCommand.Path -PathType Leaf))
        {
            $qemuExe = $qemuCommand.Path
        }
        elseif ((-not [string]::IsNullOrEmpty($qemuCommand.Source)) -and (Test-Path -LiteralPath $qemuCommand.Source -PathType Leaf))
        {
            $qemuExe = $qemuCommand.Source
        }
        elseif (Test-Path -LiteralPath $qemuCommand.Definition -PathType Leaf)
        {
            $qemuExe = $qemuCommand.Definition
        }
    }
}

if ([string]::IsNullOrEmpty($qemuExe) -or (-not (Test-Path -LiteralPath $qemuExe -PathType Leaf)))
{
    Stop-Run ('qemu-system-arm.exe not found: expected ''{0}'' or ''qemu-system-arm'' on PATH. Run tools\install-tools.mjs first.' -f (Join-Path -Path $repoRoot -ChildPath '.tools\xpack-qemu-arm-9.2.4-1\bin\qemu-system-arm.exe')) 2
}

# ---------------------------------------------------------------------------
# Run QEMU with a timeout, captured through cmd.exe file redirection
# ---------------------------------------------------------------------------
# cmd.exe is used instead of piping so that no anonymous/named pipes are
# needed and QEMU's process exit code survives the redirection.

New-Item -ItemType Directory -Force -Path $outRoot | Out-Null
Remove-Item -LiteralPath $stdoutLog, $stderrLog -Force -ErrorAction SilentlyContinue

$qemuArguments = '-M mps2-an385 -nographic -monitor none -semihosting -kernel "{0}"' -f $elfPath
Write-Host ''
Write-Host ('[run] qemu: ' + $qemuExe + ' ' + ($qemuArguments -replace '"', ''))

$cmdLine = '/c ""{0}" {1} > "{2}" 2> "{3}""' -f $qemuExe, $qemuArguments, $stdoutLog, $stderrLog

$processInfo = New-Object System.Diagnostics.ProcessStartInfo
$processInfo.FileName = $env:ComSpec
if ([string]::IsNullOrEmpty($processInfo.FileName))
{
    $processInfo.FileName = 'cmd.exe'
}
$processInfo.Arguments = $cmdLine
$processInfo.UseShellExecute = $false
$processInfo.CreateNoWindow = $true

$qemuProcess = New-Object System.Diagnostics.Process
$qemuProcess.StartInfo = $processInfo

$stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
try
{
    [void]$qemuProcess.Start()
}
catch
{
    Stop-Run ('failed to start QEMU: ' + $_.Exception.Message) 1
}

$timeoutMs = $TimeoutSeconds * 1000
if ($timeoutMs -le 0)
{
    $timeoutMs = 30000
}

$finished = $qemuProcess.WaitForExit($timeoutMs)
$stopwatch.Stop()

if (-not $finished)
{
    try
    {
        & taskkill.exe /PID $qemuProcess.Id /T /F 2>&1 | Out-Null
    }
    catch
    {
        try
        {
            $qemuProcess.Kill()
        }
        catch
        {
            # ignore, the timeout error below is the real failure
        }
    }
    [void]$qemuProcess.WaitForExit(5000)
    Stop-Run ('QEMU did not exit within {0} s; firmware appears to be hung' -f $TimeoutSeconds) 1
}

$qemuExitCode = $qemuProcess.ExitCode
$stdoutText = Get-LogText -Path $stdoutLog
$stderrText = Get-LogText -Path $stderrLog
$combinedText = $stdoutText + $stderrText

Write-Host ('[run] QEMU exit code: {0} (elapsed {1:N2} s)' -f $qemuExitCode, $stopwatch.Elapsed.TotalSeconds)
Write-Host '[run] captured output:'

$printedLine = $false
foreach ($line in ($combinedText -split "`r?`n"))
{
    if ([string]::IsNullOrEmpty($line))
    {
        continue
    }
    Write-Host ('[run]   ' + $line)
    $printedLine = $true
}
if (-not $printedLine)
{
    Write-Host '[run]   <no output>'
}

# ---------------------------------------------------------------------------
# Assertions
# ---------------------------------------------------------------------------

$marker = 'QEMU-HARNESS-OK'

if ($qemuExitCode -ne 0)
{
    Stop-Run ('QEMU exited with code {0}, expected 0 (semihosting SYS_EXIT).' -f $qemuExitCode) 1
}

if (-not $combinedText.Contains($marker))
{
    Stop-Run ('QEMU output does not contain "' + $marker + '".') 1
}

Write-Host ''
Write-Host ('[run] PASS: "' + $marker + '" observed and QEMU exited with code 0')
exit 0
