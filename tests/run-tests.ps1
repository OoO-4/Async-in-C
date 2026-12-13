# 主机单元测试：编译 + 运行（Windows PowerShell）
# 用法：pwsh tests/run-tests.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $PSScriptRoot 'out'
New-Item -ItemType Directory -Force $out | Out-Null

$sources = @(
    (Join-Path $PSScriptRoot 'host\test_main.c'),
    (Join-Path $PSScriptRoot 'host\support.c'),
    (Join-Path $root 'src\async_timer.c'),
    (Join-Path $root 'src\async_time.c'),
    (Join-Path $root 'port\host\async_port_host.c')
)
$exe = Join-Path $out 'host_tests.exe'
$args = @('-std=gnu11', '-O2', '-Wall', '-Wextra', '-Werror',
          '-I', (Join-Path $root 'include'), '-I', (Join-Path $root 'src')) + $sources + @('-o', $exe)

Write-Host '[build] gcc' ($sources -join ' ')
& gcc @args
if ($LASTEXITCODE -ne 0) { throw 'host test build failed' }
& $exe
if ($LASTEXITCODE -ne 0) { throw 'host tests failed' }
Write-Host '[ok] host tests passed'
