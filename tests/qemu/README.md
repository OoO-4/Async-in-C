# QEMU 裸机测试骨架（MPS2-AN385 / Cortex-M3）

本目录提供一个**最小可运行**的 Cortex-M3 裸机固件与自动化脚本，用于：

- 验证本仓库在无 `arm-none-eabi-gcc` 的环境下，能用 **Zig 自带 clang/lld** 交叉编译 Cortex-M3 裸机代码；
- 验证 `link.ld` 内存布局、启动代码（向量表 + `Reset_Handler`）与 **ARM semihosting** 在 QEMU 中确实工作；
- 作为后续协程库裸机测试的冒烟骨架：`run.ps1` 用「固定输出 + 进程退出码」做断言，可直接放进 CI。

已验证目标机：`qemu-system-arm -M mps2-an385`（ARM MPS2 AN385，Cortex-M3，ARMv7-M）。

## 目录结构

| 文件 | 说明 |
| --- | --- |
| `an385/startup.c` | 16 项 Cortex-M3 向量表（初始 MSP、`Reset_Handler`、其余异常 → `Default_Handler` 死循环）；`Reset_Handler` 复制 `.data`、清零 `.bss` 后调用 `main()` |
| `an385/link.ld` | MPS2-AN385 链接脚本：FLASH/ZBT SSRAM1 `0x00000000` 4 MiB（向量表 + 代码 + `.data` LMA），SRAM `0x20000000` 4 MiB（`.data`/`.bss`/栈）；`ENTRY(Reset_Handler)`，栈顶 `0x20400000` |
| `an385/semihosting.c/.h` | ARM semihosting：Thumb 下 `bkpt 0xAB`，r0=操作号、r1=参数；实现 `sh_puts()`（SYS_WRITE0=0x04）与 `sh_exit()`（SYS_EXIT=0x18） |
| `an385/main.c` | 通过 semihosting 打印 `QEMU-HARNESS-OK`，再 SYS_EXIT 退出（退出码 0） |
| `an385/build.ps1` | 构建脚本，成功输出 `an385/firmware.elf` |
| `an385/run.ps1` | 先构建、再运行 QEMU，断言输出含 `QEMU-HARNESS-OK` 且 QEMU 退出码为 0 |
| `an385/out/` | 构建缓存（Zig cache）、目标文件与 QEMU 日志；已 gitignore |
| `.gitignore` | 忽略 `an385/out/`、`an385/.zig-cache/` |

## 依赖

| 依赖 | 版本 / 位置 |
| --- | --- |
| Zig（提供 clang + lld） | `0.14.0-dev.2456+a68119f8f`，`C:\Users\32655\Desktop\Github\Async-in-C-\.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe` |
| QEMU | `9.2.4`（xPack），`.tools\xpack-qemu-arm-9.2.4-1\bin\qemu-system-arm.exe` |
| 环境脚本 | `.tools\env.ps1`（把上述工具加入 PATH；两个脚本都会自动 dot-source） |

无需 `arm-none-eabi-gcc`。脚本兼容 Windows PowerShell 5.1 与 PowerShell 7。

## 快速开始

```powershell
# 可选：手动加载工具链 PATH；build.ps1 / run.ps1 内部也会自动加载
. .\.tools\env.ps1

# 构建，输出 tests\qemu\an385\firmware.elf
.\tests\qemu\an385\build.ps1

# 构建 + 运行 QEMU + 断言
.\tests\qemu\an385\run.ps1

# 冷构建（删除 out/ 与 firmware.elf）
.\tests\qemu\an385\build.ps1 -Clean
```

退出码约定：

| 脚本 | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `build.ps1` | `firmware.elf` 构建成功 | 编译/链接失败 | 配置或工具链缺失 |
| `run.ps1` | 通过（输出 + 退出码均正确） | 运行失败/断言失败/超时 | 配置或工具链缺失 |

## 已验证命令与实际结果

验证时间：2026-12-13（本机），Zig `0.14.0-dev.2456+a68119f8f`，QEMU `9.2.4`。

### 1) `build.ps1`

```powershell
.\tests\qemu\an385\build.ps1
```

实际输出（退出码 **0**）：

```text
[build] zig 0.14.0-dev.2456+a68119f8f
[build] cc   startup.c
[build] cc   semihosting.c
[build] cc   main.c
[build] link firmware.elf

[build] OK   C:\Users\32655\Desktop\Github\Async-in-C-\tests\qemu\an385\firmware.elf
[build]      size = 1068 bytes, e_entry = 0x00000041
```

### 2) `run.ps1`

```powershell
.\tests\qemu\an385\run.ps1
```

实际输出（退出码 **0**）：

```text
[build] zig 0.14.0-dev.2456+a68119f8f
[build] cc   startup.c
[build] cc   semihosting.c
[build] cc   main.c
[build] link firmware.elf

[build] OK   C:\Users\32655\Desktop\Github\Async-in-C-\tests\qemu\an385\firmware.elf
[build]      size = 1068 bytes, e_entry = 0x00000041

[run] qemu: ...\qemu-system-arm.exe -M mps2-an385 -nographic -monitor none -semihosting -kernel ...\firmware.elf
[run] QEMU exit code: 0 (elapsed 0.16 s)
[run] captured output:
[run]   QEMU-HARNESS-OK

[run] PASS: "QEMU-HARNESS-OK" observed and QEMU exited with code 0
```

### 3) 手工等价命令（两阶段构建）

```powershell
$zig = 'C:\Users\32655\Desktop\Github\Async-in-C-\.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe'
Set-Location tests\qemu\an385

# 阶段 1：按 Cortex-M3 / Thumb 编译（arm-none-eabi-gcc 不可用，用 Zig clang）
& $zig cc -target arm-freestanding-eabi -mcpu=cortex_m3 -mthumb -Os -nostdlib -g0 -ffreestanding `
    -c startup.c -o out\obj\startup.o
& $zig cc -target arm-freestanding-eabi -mcpu=cortex_m3 -mthumb -Os -nostdlib -g0 -ffreestanding `
    -c semihosting.c -o out\obj\semihosting.o
& $zig cc -target arm-freestanding-eabi -mcpu=cortex_m3 -mthumb -Os -nostdlib -g0 -ffreestanding `
    -c main.c -o out\obj\main.o

# 阶段 2：链接（故意不带 -mcpu/-mthumb，原因见“已知问题”第 1 条）
& $zig cc -target arm-freestanding-eabi -nostdlib -g0 `
    out\obj\startup.o out\obj\semihosting.o out\obj\main.o `
    -Wl,-e,Reset_Handler -Wl,-T,link.ld -Wl,--gc-sections -Wl,--strip-debug `
    -Wl,-z,max-page-size=4 -o firmware.elf

# 运行（-semihosting 使 bkpt 0xAB 被 QEMU 捕获）
qemu-system-arm -M mps2-an385 -nographic -monitor none -semihosting -kernel firmware.elf
```

实际结果：

- `firmware.elf` = **1068 字节**，ELF32 ARM 可执行文件，`e_entry = 0x00000041`（`Reset_Handler`，带 Thumb 位）。
- 向量表第 0 字 = `0x20400000`（初始 MSP = SRAM 顶），第 1 字 = `0x00000041`（`Reset_Handler`），其余异常向量指向 `Default_Handler`（`0x0000009D`）。
- QEMU **stderr** 输出 `QEMU-HARNESS-OK`，QEMU 进程**退出码 0**（stdout 为空）。

## 设计说明

- **向量表**：位于地址 `0x00000000`，用 `KEEP(*(.isr_vector))` 防止被 `--gc-sections` 删除。Cortex-M3 复位时硬件从地址 0 读取初始 MSP、从 `0x00000004` 读取复位向量，因此无需 bootloader。
- **启动流程**：`Reset_Handler` 把 `.data` 从 FLASH LMA 复制到 SRAM，清零 `.bss`，随后调用 `main()`；`main()` 不返回（semihosting `SYS_EXIT`）。
- **semihosting**：Thumb 下没有 SVC 约定，使用 `bkpt 0xAB`；操作号在 r0、首参在 r1，结果在 r0。`sh_exit(0)` 传入 reason `ADP_Stopped_ApplicationExit (0x20026)`，QEMU 据此以退出码 0 结束；非零 status 作为 reason 透传。
- **内存布局**：`FLASH` `0x00000000` 4 MiB（ZBT SSRAM1），`SRAM` `0x20000000` 4 MiB；初始 MSP `0x20400000`。

## 已知问题与处理办法

1. **Zig 0.14.0-dev.2456 的 compiler_rt 在 Thumb2 目标下汇编失败**：链接是若带 `-mcpu=cortex_m3 -mthumb`，Zig 会为 Thumb 目标重建 compiler_rt，其 `__clzsi2` 的 ARM 态内联汇编（`movne r0, r2`）触发
   `error: <inline asm>:14:2: predicated instructions must be in IT block`。
   处理：**两阶段构建**——源文件仍按 cortex_m3/Thumb 编译；链接阶段省略 `-mcpu/-mthumb`，让 compiler_rt 按 target triple 默认 CPU 汇编成功，未使用的部分再由 `--gc-sections` 丢弃（最终 ELF 仅 1068 字节，无 compiler_rt 代码）。`zig cc` 不转发 zig 的 `-fno-compiler-rt`，故只能这样规避。
2. **`zig cc` 不支持 `-Wl,-Map=out.map`**：报 `unsupported linker arg: -Map`，因此不生成 `.map`（如需可后续用 `zig objdump`/自写解析，本骨架不需要）。
3. **体积控制**：lld 默认 64 KiB 文件对齐 + compiler_rt 的 DWARF 会让 ELF 达到 681 KB；脚本用 `-Wl,--strip-debug` 与 `-Wl,-z,max-page-size=4` 将其压到 1068 字节。
4. **Zig 全局缓存不可写**：默认缓存在 `%LOCALAPPDATA%\zig`，受限环境下会报 `AccessDenied`；脚本把`ZIG_GLOBAL_CACHE_DIR` / `ZIG_LOCAL_CACHE_DIR` 重定向到 `an385/out/zig-cache-*`，不会写用户目录。
5. **`zig build-exe -fno-compiler-rt` 在本机报 `UnableToSpawnSelf / unable to spawn LLD`**：因此统一用 `zig cc` 链接，不采用 build-exe 方案。
6. **PowerShell 5.1 参数陷阱**：`-Wl,-T,link.ld` 这类含逗号的参数在 PowerShell 中会被当作数组分隔符，必须用引号/参数数组传递；脚本内部统一用参数数组调用原生命令。
7. **QEMU semihosting 输出走 stderr**：`run.ps1` 同时捕获 stdout 与 stderr 再断言，日志保存在 `an385/out/qemu.stdout.log` / `qemu.stderr.log`。

## 后续使用

在 `main.c` 中替换/追加协程库测试代码即可复用本骨架；`run.ps1` 的「输出断言 + 退出码」模式可直接用于 CI。新增测试若需要更多 RAM/中断，可扩展 `link.ld` 区域与 `startup.c` 向量表（当前 `Default_Handler` 为死循环，可在其中加入 `sh_puts` 便于定位异常）。

## 9. 验证状态的补充（2026-12-13 第二轮）

- 条件回调已改为整型参数 ool (*)(size_t index, size_t user)：index 用于 switch-case 生成 O(1) 跳转表，user 存用户上下文。
- 静态 TCB 接口：`Async_TaskCreateStatic(AsyncTcbStorage *storage, AsyncTaskFn fn)`；v2.3 不再需要任务私有栈。
- 运行级仿真的编译器前提：`async` 帧迁移要求协程局部变量按 r7 帧指针寻址；GCC 已验证，clang/Zig 的 SP 相对寻址会导致迁移后局部变量失效，因此 `an385_lib` 运行测试只提供 GCC 构建。
- `asyncFast` 使用共享栈、不迁移帧，要求严格 LIFO；`an385_lib` 中包含嵌套 fast 任务的顺序验证。
  当前以 host 单测 + 编译矩阵 + QEMU 板级骨架 + 真机 GDB 链路为验证组合，库运行级 QEMU 测试待 gcc 或独立栈方案。
- 真机调试链路实测记录见 [docs/TOOLS.md](../../docs/TOOLS.md) §8（ST-LINK/V2 + STM32H750）。
