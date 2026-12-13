# Async-in-C

[English](README.en.md) | 简体中文

> 用 **C 语言的同步语法**编写嵌入式异步/多任务程序：**栈式协程 + 协作式调度内核**。
> 面向单核 Cortex-M、资源受限、不想为每个任务预留固定栈的场景。

**项目状态：实验原型（v0.1-dev）——不可用于生产环境。**
核心机制已在 STM32H750 上手跑通，但仍存在未修复缺陷、接口可能变化、缺少自动化测试。
当前重点是打磨 **`asyncFast`（无堆、无拷贝）主路径** 与可移植性，详见 §3、§8。

| 维度 | 状态 |
| --- | --- |
| 协程 / 上下文切换 | ✅ 可用（`asyncFast` 为主路径；`async` 为堆迁移便利路径） |
| 协作式调度器 | ⚠️ 可用，并发协议待加固 |
| 等待 / 通知（Subject/Observer） | ⚠️ 可用，中断并发场景待验证 |
| 软件定时器 | ⚠️ 可用，空链表边界有缺陷 |
| 系统时钟 | ⚠️ 可用，内存序 / 单调性未验证 |
| 系统调用接口 | ➖ 已移除（见 §6.4，需要时在 `Async_LoopHook` 中自定义） |
| 软件原子接口 | ➖ 已移除（`Async_Atomic.h` / `AsyncAtomic.c` 不再提供） |
| 构建系统 / 测试 / CI | ❌ 缺失（工具链已就绪，见 [docs/TOOLS.md](docs/TOOLS.md)） |

---

## 1. 它解决什么问题

RTOS 用抢占式调度和**每任务固定栈**换实时性，代价是：任务栈按最坏情况静态预留、上下文切换要进中断、任务一多内存就顶不住。

本项目换一条路：

- **协作式调度**：只在显式挂起点（`Yield` / `AsyncWait*`）切换，切换不进中断，天然接近无锁；
- **没有"每任务固定栈"**：任务栈帧按需分配 / 迁移，不用再算"这个任务要多少栈"；
- **同步写法**：`AsyncWaitAtFast(Timer, t)` 就像阻塞调用，背后是协程挂起，不用手写状态机；
- **统一等待**：任意数量任务的超时可以挂在一起，不额外占用硬件定时器。

## 2. 先澄清一个关键概念：它不是"无栈状态机"

很多"协程库"（protothread 一类）是**无栈状态机**：`yield` 本质是 `switch` 跳转，局部变量跨挂起点全部失效。

本项目是**栈式协程，栈帧可迁移**（类似 Emscripten Asyncify / 栈拷贝协程）：

- 局部变量在挂起点前后**完整有效**；
- 协程帧可以在运行时从"硬件栈"搬到堆上、再搬回来（`async`），或直接留在任务栈上（`asyncFast`）；
- 代价不在"切换"，而在**帧迁移的进入/退出**，见下节成本模型。

## 3. 成本模型（关键，别混为一谈）

| 操作 | 堆分配 | 栈拷贝 | 说明 |
| --- | --- | --- | --- |
| **任务切换**（`YieldFast`） | 无 | 无 | 只保存 / 恢复 FP、PC 两个寄存器，与任务数无关，O(1) |
| 等待挂起 / 事件唤醒 | 无 | 无 | 链表摘除 / 插入 O(1)；定时等待插入无序表 O(1) |
| `asyncFast` 进入 / 退出 | 无 | 无 | 仅在任务栈上记录边界，必须 LIFO |
| `async` 进入 / 退出 | 可能 `malloc` | 拷贝"未迁移栈段" | 为跨普通函数挂起设计，开销与当前栈深度相关 |
| `Yield()` | 可能 `malloc` | 是 | 等价于一次 `async` 迁移，热路径请用 `YieldFast()` |
| 超时到期处理 | 无 | 无 | 无序表 + 有序表按需归并排序 |

**结论**：面向"长期存在的多任务流"这类嵌入式主场景，**`asyncFast` 才是重点**。
`async` / `Yield` 是便利路径：只在需要"跨普通函数挂起"时使用，不要把它们的进入 / 退出开销算进切换成本。

## 4. 快速开始

### 4.1 环境要求

- 编译器：**GCC（arm-none-eabi）**，需要 `typeof`、语句表达式、`__VA_OPT__`（C2x）、`__attribute__((cleanup))`、嵌套函数等扩展；
  当前不支持 clang / IAR / Keil / armclang（示例中的嵌套函数是硬性阻塞，见 §8）。
- 编译选项：**必须 `-fno-omit-frame-pointer`**（库头文件里也有 `#pragma GCC optimize` 兜底，但请显式加）。
- 目标：单核 **Cortex-M**（`__thumb__`）。Cortex-M3 / M4F / M7 已通过 Zig/clang 交叉编译验证；
  **Cortex-M0 适配中**（切换路径已改用 Thumb-1 可编码的写法，内核仍有少量 Thumb-2 指令待处理）。
- 需要提供：硬件定时器、`malloc/free`（仅 `async` 路径需要）。

### 4.2 获取测试工具链（Windows，可选但推荐）

```powershell
# 便携安装到 .tools/（不需要管理员权限）：QEMU / CMake / Ninja / Zig（arm-none-eabi-gcc 视网络）
node tools/install-tools.mjs
. .\.tools\env.ps1
```

详细清单、QEMU 板型选择和冒烟验证见 [docs/TOOLS.md](docs/TOOLS.md)。

### 4.3 最小接线

```c
#include "Async.h"

// 1) 板级定时器配置：内核只要求“回调一个函数 + 一个可读的 16 位计数器”
void TimerConfig(size_t Reload, void (*OS_Irq)(void))
{
    htim7.Instance->ARR = Reload;
    OS_Timer_Irq = OS_Irq;
    HAL_TIM_Base_Start_IT(&htim7);
}

// 2) 非核心的板级行为通过调度循环钩子接入（看门狗、采样、空闲统计……）
void Async_LoopHook(void)
{
    HAL_WWDG_Refresh(&hwwdg1);
}

// 3) 任务：优先用 asyncFast（无堆、无拷贝）
asyncFast(void, blink_task, (void)) {
    AsyncWaitable_NewVal(Timer, 0);
    SetWaitObj(Timer, ReturnTrue, );
    TimeStamp next = GetTimeStamp();
    while (true) {
        next += 500 << 16;                  // 500 ms（16.16 定点，见 §6.3）
        AsyncWaitAtFast(Timer, next);
        HAL_GPIO_TogglePin(LED_GPIO_Port, LED_Pin);
    }
}
async_end

void Entry(void) {
    Async_RunTaskFast(blink_task);
}

int main(void) {
    HAL_Init();
    // 4) 系统时钟：TimerFreq_kHz = 计数器时钟（kHz），tick 固定 1 ms；范围 1~65536
    Async_SetOSTimer(60000, (uint16_t*)&(htim7.Instance->CNT), TimerConfig, NULL);
    Async_Run(Entry);   // 正常情况不返回
}
```

完整可运行示例见 [examples/STM32H750VBTX](examples/STM32H750VBTX)（CubeIDE 工程：按键状态机 + 事件消费者）。

### 4.4 使用约束（务必阅读）

- `async` / `asyncFast` 定义的函数体里，第一个 `{` 由宏提供，结尾用 `async_end`；IDE 缩进可能乱，属正常现象。
- **普通函数不得把局部变量指针传过协程挂起点**（普通函数栈帧不保证存活）。
- **`always_inline` 失败会导致运行行为错误**：请把内联失败告警当错误处理（`-Winline` / `-Werror=attributes`）。
- `asyncFast` 必须严格 LIFO 退出；`async` 路径的 `malloc` 目前不检查失败（已知缺陷）。
- 协程内定义嵌套函数时，必须调用 `asyncNestedFunction(函数名)` 修正跳板；该机制依赖 GCC 嵌套函数与可写代码段，脆弱。
- 中断上下文只能调用 ISR-safe 部分（目前只有 `SubjectNotify`）；任务创建 / 等待接口不可在中断里调用。
- 中断里调 `SubjectNotify` 会同步执行用户 `Condition` 回调（在中断上下文），回调必须极短。

## 5. 当前接口清单（以头文件为准）

外部可见接口在 [Inc/Async_Staticinline.h](Inc/Async_Staticinline.h)（宏 / 内联）与 [Inc/Async_Function.h](Inc/Async_Function.h)（函数）：

| 分组 | 接口 |
| --- | --- |
| 启动 / 调度 | `Async_Run`、`Async_RunTask`、`Async_RunTaskFast`、`Async_SetOSTimer`、`Async_LoopHook` |
| 协程定义 | `async`、`asyncFast`、`async_end`、`asyncNestedFunction` |
| 切换 | `Yield`、`YieldFast` |
| 等待 | `AsyncWaitable_NewVal`、`SetWaitObj`、`AsyncWaitFast`、`AsyncWaitAtFast`、`AsyncWaitForFast` |
| 通知 | `Subject(_Ty)`、`SubjectNotify` |
| 时间 | `GetTimeStamp`、`GetTimeStampBase`、`DecodeTimeStampBase` |
| 内部（头文件可见，勿直接调用） | `__ResetWaitObj`、`__SetWaitObj`、`__RunTask`、`__TestAndReady` |

## 6. 关键设计说明

### 6.1 上下文切换

切换只有两步：保存当前任务 FP 到 TCB、从下一任务 TCB 恢复 FP 并从其 PC 跳转（[Src/AsyncScheduler.c](Src/AsyncScheduler.c) 的 `__RunTask`）。
寄存器通过 `InvalidateRegisters()` 的 clobber 列表强制编译器在挂起点落栈，因此不需要逐寄存器保存。

为兼容 Thumb-1（Cortex-M0），跳转不使用 `ldr pc, [Rn, #imm]`，而是 `ldr r0, [r0, #imm]` + `mov pc, r0`（Thumb-1 不支持前者的 PC 目标形式）。

### 6.2 等待与通知

- `Subject` = 观察者链表；任务在 `SetWaitObj` 时挂到若干 Subject 上；
- 通知方（任务或中断）调 `SubjectNotify`，内核对每个观察者执行用户 `Condition`，为真则把任务放回就绪队列；
- 定时等待进入"无序表"，到期时与"有序表"归并排序后统一唤醒；
- 观察者条目用指针低字节与 `Claimed` / `Contested` 标志共用字段。为此 **`__ResumeContext_Typedef` 强制 `aligned(4)`**：
  正常 TCB 指针最低字节不可能是 `0xFF`（-1），因此无需硬件原子指令即可用 `-1` 表示"已抢占"，把指针与标志区分开。

### 6.3 系统时钟

- `TimeStamp` 是 **16.16 定点**的毫秒数（1 LSB = 1/65536 ms ≈ 15.26 ns），64 位；
- 软件维护 64 位 `CurrentTime + NextTick`，硬件 16 位计数器补充 tick 内分辨率；
- `GetTimeStampBase` + `DecodeTimeStampBase` 提供"读两次防撕裂、延后解析"的接口；
- 已知：内存序只用编译器屏障，单调性与最坏误差未验证。

### 6.4 非核心功能扩展点：`Async_LoopHook`

内核不再内置任何"系统调用 / 延迟调用队列"（原 `SVC`、`SystemCalls`、`SyscallQueue` 已删除）。
需要类似能力（例如在中断里登记动作、回调度上下文执行，或板级周期任务）时，在应用侧实现：

```c
void Async_LoopHook(void)
{
    // 每次调度器轮询时在“系统任务”上下文调用（非中断上下文）
    HAL_WWDG_Refresh(&hwwdg1);
    MyDeferredCall_Drain();   // 自定义：处理中断登记的延迟动作
}
```

约束：必须极短、不可阻塞 / 挂起、不可调用任务接口。默认实现为空（弱符号）。

## 7. 已实现 / 未实现

**已实现**
- 协作式调度 + 就绪队列 + 空闲等待（`__WFI`，进入条件有缺陷）
- `asyncFast` 栈上协程（无堆、无拷贝）
- `async` 帧迁移协程（堆、进入 / 退出拷贝）
- Subject/Observer 通知 + 定时等待 + 超时归并排序
- 16.16 定点系统时钟与硬件计数器解码
- 调度循环钩子 `Async_LoopHook`（看门狗、延迟调用等板级行为的接入点）

**未实现 / 待补齐**
- 非 Fast 版安全接口（`AsyncWait` 等）
- `Async_RunTask` 失败返回值、`malloc` 失败处理
- 优先级、tickless 低功耗、无堆静态池模式、事件组 / 信号量等原语
- 构建系统、单元测试、CI、host 仿真、基准数据

## 8. 已知问题（摘要）

1. `TimeoutInMS()` 对可能为空的定时器链表直接解引用；H7 上读到 ITCM 的 0 掩盖了问题，副作用是空闲时无法进入 `__WFI`。
2. 就绪队列跨中断的生产 / 消费使用无界自旋与窗口期协议，中断压力下有链表损坏风险。
3. 等待对象的 `Claimed/Contested` 协议缺少原子状态机与形式说明（依赖 §6.2 的对齐约定）。
4. `malloc` 返回值未检查。
5. 时间戳 / 队列的跨上下文同步只用了编译器屏障。
6. 示例工程内是库的**拷贝**（当前已与根目录同步；建议后续改为同源引用）。
7. **Cortex-M0 适配中**：切换路径已改 Thumb-1 兼容写法，仍有少量 Thumb-2 专用指令 / 字面量池边界问题待处理。

## 9. 目录结构

```
Inc/                 库对外头文件（Async.h 为总入口）
Src/                 内核实现（AsyncScheduler.c）
examples/
  STM32H750VBTX/     CubeIDE 示例（含一份库拷贝，见 §8.6）
docs/
  TOOLS.md           测试工具链清单与用法
tools/
  install-tools.mjs  便携安装测试工具链到 .tools/
```

## 10. 参与与许可

当前阶段最需要的是：**把机制变成可验证的机制**（host 仿真 + QEMU + 单元测试）与**修正并发 / 实时性上的隐含假设**，而不是继续加新特性。
问题与建议请开 issue / PR；测试工具链见 [docs/TOOLS.md](docs/TOOLS.md)。

Apache License 2.0，见 [LICENSE](LICENSE)。
