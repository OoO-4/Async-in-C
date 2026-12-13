# 测试工具链与测试计划

> 本项目是"汇编 + 宏魔法 + 帧迁移"的内核，**必须能重复验证**才敢继续加功能。
> 本文记录：需要哪些工具、怎么装、本机实测的网络限制、以及测试分层计划。
>
> 相关：[README](../README.md) · 安装脚本 [tools/install-tools.mjs](../tools/install-tools.mjs)

---

## 1. 工具清单与当前状态

| 工具 | 版本 | 用途 | 获取方式 | 状态 |
| --- | --- | --- | --- | --- |
| **QEMU**（qemu-system-arm） | 9.2.4 | Cortex-M 板级仿真（L2 系统测试） | xpack GitHub release（41 MB） | ✅ 已安装 |
| **CMake** | 4.5.1 | 统一构建（库 / host 测试 / QEMU 测试 / 示例） | PyPI wheel | ✅ 已安装 |
| **Ninja** | 1.13.2 | CMake 生成器，快速增量构建 | PyPI wheel | ✅ 已安装 |
| **Zig**（clang） | 0.14.0-dev | **交叉编译替代**（arm-none-eabi-gcc 网络受限时的即时回归） | npm 国内镜像 | ✅ 已安装 |
| **arm-none-eabi-gcc** | 15.2.1 | 正式固件编译/链接/gdb | xpack GitHub release（320 MB） | ⏳ 待装（见 §3.2） |
| OpenOCD | 0.12.0 | 真机 SWD 调试（可选） | xpack GitHub release（3 MB） | ⏳ 待装 |
| 宿主 GCC | 14.2.0 | host 单元测试（L1） | 系统已有（MSYS2 UCRT64） | ✅ 可用 |
| Node.js | 26.14.0 | 运行安装脚本 | 系统已有 | ✅ 可用 |
| Python | 3.13.14 | 辅助脚本 | 系统已有 | ✅ 可用 |
| GDB | MSYS2 | host 调试 | 系统已有 | ✅ 可用 |
| cppcheck / clang-tidy | — | 静态分析（建议后续接入） | 便携包 | ⬜ 未装 |
| Unity（或自制断言） | — | 单元测试框架（建议） | 源码 | ⬜ 未选型 |

> 工具全部装在仓库 `.tools/`（已 gitignore），**不写注册表、不需要管理员权限**，删除目录即可卸载。

---

## 2. 安装

### 2.1 一键脚本

```powershell
# 安装全部（默认跳过已安装且冒烟通过的）
node tools/install-tools.mjs

# 只装某几个
node tools/install-tools.mjs --only=qemu-arm,cmake,ninja,zig

# 强制重装 / 只列清单
node tools/install-tools.mjs --force
node tools/install-tools.mjs --list

# 把 .tools/ 加入当前会话 PATH
. .\.tools\env.ps1
```

特性：**断点续传**（GitHub 资产用 Range + 停滞重连）、**幂等重跑**、安装后自动冒烟测试、生成 `env.ps1` 和 `.tools/TOOLCHAIN.md`。

### 2.2 本机网络限制（实测，重要）

这个开发环境对下载源有明显限制，脚本已针对性适配：

| 源 | 实测 | 对策 |
| --- | --- | --- |
| `github.com`（网页/下载） | 连接被重置 | 不直接访问，改走 `api.github.com` REST API |
| `release-assets.githubusercontent.com` | 可用但限速 ≈ 50~150 KB/s | Range 续传 + 长时间重试 |
| PyPI（`files.pythonhosted.org`） | ✅ 快（≈1.3 MB/s） | CMake/Ninja 用 wheel 安装 |
| npmmirror（`registry.npmmirror.com`） | ✅ 很快（≈3.4 MB/s） | Zig 走 npm 镜像 |
| `arm.com` / `qemu.weilnetz.de` / `cmake.org` 直链 | 限速，易超时 | 不作为首选 |
| MSYS2 `pacman` | 沙箱内不可用（named pipe 被禁） | 不使用 |
| 系统 `curl`（schannel） | TLS 凭证失败 | 改用 Node（OpenSSL）做下载 |

### 2.3 慢速网络下的安装建议

- **QEMU（41 MB）**：约 5~12 分钟，可放后台跑。
- **arm-none-eabi-gcc（320 MB）**：按 100 KB/s 估算约 1~2 小时。建议网络好时单独执行：
  ```powershell
  node tools/install-tools.mjs --only=arm-none-eabi-gcc
  ```
  下载可断点续传：中断后重跑同一条命令会从 `.tools/downloads/*.part` 继续。
- 在 gcc 装好之前，用 **Zig（clang）** 做交叉编译回归（见 §5），能覆盖 M3/M4/M7 的编译检查。

### 2.4 手动安装（脚本之外的备用路径）

```powershell
# CMake / Ninja：直接下 PyPI wheel 解压（wheel 即 zip）
#   https://pypi.org/project/cmake/#files  → cmake-<ver>-py3-none-win_amd64.whl → cmake/data/bin/cmake.exe
#   https://pypi.org/project/ninja/#files  → ninja-<ver>-py3-none-win_amd64.whl → ninja-<ver>.data/scripts/ninja.exe

# Zig（npm）
npm install --prefix .tools/zig --registry https://registry.npmmirror.com --no-save @ryoppippi/zig-win32-x64

# QEMU / OpenOCD / arm-none-eabi-gcc：xpack 官方 zip
#   https://github.com/xpack-dev-tools/qemu-arm-xpack/releases
#   https://github.com/xpack-dev-tools/openocd-xpack/releases
#   https://github.com/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases
# ARM 官方：https://developer.arm.com/downloads/-/arm-gnu-toolchain-downloads
```

---

## 3. 冒烟验证记录（2026-12-13，本机）

| 工具 | 命令 | 结果 |
| --- | --- | --- |
| CMake | `cmake --version` | `cmake version 4.5.1` ✅ |
| Ninja | `ninja --version` | `1.13.2.git.kitware.jobserver-pipe-1` ✅ |
| Zig | `zig version` | `0.14.0-dev.2456+a68119f8f` ✅ |
| QEMU | `qemu-system-arm --version` | `xPack QEMU emulator version 9.2.4` ✅ |
| arm-none-eabi-gcc | `arm-none-eabi-gcc --version` | 未安装（网络限速，见 §2.3） |

QEMU 可用机型（本机 `-M help` 实测）：

```text
mps2-an385   ARM MPS2 with AN385 FPGA image for Cortex-M3   ← 推荐做 L2 系统测试
mps2-an500   ARM MPS2 with AN500 FPGA image for Cortex-M7   ← 最接近目标内核
mps2-an386   ARM MPS2 with AN386 FPGA image for Cortex-M4
netduino2 / netduinoplus2  Netduino 2 / Plus 2（Cortex-M3 / M4，有部分 STM32 外设）
microbit     BBC micro:bit（Cortex-M0）
stm32vldiscovery / olimex-stm32-h405  STM32 最小系统板
```

**注意**：QEMU 没有 STM32H750 机型；H7 特有的 D-Cache、外部存储器、HAL 外设只能在真机验证。
QEMU 用于验证**调度/等待/超时/协程切换/中断通知**这些与芯片无关的机制。

---

## 4. QEMU 用法

```powershell
# 列出机型
qemu-system-arm -M help

# 运行裸机 ELF（semihosting 输出到控制台）
qemu-system-arm -M mps2-an385 -kernel build/firmware.elf -nographic -monitor none -semihosting

# 配合 gdb 调试
qemu-system-arm -M mps2-an385 -kernel build/firmware.elf -nographic -s -S
# 另开终端：gdb-multiarch build/firmware.elf -ex "target remote :1234"
```

要点：
- Cortex-M 固件从地址 `0x00000000` 取向量表，链接脚本要按所选机型的内存布局写。
- 退出：semihosting `SYS_EXIT` 或 `Ctrl-A x`。
- 推荐先做 `mps2-an385`（M3，指令集简单、无 FPU 干扰），再做 `mps2-an500`（M7，验证 FP/对齐差异）。

---

## 5. Zig（clang）交叉编译：当前可用的即时回归

在 arm-none-eabi-gcc 装好之前，用 Zig 自带的 clang 对**内核源码**做编译矩阵检查（不需要 libc）：

```powershell
# freestanding 语法检查需要最小 stdlib.h shim，以及 CMSIS 头（库当前依赖 cmsis_gcc.h）
zig cc -target arm-freestanding-eabihf -mcpu=cortex_m7 -mthumb -Os `
  -fno-omit-frame-pointer -Wall -Wextra `
  -I Inc -I examples/STM32H750VBTX/Drivers/CMSIS/Include -I .tools/tmp/shim `
  -c Src/AsyncScheduler.c -o .tools/tmp/sched_m7.o
```

实测结果（2026-12-13）：

| 目标 | 结果 | 说明 |
| --- | --- | --- |
| Cortex-M7（`arm-freestanding-eabihf`） | ✅ 编译通过 | clang 可能警告 `#pragma GCC optimize` 未知（被忽略） |
| Cortex-M4（`...eabihf`） | ✅ 编译通过 | 同上 |
| Cortex-M3（`arm-freestanding-eabi`） | ✅ 编译通过 | 同上 |
| Cortex-M0（`arm-freestanding-eabi`） | ❌ 编译失败 | 内联汇编仍有 Thumb-1 不支持的指令/立即数，适配中（切换路径已改用 `ldr`+`mov pc`） |

限制：
- clang **不支持 GCC 嵌套函数**，因此示例里 `test2` 的嵌套函数写法无法用 Zig 编译；示例仍需 arm-none-eabi-gcc。
- Zig 只用于**编译检查/构建测试固件**，不是最终交付工具链。

---

## 6. 测试分层计划

| 层级 | 载体 | 覆盖内容 | 工具 | 状态 |
| --- | --- | --- | --- | --- |
| **L1 单元测试** | host（x86-64 POSIX port） | 归并排序、时间戳解码、等待状态机、链表、帧迁移 | 宿主 GCC + CMake/CTest | ⬜ 待搭（先做 port 层） |
| **L2 系统测试** | QEMU Cortex-M 板 | 调度、WFI、超时、ISR 通知、多任务压测 | QEMU + Zig/arm-gcc | ⬜ 待搭 |
| **L3 目标机** | STM32H750VBTX | 真实定时器、D-Cache、中断延迟、功耗 | 现有 CubeIDE 工程 + OpenOCD | 部分手工 |
| **L4 回归** | CI | 编译矩阵（M0/M3/M4/M7 × O0/Os/O2）+ L1 + L2 + size 报告 | GitHub Actions | ⬜ 待搭 |

落地顺序建议：
1. `port/` 层 + host port → L1 可用（参见内核源码中的移植点与 `Async_LoopHook` 扩展点）；
2. 最小启动代码 + 链接脚本 + semihosting 输出 → L2 可用；
3. 接 CMake/CTest 与 CI → L4；
4. 真机脚本（OpenOCD + 串口断言）→ L3。

---

## 7. 常用命令速查

```powershell
# 环境
. .\.tools\env.ps1
cmake --version; ninja --version; qemu-system-arm --version; zig version

# 内核编译检查（Zig，当前可用）
zig cc -target arm-freestanding-eabihf -mcpu=cortex_m7 -mthumb -Os -fno-omit-frame-pointer `
  -I Inc -I examples/STM32H750VBTX/Drivers/CMSIS/Include -I .tools/tmp/shim `
  -c Src/AsyncScheduler.c -o .tools/tmp/sched_m7.o

# QEMU 机型列表
qemu-system-arm -M help
```
