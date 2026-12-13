#Requires -Version 5.1
<#
.SYNOPSIS
    在 STM32H750 真机上接入 GDB 调试（ST-LINK + ST-LINK_gdbserver + arm-none-eabi-gdb）。

.DESCRIPTION
    复用 STM32CubeIDE 自带的调试组件（与 CubeIDE 的 Debug 启动配置同一套链路）：
      1) 启动 ST-LINK_gdbserver（SWD、connect-under-reset），监听 127.0.0.1:$Port；
      2) 等服务器打印 "Waiting for debugger connection" 后再拉起 GDB —— 抢跑会得到
         "Connection timed out"，因为服务器打开 ST-LINK 并 halt 目标需要几秒；
      3) GDB 连上后自动 halt 在复位向量，可直接 break/continue/step。

.PARAMETER Elf
    带调试符号的 ELF，默认示例工程 Debug 输出；相对路径按仓库根目录解析。

.PARAMETER Port
    GDB server 端口（SWO 端口固定用 Port+1），默认 61234，与示例 .launch 一致。

.PARAMETER CubeIdeRoot
    STM32CubeIDE 安装根目录，脚本从中自动定位 gdbserver / gdb / CubeProgrammer。

.PARAMETER GdbArgs
    追加给 GDB 的参数，例如 -GdbArgs '-batch','-ex','bt','-ex','detach' 做一次性检查。

.PARAMETER NoGdb
    只启动 GDB server（保持后台运行），不拉起 GDB。

.EXAMPLE
    pwsh -File tools/debug-h750.ps1

.EXAMPLE
    pwsh -File tools/debug-h750.ps1 -GdbArgs '-batch','-ex','info registers pc','-ex','detach'
#>
[CmdletBinding()]
param(
    [string]$Elf = 'examples\STM32H750VBTX\Debug\AsyncRunningTime.elf',
    [int]$Port = 61234,
    [string]$CubeIdeRoot = 'C:\Program Files\ST\STM32CubeIDE_1.15.1',
    [string[]]$GdbArgs = @(),
    [switch]$NoGdb,
    [int]$StartupTimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'

function Resolve-PluginTool {
    param(
        [string]$Root,
        [string]$PluginPattern,
        [string]$ExeRelative
    )
    $plugins = Join-Path $Root 'STM32CubeIDE\plugins'
    if (-not (Test-Path $plugins)) { throw "找不到 CubeIDE 插件目录：$plugins" }
    $dir = Get-ChildItem $plugins -Directory -Filter $PluginPattern |
        Sort-Object Name -Descending | Select-Object -First 1
    if (-not $dir) { throw "找不到插件：$PluginPattern（在 $plugins 下）" }
    $exe = Join-Path $dir.FullName $ExeRelative
    if (-not (Test-Path $exe)) { throw "找不到可执行文件：$exe" }
    return $exe
}

$repoRoot = Split-Path $PSScriptRoot -Parent
if (-not [System.IO.Path]::IsPathRooted($Elf)) { $Elf = Join-Path $repoRoot $Elf }
if (-not (Test-Path $Elf)) { throw "找不到 ELF：$Elf（先在 CubeIDE 里 Build 一次）" }
$Elf = (Resolve-Path $Elf).Path

$gdbserver = Resolve-PluginTool $CubeIdeRoot 'com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_*' 'tools\bin\ST-LINK_gdbserver.exe'
$gdb = Resolve-PluginTool $CubeIdeRoot 'com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.*' 'tools\bin\arm-none-eabi-gdb.exe'
$programmerCli = Resolve-PluginTool $CubeIdeRoot 'com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_*' 'tools\bin\STM32_Programmer_CLI.exe'
$programmerBin = Split-Path $programmerCli -Parent

Write-Host "ELF        : $Elf"
Write-Host "GDB server : $gdbserver"
Write-Host "GDB        : $gdb"
Write-Host "Programmer : $programmerBin"

$outLog = Join-Path ([System.IO.Path]::GetTempPath()) "stlink-gdbserver-$PID.out.log"
$errLog = "$outLog.err"
Remove-Item $outLog, $errLog -ErrorAction SilentlyContinue

# -d SWD；-m 0 选 Cortex-M7；-k 连接时复位（等价 CubeIDE 的 connect under reset）
$serverArgs = "-p $Port -l 1 -d -z $($Port + 1) -m 0 -k -cp `"$programmerBin`""
$server = Start-Process -FilePath $gdbserver -ArgumentList $serverArgs -PassThru -WindowStyle Hidden `
    -RedirectStandardOutput $outLog -RedirectStandardError $errLog

try {
    $deadline = (Get-Date).AddSeconds($StartupTimeoutSeconds)
    $ready = $false
    while ((Get-Date) -lt $deadline) {
        if ($server.HasExited) {
            $detail = (Get-Content $outLog, $errLog -ErrorAction SilentlyContinue) -join "`n"
            throw "GDB server 已退出（exit=$($server.ExitCode)）：`n$detail"
        }
        if ((Test-Path $outLog) -and ((Get-Content $outLog -Raw) -match 'Waiting for debugger connection')) {
            $ready = $true
            break
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $ready) { throw "等待 GDB server 就绪超时（${StartupTimeoutSeconds}s）：$outLog" }
    Write-Host "GDB server 就绪：127.0.0.1:$Port（SWO $($Port + 1)）"

    if (-not $NoGdb) {
        $gdbCallArgs = @('-q', $Elf, '-ex', 'set pagination off', '-ex', 'set confirm off',
            '-ex', 'set remotetimeout 60', '-ex', "target remote 127.0.0.1:$Port") + $GdbArgs
        & $gdb @gdbCallArgs
        Write-Host '调试会话结束：已 detach，固件继续运行（hotplug 读 DHCSR 可见 C_HALT=0、S_SLEEP=1）。'
    }
}
finally {
    if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue }
    Remove-Item $outLog, $errLog -ErrorAction SilentlyContinue
}
