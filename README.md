# Async-in-C

[English](README.en.md) | 简体中文

> 用 **C 语言的同步语法**编写嵌入式异步/多任务程序：**栈式协程 + 协作式调度内核**。
> 面向单核 Cortex-M（Thumb），无需为每个任务预留固定栈。

**项目状态：实验原型（v0.2.0-dev，分支 `refactor/v2`）——不可用于生产环境。**
本版本是一次分层重构：公共接口与内核/移植层分离、零 CMSIS 依赖、Thumb-1/Thumb-2 双内核支持、
接口全部带功能注释。`main` 分支保留 v1 实现，`legacy/` 目录保留 v1 源码作参考。

| 维度 | 状态 |
| --- | --- |
| 协作式调度 / 上下文切换 | ✅ 基本机制可用（QEMU M3 运行验证：创建/派发/退出/系统恢复） |
| `asyncFast` 栈帧协程（无堆、无拷贝） | ⚠️ 实验性；运行级仅验证任务体不挂起的路径，挂起/恢复见 §8 |
| `async` 堆帧迁移协程（可跨普通函数挂起） | ⚠️ 实验性；依赖编译器帧指针寻址局部变量，见 §8 |
| 等待/通知（Subject + Waitable） | ⚠️ 接口完成；挂起路径尚未做运行级验证（见 §8） |
| 软件定时器（无序表 + 归并排序） | ✅ host 单测覆盖 |
| 系统时钟（16.16 定点、1ms tick、16 位硬件计数器） | ✅ 可用；seqlock 三域保护，QEMU + STM32H750 实测 0 回退 |
| 移植层（port） | ✅ Cortex-M / host 两套实现，无 CMSIS/HAL 依赖 |
| Thumb 内核支持 | ✅ M0/M0+/M3/M4/M7 GCC 编译矩阵 35/35；M3 QEMU、M7 真机运行级验证 |
| 构建系统 / 自动化测试 / CI | ✅ host、两套编译矩阵、3 个 QEMU 测试、真机 DWT 基准脚本；CI 待接入 |

---

## 1. 设计目标

RTOS 用抢占式调度和**每任务固定栈**换实时性，代价是任务栈按最坏情况静态预留、切换要进中断。
本项目换一条路：

- **协作式调度**：只在显式挂起点（`Async_Yield` / `Async_Wait*`）切换，切换不进中断；
- **没有"每任务固定栈"**：`asyncFast` 直接用共享栈上的帧；`async` 在需要跨普通函数挂起时把栈帧迁移到堆；
- **同步写法**：`Async_WaitFor(&w, Async_Ms(500))` 就像阻塞调用，背后是协程挂起；
- **统一等待**：任意数量任务的超时可挂在一起，不额外占用硬件定时器；
- **可移植**：CPU/编译器相关代码全部收敛到 `port/`，内核不依赖 CMSIS、HAL 或具体 MCU。

## 2. 成本模型

| 操作 | 堆分配 | 栈拷贝 | 说明 |
| --- | --- | --- | --- |
| 任务切换（`Async_Yield`） | 无 | 无 | 只保存/恢复 FP、PC，O(1)，与任务数无关 |
| 等待挂起 / 事件唤醒 | 无 | 无 | 链表摘除/插入 O(1)；定时等待插入无序表 O(1) |
| `asyncFast` 进入/退出 | 无 | 无 | 仅记录栈边界，必须 LIFO 结束 |
| `async` 进入/退出 | 可能 `malloc` | 拷贝未迁移栈段 | 用于跨普通函数挂起；开销与栈深度相关 |
| 超时到期处理 | 无 | 无 | 无序表 + 有序表按需归并排序 |
| 读一次 `Async_Now()` | 无 | 无 | 64 位软件时钟 + 硬件计数器（见 §7 与实测表） |

> `asyncFast` 是长期多任务流的主路径；`async` 只用于必须"跨普通函数挂起"的少数场景。

### 2.1 DWT 实测开销（STM32H750，Cortex-M7，HSI 64 MHz）

实测方式：RAM 加载固件（**不写 Flash**）+ DWT CYCCNT 插桩 + TIM2 1 ms 递增计数；
完整流程与坑见 [docs/TOOLS.md](docs/TOOLS.md) §9。

| 项目 | 实测值（cycles） | 折算 @64 MHz |
| --- | --- | --- |
| 每 1 ms tick 的 DWT 周期 | 64000 | 1.000 ms（校验 HSI 64 MHz） |
| `Async_Now()`（含 seqlock 检查） | min 242 / avg 248 | ≈ 3.8 µs / 3.9 µs |
| TIM2 1 ms 中断处理（含 tick 回调） | min 177 / max 223 | ≈ 2.8–3.5 µs |
| 单调性压测（596397 次读取） | 0 回退 / 0 兜底 / 2101 次重试 | 见 §7 |

> 测量条件：默认 HSI 64 MHz、I/D Cache 默认状态、未做编译优化专项调优；数值用于横向比较，不是最优值。

## 3. 目录结构

```
include/async/   公共接口（async.h 为入口；每个外部接口都有功能注释）
src/             内核实现：scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M 移植层（PRIMASK、DMB/ISB、WFI、SP/FP、DWT；Thumb-1/2 通用）
port/host/       主机仿真移植层（host 单测用）
tests/host/      host 单元测试（159 个检查点）
tests/compile/   Thumb 编译矩阵：matrix.ps1（Zig/clang 30/30）+ matrix-gcc.ps1（GCC 35/35）
tests/qemu/      QEMU mps2-an385：an385 骨架 / an385_lib 调度运行 / an385_time 时间戳竞争
tests/bench/     STM32H750 真机 DWT 基准（RAM 加载，不写 Flash）
tools/           便携工具链安装、真机调试脚本
examples/        STM32H750 示例（当前仍为 v1 接口，见 §8）
legacy/          v1 实现（参考用，后续移除）
```

## 4. 快速开始

### 4.1 环境要求

- 生产/真机：**arm-none-eabi-gcc**，必须 `-fno-omit-frame-pointer`（内核读取 r7 作为 FP）；
- 编译检查：Zig/clang（`tests/compile/matrix.ps1`）或 STM32CubeIDE 自带 GCC（`tests/compile/matrix-gcc.ps1 -GccPath ...`）；
- freestanding 无 libc 时使用 `tests/qemu/shim/stdlib.h` 之类的 shim；
- 目标：Cortex-M（Thumb）。M0/M0+/M3/M4/M7 编译矩阵通过；M3（QEMU）与 M7（真机 DWT 基准）有运行级验证。

工具安装与网络限制见 [docs/TOOLS.md](docs/TOOLS.md)。

### 4.2 最小接线

```c
#include "async/async.h"

// 1) 板级定时器：内核只要求"配置回调 + 一个 16 位硬件计数器"
static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;
    /* 启动 1ms tick 中断，并在中断里调用 g_tick_irq() */
}

// 2) 条件回调整型参数：index=0 初始检查，1..N 表示第几个事件源触发
static bool btn_cond(size_t index, size_t user)
{
    (void)index;
    return *(bool *)(uintptr_t)user;    // user 可存指针
}

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

asyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);          // 挂起直到条件成立
        LED_Toggle();
    }
}
async_end

static void entry(void) { (void)Async_TaskCreate(app); }

int main(void) {
    /* 时钟 / GPIO / 定时器初始化 */
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);                 // 正常情况不返回
}
```

说明：
- `AsyncSubject_Init(&subject, user)` 可携带用户数据指针；
- 等待对象直接声明变量即可，无需宏；
- 任务函数用 `async` / `asyncFast` 宏定义，结尾 `async_end`；`Async_TaskCreate` 从堆创建 TCB，`Async_TaskCreateStatic(&storage, fn)` 使用调用者提供的静态存储（无堆环境）。

## 5. 接口清单

公共接口都在 `include/async/` 下，头文件注释是权威说明。

| 分组 | 接口 |
| --- | --- |
| 启动/调度 | `Async_Start`、`Async_TaskCreate`、`Async_TaskCreateStatic`、`Async_LoopHook`、`Async_IdleHook`、`Async_Panic`、`Async_GetDebugInfo` |
| 协程 | `async` / `asyncFast` / `async_end`、`Async_Yield`、`Async_YieldMigrate` |
| 等待/通知 | `AsyncSubject_Init`、`Async_Notify`、`Async_WaitInstall`、`Async_Wait`、`Async_WaitAt`、`Async_WaitFor`、`Async_WaitUninstall` |
| 时间 | `Async_SetTimebase`、`Async_Now`、`Async_NowBase`、`Async_Decode`、`Async_Ms`、`Async_Us`、`Async_TimeGetStats`、`Async_TimeResetStats` |
| 移植层 | `AsyncPort_*`（`port/cortex-m` 提供 Cortex-M 实现；换 MCU 只改这一层） |

## 6. 已验证内容

| 验证 | 命令 | 结果 |
| --- | --- | --- |
| host 单元测试 | `tests\run-tests.ps1` | 159 checks, 0 failed（定时器/时间戳三域竞争/旧方案回退对比/长期域进位/deadline） |
| GCC 编译矩阵 | `powershell -File tests\compile\matrix-gcc.ps1` | **35/35**：M0/M0+/M3/M4/M7 × 7 源文件，`-Os -fno-omit-frame-pointer -Wall -Wextra`，零警告失败 |
| Zig/clang 编译矩阵 | `powershell -File tests\compile\matrix.ps1` | 30/30：M0/M0+/M3/M4/M7 × 6 源文件 |
| QEMU 裸机骨架 | `.\tests\qemu\an385\run.ps1` | PASS：构建/运行/semihosting `QEMU-HARNESS-OK`、退出码 0 |
| QEMU 调度运行 | `.\tests\qemu\an385_lib\run.ps1` | PASS：堆任务 + 静态 TCB 创建/派发/退出、系统任务恢复、`Async_GetDebugInfo` |
| QEMU 时间戳竞争 | `.\tests\qemu\an385_time\run.ps1` | PASS：30273882 次读取，**0 回退**、0 无效采样、1250 次 seqlock 重试、0 兜底、3003 tick |
| STM32H750 DWT 基准 | `.\tests\bench\h750\run.ps1` | PASS：596397 次读取 **0 回退**、0 兜底、2101 次重试；`Async_Now` 242/248 cycles；ISR 177–223 cycles（见 §2.1） |
| 真机调试链路 | `.\tools\debug-h750.ps1` | ST-LINK/V2 + STM32H750：复位 halt、硬件断点、step、寄存器/内存、detach 后运行均通过（[docs/TOOLS.md](docs/TOOLS.md) §8） |

## 7. 时间戳：三个域、竞争回退与 seqlock

时间戳是 64 位 16.16 定点毫秒，由三个更新频率不同的域拼接：

| 位段 | 域 | 更新者 / 频率 | 作用 |
| --- | --- | --- | --- |
| bit[63:32] | 长期域 | tick 中断，每 65536 ms 进位 | 小时级绝对时间 |
| bit[31:16] | 软件高速域 | tick 中断，每 1 ms +1 | 毫秒整数部分 |
| bit[15:0] | 硬件域 | 硬件计数器（tick 内） | tick 内小数毫秒 |

**竞争回退问题**：三个域由不同时刻读写，朴素实现（读两次软件低 32 位 + 拼硬件小数）会在 tick
落在两次读之间时混用两个世代，时间倒退最多约 1 ms。host 单测
`test_time_legacy_scheme_rollback` 用旧方案构造出可复现的回退，作为修改依据。

**seqlock 解决**：

```c
// tick 中断（写侧）
seq++;  barrier();  current_time += 1ms;  barrier();  seq++;
// 读取（读侧）
s1 = seq;
low = stamp[0]; high = stamp[1]; counter = *hw_counter;
s2 = seq;
if (s1 == s2 && (s2 & 1) == 0) { 三域同代，解码 }
else 重试（最多 8 次）
```

- 正常路径严格单调不减：同一世代内硬件小数递增，跨 tick 时软件域 +1 ms、小数从 0 重新计；
- 重试耗尽时：任务上下文用短临界区再读一次（保证同代，仍单调）；中断上下文中无法保证，
  退化为纯软件域并置 `valid=false`，**绝不返回混代值**；
- 诊断计数：`Async_TimeGetStats(&stats)` 读取 `retries` / `fallbacks`（正常应远小于读取次数，fallbacks 应为 0），
  `Async_TimeResetStats()` 清零；
- 实测：QEMU M3 30273882 次读取 0 回退；STM32H750 596397 次读取 0 回退（见 §6）。

实现与注释见 `src/async_time.c`；`AsyncTime_DecodeSample()` 暴露为低层解码 API，供诊断/单测复用。

## 8. 已知限制（重要）

1. **协程挂起/帧迁移依赖编译器寻址方式**：挂起路径要求协程局部变量按帧指针（r7）寻址。
   `-fno-omit-frame-pointer` 只保证 r7 链存在，**不保证局部变量用 r7 寻址**：
   | 编译器/选项 | 局部变量寻址（`tests/compile/fp_probe.c`） |
   | --- | --- |
   | arm-none-eabi-gcc `-Os -fno-omit-frame-pointer` | `[r7]`（本机实测） |
   | arm-none-eabi-gcc `-Os -fomit-frame-pointer` | `[sp]` |
   | Zig/clang `-Os -fno-omit-frame-pointer` | `[sp]`（`-Xclang -mframe-pointer=all` 也不改变） |
   | Zig/clang `-O0 -fno-omit-frame-pointer` | `[sp]` |
   因此 v2 的**任务挂起/恢复路径尚未在运行级验证**；QEMU 调度测试只覆盖"任务体不挂起"的创建/派发/退出。
   彻底解决方向：每个协程独立栈 + 切换保存/恢复 SP（v2.1 路线）。
2. `async`（堆帧迁移）与 `asyncFast`（LIFO 约束）仍为实验性。
3. `examples/STM32H750VBTX` 仍是 v1 接口，尚未迁移到 v2。
4. Cortex-M0/M0+ 仅通过编译矩阵；M4/M7 通过编译矩阵，M7 有 DWT 基准但未跑调度器。
5. 尚无优先级、tickless 低功耗、信号量/事件组等原语；`malloc` 失败统一走 panic。
6. 无 CI、无静态分析接入；`legacy/` 待清理。
7. QEMU 不模拟 DWT：`an385_time` 中 DWT 读数为 0（`available=0`），周期数据只能来自真机（§2.1）。
8. 真机 DWT 基准使用默认 HSI 64 MHz / 默认 Cache 状态，未做时钟/Cache 调优。

## 9. 开发、测试与调试

```powershell
# 工具链（便携安装，见 docs/TOOLS.md）
node tools/install-tools.mjs
. .\.tools\env.ps1

# host 单测
tests\run-tests.ps1

# 编译矩阵：Zig/clang（默认工具链）与 GCC（默认 CubeIDE 路径，可用 -GccPath 覆盖）
powershell -File tests\compile\matrix.ps1
powershell -File tests\compile\matrix-gcc.ps1

# QEMU 仿真（MPS2-AN385 / Cortex-M3）
.\tests\qemu\an385\run.ps1        # 板级骨架
.\tests\qemu\an385_lib\run.ps1    # 调度运行
.\tests\qemu\an385_time\run.ps1   # 时间戳竞争

# 真机（ST-LINK + STM32H750；RAM 加载基准，不写 Flash）
.\tests\bench\h750\run.ps1
.\tools\debug-h750.ps1
```

**调试友好性**（实现与实测支持）：

- `Async_GetDebugInfo(&info)`：任务/中断上下文读取当前任务、就绪/运行队列长度、定时器数、tick、时间戳重试/兜底计数；
- `Async_TimeGetStats()`：时间戳竞争诊断（正常 fallbacks 应为 0）；
- GDB 直接观察全局 `async_kernel`（时间域 `current_time`、`time_seq`、`running`、`ready_head` 等）；
- 内部弱符号 `Async_DebugHook(event, a, b)`：默认空实现，调试固件可定义同名强符号跟踪任务退出/切换事件；
- 真机 RAM 加载 + DWT 插桩流程可复现（`tests/bench/h750`），烧写风险为零；细节 见
  [docs/TOOLS.md](docs/TOOLS.md) §9（VTOR、断点完成标志、恢复原固件复位向量等坑）。

分支约定：`refactor/v2` 为 v2 开发分支（tag `v0.2.0-dev.*`）；`main` 为 v1 稳定线。

## 10. 许可

Apache License 2.0，见 [LICENSE](LICENSE)。
