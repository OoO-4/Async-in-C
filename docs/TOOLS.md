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
| **L1 host 单测** | `tests\run-tests.ps1` | 定时器队列、时间戳三域解码/多读不变量/旧方案回退对比/长期域进位 | ✅ 219 checks, 0 failed |
| **L2 GCC 编译矩阵** | `powershell -File tests\compile\matrix-gcc.ps1` | 7 个源文件 × 5 内核（M0/M0+/M3/M4/M7） | ✅ 35/35（arm-none-eabi-gcc 12.3.1） |
| **L2 Zig/clang 编译矩阵** | `powershell -File tests\compile\matrix.ps1` | 6 个源文件 × 5 内核 | ✅ 30/30 |
| **QEMU 裸机骨架** | `.\tests\qemu\an385\run.ps1` | 向量表/链接脚本/semihosting 输出与退出链路 | ✅ PASS |
| **QEMU 调度/等待运行（GCC）** | `.\tests\qemu\an385_lib\run.ps1` | Yield 并发、Notify 条件等待、纯超时、组合等待、asyncFast、静态 TCB、迁移任务、DebugInfo | ✅ PASS |
| **QEMU 调度/等待运行（Zig/clang）** | `.\tests\qemu\an385_lib\run-zig.ps1` | 同一测试逻辑，clang 代码生成（验证挂起路径不依赖编译器局部变量寻址） | ✅ PASS |
| **QEMU 时间戳竞争** | `.\tests\qemu\an385_time\run.ps1` | SysTick 持续打断下高频读 `Async_Now` 的单调性/回退/重试/兜底 | ✅ PASS（约 4900 万读，0 回退） |
| **L3 真机 DWT/耗时/占用** | `.\examples\bench\h750\run.ps1` / `.\examples\bench\freertos_h750\run.ps1` | STM32H750 RAM 加载：Cache 开/关、Yield/条件/延时/组合等待、FreeRTOS 同逻辑对比 | ✅ 实测完成（§13.2） |
| **L3 真机调试** | `.\tools\debug-h750.ps1` | ST-LINK + STM32H750：复位/halt/断点/step/寄存器/内存 | ✅ 实测通过（§8） |

**v2.2 架构变更（重要）**

- 每任务私有栈：堆任务 `malloc(TCB+ASYNC_TASK_STACK_SIZE)`；静态任务用户提供栈；
- 上下文切换只保存/恢复 SP/FP/PC（`AsyncContext_SwitchTo`）；
- 挂起宏 `Async_Yield/Wait/WaitAt/WaitFor` 强制内联，恢复后先 `AsyncPort_ClobberRegisters()`
  再读取任何局部变量（否则 clang 会把 waitable 保存在 r4-r11，而切换不保存这些寄存器）；
- 因此挂起路径不再要求局部变量 r7 相对寻址：GCC 与 Zig/clang 的 QEMU 运行测试均通过；
- 中断侧 Notify 只置 `pending` + 推无锁唤醒环；调度器/等待链表/定时器全部任务上下文操作。

**运行级验证边界（重要）**：v2 的**挂起/帧迁移**路径要求编译器把协程局部变量按帧指针寻址。
实测（`tests/compile/fp_probe.c`，见 §10）：

| 编译器/选项 | 局部变量寻址 |
| --- | --- |
| arm-none-eabi-gcc `-Os -fno-omit-frame-pointer` | `[r7]` |
| arm-none-eabi-gcc `-Os -fomit-frame-pointer` | `[sp]` |
| Zig/clang `-Os/-O0 -fno-omit-frame-pointer`（含 `-Xclang -mframe-pointer=all`） | `[sp]` |

因此：
1. QEMU 调度运行测试只覆盖"任务体不挂起"的创建/派发/退出与系统恢复，**不等价于 `Async_Wait`/`Async_Yield` 挂起-恢复**
   （挂起路径在 GCC 构建下仍可能在恢复时用到与 SP 相关的调用者帧，详见 §11 限制说明）；
2. 跨挂起点、多任务并发的运行行为仍以真机/后续 v2.1（每协程独立栈 + 保存/恢复 SP）为准。

### 4.1 编译矩阵（Zig/clang）

```powershell
. .\.tools\env.ps1
powershell -File tests\compile\matrix.ps1                            # 默认 src\*.c
powershell -File tests\compile\matrix.ps1 -Sources selftest.c        # 脚本自检（5/5）
```

目标矩阵：`cortex-m0` / `cortex-m0plus` / `cortex-m3` / `cortex-m4` / `cortex-m7`，输出在 `tests/compile/out/`。

### 4.2 编译矩阵（arm-none-eabi-gcc）

```powershell
# 默认使用 STM32CubeIDE 1.15.1 自带 GCC 12.3.1；路径可用 -GccPath 覆盖
powershell -File tests\compile\matrix-gcc.ps1
# 只编译单个文件 / 指定 include
powershell -File tests\compile\matrix-gcc.ps1 -Sources src\async_time.c
```

实现要点：脚本用 .NET `ProcessStartInfo` + 引号拼装调用参数（PowerShell 5.1 无 `ArgumentList`；
且 `'-mcpu=' + $cpu, '-mthumb'` 这类数组元素会因逗号优先级被拼接，必须给每个 `+` 表达式加括号）。
输出日志在 `tests/compile/out-gcc/logs/<target>/`。

### 4.3 QEMU 裸机骨架

```powershell
.\tests\qemu\an385\build.ps1     # 编译 startup.c + semihosting.c + main.c
.\tests\qemu\an385\run.ps1       # 构建并运行，断言输出 QEMU-HARNESS-OK 且退出码 0
```

骨架覆盖：Cortex-M3 向量表（SP=0x20400000）、FLASH/SRAM 链接脚本、`.data/.bss` 初始化、semihosting `bkpt 0xAB` 输出/退出。
构建使用 Zig 两阶段链接（规避 Zig 0.14 compiler_rt 的 Thumb2 汇编 bug），细节见 `tests/qemu/an385/build.ps1` 头部注释。

### 4.4 QEMU 调度运行测试（an385_lib）

```powershell
.\tests\qemu\an385_lib\run.ps1
```

用 arm-none-eabi-gcc 构建；覆盖 `Async_Start` → 入口任务创建堆/静态 TCB → 任务依次执行并自然返回 →
`AsyncScheduler_TaskExit` 摘除 → 系统任务经 SysTick 唤醒后继续调度 → `Async_GetDebugInfo` 断言 → 退出。

**关键经验**：调度循环恢复标签如果写在 `for(;;)` 之前，GCC 会做循环旋转，把 `&&label` 解析到
WFI 块；无中断时系统任务恢复会永久睡死。该测试用 SysTick 唤醒解决；生产环境本来就有 1ms tick。
（标签位置、`-O` 变化下都可能发生，排查方法见 §10。）

### 4.5 QEMU 时间戳竞争测试（an385_time）

```powershell
.\tests\qemu\an385_time\run.ps1
```

固件只启动时基（SysTick 1ms）而不启动调度器：高频 `Async_Now()`/`Async_NowBase()` 读取并统计
回退次数、最大回退量、无效采样、seqlock 重试/兜底、tick 数；DWT 在 QEMU 中未模拟（`available=0`）。
当前结果：30273882 次读取，0 回退，0 无效采样，1250 次重试，0 兜底，3003 tick。



---

## 5. 验证流程建议（理论 → 仿真 → 实物）

1. **静态/理论验证**：接口约束、注释契约、编译期断言（`_Static_assert`）、编译矩阵（M0/M0+/M3/M4/M7，GCC + Zig/clang）；
2. **host 单元测试**：与硬件无关的算法（定时器队列、时间戳三域解码与竞争重试、链表/状态机）；
3. **QEMU 仿真**：板级启动链路、调度器基本派发/退出、时间戳在 tick 打断下的单调性；
4. **实物调试**：ST-LINK + STM32H750 接入 GDB（§8），用 DWT CYCCNT 测真实周期（§9）；
5. **回归**：把上述命令接 CI（编译矩阵 + host 单测 + QEMU 测试 + size 报告）。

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
powershell -File tests\compile\matrix-gcc.ps1
.\tests\qemu\an385\run.ps1
.\tests\qemu\an385_lib\run.ps1
.\tests\qemu\an385_time\run.ps1

# 真机（ST-LINK + STM32H750，见 §8/§9）
.\tools\debug-h750.ps1
.\examples\bench\h750\run.ps1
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

---

## 9. 真机 DWT 基准（STM32H750，RAM 加载，不写 Flash）

### 9.1 目标与原理

在真实 Cortex-M7 上测：

- `Async_Now()` 的周期开销（含 seqlock 检查、64 位运算、硬件计数器读取）；
- 1 ms tick 中断处理开销；
- tick 中断持续打断下时间戳是否出现**竞争回退**。

做法：把固件 ELF **加载到 AXI SRAM（0x24000000）**，用 GDB 设置 SP/PC 后直接运行，Flash 一个字节都不写。
时基用 TIM2 递增计数（低 16 位作为硬件域），update 中断 1 ms；周期计数用 DWT CYCCNT。
结果写入固定地址 `0x24040000`（`.result` 段），由 GDB 读回。

### 9.2 一键运行

```powershell
.\examples\bench\h750\run.ps1
# 指定 gdb server 端口 / 超时
.\examples\bench\h750\run.ps1 -Port 61234 -TimeoutSeconds 120
```

脚本流程：构建 `bench.elf` → 起 `ST-LINK_gdbserver`（connect under reset）→ GDB `load` 到 RAM →
设 `SP=0x24080000`、`PC=Reset_Handler|1` → 在 `bench_done` 下断点并 `continue`（约 3 s）→ 读结果块 →
**恢复原 Flash 固件复位向量**（`0x08000000/0x08000004`，实测 PC=`0x08001581`）→ `detach`，目标重新运行原固件。

### 9.3 实测结果（2026-12-13，HSI 64 MHz）

| 项目 | 值 |
| --- | --- |
| DWT 每 1 ms tick 周期数 | 64000（= 64 MHz，与 HSI 一致） |
| `Async_Now()` | min 242 / avg 248 cycles ≈ 3.8/3.9 µs |
| TIM2 ISR（含 tick 回调） | min 177 / max 223 cycles ≈ 2.8–3.5 µs |
| 单调性压测 | 596397 次读取，0 回退、0 兜底、2101 次 seqlock 重试 |
| 原固件复位向量恢复 | `SP=0x24080000`、`PC=0x08001581`，detach 后原固件继续运行 |

原始输出示例：

```
RES magic=44575442 cfsr=00000000 cpu_khz=64000 now_min=242 now_avg=248 isr_min=177 isr_max=223 reads=596397 rollbacks=0 max_back=0 retries=2101 fallbacks=0 ticks=2556
```

### 9.4 采坑清单（RAM 加载 + DWT + GDB）

1. **VTOR 必须改**：ELF 的向量表在 `0x24000000`，但复位后 VTOR=0；不设 `SCB->VTOR` 时 TIM2 中断会按 Flash 的旧向量表跑（表现为卡死/不打印/断点不命中）。`startup.c` 在 `Reset_Handler` 里写 `0xE000ED08` 并 `dsb; isb`。
2. **DWT 解锁**：M7 需要 `CoreDebug->DEMCR |= TRCENA`、`DWT->LAR = 0xC5ACCE55`、`DWT->CYCCNT=0`、`DWT->CTRL |= CYCCNTENA`；QEMU 没有 DWT（脚本里 `available=0`）。
3. **不能用 sleep 等完成**：GDB 批处理里 `continue &` + `interrupt` 在 ST 的 gdbserver 上不稳定（报 "Cannot execute this command while target is running"）；在固件里加 `bench_done` 标记函数，GDB `break bench_done` + `continue` 阻塞到完成最可靠。
4. **GDB 脚本/路径**：Windows 下 `-x` 脚本用 UTF-8 **无 BOM**；`-ex "file C:\..."` 里的反斜杠会被 GDB 当转义吃掉，ELF/脚本用 `/` 或绝对路径 + 正斜杠。
5. **一个 gdbserver 只服务一次 GDB 连接**：每次运行重新起 server。
6. **恢复原固件**：读 Flash 的 SP/PC 并写回后再 `detach`；否则 detach 后目标会继续跑 RAM 里的基准。
7. **TIM2 时钟未知**：用"实测每 tick 的 DWT 周期数"反推计数频率（本机 64000 → HSI 64 MHz），不要假设 64 MHz 直接用。

---

## 10. 帧指针约束实测（编译器能否强制"局部变量走 r7"）

`tests/compile/fp_probe.c` 是一个带不可内联调用、局部变量跨调用存活的探针；分别用 GCC/Zig 编译成汇编后统计
函数体内 `[sp, #...]` 与 `[r7, #...]` 的内存访问条数：

| 编译器 / 选项 | mem[sp]（SP 相对） | mem[r7]（FP 相对） |
| --- | --- | --- |
| gcc `-Os -fno-omit-frame-pointer` | 0 | 3 |
| gcc `-O0 -fno-omit-frame-pointer` | 0 | 19 |
| gcc `-Os -fomit-frame-pointer` | 3 | 0 |
| gcc `-Os -fno-omit-frame-pointer -fno-optimize-sibling-calls` | 0 | 3 |
| Zig/clang `-Os -fno-omit-frame-pointer` | 5 | 0 |
| Zig/clang `-O0 -fno-omit-frame-pointer` | 88 | 0 |
| Zig/clang `-Os -Xclang -mframe-pointer=all`（Zig 需经 `-Xclang`） | 5 | 0 |

结论：

- **没有"允许/禁止帧指针优化"的开关能强制局部变量用 r7 寻址**；
  `-fno-omit-frame-pointer` 只是维护 r7 链（内核 `AsyncPort_ReadFP()` 依赖它），
  GCC 在此探针上恰好把局部变量放 r7，clang/Zig 无论 `-Os/-O0/-mframe-pointer=all` 都放 SP；
- Zig 的 `cc` 直接传 `-mframe-pointer=all` 会报 unknown argument，必须 `-Xclang -mframe-pointer=all`（本机 Zig 0.14.0-dev）；
- **v2.2 更新**：每任务已有私有栈，挂起宏保存/恢复 SP/FP/PC，恢复后先 clobber 再读局部变量，
  因此**不再要求局部变量走 r7**；上表只说明"不能强制局部变量 r7 寻址"这一事实。
  v2.2 已用 GCC 与 Zig/clang 分别构建并通过 QEMU 调度/等待运行测试（§13），
  `-fno-omit-frame-pointer` 仅为维护挂起宏使用的 r7 帧链。

复现命令（PowerShell）：

```powershell
. .\.tools\env.ps1
gcc = 'C:\Program Files\ST\STM32CubeIDE_1.15.1\STM32CubeIDE\plugins\com.st.stm32cube.ide.mcu.externaltools.gnu-tools-for-stm32.12.3.rel1.win32_1.0.100.202403111256\tools\bin\arm-none-eabi-gcc.exe'
& $gcc -mcpu=cortex-m3 -mthumb -Os -fno-omit-frame-pointer -ffreestanding -S tests\compile\fp_probe.c -o fp.s
# 统计 probe_frame_pointer 函数体：Select-String '\[sp' / '\[r7'（详见脚本历史）
```

---

## 11. 时间戳三域竞争：问题、修复与实测

### 11.1 竞争来源

时间戳 = 长期域 bit[63:32] + 软件高速域 bit[31:16] + 硬件域 bit[15:0]。
旧实现（v1 思路）：

1. 读软件低 32 位 `before`；
2. 读硬件计数；
3. 再读软件低 32 位 `after`；
4. 若 `before != after` 认为发生 tick，把硬件小数清零、用 `before`；否则尝试从低 2 位编码还原小数。

漏洞：tick 可能发生在"读完 before/硬件计数之后、读高 32 位之前"，也可能在解码阶段混入新世代低 2 位；
结果是**相邻两次读数出现回退**（最多约 1 ms），或长期域与小数域不同代。host 单测
`test_time_legacy_scheme_rollback` 已把该回退固化为可复现用例。

### 11.2 修复（seqlock）

- 写侧（tick ISR）：`seq++`（奇数）→ DMB → `current_time += 1ms` → DMB → `seq++`（偶数）；
- 读侧：`s1=seq`，读 low/high、硬件计数，`s2=seq`；只有 `s1==s2 && s2 为偶` 才认为三域同代，否则重试（≤8 次）；
- 重试耗尽：任务上下文进入短临界区（tick 被屏蔽）再读，保证同代；中断上下文无法保证时退化为纯软件域并置
  `valid=false`，**不返回混代值**；`Async_TimeGetStats()` 暴露 retries/fallbacks 诊断计数。

解码公式不变：`value = ((high<<32)|low & ~0xFFFF) | ((counter * cycle) >> 15)`，`cycle=(1<<31)/counter_khz`，
计数器越界时钳位到 `0xFFFF`，避免进位污染毫秒域。

### 11.3 实测

| 平台 | 条件 | 结果 |
| --- | --- | --- |
| QEMU mps2-an385（M3，25 MHz） | SysTick 1 ms 持续打断，30273882 次 `Async_Now()` | 0 回退、0 无效采样、1250 次重试、0 兜底、3003 tick |
| STM32H750（M7，HSI 64 MHz） | TIM2 1 ms tick，596397 次 `Async_Now()` | 0 回退、0 兜底、2101 次重试、2556 tick |
| host 单测 | 合成采样/旧方案对比/长期域进位 | 0 failed（159 checks） |

---

## 12. 调试友好性清单

已提供的可观测点：

| 接口/手段 | 用途 |
| --- | --- |
| `Async_GetDebugInfo(&info)` | 当前任务、就绪/运行队列长度、定时器数、tick、时间戳 retries/fallbacks |
| `Async_TimeGetStats()` / `Async_TimeResetStats()` | 时间戳竞争诊断（正常 fallbacks=0） |
| 全局 `async_kernel`（非 static） | GDB 直接看 `current_time`、`time_seq`、`running`、`ready_head` 等 |
| 内部弱符号 `Async_DebugHook(event, a, b)` | 调试固件定义强符号即可跟踪任务退出/切换事件（默认空实现） |
| `AsyncPanicHook` / HardFault 下 CFSR dump | 致命错误定位 |
| DWT CYCCNT 插桩 | 测 `Async_Now`、ISR、tick 周期（`examples/bench/h750`） |

GDB 工作流建议（RAM 加载，零 Flash 风险）：

1. `.\tools\debug-h750.ps1` 起 server + GDB；
2. `load examples\bench\h750\bench.elf`（或任意 ELF）→ `set $sp` / `set $pc`；
3. 断点优先用**完成标志函数**（如 `break bench_done`）而不是 sleep+interrupt；
4. 结束后恢复 Flash 复位向量再 `detach`；
5. 看时间戳问题先读 `Async_TimeGetStats()` 和 `async_kernel.time_seq`（奇数=ISR 更新中），再下断点看 `current_time`。

v2.2：每任务私有栈 + 挂起宏保存 SP/FP/PC，GCC 与 Zig/clang 的 QEMU 运行测试均通过；无需帧迁移。
上下文切换的调试可见性依赖 `Async_DebugHook` 与 `async_kernel` 字段，不是完整 RTOS 级 trace。


---

## 13. v2.2 真机基准固件更新（2026-12-13）

`examples/bench/h750` 已改为验证 v2.2 调度器，而不是只测时间戳：

- 每任务私有栈（固件内 64 KiB 堆），创建 bench/peer/notifier 任务；
- 同一固件跑两遍：**Cache 关（复位默认）→ 打开 I/D-Cache**；
- 每遍测：
  - `Async_Now()` min/avg 周期；
  - 两任务 ping-pong `Async_Yield` 的单次切换平均周期；
  - 条件等待（Subject/Notify 唤醒）；
  - 延时等待（`Async_WaitFor(2ms)`）；
  - 组合等待（通知方延时 1ms + 10ms 超时）；
  - 时间戳单调性（每遍 5 万次读取，统计回退）；
- 结果写入 AXI SRAM 固定 0x24040000，GDB 在 `bench_done` 断点读回；结束后恢复原 Flash 复位向量。

**当前状态**：已重新插拔恢复 ST-LINK 并完成 Async/FreeRTOS 两套真机实测（数据见 §13.2）。
复跑命令：

```powershell
.\examples\bench\h750\run.ps1
```

注意：
- M7 的 `STRD/LDRD` 对 8 字节结构有对齐要求：`AsyncTimer`/`AsyncWaitable` 已加 `aligned(8)`；
- `AsyncWait_Finish` 在恢复后**先 clobber 再读局部变量**，否则 clang 会把 waitable 指针保存在
  不随切换保存的 r4-r11，导致 timer 指针变成代码地址；
- `AsyncScheduler_YieldCurrent` 在"只剩自己"时先切回系统任务，否则定时器/等待队列会饿死。

**帧指针约束更新**：v2.2 挂起路径不再依赖局部变量 r7 相对寻址，因为每个任务有独立栈，
挂起宏保存 SP/FP/PC；`-fno-omit-frame-pointer` 仍需保留（挂起宏用 r7 保存协程帧）。
§10 中关于 clang/Zig 的旧结论仅适用于 v2.1；v2.2 已用 Zig/clang 构建并跑通 QEMU 调度/等待测试。

### 13.1 RAM/ROM 同逻辑对比（2026-12-13，arm-none-eabi-size）

统一条件：Cortex-M7、RAM 加载、heap 均 16 KiB、任务栈约 1 KiB、Cache 配置相同。

| 项 | Async v2.2（`examples/bench/h750`） | FreeRTOS（`examples/bench/freertos_h750`） |
| --- | --- | --- |
| `.text` | 4876 B | 6160 B |
| `.data` | 4 B | 12 B |
| `.bss`（含 16 KiB heap） | 17288 B | 16768 B |
| 合计 | 22168 B | 22940 B |

说明：两者应用逻辑接近（Async 版额外含时间戳单调性统计）；FreeRTOS 版含 SysTick/FPU port 代码。
该表是 ROM/RAM 量级对比，真机耗时仍需 ST-LINK 恢复后由两个 `run.ps1` 采集。


### 13.2 真机实测结果（STM32H750，HSI 64 MHz，DWT CYCCNT，RAM 加载）

Async v2.2（`examples/bench/h750`）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I/D-Cache | off/off | on/on |
| Async_Now min/avg | 152/155 | 63/65 |
| TIM2 ISR min/max | 44/154 | 44/154 |
| 任务切换（每 Yield） | 181（2.8µs） | 60（0.9µs） |
| 条件等待 Notify | 1257（19.6µs） | 529（8.3µs） |
| WaitFor(2ms) | 191870（2998µs） | 191958（2999µs） |
| 组合等待（1ms+10ms） | 128719（2011µs） | 128268（2004µs） |

FreeRTOS（`examples/bench/freertos_h750`，Kernel f388a5c，ARM_CM7/r0p1 + heap_4）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| SysTick ISR min/max | 73/492 | 73/492 |
| 任务切换（taskYIELD） | 188（2.9µs） | 91（1.4µs） |
| 条件等待（二值信号量） | 3685（57.6µs） | 1848（28.9µs） |
| vTaskDelay(2ms) | 127914（1999µs） | 127956（1999µs） |
| 组合等待 | 63275（989µs） | 63693（995µs） |

结论：
- 上下文切换：Async 181/60 vs FreeRTOS 188/91 cycles；
- 条件等待唤醒：Async 1257/529 vs FreeRTOS 3685/1848 cycles（Async 约少 3 倍）；
- 延时类等待：Async 使用 16.16 时间戳 + 1ms tick 判定，2ms 请求实测约 3ms、1ms 通知约 2ms
  （最多 +1 tick 量化）；FreeRTOS vTaskDelay 按整数 tick 计数，2ms≈2ms、1ms≈1ms。
  这是超时语义差异，不是 CPU 执行开销；
- 两次真机运行均为 RAM 加载固件（不写 Flash），结束后恢复原 Flash 复位向量。
