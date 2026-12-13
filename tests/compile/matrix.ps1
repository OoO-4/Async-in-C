<#
.SYNOPSIS
    Thumb / Cortex-M compile-matrix runner for the Async-in-C library.

.DESCRIPTION
    Compiles every given C source file (object only, never links) once per
    target in the Cortex-M matrix, using the bundled Zig clang:

        cortex-m0      arm-freestanding-eabi    -mcpu=cortex_m0      ARMv6-M
        cortex-m0plus  arm-freestanding-eabi    -mcpu=cortex_m0plus  ARMv6-M
        cortex-m3      arm-freestanding-eabi    -mcpu=cortex_m3      ARMv7-M
        cortex-m4      arm-freestanding-eabihf  -mcpu=cortex_m4      ARMv7E-M (hard float ABI)
        cortex-m7      arm-freestanding-eabihf  -mcpu=cortex_m7      ARMv7E-M (hard float ABI)

    Unified flags: -Os -fno-omit-frame-pointer -Wall -Wextra
    Objects are written to tests\compile\out\<target>\<name>.o and every
    combination prints either

        OK   <target> <name>.o
        FAIL <target> <name>.o     + up to ten "error:" lines

    Exit codes:
        0   every combination compiled
        1   at least one combination failed
        2   usage / configuration error (missing source, missing zig, ...)

    The Zig caches are redirected into tests\compile\out\zig-cache-* so that
    nothing is written to the user profile. .tools\env.ps1 is dot-sourced
    automatically when it exists (it prepends the bundled tool directories to
    PATH).

.PARAMETER Sources
    C source files or wildcard patterns. Relative entries are resolved against
    the repository root first, then tests\compile, then the current location.
    Default: src\*.c

.PARAMETER IncludeDirs
    Include directories passed as -I. Relative entries are resolved against the
    repository root (then tests\compile, then the current location), and
    non-existent entries are skipped. Default: inc, inc\async, include,
    include\async - this covers both the legacy Inc\ layout and the refactored
    include\async layout. If .tools\tmp\shim exists it is appended
    automatically; it contains a minimal freestanding stdlib.h shim.

.PARAMETER NoClean
    Keep tests\compile\out from a previous run. This keeps the Zig caches in
    out\zig-cache-* warm, so repeated runs are considerably faster.

.EXAMPLE
    .\tests\compile\matrix.ps1 -Sources selftest.c

.EXAMPLE
    .\tests\compile\matrix.ps1

.EXAMPLE
    .\tests\compile\matrix.ps1 -Sources 'src\*.c' -IncludeDirs 'include','include\async' -NoClean
#>
[CmdletBinding()]
param(
    [string[]] $Sources = @('src\*.c'),
    [string[]] $IncludeDirs = @('inc', 'inc\async', 'include', 'include\async'),
    [switch] $NoClean
)

$ErrorActionPreference = 'Stop'

function Stop-Matrix
{
    param(
        [Parameter(Mandatory = $true)][string] $Message,
        [int] $Code = 2
    )

    Write-Host ''
    Write-Host ('matrix.ps1: error: ' + $Message)
    exit $Code
}

# Quote a single argv element for a Windows command line. Needed because
# PowerShell 5.1's `&` operator turns any native stderr output into a
# NativeCommandError under $ErrorActionPreference = 'Stop'; starting the
# process through System.Diagnostics.Process captures the raw streams instead.
function Quote-NativeArgument
{
    param([string] $Argument)

    if ([string]::IsNullOrEmpty($Argument))
    {
        return '""'
    }

    if ($Argument -notmatch '[\s"]')
    {
        return $Argument
    }

    $builder = New-Object System.Text.StringBuilder
    [void]$builder.Append('"')
    $backslashCount = 0
    foreach ($character in $Argument.ToCharArray())
    {
        if ($character -eq [char]92)
        {
            $backslashCount++
        }
        elseif ($character -eq [char]34)
        {
            [void]$builder.Append(('\' * ($backslashCount * 2 + 1)))
            [void]$builder.Append('"')
            $backslashCount = 0
        }
        else
        {
            if ($backslashCount -gt 0)
            {
                [void]$builder.Append(('\' * $backslashCount))
                $backslashCount = 0
            }
            [void]$builder.Append($character)
        }
    }
    if ($backslashCount -gt 0)
    {
        [void]$builder.Append(('\' * ($backslashCount * 2)))
    }
    [void]$builder.Append('"')

    return $builder.ToString()
}

# Run zig.exe with exact argv elements and return raw stdout/stderr/exit code.
function Invoke-ZigProcess
{
    param(
        [Parameter(Mandatory = $true)][string] $ZigExe,
        [Parameter(Mandatory = $true)][string[]] $Arguments,
        [Parameter(Mandatory = $true)][string] $WorkingDirectory
    )

    $argumentLine = ($Arguments | ForEach-Object { Quote-NativeArgument $_ }) -join ' '

    $startInfo = New-Object System.Diagnostics.ProcessStartInfo
    $startInfo.FileName = $ZigExe
    $startInfo.Arguments = $argumentLine
    $startInfo.WorkingDirectory = $WorkingDirectory
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $startInfo.StandardErrorEncoding = [System.Text.Encoding]::UTF8

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $startInfo
    try
    {
        [void]$process.Start()
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $process.WaitForExit()
        $stdout = $stdoutTask.Result
        $stderr = $stderrTask.Result
        $exitCode = $process.ExitCode
    }
    finally
    {
        $process.Dispose()
    }

    return [pscustomobject]@{
        ExitCode = $exitCode
        StdOut   = $stdout
        StdErr   = $stderr
    }
}

# ---------------------------------------------------------------------------
# Locations
# ---------------------------------------------------------------------------

$scriptDir = $PSScriptRoot
if ([string]::IsNullOrEmpty($scriptDir))
{
    $scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
}

$repoRoot = Split-Path -Parent (Split-Path -Parent $scriptDir)

if (-not (Test-Path -LiteralPath $repoRoot -PathType Container))
{
    Stop-Matrix ('repository root not found: {0}' -f $repoRoot)
}

$outRoot = Join-Path -Path $scriptDir -ChildPath 'out'

# ---------------------------------------------------------------------------
# Resolve sources (files or wildcard patterns, relative to the repository)
# ---------------------------------------------------------------------------

$sourceFiles = @()

if ($null -eq $Sources)
{
    Stop-Matrix 'no -Sources given'
}

foreach ($entry in $Sources)
{
    if ([string]::IsNullOrWhiteSpace($entry))
    {
        continue
    }

    if ([System.IO.Path]::IsPathRooted($entry))
    {
        $candidates = @($entry)
    }
    else
    {
        # Repository root first (documented default), then tests\compile, then
        # the current location. This keeps both
        #   -Sources src\*.c                  (from the repo root)
        #   -Sources selftest.c               (from tests\compile)
        # working.
        $candidates = @(
            (Join-Path -Path $repoRoot -ChildPath $entry),
            (Join-Path -Path $scriptDir -ChildPath $entry),
            (Join-Path -Path (Get-Location).Path -ChildPath $entry)
        ) | Select-Object -Unique
    }

    $found = @()
    foreach ($candidate in $candidates)
    {
        $matches = @(Get-ChildItem -Path $candidate -File -ErrorAction SilentlyContinue)
        if ($matches.Count -gt 0)
        {
            $found = $matches
            break
        }
    }

    if ($found.Count -eq 0)
    {
        Stop-Matrix ('source not found: ''{0}'' (tried: {1})' -f $entry, ($candidates -join ', '))
    }

    foreach ($file in $found)
    {
        if ($sourceFiles -notcontains $file.FullName)
        {
            $sourceFiles += $file.FullName
        }
    }
}

$sourceFiles = @($sourceFiles | Sort-Object)

if ($sourceFiles.Count -eq 0)
{
    Stop-Matrix 'no source files matched'
}

$duplicateNames = @(
    $sourceFiles |
        Group-Object { [System.IO.Path]::GetFileNameWithoutExtension($_) } |
        Where-Object { $_.Count -gt 1 }
)
if ($duplicateNames.Count -gt 0)
{
    $names = ($duplicateNames | ForEach-Object { $_.Name }) -join ', '
    Stop-Matrix ('source file names must be unique (out/<target>/<name>.o would collide): ' + $names)
}

# ---------------------------------------------------------------------------
# Resolve include directories
# ---------------------------------------------------------------------------

$includePaths = @()
$includeDirsWereProvided = $PSBoundParameters.ContainsKey('IncludeDirs')

foreach ($entry in $IncludeDirs)
{
    if ([string]::IsNullOrWhiteSpace($entry))
    {
        continue
    }

    if ([System.IO.Path]::IsPathRooted($entry))
    {
        $candidates = @($entry)
    }
    else
    {
        $candidates = @(
            (Join-Path -Path $repoRoot -ChildPath $entry),
            (Join-Path -Path $scriptDir -ChildPath $entry),
            (Join-Path -Path (Get-Location).Path -ChildPath $entry)
        ) | Select-Object -Unique
    }

    $resolved = $null
    foreach ($candidate in $candidates)
    {
        if (Test-Path -LiteralPath $candidate -PathType Container)
        {
            $resolved = (Resolve-Path -LiteralPath $candidate).Path
            break
        }
    }

    if ($null -eq $resolved)
    {
        # Default entries cover two repository layouts; only report misses for
        # directories the caller asked for explicitly.
        if ($includeDirsWereProvided)
        {
            Write-Host ('note: include dir not found, skipped: {0}' -f $entry)
        }
    }
    elseif ($includePaths -notcontains $resolved)
    {
        $includePaths += $resolved
    }
}

# Freestanding targets have no libc headers; use the repository shim if present.
$shimDir = Join-Path -Path $repoRoot -ChildPath '.tools\tmp\shim'
if (Test-Path -LiteralPath $shimDir -PathType Container)
{
    $full = (Resolve-Path -LiteralPath $shimDir).Path
    if ($includePaths -notcontains $full)
    {
        $includePaths += $full
    }
}

# ---------------------------------------------------------------------------
# Prepare output / caches
# ---------------------------------------------------------------------------

if (-not $NoClean)
{
    if (Test-Path -LiteralPath $outRoot)
    {
        Remove-Item -LiteralPath $outRoot -Recurse -Force
    }
}

$cacheGlobal = Join-Path -Path $outRoot -ChildPath 'zig-cache-global'
$cacheLocal = Join-Path -Path $outRoot -ChildPath 'zig-cache-local'
$logRoot = Join-Path -Path $outRoot -ChildPath 'logs'

foreach ($dir in @($outRoot, $cacheGlobal, $cacheLocal, $logRoot))
{
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

# ---------------------------------------------------------------------------
# Toolchain environment
# ---------------------------------------------------------------------------

$envFile = Join-Path -Path $repoRoot -ChildPath '.tools\env.ps1'
if (Test-Path -LiteralPath $envFile -PathType Leaf)
{
    . $envFile
}

# Keep every Zig artifact inside tests\compile\out instead of the user profile.
$env:NO_COLOR = '1'
$env:ZIG_GLOBAL_CACHE_DIR = $cacheGlobal
$env:ZIG_LOCAL_CACHE_DIR = $cacheLocal

$zigExe = Join-Path -Path $repoRoot -ChildPath '.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe'
if (-not (Test-Path -LiteralPath $zigExe -PathType Leaf))
{
    $zigExe = $null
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
    Stop-Matrix ('zig.exe not found: expected ''{0}'' or ''zig'' on PATH' -f (Join-Path -Path $repoRoot -ChildPath '.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe'))
}

$zigVersion = 'unknown'
try
{
    $versionResult = Invoke-ZigProcess -ZigExe $zigExe -Arguments @('version') -WorkingDirectory $repoRoot
    if ($versionResult.ExitCode -eq 0)
    {
        $firstLine = @($versionResult.StdOut -split "`r?`n" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
        if ($firstLine.Count -gt 0)
        {
            $zigVersion = [string]$firstLine[0]
        }
    }
}
catch
{
    Stop-Matrix ('failed to run zig.exe: ' + $_.Exception.Message)
}

# ---------------------------------------------------------------------------
# Target matrix
# ---------------------------------------------------------------------------

$targets = @(
    [pscustomobject]@{ Id = 'cortex-m0';     Triple = 'arm-freestanding-eabi';   Cpu = 'cortex_m0';     Arch = 'ARMv6-M' }
    [pscustomobject]@{ Id = 'cortex-m0plus'; Triple = 'arm-freestanding-eabi';   Cpu = 'cortex_m0plus'; Arch = 'ARMv6-M' }
    [pscustomobject]@{ Id = 'cortex-m3';     Triple = 'arm-freestanding-eabi';   Cpu = 'cortex_m3';     Arch = 'ARMv7-M' }
    [pscustomobject]@{ Id = 'cortex-m4';     Triple = 'arm-freestanding-eabihf'; Cpu = 'cortex_m4';     Arch = 'ARMv7E-M hard-float' }
    [pscustomobject]@{ Id = 'cortex-m7';     Triple = 'arm-freestanding-eabihf'; Cpu = 'cortex_m7';     Arch = 'ARMv7E-M hard-float' }
)

$baseFlags = @('-Os', '-fno-omit-frame-pointer', '-Wall', '-Wextra')

$includeArgs = @()
foreach ($includePath in $includePaths)
{
    $includeArgs += @('-I', $includePath)
}

# ---------------------------------------------------------------------------
# Banner
# ---------------------------------------------------------------------------

Write-Host ''
Write-Host 'Thumb compile matrix (object only, no link)'
Write-Host ('  repository : {0}' -f $repoRoot)
Write-Host ('  script     : {0}' -f (Join-Path -Path $scriptDir -ChildPath 'matrix.ps1'))
Write-Host ('  zig        : {0} ({1})' -f $zigExe, $zigVersion)
Write-Host ('  out        : {0}' -f $outRoot)
Write-Host ('  logs       : {0}' -f $logRoot)
Write-Host ('  clean      : {0}' -f $(if ($NoClean) { 'no (-NoClean)' } else { 'yes (default)' }))
Write-Host ('  flags      : {0}' -f ($baseFlags -join ' '))
Write-Host ('  caches     : {0}' -f $cacheGlobal)
Write-Host ('               {0}' -f $cacheLocal)
Write-Host ('  sources    : {0}' -f $sourceFiles.Count)
foreach ($source in $sourceFiles)
{
    Write-Host ('    - {0}' -f $source)
}
Write-Host ('  includes   : {0}' -f $includePaths.Count)
if ($includePaths.Count -eq 0)
{
    Write-Host '    (none)'
}
else
{
    foreach ($includePath in $includePaths)
    {
        Write-Host ('    - {0}' -f $includePath)
    }
}
Write-Host ''
Write-Host ('targets ({0}):' -f $targets.Count)
foreach ($target in $targets)
{
    Write-Host ('  {0,-14} {1,-24} -mcpu={2,-14} {3}' -f $target.Id, $target.Triple, $target.Cpu, $target.Arch)
}
Write-Host ''

# ---------------------------------------------------------------------------
# Compile
# ---------------------------------------------------------------------------

$total = 0
$failed = 0

foreach ($target in $targets)
{
    $targetDir = Join-Path -Path $outRoot -ChildPath $target.Id
    $targetLogDir = Join-Path -Path $logRoot -ChildPath $target.Id
    New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
    New-Item -ItemType Directory -Force -Path $targetLogDir | Out-Null

    Write-Host ('[{0}] {1} -mcpu={2} -mthumb' -f $target.Id, $target.Triple, $target.Cpu)

    foreach ($source in $sourceFiles)
    {
        $total++

        $name = [System.IO.Path]::GetFileNameWithoutExtension($source)
        $objectPath = Join-Path -Path $targetDir -ChildPath ($name + '.o')
        $stdoutLog = Join-Path -Path $targetLogDir -ChildPath ($name + '.stdout.txt')
        $stderrLog = Join-Path -Path $targetLogDir -ChildPath ($name + '.stderr.txt')

        # Never trust a stale object from a previous -NoClean run.
        if (Test-Path -LiteralPath $objectPath)
        {
            Remove-Item -LiteralPath $objectPath -Force
        }

        # NOTE: zig cc parses -mcpu with Zig's own CPU syntax, where '-' starts a
        # feature subtraction. Its Cortex-M model names use underscores, so
        # -mcpu=cortex_m0 is correct and -mcpu=cortex-m0 would mean "unknown
        # CPU: cortex". Build the argument as one single argv element.
        $mcpuArg = '-mcpu={0}' -f $target.Cpu

        $zigArgs = @('cc', '-target', $target.Triple, $mcpuArg, '-mthumb') +
            $baseFlags +
            $includeArgs +
            @('-c', $source, '-o', $objectPath)

        $compileResult = Invoke-ZigProcess -ZigExe $zigExe -Arguments $zigArgs -WorkingDirectory $repoRoot
        $exitCode = $compileResult.ExitCode

        $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($stdoutLog, [string]$compileResult.StdOut, $utf8NoBom)
        [System.IO.File]::WriteAllText($stderrLog, [string]$compileResult.StdErr, $utf8NoBom)

        $objectOk = Test-Path -LiteralPath $objectPath -PathType Leaf
        if ($objectOk)
        {
            $objectOk = (Get-Item -LiteralPath $objectPath).Length -gt 0
        }

        if (($exitCode -eq 0) -and $objectOk)
        {
            Write-Host ('  OK   {0,-14} {1}.o' -f $target.Id, $name)
            continue
        }

        $failed++
        Write-Host ('  FAIL {0,-14} {1}.o (zig cc exit {2})' -f $target.Id, $name, $exitCode)

        $diagnostics = @()
        foreach ($streamText in @([string]$compileResult.StdErr, [string]$compileResult.StdOut))
        {
            if (-not [string]::IsNullOrEmpty($streamText))
            {
                $diagnostics += @($streamText -split "`r?`n")
            }
        }

        $errorLines = @($diagnostics | Where-Object { ([string]$_).ToLowerInvariant().Contains('error:') } | Select-Object -First 10)
        if ($errorLines.Count -gt 0)
        {
            foreach ($line in $errorLines)
            {
                Write-Host ('         ' + ([string]$line).TrimEnd())
            }
        }
        else
        {
            $tail = @($diagnostics | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) } | Select-Object -Last 10)
            if ($tail.Count -gt 0)
            {
                Write-Host '         (no "error:" lines; tail of compiler output)'
                foreach ($line in $tail)
                {
                    Write-Host ('         ' + ([string]$line).TrimEnd())
                }
            }
            else
            {
                Write-Host '         (compiler produced no output)'
            }
        }

        Write-Host ('         log: {0}' -f $stderrLog)
    }
}

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------

Write-Host ''
if ($failed -gt 0)
{
    Write-Host ('RESULT: FAIL - {0} of {1} combinations failed ({2} targets x {3} sources)' -f $failed, $total, $targets.Count, $sourceFiles.Count)
    exit 1
}

Write-Host ('RESULT: PASS - {0} of {1} combinations compiled ({2} targets x {3} sources)' -f $total, $total, $targets.Count, $sourceFiles.Count)
exit 0
