# Async-in-C

[English](README.en.md) | 简体中文

> 用 **C 语言的同步语法**编写嵌入式异步/多任务程序：**协作式调度 + 按需私有栈 + 挂起点强制内联**。
> 面向单核 Cortex-M（Thumb），不使用关中断/硬件原子指令做上下文切换与同步。

**项目状态：实验原型（v0.2.0-dev，分支 `refactor/v2.2`）——不可用于生产环境。**
`main` 保留 v1 实现，`refactor/v2` 保留上一版 v2，`legacy/` 保留 v1 源码参考。

| 维度 | 状态 |
| --- | --- |
| 协作式调度 / 上下文切换 | ✅ 保存/恢复 SP、FP、PC；QEMU M3 运行验证 |
| 每任务私有栈 | ✅ 堆任务按需 `malloc`；静态任务由用户提供栈；无静态预留 |
| 挂起点（Yield/Wait/WaitAt/WaitFor） | ✅ 头文件宏强制内联，保存协程自身 FP/PC/SP |
| 等待/通知（Subject + Waitable） | ✅ 条件回调整型 index；ISR 只推无锁唤醒环，任务上下文处理 |
| 软件定时器 | ✅ host 单测 + QEMU 超时/组合等待运行验证 |
| 系统时钟 | ✅ 无锁三域多读；无分支记录函数；QEMU 4900 万次读取 0 回退 |
| 编译器 | ✅ arm-none-eabi-gcc 与 Zig/clang 均已通过 QEMU 运行测试 |
| 真机性能/占用/FreeRTOS 对比 | ✅ STM32H750 实测完成（Cache 开/关、四类等待、RAM/ROM） |
| 构建/测试 | ✅ host、GCC/Zig 编译矩阵、QEMU 4 套测试脚本；CI 待接入 |

## 1. 设计目标

- **协作式调度**：只在显式挂起点切换，切换不进中断；
- **按需私有栈**：堆任务创建时从堆分配私有栈（`ASYNC_TASK_STACK_SIZE`），静态任务由用户提供栈；
  不使用每任务静态预留，也不做跨任务共享栈/栈帧迁移；
- **同步写法**：`Async_WaitFor(&w, Async_Ms(500))` 像阻塞调用，实际是保存 SP/FP/PC 后挂起；
- **无中断禁用、无硬件原子**：中断侧只置软件标志/推无锁唤醒环；运行队列、等待链表、定时器队列全部在任务上下文操作；
- **统一等待**：条件等待、超时、组合等待共用等待对象与软件定时器；
- **可移植**：CPU/编译器相关代码收敛到 `port/`，内核不依赖 CMSIS/HAL。

## 2. 成本模型

| 操作 | 堆分配 | 栈拷贝 | 说明 |
| --- | --- | --- | --- |
| 任务创建（堆任务） | TCB + 私有栈 | 无 | `ASYNC_TASK_STACK_SIZE` 默认 512 字节，可配置 |
| 任务切换 / Yield | 无 | 无 | 保存/恢复 SP、FP、PC，O(1) |
| 等待挂起 / 通知唤醒 | 无 | 无 | 链表 O(1)；ISR 只推唤醒环 |
| 延时/组合等待 | 无 | 无 | 无序表 O(1) 插入 + 按需归并排序 |
| `Async_Now()` | 无 | 无 | 固定 4 次读 + 解码；边界退化 <1ms 且不回退 |

## 3. 目录结构

```
include/async/   公共接口（async.h 入口；挂起宏在 async_inline.h）
src/             内核：scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M 移植层（Thumb-1/2 通用；SP/FP/PC 读写、屏障）
port/host/       主机仿真移植层
tests/host/      host 单元测试（219 checks）
tests/compile/   GCC 矩阵（35/35）与 Zig/clang 矩阵（30/30）
tests/qemu/      an385 骨架 / an385_lib 调度运行（GCC + Zig 两套）/ an385_time 时间戳
examples/bench/     STM32H750 DWT 基准（任务切换/条件/延时/组合等待 + Cache 开关）
tools/           工具链安装、ST-LINK 调试脚本
examples/        STM32H750 示例（当前仍为 v1，迁移中）
legacy/          v1 实现（参考用，待移除）
```

## 4. 快速开始

### 4.1 环境要求

- **arm-none-eabi-gcc 或 Zig/clang**，必须 `-fno-omit-frame-pointer`（挂起宏保存 r7）；
- 挂起宏位于 `async_inline.h`，必须用在 `async` / `asyncFast` 定义的任务函数体内；
- 堆任务需要提供 `malloc/free`；可用 `ASYNC_ENABLE_HEAP=0` 关闭（仅静态任务）；
- 每任务私有栈：`-DASYNC_TASK_STACK_SIZE=...`（字节，默认 512）。

### 4.2 最小接线

```c
#include "async/async.h"

static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;               /* 1ms tick 中断里调用 g_tick_irq() */
}

static bool btn_cond(size_t index, size_t user)  /* index=0 初始检查，1..N 事件源 */
{
    (void)user;
    return *(bool *)(uintptr_t)user;
}

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

asyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);
        LED_Toggle();
    }
}
async_end

static void entry(void) { (void)Async_TaskCreate(app); }

int main(void) {
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);             /* 正常不返回 */
}
```

静态任务（无堆 TCB）需要用户提供栈：

```c
static AsyncTcbStorage tcb;
static uintptr_t stack[ASYNC_TASK_STACK_SIZE / sizeof(uintptr_t)];
Async_TaskCreateStatic(&tcb, stack, sizeof(stack), task_fn);
```

## 5. 接口清单

| 分组 | 接口 |
| --- | --- |
| 启动/调度 | `Async_Start`、`Async_TaskCreate`、`Async_TaskCreateStatic`、`Async_LoopHook`、`Async_IdleHook`、`Async_Panic`、`Async_GetDebugInfo` |
| 协程 | `async`/`asyncFast`/`async_end`、`Async_Yield`、`Async_YieldMigrate` |
| 等待/通知 | `AsyncSubject_Init`、`Async_Notify`、`Async_WaitInstall`、`Async_Wait`、`Async_WaitAt`、`Async_WaitFor`、`Async_WaitUninstall` |
| 时间 | `Async_SetTimebase`、`Async_Now`、`Async_NowBase`/`Async_TimeRecord`、`Async_Decode`、`Async_TimeDecodeSample`、`Async_Ms`、`Async_Us`、`Async_TimeGetStats` |
| 移植层 | `AsyncPort_*`（Cortex-M 实现；换 MCU 只改这一层） |

任务函数语法与旧版相同；`async` / `asyncFast` 现在都是普通函数定义，`async_end` 为空宏。

## 6. 已验证内容

| 验证 | 命令 | 结果 |
| --- | --- | --- |
| host 单测 | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC 编译矩阵 | `powershell -File tests\compile\matrix-gcc.ps1` | 35/35（M0/M0+/M3/M4/M7 × 7 源文件） |
| Zig/clang 编译矩阵 | `powershell -File tests\compile\matrix.ps1` | 30/30 |
| QEMU 调度/等待运行（GCC） | `.\tests\qemu\an385_lib\run.ps1` | **PASS**：Yield 并发、Notify 条件等待、纯超时、组合等待、asyncFast、静态 TCB、迁移任务、DebugInfo |
| QEMU 调度/等待运行（Zig/clang） | `.\tests\qemu\an385_lib\run-zig.ps1` | **PASS**（同一固件逻辑，clang 代码生成） |
| QEMU 时间戳竞争 | `.\tests\qemu\an385_time\run.ps1` | PASS：约 4900 万次读取，0 回退 |
| QEMU 板级骨架 | `.\tests\qemu\an385\run.ps1` | PASS |
| 真机 DWT/耗时/占用（STM32H750 @HSI 64MHz） | `examples\bench\h750\run.ps1`、`examples\bench\freertos_h750\run.ps1` | ✅ Async 与 FreeRTOS 同逻辑；Cache 开/关、Yield/条件/延时/组合等待全部实测（见 §6.2） |


### 6.1 RAM/ROM 占用对比（同 heap 16 KiB、任务栈 1 KiB、Cortex-M7）

| 项 | Async v2.2 | FreeRTOS 同逻辑 |
| --- | --- | --- |
| `.text` | 4876 B | 6160 B |
| `.data` | 4 B | 12 B |
| `.bss` | 17288 B | 16768 B |
| 合计 | 22168 B | 22940 B |

> 由 `arm-none-eabi-size` 统计 RAM 加载 ELF（heap 均 16 KiB、任务栈约 1 KiB）；两者应用逻辑接近但非逐指令相同。

### 6.2 真机 DWT 实测（STM32H750，HSI 64 MHz，DWT CYCCNT）

**Async v2.2**（`examples/bench/h750`，任务私有栈，DWT 测四类等待）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| `Async_Now()` min/avg | 152 / 155 cycles | 63 / 65 cycles |
| TIM2 1ms ISR min/max | 44 / 154 cycles | 44 / 154 cycles |
| 任务切换（每 Yield） | 181 cycles（2.8 µs） | 60 cycles（0.9 µs） |
| 条件等待（Notify 唤醒） | 1257 cycles（19.6 µs） | 529 cycles（8.3 µs） |
| 延时等待（请求 2 ms） | 191870 cycles（2998 µs） | 191958 cycles（2999 µs） |
| 组合等待（1 ms 通知 + 10 ms 超时） | 128719 cycles（2011 µs） | 128268 cycles（2004 µs） |
| 时间戳压测 | 100000 次读取，0 回退，11 次重试，0 兜底 | 同左 |

**FreeRTOS 同逻辑**（`examples/bench/freertos_h750`，Kernel `f388a5c`，ARM_CM7/r0p1 + heap_4）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| SysTick 1ms ISR min/max | 73 / 492 cycles | 73 / 492 cycles |
| 任务切换（每 taskYIELD） | 188 cycles（2.9 µs） | 91 cycles（1.4 µs） |
| 条件等待（二值信号量） | 3685 cycles（57.6 µs） | 1848 cycles（28.9 µs） |
| `vTaskDelay(2ms)` | 127914 cycles（1999 µs） | 127956 cycles（1999 µs） |
| 组合等待（1 ms 通知 + 10 ms 超时） | 63275 cycles（989 µs） | 63693 cycles（995 µs） |

**对比结论**：

- 上下文切换：Async 181/60 cycles，FreeRTOS 188/91 cycles（Cache 开时 Async 约快 34%）；
- 条件等待唤醒：Async 1257/529 cycles，FreeRTOS 3685/1848 cycles（Async 少约 3 倍）；
- 延时类等待：Async 以 16.16 时间戳+1ms tick 判定，请求 2ms 实测约 3ms、1ms 通知约 2ms（量化最多 +1 tick）；
  FreeRTOS 的 `vTaskDelay` 以整数 tick 计数为基准，2ms≈2ms、1ms≈1ms。该项属于**超时语义差异**，不是 CPU 执行开销；
- 全部真机运行在 RAM 加载固件中完成，未写 Flash，结束后恢复原固件复位向量。
## 7. 时间戳：无锁三域多读（无回退）

时间戳由长期域 bit[63:32]、软件高速域 bit[31:16]、硬件域 bit[15:0] 组成。
读取**不使用关中断**：

- 固定顺序读 `low_first → counter → low_second → high`；
- 两次低字相同：tick 内稳定，用硬件小数得到精确时间；
- 不同（读到 tick 边界）：退化为最新 tick 起点（误差 <1ms，**绝不回退**）；
- 正常 `Async_Now()` 在边界处最多重读 4 次；重试耗尽时返回安全下界并计入 `fallbacks`；
- `Async_TimeRecord()` 为**无分支、无循环**记录函数，供应用高确定性路径先记录后解码。

QEMU 实测：约 4900 万次读取，`rollbacks=0`。

## 8. 已知限制（重要）

1. **每任务私有栈需要设置大小**；当前无栈溢出检测/水位统计，过大/过小需用户按任务估算；
2. `async` / `asyncFast` 语义差别已消失（两者均为普通函数），保留宏仅为源码兼容；
3. 静态任务需用户提供栈，`Async_TaskCreateStatic` 签名与旧版不同；
4. 延时类等待的实测时长受 1 ms tick 量化影响（见 §6.2），不是执行开销；
5. `examples/STM32H750VBTX` 仍是 v1 接口，迁移中；
6. 无优先级、tickless、信号量等原语；无 CI/静态分析；`legacy/` 待清理。

## 9. 开发与测试

```powershell
# 工具链与命令
node tools/install-tools.mjs
. .\.tools\env.ps1
tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1          # Zig/clang 30/30
powershell -File tests\compile\matrix-gcc.ps1      # GCC 35/35

# QEMU（MPS2-AN385 / Cortex-M3）
.\tests\qemu\an385\run.ps1
.\tests\qemu\an385_lib\run.ps1                     # arm-none-eabi-gcc 构建
.\tests\qemu\an385_lib\run-zig.ps1                 # Zig/clang 构建
.\tests\qemu\an385_time\run.ps1

# 真机（ST-LINK 恢复后）：RAM 加载，不写 Flash
.\examples\bench\h750\run.ps1
.\tools\debug-h750.ps1
```

调试：`Async_GetDebugInfo()`、`Async_TimeGetStats()`、全局 `async_kernel`、内部弱符号
`Async_DebugHook`；GDB RAM 加载/DWT 流程见 [docs/TOOLS.md](docs/TOOLS.md)。

分支：`refactor/v2.2` 为当前开发线；`refactor/v2` 为上一版；`main` 为 v1。

## 10. 许可

Apache License 2.0，见 [LICENSE](LICENSE)。
