# 测试工具链、验证流程与真机调试

> 本项目是"汇编 + 宏魔法 + 帧迁移"的内核，**必须能重复验证**才敢继续加功能。
> 本文记录：工具清单与安装、本机实测的网络限制、v2 的测试入口、仿真/理论/实物验证流程、真机调试踩坑。
>
> 相关：[README](../README.md) · 安装脚本 [tools/install-tools.mjs](../tools/install-tools.mjs) ·
> 真机调试脚本 [tools/debug-h750.ps1](../tools/debug-h750.ps1)

---

## 1. 工具清单与当前状态

| 工具 | 版本 | 用途 | 获取方式 | 状态 |
| --- | --- | --- | --- | --- |
| **QEMU**（qemu-system-arm） | 9.2.4 | Cortex-M 板级仿真（L2 系统测试） | xpack GitHub release（41 MB） | ✅ 已安装 |
| **Zig**（clang） | 0.14.0-dev | 交叉编译/编译矩阵（arm-none-eabi-gcc 未装时的替代） | npm 国内镜像 | ✅ 已安装 |
| **CMake** | 4.5.1 | 构建工具（预留） | PyPI wheel | ✅ 已安装 |
| **Ninja** | 1.13.2 | CMake 生成器（预留） | PyPI wheel | ✅ 已安装 |
| **arm-none-eabi-gcc** | 15.2.1 | 正式固件编译/链接/gdb | xpack GitHub release（320 MB） | ⏳ 待装（本机网络限速，见 §2.3） |
| **STM32CubeIDE** | 1.15.1 | STM32 工程构建 + 真机调试组件（gdbserver/gdb/CubeProgrammer） | 已安装 | ✅ 可用于真机 |
| **ST-LINK** | V2（FW V2J45S7） | SWD 调试/烧录 | 硬件 | ✅ 实测可接入 |
| 宿主 GCC | 14.2.0 | host 单元测试（L1） | 系统已有（MSYS2 UCRT64） | ✅ 可用 |
| Node.js / Python | 26.14 / 3.13 | 安装脚本与辅助脚本 | 系统已有 | ✅ 可用 |
| OpenOCD | 0.12.0（CubeIDE 自带） | 备选调试链路 | 已随 CubeIDE | ⚠️ 本机 ST-LINK 链路不可用（见 §8） |
| cppcheck / clang-tidy | — | 静态分析（建议后续接入） | 便携包 | ⬜ 未装 |

> 便携工具装在仓库 `.tools/`（已 gitignore），**不写注册表、无需管理员权限**，删除目录即可卸载。

---

## 2. 安装

### 2.1 一键脚本

```powershell
# 安装全部（默认跳过已安装且冒烟通过的）
node tools/install-tools.mjs

# 只装某几个 / 强制重装 / 只列清单
node tools/install-tools.mjs --only=qemu-arm,cmake,ninja,zig
node tools/install-tools.mjs --force
node tools/install-tools.mjs --list

# 把 .tools/ 加入当前会话 PATH
. .\.tools\env.ps1
```

特性：**断点续传**（GitHub 资产 Range + 停滞重连）、**幂等重跑**、安装后自动冒烟测试，并生成 `env.ps1`。

### 2.2 本机网络限制（实测，重要）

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

- **QEMU（41 MB）**：约 5~12 分钟，可后台跑。
- **arm-none-eabi-gcc（320 MB）**：按 100 KB/s 估算约 1~2 小时；网络好时单独执行：
  ```powershell
  node tools/install-tools.mjs --only=arm-none-eabi-gcc
  ```
  下载可断点续传：中断后重跑同一条命令会从 `.tools/downloads/*.part` 继续。
- gcc 装好前用 **Zig（clang）** 做编译矩阵回归（§5），可覆盖 M0/M0+/M3/M4/M7 的编译检查。

---

## 3. 冒烟验证记录（2026-12-13，本机）

| 工具 | 命令 | 结果 |
| --- | --- | --- |
| CMake | `cmake --version` | `cmake version 4.5.1` ✅ |
| Ninja | `ninja --version` | `1.13.2.git.kitware.jobserver-pipe-1` ✅ |
| Zig | `zig version` | `0.14.0-dev.2456+a68119f8f` ✅ |
| QEMU | `qemu-system-arm --version` | `xPack QEMU emulator version 9.2.4` ✅ |
| arm-none-eabi-gcc | `arm-none-eabi-gcc --version` | 未安装（网络限速，见 §2.3） |
| ST-LINK + STM32H750 | `tools/debug-h750.ps1 -GdbArgs '-batch','-ex','info registers pc sp','-ex','detach'` | ✅ 可 halt/断点/读写（详见 §8） |

QEMU 可用机型（`-M help` 实测）：

```text
mps2-an385   ARM MPS2 with AN385 FPGA image for Cortex-M3   ← 裸机骨架/系统测试
mps2-an500   ARM MPS2 with AN500 FPGA image for Cortex-M7
mps2-an386   ARM MPS2 with AN386 FPGA image for Cortex-M4
netduino2 / netduinoplus2  Netduino 2 / Plus 2（Cortex-M3 / M4）
microbit     BBC micro:bit（Cortex-M0）
stm32vldiscovery / olimex-stm32-h405  STM32 最小系统板
```

**注意**：QEMU 没有 STM32H750 机型；H7 特有的 D-Cache、外部存储器、HAL 外设只能在真机验证。

---

## 4. v2 测试入口（当前可直接运行）

| 层级 | 命令 | 覆盖内容 | 状态 |
| --- | --- | --- | --- |
| **L1 host 单测** | `tests\run-tests.ps1` | 定时器队列（乱序插入/归并排序/任意删除/边界到期）、时间戳解码、最近 deadline | ✅ 26 checks, 0 failed |
| **L2 编译矩阵** | `powershell -File tests\compile\matrix.ps1` | 6 个源文件 × 5 内核（M0/M0+/M3/M4/M7），`-Os -fno-omit-frame-pointer -Wall -Wextra` | ✅ 30/30 通过 |
| **QEMU 裸机骨架** | `.\tests\qemu\an385\run.ps1` | 向量表/链接脚本/semihosting 输出与退出链路（M3 板级基础） | ✅ PASS（输出 `QEMU-HARNESS-OK`） |
| **L3 真机调试** | `.\tools\debug-h750.ps1` | ST-LINK + STM32H750：复位/halt/断点/step/寄存器/内存/烧录 | ✅ 实测通过（§8） |
| L2+ 库运行级仿真 | 待补 | 调度/等待/超时/ISR 的 QEMU 运行断言 | ⏳ 见下方限制 |

**库运行级 QEMU 测试的限制（重要）**：v2 的挂起/帧迁移路径要求编译器把协程局部变量按**帧指针寻址**。本机 clang/Zig 在 `-Os/-O0` 下对部分函数使用 SP 相对寻址，帧迁移后局部变量地址失效（已实测：QEMU 中 A/B 任务切换后进入 HardFault）。
因此库运行级仿真需要满足其一后才可靠：
1. 使用 arm-none-eabi-gcc（CubeIDE 同款）构建；
2. 或改为"每个协程独立栈 + 切换时保存/恢复 SP"的设计（后续路线图中登记为 v2.1 方向）。

在满足条件前，**仿真验证以 host 单测 + 编译矩阵 + QEMU 板级骨架为准，运行行为以真机 GDB 调试为准**。

### 4.1 编译矩阵（Zig/clang）

```powershell
. .\.tools\env.ps1
powershell -File tests\compile\matrix.ps1                            # 默认 src\*.c
powershell -File tests\compile\matrix.ps1 -Sources selftest.c        # 脚本自检（5/5）
```

目标矩阵：`cortex-m0` / `cortex-m0plus` / `cortex-m3` / `cortex-m4` / `cortex-m7`，输出在 `tests/compile/out/`。

### 4.2 QEMU 裸机骨架

```powershell
.\tests\qemu\an385\build.ps1     # 编译 startup.c + semihosting.c + main.c
.\tests\qemu\an385\run.ps1       # 构建并运行，断言输出 QEMU-HARNESS-OK 且退出码 0
```

骨架覆盖：Cortex-M3 向量表（SP=0x20400000）、FLASH/SRAM 链接脚本、`.data/.bss` 初始化、semihosting `bkpt 0xAB` 输出/退出。
构建使用 Zig 两阶段链接（规避 Zig 0.14 compiler_rt 的 Thumb2 汇编 bug），细节见 `tests/qemu/an385/build.ps1` 头部注释。

### 4.3 真机

见 §8。

---

## 5. 验证流程建议（理论 → 仿真 → 实物）

1. **静态/理论验证**：接口约束、注释契约、编译期断言（`_Static_assert`）、编译矩阵（M0/M0+/M3/M4/M7）；
2. **host 单元测试**：与硬件无关的算法（定时器队列、时间戳解码、链表/状态机）；
3. **QEMU 仿真**：板级启动链路已就绪；库运行级测试在 gcc 或"独立栈"设计完成后接入；
4. **实物调试**：ST-LINK + STM32H750 接入 GDB（§8），用断点/寄存器/内存/串口断言验证真实时序、D-Cache、WFI 行为；
5. **回归**：把上述命令接 CI（编译矩阵 + host 单测 + size 报告）。

---

## 6. QEMU 通用用法

```powershell
qemu-system-arm -M help
# 裸机 ELF（semihosting 输出到控制台/stderr）
qemu-system-arm -M mps2-an385 -kernel firmware.elf -nographic -monitor none -semihosting
# 配合 GDB
qemu-system-arm -M mps2-an385 -kernel firmware.elf -nographic -s -S
```

要点：Cortex-M 从 `0x00000000` 取向量表；退出用 semihosting `SYS_EXIT` 或 `Ctrl-A x`。

---

## 7. 常用命令速查

```powershell
# 环境
. .\.tools\env.ps1
zig version; qemu-system-arm --version

# v2 测试
tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1
.\tests\qemu\an385\run.ps1

# 真机调试（ST-LINK + STM32H750，见 §8）
.\tools\debug-h750.ps1
.\tools\debug-h750.ps1 -GdbArgs '-batch','-ex','info registers pc sp','-ex','detach'
```

---

## 8. 真机调试接入（ST-LINK + STM32H750，2026-12-13 实测）

环境与识别结果：

| 项 | 实测值 |
| --- | --- |
| 调试器 | ST-LINK/V2，SN `37FF71064E573436DF071343`，FW `V2J45S7`，VID:PID `0483:3748` |
| 目标 | STM32H750VBTX：DBGMCU ID `0x450`（Rev V），Cortex-M7 r1p1，128 KB Flash |
| SWD | 4000 kHz，目标电压 3.27 V，DPIDR `0x6ba02477`，8 断点 / 4 观察点 |
| 固件 | `examples/STM32H750VBTX/Debug/AsyncRunningTime.elf`（已在 Flash 中，向量表 SP=`0x24080000`） |
| 工具 | CubeIDE 1.15.1 自带 `ST-LINK_gdbserver` 7.7.0 + `arm-none-eabi-gdb` 12.3 + `STM32_Programmer_CLI` |

结论：**可以接入**。一键脚本（等价 CubeIDE 的 `AsyncRunningTime Debug` 启动配置）：

```powershell
.\tools\debug-h750.ps1                                                              # 起 server 并进交互式 GDB
.\tools\debug-h750.ps1 -GdbArgs '-batch','-ex','info registers pc sp','-ex','detach' # 一次性检查
```

实测通过的链路：halt 于 `Reset_Handler`（PC=`0x08001580`、SP=`0x24080000`）→ 硬件断点 `main`（`0x080011B0`，main.c:298）→ `continue` 命中 → `bt` / `step` / 寄存器与内存读写 → `detach` 后固件继续运行。

手动等价命令：

```powershell
$gs = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.stlink-gdb-server.win32_2.1.300.202403291623\tools\bin\ST-LINK_gdbserver.exe'
$cp = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.cubeprogrammer.win32_2.1.201.202404072231\tools\bin'
& $gs -p 61234 -l 1 -d -z 61235 -m 0 -k -cp $cp    # 等到输出 "Waiting for debugger connection"
# 另开终端（用 CubeIDE 插件里的 arm-none-eabi-gdb）：
arm-none-eabi-gdb examples/STM32H750VBTX/Debug/AsyncRunningTime.elf -ex "target remote 127.0.0.1:61234"
```

注意：

- **等服务器就绪再连 GDB**：GDB 连接超时很短，而 `ST-LINK_gdbserver` 打开 ST-LINK 并 halt 目标要数秒；抢跑会报 `127.0.0.1:61234: Connection timed out`（脚本按 "Waiting for debugger connection" 日志行判断就绪）。
- 参数含义：`-d` SWD、`-m 0` 选 Cortex-M7、`-k` 连接时复位（≈ CubeIDE 的 connect under reset）、`-cp` 指向 CubeProgrammer 的 `bin`（CubeIDE 插件自带或独立安装的 2.23 实测都可用）。
- 独立安装的 `STM32_Programmer_CLI 2.23` 适合单独做烧录/内存检查：`-c port=SWD -r32 <addr> <count>`、`-u <addr> <size> <file>`、`-c port=SWD mode=UR`（connect under reset）。
- **OpenOCD 这条路本机走不通**：CubeIDE 自带 OpenOCD 0.12 用 `interface/stlink.cfg` 会 `Infinite eval recursion`；换 `interface/stlink-dap.cfg`（需 `-c "set AP_NUM 0"`）能连上 DAP（DPIDR、Cortex-M7 r1p1 正常），但 `halt` 超时（`target was in unknown state when halt was requested`）。真机调试请走上面的 gdbserver 链路。
- 调试前先在 CubeIDE 里 Build，确保 `Debug/*.elf` 与源码同步，否则断点行号会漂。
- **一个 gdbserver 进程只服务一次 GDB 连接**：`detach` 后在同一 server 上再连 GDB 会 `Connection timed out`（脚本在 GDB 退出后即关掉 server，下次重新运行即可）。
- **这里接入 = 复位后从头调试，不是热附加**：带 `-k`（connect under reset）或普通 attach 都会看到 PC 停在 `Reset_Handler`，因为 ST-LINK 连接时默认复位目标；要热附加到运行中的固件需要关掉 reset-on-connect（本次未验证）。
- `detach` 后目标确实在跑：用 `-c port=SWD mode=hotplug -r32 0xE000EDF0 1` 读 DHCSR 得 `0x01050000`（C_HALT=0、S_SLEEP=1），SysTick `VAL`（`0xE000E018`）连续两次读数不同；也就是说示例固件空闲时停在 WFI，后续若要调试低功耗/休眠相关行为，需要先打开 DBGMCU 的 sleep/stop debug 位。
