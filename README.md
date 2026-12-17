# Async-in-C

[English](README.en.md) | 简体中文

> 用 **C 语言的同步语法**编写嵌入式异步/多任务程序：
> **协作式调度 + Async 自动按需堆帧 + AsyncFast 共享栈 LIFO + 挂起点强制内联**。
> 面向单核 Cortex-M（Thumb-1/Thumb-2），任务切换/同步不使用关中断与硬件原子指令。

**项目状态：相对稳定版本 v0.2.10（`v0.2`/`main`；开发线 `refactor/v2.3` 为历史分支）。
仍属实验项目，生产使用前需按 §8 限制自行评估。**

> **图解（仅 HTML 交互版，两种模式）**：
> [纯栈版](docs/visualizer/index.html)（AsyncFast，heap=0）｜[堆+栈版](docs/visualizer/heap-stack.html)（Async entry/A heap TCB+帧 + FastStatic B 栈 TCB/帧）——同一 14 步结构：创建、A/B 交替、条件等待、S7 后同步调用/返回、S8/S9、回收；支持步进/自动播放（说明见 [docs/visualizer/README.md](docs/visualizer/README.md)；Markdown 入口/嵌入预览见 [docs/DIAGRAMS.md](docs/DIAGRAMS.md)）。原静态 SVG、生成器与 drawio 参考已移除。
`v0.1` 保留 v1 原理实验，`refactor/v2`/`v2.2` 保留历史版本，`legacy/` 保留 v1 源码参考。

| 维度 | 状态 |
| --- | --- |
| `Async` 自动按需栈帧 | ✅ 入口按实际帧大小 malloc 精确堆帧；退出拷回并释放；无固定任务栈配置 |
| `AsyncFast` 共享栈 | ✅ 不分配/不迁移；内部挂起/执行/阻塞可交错；进入/退出顺序（后进先出）在退出时检查 |
| 挂起点 | ✅ 头文件强制内联，保存协程自身 FP/PC/SP |
| 等待/通知 | ✅ 条件回调整型 index；ISR 只推无锁唤醒环，任务上下文处理 |
| 软件定时器 | ✅ host 单测 + QEMU 超时/组合等待运行验证 |
| 系统时钟 | ✅ 无锁三域多读无回退；无分支记录；QEMU 约 5000 万读 0 回退（随宿主负载波动） |
| 编译器 | ✅ GCC 完整运行验证；Zig/clang **仅编译矩阵**，`Async` 帧迁移运行路径不支持 |
| 真机测试 | ✅ STM32H750 Async/FreeRTOS、Cache 开/关、RAM 水位线、TCM/ITCM、内部 Flash 运行 |
| CI/静态分析 | ⬜ 未接入 |

## 1. 设计目标

- **协作式**：只在显式挂起点切换；切换不进中断；
- **async = 自动按需堆帧**：函数入口测出当前实际栈帧大小（含调用链）后精确 `malloc`，
  拷贝到堆，SP 回到共享栈边界；挂起时只保存 FP/PC/SP，堆帧持续有效；
  退出时把帧拷回原栈位置、释放并恢复 FP/SP。多个挂起的 `Async` 各持有自己的堆帧，
  不需要任务私有固定栈，减少过大/过小分配；
- **AsyncFast = 共享栈、不迁移**：入口记录共享栈位置并下移栈边界；挂起时帧留在共享栈；
  快速任务由 `Async_TaskCreateFast` 创建：TCB 定义在任务入口 wrapper 栈帧中（每任务一次，
  32 B/任务），所有嵌套协程层共享；每层作用域/帧由协程宏独立定义；创建瞬间仍有一个临时堆 TCB，
  任务开始执行时迁移并释放；普通 `Async_TaskCreate` 仍用堆 TCB；
  进入/退出顺序要求 **后进入先返回**；内部挂起、执行、阻塞可交错，只在退出时检查 `fast_top`，不再暂缓外层 fast 运行；退出检查防止外层提前返回覆盖内层。
- **无中断禁用/无硬件原子**：中断侧只置软件标志/推无锁唤醒环；链表、定时器、运行队列
  都在任务上下文操作；
- **统一等待**：条件、超时、组合等待共用等待对象与软件定时器；
- **可移植**：CPU/编译器相关代码收敛到 `port/`；内核不依赖 CMSIS/HAL。

## 2. 成本模型

| 操作 | 堆分配 | 栈拷贝 | 说明 |
| --- | --- | --- | --- |
| 任务创建 | Async：TCB（小）；AsyncFast：`Async_TaskCreateFast` 临时 TCB | 无 | 不再分配固定任务栈；快速任务 TCB 位于入口 wrapper 栈帧 |
| `Async` 函数入口 | malloc 实际帧大小 | 一次精确拷贝 | 嵌套 async 函数也各自迁移自己的帧 |
| `Async` 函数退出 | free | 一次精确拷回 | 恢复到入口原栈位置 |
| `AsyncFast` 入口/退出 | 任务开始执行时释放临时 TCB；之后无 | 无 | 共享栈，要求 LIFO；TCB 在入口 wrapper 栈帧（每任务一次） |
| 任务切换/Yield | 无 | 无 | 保存/恢复 FP、PC、SP，O(1) |
| 等待挂起/Notify 唤醒 | 无 | 无 | 链表 O(1)；ISR 推唤醒环 |
| 延时/组合等待 | 无 | 无 | 无序表 O(1) 插入 + 按需归并排序 |
| `Async_Now()` | 无 | 无 | 固定 4 次读 + 解码；边界 <1ms 且不回退 |

### 2.1 实测内存快照（Async vs AsyncFast）

固定实测场景：`control(Async) → outer → inner → normal_helper`，同一函数体分别编译为
Async / AsyncFast；`inner` 在 helper 返回后 `Async_Yield()` 一次；S0–S12 采集 SP/FP、
stack_base、heap current/peak、TCB。N=1、size64；实测 `mismatch=0`、`CFSR=0`。

> 静态 SVG 图解已移除；仓库仅保留 HTML 交互式图解（[纯栈版](docs/visualizer/index.html) / [堆+栈版](docs/visualizer/heap-stack.html)）。下面的实测 caller/帧关系与数据表保留，静态图不在此重绘。

新的执行流/caller 关系（实测）：
- **Async**：control/outer 由 `AsyncTaskStartup` 调用，其 **8 B caller 帧**随任务帧一起拷入 heap
  （control 64+8=72 payload；outer 112+8=120 payload）；**control 是独立任务，不是 outer 的 caller**；
  inner 的 caller 是 outer，helper 的 caller 是 inner。
- **AsyncFast**：`AsyncFastTaskStartup` 的 wrapper 帧（40 B = TCB 32 + 保存 r7/lr 8）是共享栈新
  执行流的根；outer 的 caller 就是 wrapper；inner→outer；helper→inner。
- 因此 Async 的 caller 帧在 heap，Fast 的 caller 帧（wrapper）在共享栈；caller 关系按实测
  FP/saved LR 给出（静态图已移除；纯栈交互图解见 [docs/visualizer/index.html](docs/visualizer/index.html)）。

| 项 | Async | AsyncFast |
| --- | --- | --- |
| control 基线 | TCB 块 40 + 帧块 80（control 64 + entry8 + 头8）= 120 B | 同左（control 仍是 Async） |
| outer | TCB 块 40 + 帧块 128（outer 112 + entry8 + 头8） | wrapper 40（TCB32+保存8）+ outer 栈帧 112；S4 临时 TCB 块 40 → S5 释放 |
| inner（嵌套直接调用，非新任务） | heap 帧 144（块 152）；caller=outer；无新 TCB | 栈帧 144 B；caller=outer；TCB 仍为 outer 的 0x2407FFA0 |
| 普通 helper | 共享栈 40 B，不迁移/不分配；caller=inner | 共享栈 40 B，不迁移/不分配；caller=inner |
| 峰值 heap | 440 B（120+168+152） | 120 B（峰值 160 仅 S4 临时 TCB） |
| 栈水位（S8） | 56 B 启动 + 40 B helper | 56 + wrapper/TCB 40 + outer 112 + inner 144 + helper 40 |
| 退出后 | heap 120 B；SP=stack_base | heap 120 B；SP=stack_base；栈帧/TCB 回收 |

地址（实测）：Async heap 0x24000E28..0x24000FE0，outer TCB 0x24000EA8，inner 帧 FP 0x24000F50；
AsyncFast 栈 TCB 0x2407FFA0、outer SP 0x2407FF30、inner SP 0x2407FEA0、helper SP 0x2407FE78；
`stack_base` 前/后均为 0x2407FFC8。完整 S0–S12 表见
[examples/bench/h750_memflow/RESULT.md](examples/bench/h750_memflow/RESULT.md)；

> 注：这里 AsyncFast 组是 **heap 模式对照**（control 的 heap 帧 + S4 临时 TCB）；**共享栈如何同时保持多个活跃帧** 以无堆方案为例见 §2.2。

### 2.2 共享栈多活跃帧：无堆方案

无堆（`ASYNC_ENABLE_HEAP=0`）下，`Async_Start(entry)` 用内部静态 `entry_bootstrap` 启动，
入口 wrapper（`AsyncFastTaskStartup`）把 TCB 迁到共享栈；随后同一任务内直接嵌套
`entry → outer → inner → helper`，5 个活跃帧同时留在共享栈上，heap 全程为 0。

- **SP/FP**：每个函数序言把 r7 指向本帧底部；快照处 `SP=FP=当前帧底`（本例 `r7=sp`）。
  S5 FP 链：
  `helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 → wrapper 0x2407FFA0`。
- **帧布局**：main/start 56 → wrapper 40（TCB32+保存8）→ entry 48 → outer 112 → inner 144；
  helper 40 在 `stack_base` 之下。S5 `stack_base=inner FP 0x2407FE70`，helper `SP/FP=0x2407FE48`
  （低于 sb 40 B），返回后恢复；`stack_base` 随最内层 AsyncFast 作用域移动：
  entry `0x2407FF70` → outer `0x2407FF00` → inner `0x2407FE70`。
- **无堆/静态区**：S1 静态 `entry_bootstrap`（0x24000CD4）→ S2 wrapper 栈 TCB（0x2407FFA0）；
  S11 entry 返回、wrapper 退出后回到 system，wrapper/entry 帧与栈 TCB 回收；system TCB 0x24000D58；
  全程无 heap、无临时 TCB、无 `free`。
- 复现：`./examples/bench/h750_shared_noheap/run.ps1`；数据见
  [examples/bench/h750_shared_noheap/RESULT.md](examples/bench/h750_shared_noheap/RESULT.md)。
  没有堆时仍要求 AsyncFast 的进入/退出 LIFO（本例为单链嵌套）；`-NoHeap` QEMU 回归见 §4.1。

**交互式图解（两种模式，同一 14 步结构）**：

- **纯栈版**：[docs/visualizer/index.html](docs/visualizer/index.html) —— entry/A/B 全部 FastStatic（heap=0）；
  S7 展示 SP/FP 分离，S8/S9 展示 A 同步调用 `sync_helper` 并返回，S11/S13 展示回收；
  实测 `examples/bench/h750_pingpong_noheap`；
- **堆+栈版**：[docs/visualizer/heap-stack.html](docs/visualizer/heap-stack.html) —— entry/A 为 Async
  （heap TCB+帧），B 为 FastStatic（栈 TCB+帧）；heap 峰值 304 B、最终 0 B；S7 展示 SP 在栈/FP 在 heap 的跨区分离，
  S8/S9 helper 在共享栈，S11 B 栈帧回收后 A 的 SP 回 stack_base，S12/S13 heap 帧/TCB 逐层释放；
  实测 `examples/bench/h750_pingpong_heap`。

说明见 [docs/visualizer/README.md](docs/visualizer/README.md)，Markdown 入口/嵌入预览见 [docs/DIAGRAMS.md](docs/DIAGRAMS.md)。

### 2.3 任务模型时间轴（创建 / 调度 / 等待）

- **S0→S2**：main 启动 → system 首次 LoopHook → control 入口；S1 heap 只有 control TCB 40 B，
  S2 为 control TCB+帧 120 B；`stack_base=0x2407FFC8`。
- **S3→S5 创建/调度**：S4 创建 outer 后 heap 160（Async +TCB40；Fast +临时 TCB40）；
  S5 调度 outer：Async 帧 120 进 heap（heap 288）；Fast 临时 TCB 释放、TCB 落到入口栈帧
  0x2407FFA0，outer SP=0x2407FF30。
- **S6→S9 嵌套与普通调用**：inner 直接调用，Async 增 heap 帧（440）、Fast 栈帧向下
  （SP 0x2407FEA0）；helper 期间 SP 再降 40 B（Async 0x2407FFA0 / Fast 0x2407FE78），
  返回即回弹；调用链 `outer → inner → helper`。
- **S10→S12 等待/恢复/退出**：S10 为 inner 挂起前快照；帧保持（Async heap 440 / Fast 栈）；
  S11 恢复；S12 outer 退出后 control 恢复，SP 回到 `stack_base`，heap 120 B。
- 链式/交替流程数据（N=4）：Async heap 984/stack 176；AsyncFast heap 192/stack 872；
  2N 交替 peak 992/stack 904；详见 `RAM_REPORT.md` §4.0/§4.3。

### 2.4 前后对照（S3 → S12）

| 点 | Async heap / 活跃链 | AsyncFast heap / 活跃链 |
| --- | --- | --- |
| S3 创建前 | 120 B；control | 120 B；control |
| S4 创建 outer 后 | 160 B（+TCB40）；control | 160 B（+临时 TCB40）；control |
| S5 outer 入口 | 288 B；outer（control 挂起） | 120 B；outer（临时 TCB 释放） |
| S7 inner 入口 | 440 B；outer→inner | 120 B；outer→inner（栈帧） |
| S8 helper 内部 | 440 B；outer→inner→helper（栈 40 B） | 120 B；outer→inner→helper（栈 40 B） |
| S10 inner 挂起前 | 440 B；帧保持 | 120 B；栈帧保持 |
| S12 outer 退出后 | 120 B；control | 120 B；control |

详细数据见 [examples/bench/h750_memflow/RESULT.md](examples/bench/h750_memflow/RESULT.md) 与上表；
当前仓库仅保留纯栈多任务 HTML 图解：[docs/visualizer/index.html](docs/visualizer/index.html)
（Markdown 入口/嵌入预览见 [docs/DIAGRAMS.md](docs/DIAGRAMS.md)）。

### 2.5 怎么选 API

1. 能否用堆？不能用 → `ASYNC_ENABLE_HEAP=0`，`AsyncFast` + `Async_TaskCreateFastStatic` /
   `Async_TaskCreateStatic`；`Async_Start` 用静态入口 bootstrap；入口/任务可裸汇编。
2. 需要多个任务**同时任意挂起、任意顺序退出** → `Async_TaskCreate` + `Async`（帧在 heap）。
3. 短小、嵌套 LIFO，且希望 TCB 不占堆 → `Async_TaskCreateFast` + `AsyncFast`
   （TCB 在入口 wrapper 栈帧，帧在共享栈）。
4. 需要静态 TCB → `Async_TaskCreateStatic`；用于 AsyncFast 时帧仍在共享栈，仍须 LIFO。
5. 用普通 `Async_TaskCreate` 创建 AsyncFast 也能运行，但 TCB 在 heap（没有入口 wrapper TCB）。

## 3. 目录结构

```
include/async/   公共接口（async.h；挂起宏 async_inline.h；任务宏 async_coroutine.h）
src/             内核：scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M 移植层（Thumb-1/2；SP/FP/PC、屏障）
port/host/       主机仿真移植层
tests/host/      219 个 host 检查
tests/compile/   GCC 矩阵 35/35；Zig/clang 矩阵 30/30（仅编译）
tests/qemu/      an385 骨架 / an385_lib 运行测试（GCC）/ an385_time 时间戳
examples/bench/  STM32H750 DWT 基准：Async v0.2 与 FreeRTOS 同逻辑对比
tools/           安装/调试/校验脚本（validate-pure-stack-*.mjs）
third_party/     FreeRTOS-Kernel 对比用子集（MIT）
legacy/          v1 实现（参考用，待移除）
```

## 4. 快速开始

要求：

- arm-none-eabi-gcc，`-fno-omit-frame-pointer`；
- **Zig/clang 只能编译，不能运行 `Async` 帧迁移路径**（见 §8）：帧迁移要求局部变量按 r7
  帧指针寻址，clang/Zig 不提供该保证；
- `AsyncFast` 不迁移帧，但仍建议用 GCC 验证；
- `Async_TaskCreate` 只需提供 `malloc/free`；`Async_TaskCreateFast` 在入口 wrapper 栈帧放 TCB；`Async_TaskCreateStatic` 只需静态 TCB 存储，
  不再需要私有栈；完全无堆时用 `Async_TaskCreateFastStatic` + `Async_TaskCreateStatic`（见 §4.1）。

```c
#include "async/async.h"

static bool btn_cond(size_t index, size_t user)  /* index=0 初始检查，1..N 事件源 */
{
    (void)index;
    return *(bool *)(uintptr_t)user;
}

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

AsyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);
        LED_Toggle();
    }
}
AsyncEnd

static void entry(void) { (void)Async_TaskCreateFast(app); }

int main(void) {
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);             /* 正常不返回 */
}
```

静态 TCB：

```c
static AsyncTcbStorage tcb;
Async_TaskCreateStatic(&tcb, task_fn);
```

Async 任务（需要任意挂起/任意退出顺序时）：

```c
Async(void, worker, (void)) {
    for (;;) {
        Async_Wait(&btn_wait);   /* 每个挂起任务各自持有 heap 帧 */
        LED_Toggle();
    }
}
AsyncEnd

static void entry_async(void) { (void)Async_TaskCreate(worker); }
```

静态 TCB 与无堆 bootstrap：

```c
static AsyncTcbStorage tcb;
Async_TaskCreateStatic(&tcb, fast_worker);           /* 静态 TCB；帧仍在共享栈 */

static AsyncTcbStorage boot;
static void entry_fast(void) { (void)Async_TaskCreateFastStatic(&boot, fast_worker); }
```

### 4.1 完全无堆（`ASYNC_ENABLE_HEAP=0`）

`ASYNC_ENABLE_HEAP=0` 时不允许任何 `malloc/free`，但仍可运行 AsyncFast：

- `Async_Start(entry)`：用内部静态 bootstrap TCB 启动入口；入口 wrapper 把 TCB 迁到入口栈帧；
- `Async_TaskCreateFastStatic(&bootstrap, fn)`：无堆快速任务；bootstrap 静态 TCB 仅用于启动前，
  任务开始后 TCB 在入口 wrapper 栈帧，bootstrap 可复用；
- `Async_TaskCreateStatic(&tcb, fn)`：静态 TCB 任务；
- `Async_TaskCreate` / `Async_TaskCreateFast` 返回错误（不分配）；`Async` 帧迁移不可用；
- 入口/任务函数应为 `AsyncFast`、普通返回函数或裸汇编入口；AsyncFast 仍须满足 LIFO；不要用多个同级快
  速任务同时挂起（需改成链式嵌套或逐个创建/等待）。

QEMU 无堆回归：

```powershell
.\tests\qemu\an385_lib\run.ps1 -NoHeap
# NOHEAP-START / NOHEAP-PASS done=4 yields=15
```

测试中 `malloc/free` 被调用会立即失败；覆盖静态入口 bootstrap、入口 wrapper TCB、
`Async_TaskCreateFastStatic`、`Async_TaskCreateStatic`，以及一个裸汇编任务入口（`naked_task`），全部无堆完成。

### 4.2 使用建议与常见错误

**创建任务前先确认三件事**：

1. 能否用堆？不能用 → `ASYNC_ENABLE_HEAP=0`，只用 `AsyncFast` + `FastStatic`/静态 TCB；
2. 是否需要多个任务同时任意挂起、任意退出顺序？需要 → `Async`（帧在 heap）；
3. 是否短小、嵌套 LIFO、希望 TCB 也进栈？是 → `AsyncFast` + `Async_TaskCreateFast`。

**典型代码路径**：

| 场景 | 任务函数 | 创建 | 帧 | TCB | 退出 |
| --- | --- | --- | --- | --- | --- |
| 长生命周期/任意等待 | `Async` | `Async_TaskCreate` | heap | heap | 任意 |
| 短小嵌套、TCB 栈上 | `AsyncFast` | `Async_TaskCreateFast` | 共享栈 | 入口 wrapper 栈 | LIFO |
| 静态 TCB | `AsyncFast`/`Async` | `Async_TaskCreateStatic` | 共享栈/heap | 静态 | LIFO/任意 |
| 完全无堆 | `AsyncFast`/普通/裸汇编 | `Async_TaskCreateFastStatic` | 共享栈 | 入口 wrapper 栈 | LIFO |

**常见错误**：

- **AsyncFast 同时挂起多个同级任务**：退出顺序不满足 LIFO，会 panic/HardFault；改成链式嵌套，或逐个创建/等待。
- **外层提前返回**：内层还存活时外层只能运行/挂起/阻塞，不能返回；否则 `ExitFast` 报 `ASYNC_ERR_STATE`。
- **以为 FastCreate 的 TCB 在 heap**：TCB 在入口 wrapper 栈帧（32 B/任务）；heap 只有创建瞬间的临时 TCB（首次执行后释放）。一次性创建 N 个 Fast 任务再运行，heap 峰值仍含 N 个临时 TCB。
- **无堆下用 `Async_TaskCreate`**：返回错误；改用 `Async_TaskCreateFastStatic`/`Async_TaskCreateStatic`；入口/任务不要用 `Async`（需要 heap 帧）。
- **AsyncFast 当普通函数直接调用**：不是任务入口，会破坏 TCB/栈模型；必须通过 `Async_TaskCreateFast`/`Async_TaskCreateStatic`/`Async_TaskCreate` 创建任务。
- **Async 任务里放大数组/深递归**：每层 Async 入口都会把整个实际帧拷到 heap；把挂起逻辑集中在一层，短小辅助用 AsyncFast。
- **FreeRTOS 对比口径**：Async 共享栈含任务+ISR；FreeRTOS worker 私有栈在 heap，MSP 88 B 只是 ISR 主栈；按 `heap+MSP` 合计比较（见 §2.1/§6.1 与 RAM_REPORT §4.2）。
- **`Async_Start` 无堆入口**：入口应为 `AsyncFast`/普通返回函数；用 `Async` 入口会因帧 malloc 失败。

图解仅保留纯栈多任务 HTML 交互版：[docs/visualizer/index.html](docs/visualizer/index.html)
（Markdown 入口/嵌入预览见 [docs/DIAGRAMS.md](docs/DIAGRAMS.md)）；链式/交替复现见 `examples/bench/h750_chain` 与
`examples/bench/h750_ram -Alternate`；无堆回归见 `tests\qemu\an385_lib\run.ps1 -NoHeap`。

## 5. 接口清单

| 分组 | 接口 |
| --- | --- |
| 启动/调度 | `Async_Start`、`Async_TaskCreate`、`Async_TaskCreateFast`、`Async_TaskCreateFastStatic`、`Async_TaskCreateStatic`、`Async_LoopHook`、`Async_IdleHook`、`Async_Panic`、`Async_GetDebugInfo` |
| 协程 | `Async`/`AsyncFast`/`AsyncEnd`、`Async_Yield`、`Async_YieldMigrate` |
| 等待/通知 | `AsyncSubject_Init`、`Async_Notify`、`Async_WaitInstall`、`Async_Wait`、`Async_WaitAt`、`Async_WaitFor`、`Async_WaitUninstall` |
| 时间 | `Async_SetTimebase`、`Async_Now`、`Async_NowBase`/`Async_TimeRecord`、`Async_Decode`、`Async_TimeDecodeSample`、`Async_Ms`、`Async_Us`、`Async_TimeGetStats` |
| 移植层 | `AsyncPort_*`（Cortex-M 实现；换 MCU 只改这一层） |

**挂起宏必须直接位于 `Async` / `AsyncFast` 函数体内**（或该函数调用链中的另一个
`Async` 函数体内）。放到普通函数中时，普通函数帧不会被迁移/保留，挂起后会被覆盖。

### 5.1 两种任务模型

| | `Async` | `AsyncFast`（FastCreate） |
| --- | --- | --- |
| 任务创建 | `Async_TaskCreate`（heap TCB） | `Async_TaskCreateFast`（临时 heap TCB；入口 wrapper 栈 TCB） |
| 栈帧 | 入口自动 malloc 精确堆帧 | 共享栈，不迁移 |
| TCB | heap，每任务一个 | 入口 wrapper 栈帧，每任务一次（32 B） |
| 挂起后帧 | 独立持久堆帧 | 留在共享栈 |
| 多任务同时挂起 | 支持任意顺序 | 只能嵌套 LIFO；不能同时挂起多个同级 fast |
| 分配次数 | 每次函数调用一次 malloc/free | 仅创建瞬间 1 个临时堆 TCB（FastStatic 为 0） |
| 适用 | 任意等待、长生命周期/多任务 | 短小、嵌套 LIFO、栈预算可控的辅助任务 |
| 编译器 | GCC（clang/Zig 运行不支持） | 理论可移植；GCC 已验证 |

## 6. 已验证内容

| 验证 | 命令 | 结果 |
| --- | --- | --- |
| host 单测 | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC 编译矩阵 | `powershell -File tests\compile\matrix-gcc.ps1` | 35/35 |
| Zig/clang 编译矩阵 | `powershell -File tests\compile\matrix.ps1` | 30/30（仅编译） |
| QEMU 调度/等待运行（GCC） | `.\tests\qemu\an385_lib\run.ps1` | **PASS**：Yield 并发、Notify、超时、组合等待、静态 TCB、`Async` 帧迁移、`AsyncFast` 嵌套 LIFO、DebugInfo |
| QEMU 时间戳竞争 | `.\tests\qemu\an385_time\run.ps1` | PASS：约 5000 万次读取，0 回退 |
| QEMU 板级骨架 | `.\tests\qemu\an385\run.ps1` | PASS |
| QEMU 完全无堆 | `.\tests\qemu\an385_lib\run.ps1 -NoHeap` | PASS：`NOHEAP-PASS done=4 yields=15`，malloc/free 未调用 |
| 真机（STM32H750）Async | `.\examples\bench\h750\run.ps1` | PASS：Cache 开/关、四类等待、时间戳 |
| 真机（STM32H750）FreeRTOS 同逻辑 | `.\examples\bench\freertos_h750\run.ps1` | PASS：同四类等待 |
| 真机调试 | `.\tools\debug-h750.ps1` | PASS |
| RAM 水位线/交替 | `./examples/bench/h750_ram/run.ps1` | PASS：持久/同时挂起交替，理论一致 |
| Async/AsyncFast 同功能 A/B | `./examples/bench/h750_chain/run.ps1` | PASS：仅帧位置差异（heap vs stack） |
| 实测内存快照/时间轴 | `./examples/bench/h750_memflow/run.ps1` | PASS：Async/Fast 各 S0–S12，mismatch=0 |
| 无堆共享栈多活跃帧 | `./examples/bench/h750_shared_noheap/run.ps1` | PASS：S0–S11，heap=0、FP 链/stack_base 实测，mismatch=0 |
| 纯栈多任务创建/交替/等待 + 同步调用 | `./examples/bench/h750_pingpong_noheap/run.ps1` | PASS：S0–S13（14 步），A/B 两轮交替，S8/S9 同步调用/返回，heap=0，mismatch=0 |
| 堆+栈多任务（Async entry/A + FastStatic B） | `./examples/bench/h750_pingpong_heap/run.ps1` | PASS：S0–S13（14 步），heap 峰值 304 B/最终 0 B，S8 helper saved r7/lr 实测，mismatch=0 |
| 纯栈可视化数据/语法/视图 | `node tools/validate-pure-stack-scenario.mjs` + `node tools/validate-pure-stack-visualizer.mjs` + `node --check` | PASS：14 步自洽、S7/S8/S9/S11 SP/FP/sb/帧/helper/alert/pointer 断言 |
| 堆+栈可视化数据/同结构/视图 | `node tools/validate-heap-stack-scenario.mjs` + `node tools/validate-heap-stack-visualizer.mjs` | PASS：14 步同结构、heap 块/current/peak、S7–S13、caller/静态区/视图/alert |
| TCM/ITCM/跳板 | `./examples/bench/h750_stack/run.ps1` | PASS：AXI/DTCM/StaticTcm/CodeItcm |
| 新旧定时器队列 | `./examples/bench/h750_timer/run.ps1` | PASS：4 组合独立重测 |
| 内部 Flash 运行 | `./examples/bench/h750_flash/run.ps1` | PASS：镜像保留，不改选项字节 |
| 同负载占用 | `./examples/bench/footprint/build.ps1` | PASS：Async text 更小，静态合计 +0.84% |

### 6.1 同负载最小占用（`examples/bench/footprint`，16 KiB heap，Cortex-M7）

相同负载：2 worker + 1 控制任务，各 20 次 Yield + 1 ms 等待；两边都运行完成（done=2）。

| 项 | Async | FreeRTOS | 差 |
| --- | --- | --- | --- |
| `.text` | 3572 B | 3740 B | **−168 B（Async 更小）** |
| `.data` | 0 B | 8 B | −8 B |
| `.bss`（含 16 KiB heap） | 17028 B | 16680 B | +348 B |
| 合计 | 20600 B | 20428 B | +172 B（+0.84%） |
| 非 heap `.bss` | 644 B | 296 B | +348 B |

非 heap 差异主要是 Async 超时等待所需的 3 个 `AsyncWaitable`（336 B）；Async 内核静态约
280 B，FreeRTOS 内核静态约 280–296 B，基本相当。此前 25144/23240 B 是“含定时器/N/抖动
测试代码的完整基准 ELF”，两边功能集合不同，不作为内核占用比较。动态任务 RAM 见
`docs/RAM_REPORT.md`：N=4/size64 时 Async heap 896 B + 共享栈 160 B；FreeRTOS heap
actual 5400 B（已含 worker 私有栈）+ 主栈 MSP 88 B。合计 Async 1056 / AsyncFast 448 /
FreeRTOS 5488 B。详见 `examples/bench/footprint/README.md` 与 `docs/RAM_REPORT.md` §4.2。

### 6.2 真机 DWT 实测（STM32H750，HSI 64 MHz，DWT CYCCNT）

**Async v0.2**（`examples/bench/h750`；以下 Async 数据沿用 v0.2.9（v0.2.10 未改 Async 路径）；timer 独立固件数据见 §6.6）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| `Async_Now()` min/avg | 156 / 159 cycles | 63 / 66 cycles |
| TIM2 1ms ISR min/max | 44 / 154 cycles | 44 / 154 cycles |
| 任务切换（每 Yield） | 187 cycles（2.9 µs） | 61 cycles（1.0 µs） |
| 条件等待（Notify 唤醒） | 1861 cycles（29.1 µs） | 763 cycles（11.9 µs） |
| 延时等待（请求 2 ms） | 129368 cycles（2021.4 µs） | 128512 cycles（2008.0 µs） |
| 组合等待（1 ms 通知 + 10 ms 超时） | 67914 cycles（1061.2 µs） | 65464 cycles（1022.9 µs） |
| 时间戳压测 | 100000 次读取，0 回退，33 次重试，0 兜底 | 同左 |

**FreeRTOS 同逻辑**（Kernel `f388a5c`，ARM_CM7/r0p1 + heap_4）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| SysTick 1ms ISR min/max | 73 / 492 cycles | 73 / 492 cycles |
| 任务切换（每 taskYIELD，同优先级） | 350 cycles（5.5 µs） | 91 cycles（1.4 µs） |
| 条件等待（二值信号量） | 3670 cycles（57.3 µs） | 1849 cycles（28.9 µs） |
| `vTaskDelay(2ms)` | 127933 cycles（1999 µs） | 127960 cycles（1999.5 µs） |
| 组合等待（1 ms 通知 + 10 ms 超时） | 63176 cycles（987.2 µs） | 63607 cycles（993.9 µs） |

### 6.3 480 MHz 测试（v0.2.10 数据，HSI PLL 480 MHz）

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换 | 342 / 67 | 526 / 90 |
| 条件等待唤醒 | 3013 / 835 | 5511 / 1984 |
| 延时等待 2 ms | 962078 / 960526 | 959874 / 959969 |
| 组合等待 1ms+10ms | 486172 / 481611 | 478751 / 479608 |

Async 2ms 抖动 min/max：962118/962244（Cache 关）、960516/960572（Cache 开）。
480 MHz 各项目耗时（µs）与 64 MHz 接近，说明延迟主要由 1ms tick 语义而非 CPU 频率决定。

### 6.4 2~10 任务同时 Yield（v0.2.10 数据，每切换平均周期）

| n | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 2 | 194 / 60 | 354 / 188 |
| 3 | 184 / 59 | 350 / 188 |
| 4 | 183 / 57 | 352 / 189 |
| 5 | 175 / 56 | 353 / 190 |
| 6 | 173 / 55 | 352 / 190 |
| 7 | 169 / 56 | 352 / 190 |
| 8 | 169 / 55 | 355 / 190 |
| 9 | 168 / 55 | 354 / 190 |
| 10 | 168 / 55 | 354 / 190 |

FreeRTOS 的 peer/worker 与 bench 使用相同优先级（2），否则 `taskYIELD` 不会切到低优先级任务。
共享栈 TCM/ITCM、内嵌函数跳板与跳板维护成本测试见 `examples/bench/h750_stack/RESULT.md`。

### 6.5 TCM / ITCM 实测（64 MHz，cycles，Cache 关/开）

| 配置 | 快速 Yield | Async 入口+出口 | 嵌套跳板 | 跳板维护 |
| --- | --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 218 / 70 | 415 / 129 | 1980 / 798 | 0 / 92 |
| ITCM 代码 + AXI 栈/静态 | 149 / 71 | 316 / 131 | 1258 / 770 | 0 / 92 |
| ITCM 代码 + DTCM 栈（静态 AXI） | 110 / 74 | 213 / 127 | 1041 / 775 | 0 / 0 |
| ITCM 代码 + DTCM 栈/静态 TCM | 74 / 74 | 127 / 127 | 771 / 771 | 0 / 0 |

代码/向量放 ITCM 后 Cache 关收益最大；全部 TCM（ITCM 代码 + DTCM 数据/栈）时 Cache 开/关一致。
DTCM 栈单独测试：Cache 关 185/327/1760，Cache 开 73/126/804；静态变量/heap 也搬 DTCM 后
Cache 关 161/245/1449。详见 `examples/bench/h750_stack/RESULT.md`（快速任务 TCB 在入口 wrapper 栈帧）。

### 6.6 新旧软件定时器队列（独立固件，32 节点，8 轮平均）

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 36 / 18 | 94 / 29 |
| 删除（含最早节点提前删） | 125 / 44 | 647 / 245 |
| 到期（排序+摘取） | 315 / 125 | 45 / 18 |
| NextDeadline | 741 / 283 | 52 / 19 |

Cache 开对旧/新队列都更快；旧集成基准中的异常已由独立固件重测关闭。
旧队列删除便宜、NextDeadline O(n)；新队列 NextDeadline O(1)、到期便宜，但删除最早节点会触发排序。
详见 `examples/bench/h750_timer/README.md`。

**结论**：

- 切换：Async 187/61 cycles；FreeRTOS 350/91 cycles（Cache 开时 Async 更小；Cache 关时
  Async 的帧迁移入口开销摊到基准中，仍低于 FreeRTOS）；
- 条件等待唤醒：Async 1861/763 vs FreeRTOS 3670/1849（Async 约少 2.0~2.4 倍）；
- 延时类等待：Async 用 16.16 时间戳 + 1ms tick 判定；deadline 早于下一 tick 时忙等，2ms 请求实测约 2.02ms
  （最多 +1 tick 量化）；FreeRTOS `vTaskDelay` 按整数 tick 计数，2ms≈2ms、1ms≈1ms。
  这是超时语义差异，不是 CPU 执行开销；
- 除 `examples/bench/h750_flash` 外，真机基准均为 RAM 加载；Flash 测试将镜像写入内部 Flash 并保留（不操作选项字节）。

## 7. 时间戳：无锁三域多读（无回退）

时间戳由长期域 bit[63:32]、软件高速域 bit[31:16]、硬件域 bit[15:0] 组成。
读取**不使用关中断**：固定顺序读 `low_first → counter → low_second → high`；
两次低字相同则用硬件小数得到精确时间，不同则退化为最新 tick 起点（误差 <1ms，不回退）。
`Async_Now()` 边界最多重读 4 次，耗尽时返回安全下界并计入 `fallbacks`；
`Async_TimeRecord()` 为无分支、无循环记录函数。QEMU 约 5000 万次读取，`rollbacks=0`。

## 8. 已知限制（重要）

1. **`Async` 的自动堆帧依赖编译器把局部变量/帧按 r7 寻址**：GCC 已验证；Zig/clang
   只能通过编译矩阵，不能运行 `Async` 帧迁移路径（会恢复失败）。`AsyncFast` 不迁移帧，
   但尚未做 clang/Zig 运行验证；
2. `Async` 每次函数入口/退出各一次 malloc/free + 帧拷贝；对高频嵌套 async 调用需评估开销，
   建议把真正需要挂起的逻辑集中在任务函数的一层 async 中；
3. `AsyncFast` 要求进入/退出顺序 **后进先出**：内层 fast 未退出时外层 fast 可以运行/挂起/阻塞，但不能返回；
   等待关系必须保证内层最终能退出，否则会死锁（共享栈模型的固有限制）；系统任务也使用当前 stack_base，
   不会覆盖挂起的 fast 帧；快速任务的 TCB 在入口 wrapper 栈帧中（每任务一次，嵌套层共享），
   每个快速任务额外占 32 B TCB + wrapper 栈空间，需计入栈预算；只有用 `Async_TaskCreateFast`
   创建的任务才启用入口 wrapper TCB，普通 `Async_TaskCreate` 仍为堆 TCB；AsyncFast 必须以任务函数
   方式运行，不能直接当普通函数调用；
4. 当前无栈帧溢出/水位检测；`Async` 帧大小由入口时的实际栈用量决定；
5. 静态任务 API 已变为 `Async_TaskCreateStatic(storage, fn)`，不再接收私有栈；
6. 无优先级、tickless、信号量等原语；无 CI/静态分析；`legacy/` 待清理；
7. 旧 `examples/STM32H750VBTX` 仍为 v1 接口；
8. TCM/ITCM 容量受限（DTCM 128 KiB、ITCM 64 KiB）；把静态变量/heap 放 DTCM 或代码放 ITCM
   需自行核算栈/数据余量（本测试 `.bss` 约 66 KiB、代码约 5.3 KiB）；
9. `Async_TaskCreateFast` 创建时仍需一个临时堆 TCB，任务开始执行时迁移到入口 wrapper 并释放；
   若一次性创建 N 个快速任务再运行，heap 峰值仍含 N 个临时 TCB；该接口不能用于 Async 任务
   （Async 入口会把入口 wrapper 帧迁移到堆）。

## 9. 开发与测试

```powershell
node tools/install-tools.mjs
. .\.tools\env.ps1
tests\run-tests.ps1
powershell -File tests\compile\matrix-gcc.ps1
powershell -File tests\compile\matrix.ps1          # Zig/clang 仅编译
.\tests\qemu\an385\run.ps1
.\tests\qemu\an385_lib\run.ps1
.\tests\qemu\an385_time\run.ps1
.\examples\bench\h750\run.ps1
.\examples\bench\freertos_h750\run.ps1
.\tools\debug-h750.ps1
```

调试：`Async_GetDebugInfo()`、`Async_TimeGetStats()`、全局 `async_kernel`、
弱符号 `Async_DebugHook`；GDB RAM 加载/DWT 流程见 [docs/TOOLS.md](docs/TOOLS.md)。

分支：`v0.2`/`main` 为当前稳定线（v0.2.10）；`v0.1` 保留 v1 原理实验；
`refactor/v2.3` 为开发线历史分支。

## 10. 许可

Apache License 2.0，见 [LICENSE](LICENSE)。
