# v0.2 RAM 分配 / 水位线测试报告

日期：2026-12-14
分支：`v0.2`（v0.2.10）
目标板：STM32H750VBTX（ST-LINK/V2），AXI SRAM 512 KiB，HSI 64 MHz，RAM 加载。
工具：`examples/bench/h750_ram/run.ps1`（heap 统计 + 共享栈 painting）。

## 1. 测试方法

### 1.1 Heap 统计

测试固件提供带边界标记的 first-fit heap（64 KiB），统计：

- 当前占用 `current`；
- 历史峰值 `peak`；
- 分配次数 `allocs`；
- 单次最大分配 `maxalloc`。

每个 `malloc` 块包含 8 字节 `HeapBlock` 头，请求大小按 8 字节向上取整。
`Async` 的每个函数入口会按实际帧大小分配一块；任务 TCB 也来自同一 heap。

### 1.2 共享栈 painting

`main()` 在 `Async_Start` 前把当前 SP 以下 16 KiB 栈区域填 `0xA5A5A5A5`，
测试完成后从低地址向高地址扫描，第一次出现非 pattern 的位置即最高水位线：

```
stack_used = paint_high - first_changed
```

任务函数帧会被 `Async` 迁移到 heap；正常递归/call 链仍使用共享栈，因此栈水位
主要反映“运行中的调用深度”，heap 反映“持久挂起帧”。

### 1.3 任务模型

每个 worker 任务：

- 入口 `Async` 自动分配帧；
- 本地 `volatile uint8_t body[TASK_SIZE]`（TASK_SIZE 可通过编译参数变化）；
- `depth_probe(TASK_DEPTH)` 递归，每层 64 字节本地数组（影响共享栈）；
- 进入 `Async_WaitFor(60000ms)` 长期挂起（帧持续存活）；
- 控制任务等 N 个 worker 全部就绪 + 5ms 后读取 heap/stack 水位并写结果。

测试参数：`TASK_COUNT`、`TASK_DEPTH`、`TASK_SIZE`，由 build/run 脚本传入。

## 2. 理论分析

### 2.1 heap

对 N 个 worker（TASK_SIZE=64、TASK_DEPTH=1）：

- `AsyncTcb` = **32 B**；
- worker async 帧 payload = **144 B**（实测 `maxalloc=144`，随 TASK_SIZE 变化）；
- 每个 worker 两次分配（TCB + frame），各加 8 B 头：
  - block = (32 + 8) + (144 + 8) = **192 B**；
- 控制任务 TCB+帧约 128 B；
- 理论 `current ≈ 128 + N × 192 B`。

资源增长是**线性**的：任务数量增加只增加 heap 帧/TCB，不增加共享栈峰值
（同一时刻只有一个任务在共享栈上运行）；任务“体型”增加本地数组会同时增加
async 帧 payload 和入口时共享栈水位；任务“深度”递归只增加共享栈水位，不增加
持久 heap 帧（递归帧在挂起前已展开）。

### 2.2 共享栈

- 基线上水位约 160 B（调度/控制/单层调用）；
- TASK_SIZE 增加会同步增加入口帧和栈峰值；
- TASK_DEPTH 每增加一层 64 B 本地数组，栈峰值增加约 64 B；
- 16 KiB painting 区域远大于实测水位，未发现越界。

## 3. 实测结果

### 3.1 任务数量（TASK_DEPTH=1，TASK_SIZE=64）

| N | heap current | heap peak | allocs | maxalloc | stack used |
| --- | --- | --- | --- | --- | --- |
| 1 | 320 | 320 | 4 | 144 | 160 |
| 2 | 512 | 512 | 6 | 144 | 160 |
| 4 | 896 | 896 | 10 | 144 | 160 |
| 8 | 1672 | 1672 | 18 | 144 | 160 |

- N=1→2→4 的增量精确为 192 B/任务；
- N=8 比线性外推多 8 B（allocator 对齐/控制路径小差异）；
- stack used 不随 N 变化，符合“帧已迁移到 heap、共享栈只承载运行中调用”的模型。

### 3.2 任务深度（TASK_COUNT=4，TASK_SIZE=64）

| TASK_DEPTH | heap current | heap peak | stack used |
| --- | --- | --- | --- |
| 1 | 896 | 896 | 160 |
| 2 | 896 | 896 | 160 |
| 4 | 896 | 896 | 288 |
| 8 | 896 | 896 | 608 |

- 深度不改变持久 async 帧大小（递归在挂起前已返回）；
- 共享栈水位随递归深度增加（每层约 64 B + call 开销）；
- depth=8 实测 608 B，仍远低于 16 KiB 栈 painting 上限。

### 3.3 任务体型（TASK_COUNT=4，TASK_DEPTH=1）

| TASK_SIZE | heap current | heap peak | maxalloc | stack used |
| --- | --- | --- | --- | --- |
| 16 | 704 | 704 | 96 | 112 |
| 64 | 896 | 896 | 144 | 160 |
| 256 | 1664 | 1664 | 336 | 352 |
| 1024 | 4736 | 4736 | 1104 | 1120 |

- 每增加 1 B 本地数组，4 个 worker 的 heap 增加 4 B；实测与理论一致
  （size 64→256：+768 B = 4×192；256→1024：+3072 B = 4×768）；
- `maxalloc = 80 + TASK_SIZE`（16→96，64→144，256→336，1024→1104）；
- 共享栈水位也随体型增加（入口帧在迁移前占用共享栈）。

## 4. 内存使用细节

- `AsyncTcb`：32 B；
- 每 worker 持久占用（TASK_SIZE=64）：TCB 32 B + frame payload 144 B + 2×8 B 头 =
  **192 B**；4 个 worker + 控制任务 = 896 B；
- 控制任务固定开销约 128 B；
- 16 KiB stack painting 实测最高 1120 B（TASK_SIZE=1024），余量充足；
- 未观察到 heap 分配失败（64 KiB heap 远大于测试峰值 4736 B）；
- 所有任务挂起帧持久存活，`heap current == heap peak`；无频繁分配/释放抖动。

## 4.0 同功能链式 A/B：帧与 TCB 都在 heap 还是 stack

`examples/bench/h750_chain`：N 个任务链式创建（task i 创建 task i+1 后等待），
全部同时挂起，再按 LIFO 唤醒退出；每个任务有相同 `TASK_SIZE` 本地数组、`TASK_DEPTH`
递归和局部 guard；仅用 `-Fast` 切换任务函数为 `AsyncFast`/`Async`。
`Async_TaskCreateFast` 创建的快速任务：TCB 定义在**任务入口 wrapper 栈帧**中（每任务一次），
所有嵌套协程层共享；每层协程作用域/帧由协程宏独立定义。任务开始执行时把创建阶段的临时堆
TCB 迁移到入口 wrapper 并释放旧堆 TCB。普通 `Async_TaskCreate` 仍是堆 TCB。

两边 heap 基线 `B`（控制任务）相同：N=1 时 144 B，N≥2 时 152 B。

### N=4，size64，depth1

| 项 | Async | AsyncFast | 差 |
| --- | --- | --- | --- |
| heap current（结束后） | 152 B | 152 B | 0 |
| heap peak | 984 B | 192 B | **−792 B** |
| heap allocations | 10 | 6 | −4 |
| maxalloc | 160 B（任务帧） | 104 B（控制帧） | — |
| 共享栈水位 | 176 B | 872 B | **+696 B** |
| stack_base 前/后 | 0x2407FFD0 / 同 | 0x2407FFD0 / 同 | — |
| mismatch | 0 | 0 | — |

- Async 每任务在 heap：TCB 40 + 帧 160 + 8 B header = 208 B；B+4×208=984 B；
- AsyncFast 每层帧在共享栈（协程宏中定义），TCB 在入口 wrapper 栈帧（`AsyncFastTcbStorage`
  32 B/任务，每任务一次，嵌套层共享）；heap 只保留创建瞬间的 40 B 临时 TCB（任务开始时迁移并
  释放），链式逐个创建时 heap peak = B+40 = 192 B；结束后 current=B；
- heap 差 792 B = Async 4×(40+168) − Fast 瞬间 40 B；
- AsyncFast 共享栈 872 B 包含 4 个任务帧 + 4 个 32 B 栈上 TCB；
- 若 N 个 Fast 任务在运行前**一次性创建**，heap 峰值仍会出现 N 个临时 TCB（B+N×40），
  进入后逐步释放；本链式测试逐个创建，峰值只有 B+40。

### N 扫描（size64，depth1）

| N | Async heap peak / stack | AsyncFast heap peak / stack |
| --- | --- | --- |
| 1 | 352 / 176 | 184 / 296 |
| 2 | 568 / 176 | 192 / 488 |
| 4 | 984 / 176 | 192 / 872 |
| 8 | 1816 / 176 | 192 / 1640 |

Async heap 每任务 +208 B，stack 恒 176 B；AsyncFast heap 仅瞬时 +40 B（不随 N 增长），
stack 每任务约 +192 B（160 B 帧 + 32 B TCB 存储）。

### 深度/体型（N=4）

| 配置 | Async heap peak / stack | AsyncFast heap peak / stack |
| --- | --- | --- |
| depth=2 | 984 / 176 | 192 / 896 |
| depth=4 | 984 / 288 | 192 / 1056 |
| depth=8 | 984 / 608 | 192 / 1376 |
| size=16 | 792 / 128 | 192 / 680 |
| size=64 | 984 / 176 | 192 / 872 |
| size=256 | 1752 / 368 | 192 / 1640 |
| size=1024 | 4824 / 1136 | 192 / 4712 |

体型增加：Async heap 线性增长；AsyncFast heap 不变，帧+TCB 增量全部在 stack。
深度增加：两者 heap 不变；Async 栈增加递归深度，AsyncFast 栈同时含嵌套任务帧/TCB 和递归。
全部配置 `current == baseline`、`stack_base` 恢复、`mismatch=0`。

> 注意：下面 §4.1 的 `h750_ram -Fast` 是“Async 持久挂起 vs AsyncFast 顺序执行完”，
> 两者功能不同，只用于观察 TCB/heap 与栈的极端差异，不能用于证明同功能下的帧位置差异；
> 同功能对照以本节为准。

## 4.1 AsyncFast 版本（共享栈、无迁移帧、TCB 在栈）

`AsyncFast` 任务不分配持久 heap 帧；本测试的 fast worker 不挂起、顺序执行完即退出；
worker 的本地数组/depth 递归只占用共享栈。
参数矩阵与 Async 相同：

| 测试 | Async heap current/peak | AsyncFast heap current/peak | Async stack used | AsyncFast stack used |
| --- | --- | --- | --- | --- |
| N=1, size64, depth1 | 320/320 | 128/168 | 160 | 192 |
| N=2 | 512/512 | 128/208 | 160 | 192 |
| N=4 | 896/896 | 128/288 | 160 | 192 |
| N=8 | 1672/1672 | 136/456 | 160 | 192 |
| N=4 depth4 | 896/896 | 128/288 | 288 | 432 |
| N=4 depth8 | 896/896 | 128/288 | 608 | 752 |
| N=4 size256 | 1664/1664 | 128/288 | 352 | 384 |
| N=4 size1024 | 4736/4736 | 128/288 | 1120 | 1152 |

结论：
- 本模式一次性创建 N 个 Fast 任务后才运行：创建阶段仍会临时分配 N 个堆 TCB（40 B/个），
  所以 heap peak 仍为 128+N×40（N=4 为 288 B）；任务开始执行时迁移到入口 wrapper 栈帧并释放旧堆
  TCB，稳态 heap current 回到 128 B；链式逐个创建时峰值仅 B+40（见 §4.0）；
- AsyncFast 的 TCB 现在也在共享栈（每任务 +32 B 存储）；本模式一次只运行一个 Fast worker，
  所以 stack 只增 32 B（160→192）；N 个 Fast 同时嵌套挂起时栈随 N 增长（见 §4.0）；
- Async 因每个挂起任务持有独立堆帧，heap 随 N/depth/size 增加；Async stack 也包含入口临时帧；
- 同功能对照不能看本表的一次性创建/顺序执行模型，应以 §4.0 为准。

## 4.2 与 FreeRTOS 的 RAM 对比（heap 实际用量与 stack 水位分离）

FreeRTOS 版本：`examples/bench/freertos_h750_ram`，heap_4，任务私有栈，
`TASK_STACK_WORDS = (TASK_SIZE + TASK_DEPTH*128 + 512)/4`，64 KiB heap。

### 4.2.1 heap 实际用量（字节）

| 配置 | Async heap peak | AsyncFast heap peak | FreeRTOS heap actual used* |
| --- | --- | --- | --- |
| N=1, size64, depth1 | 320 | 168 | 3024 |
| N=2 | 512 | 208 | 3816 |
| N=4 | 896 | 288 | 5400 |
| N=8 | 1672 | 456 | 8568 |
| N=4 depth4 | 896 | 288 | 6936 |
| N=4 depth8 | 896 | 288 | 8984 |
| N=4 size256 | 1664 | 288 | 6168 |
| N=4 size1024 | 4736 | 288 | 9240 |

\* FreeRTOS `heap actual used = 64 KiB - xPortGetFreeHeapSize()`，**包含** worker 私有栈、
TCB、idle 任务和控制任务；worker 私有栈的内存已经在这里，不应再重复加到 heap。
Async 的 heap 含 TCB/迁移帧；AsyncFast 稳态 heap 无 TCB（栈上 TCB），
仅创建瞬间有一个/批临时堆 TCB；任务共享栈在 heap 之外。

### 4.2.2 stack 水位（字节 / words）

| 配置 | Async 共享栈 water | AsyncFast 共享栈 water | FreeRTOS 主栈 MSP used | FreeRTOS worker 私有栈 high-water* |
| --- | --- | --- | --- | --- |
| N=1..8, size64, depth1 | 160 | 192 | 88 | 134 words ≈ 536 B 剩余 |
| N=4 depth4 | 288 | 432 | 88 | 170 words |
| N=4 depth8 | 608 | 752 | 88 | 218 words |
| N=4 size256 | 352 | 384 | 88 | 134 words |
| N=4 size1024 | 1120 | 1152 | 88 | 134 words |

\* `worker 私有栈 high-water` 是 `uxTaskGetStackHighWaterMark` 返回的**剩余** words，
不是已用；其内存已计入 §4.2.1 的 FreeRTOS heap，不重复计入 stack 汇总。
FreeRTOS 主栈 MSP 通过 painting（从当前 `_estack` 向下 16 KiB）测量，worker 任务在 PSP；
88 B 是稳态异常/ISR 主栈水位，不含 worker 私有栈。

### 4.2.3 合计（heap + stack，避免重复计算）

- Async：`heap peak + 共享栈 water`；
- AsyncFast：`heap peak + 共享栈 water`；
- FreeRTOS：`heap actual used + 主栈 MSP used`（worker 私有栈已包含在 heap 内）。

| 配置 | Async 合计 | AsyncFast 合计 | FreeRTOS 合计 |
| --- | --- | --- | --- |
| N=1, size64, depth1 | 480 | 360 | 3112 |
| N=2 | 672 | 400 | 3904 |
| N=4 | 1056 | 480 | 5488 |
| N=8 | 1832 | 648 | 8656 |
| N=4 depth4 | 1184 | 720 | 7024 |
| N=4 depth8 | 1504 | 1040 | 9072 |
| N=4 size256 | 2016 | 672 | 6256 |
| N=4 size1024 | 5856 | 1440 | 9328 |

### 4.2.4 口径说明与结论

- Async 的共享栈是任务运行栈（也是主栈），其 water 同时包含任务执行与 ISR；
  FreeRTOS 的 worker 在 PSP 私有栈（内存来自 heap），主栈 MSP 只承载异常/ISR 88 B；
  因此 **160 vs 88 不是同一类 stack 对比**；FreeRTOS 的 worker 栈成本体现在 heap 中
  （N=4 默认 heap 中 worker 约 4×792 B：704 B 栈 + 约 88 B TCB/开销）。
- Async 每个挂起任务持有精确大小的堆帧；AsyncFast 的 TCB 在入口 wrapper 栈帧、每层帧在共享栈，heap 仅创建瞬时临时 TCB；
  FreeRTOS 每个任务必须预留完整私有栈：N 增加时 heap 线性增加（N=4 5400 B，
  N=8 8568 B）。
- 合计口径下（N=4 size64）：Async 1056 B，AsyncFast 480 B，FreeRTOS 5488 B；
  AsyncFast 约为 FreeRTOS 的 1/11，Async 约为 1/5；但 AsyncFast 仍要求进入/退出顺序，
  内部可交错，不能直接替代任意并发任务模型。
- 主栈 MSP 88 B 在所有配置下不变，因为 ISR/启动路径深度不随 worker 栈/任务数变化；
  worker 私有栈水位随 depth/size 变化，但已计入 heap。

## 4.3 Async / AsyncFast 同时挂起 + 交替退出（`-Alternate`）

`-Alternate` 模式（2 轮）：

1. 先创建 N 个 AsyncFast，逐个进入并挂起，形成嵌套共享栈链 F0..F_last；
2. 在 fast 栈边界**之下**创建 N 个 Async 任务并全部挂起（Async 帧在 heap，保存的栈区域在 Fast 帧下方）；
3. **全部 2N 个任务同时挂起**；
4. 非 FIFO 执行：先唤醒最外层 F0（内层仍挂起），F0 只运行后重新挂起，不能退出；
5. 交替退出：A0、F_last、A1、F_last-1、...；AsyncFast 必须后进先出；
6. 每轮结束检查 heap current、peak、stack 水位、stack_base，再做第 2 轮验证无累积。

### 理论

记基线 `B` 为控制任务的 heap 占用（随 TASK_COUNT 的编译结果略有差异，实测 N=1 为 184 B，
N≥2 为 192 B）。

- Async 批（N 个全部挂起）：
  - N 个 TCB：`N×40 B`；
  - N 个帧：payload `88 + TASK_SIZE`（Wait/guard 局部变量），另加 8 B 头；
  - 合计：`N×(40 + 88 + S + 8) = N×(136+S)`；
- AsyncFast 批：TCB 在入口 wrapper 栈帧（`AsyncFastTcbStorage` 32 B/任务，每任务一次），
  无持久 heap TCB/帧；创建瞬间各有一个 40 B 临时堆 TCB，任务开始时迁移后释放；创建是逐个进行的，
  所以 Fast 批的堆峰值只有 `B+40`，小于 Async 帧峰值；
- 全部同时存活时：
  `peak = B + N×(136+S)`（TCB 项 `N×40` 已转移到 stack）；
- 全部退出后：`current = B`；
- 2 轮总分配次数：`2 + 2×3N = 2 + 6N`（临时 TCB 的 malloc 仍计数，但会被 free）；
- 栈：Fast 帧 + 栈上 TCB 嵌套在共享栈上（每任务 +32 B TCB），Async 创建于 Fast 边界之下；
  退出后 `async_kernel.stack_base` 必须回到进入前的值，第 2 轮栈高水位应与第 1 轮相同。

### 实测

| N（S=64，depth=1） | baseline | 结束后 current | peak / 理论 | stack r1/r2 | stack_base 前/后 | mismatch |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 184 | 184 | 384 / 384 | 352 / 352 | 0x2407FFD0 / 同 | 0 |
| 2 | 192 | 192 | 592 / 592 | 536 / 536 | 0x2407FFD0 / 同 | 0 |
| 4 | 192 | 192 | 992 / 992 | 904 / 904 | 0x2407FFD0 / 同 | 0 |
| 8 | 192 | 192 | 1792 / 1792 | 1640 / 1640 | 0x2407FFD0 / 同 | 0 |

其他参数（N=4）：

| 配置 | peak / 理论 | stack r1/r2 | mismatch |
| --- | --- | --- | --- |
| TASK_SIZE=16 | 800 / 800 | 664 / 664 | 0 |
| TASK_SIZE=64 | 992 / 992 | 904 / 904 | 0 |
| TASK_SIZE=256 | 1760 / 1760 | 1864 / 1864 | 0 |
| TASK_DEPTH=4 | 992 / 992 | 1024 / 1024 | 0 |

结果：

- 全部 2N 个任务同时挂起；Async 帧/TCB 在 heap；AsyncFast 每层帧在共享栈、TCB 在入口 wrapper
  栈帧（每次创建有 40 B 临时堆 TCB，任务开始即释放）；
- 非 FIFO 执行：F0 在内层挂起期间运行并在日志中计数（每轮至少 1 次），且不能退出；
- 交替退出后 `current == baseline`，没有 TCB/帧泄漏；
- `stack_base` 前后一致，stack 高水位第 2 轮与第 1 轮完全一致，说明栈空间已恢复并可复用；
- peak 与理论完全一致（mismatch=0）。

### 发现并修复：系统任务也必须在当前栈边界运行

该测试最初在 F0 退出时触发 `CFSR=0x00020000`（INVSTATE）。定位到：
Fast 帧挂起在共享栈上，而系统任务切换时 `PrepareSwitch` 跳过了 system，
`async_kernel.system.sp` 仍停留在旧栈顶（基线），系统任务处理 tick/唤醒时
会覆盖挂起的 Fast 帧。

修复（`src/async_scheduler.c`）：

- 切换到 system 任务时也把 `system.sp` 设为当前 `async_kernel.stack_base`；
- 非栈顶 Fast 任务仍强制使用当前边界；
- 栈顶 Fast 任务恢复其上次保存的 SP（外层 fast 可能曾在内层存活期间运行过，
  其保存的 SP 低于作用域边界，不能强行抬高）。

修复后 2N 同时挂起/交替退出、8 任务链、size/depth 变化全部通过。

## 4.4 Async 栈帧释放与乱序退出

Async 入口的 `naked` 代码在完成 heap 分配和拷贝后立即执行：

```asm
mov sp, async_kernel.stack_base
```

因此栈帧在入口即被**逻辑释放**（SP 回到共享栈边界）；栈不是堆，不需要也不存在
`free(stack)`。`scope->sp` 只保存原入口位置，退出时用于：

1. `sp = scope->sp`；
2. 把 heap 帧拷回栈；
3. `free(scope->hp)`；
4. 正常返回/运行 cleanup。

乱序退出对 Async 是安全的：每个挂起任务持有独立 heap 帧，共享栈只承载“当前正在运行”
的帧；退出时只有一个任务在栈上活动。新增 QEMU 回归测试：

- A 等待 4 ms、B 等待 1 ms，A 先挂起、B 先恢复并退出，A 后退出；
- 两个任务跨挂起保存的局部 guard 均为预期值；
- `V2-SIM-OK out-of-order exits = 2`、`out-of-order locals = 2`、failures=0。

AsyncFast 需要进入/退出顺序检查；内部挂起/运行/阻塞可交错，Async 不受此约束。注意：跨挂起保存**指向栈上临时变量的指针**
仍然无效（帧迁移不重定位栈地址），这是使用约束，不是栈帧泄漏。

## 5. Flash 可运行测试

RAM 测试通过后，使用内部 Flash 运行简单调度测试：

- 代码/向量表写入 Flash `0x08000000`（128 KiB），data/bss/栈/结果在 AXI SRAM；
- 测试内容：counter 任务 10 次 Yield、waiter 任务等待 Subject、notifier 通知；
- GDB 结果：`magic=0x464C4153 ("FLAS")`、`cfsr=0`、`yields=10`、
  `waiter_done=1`、`notify_done=1`、ticks=2；
- 测试后按用户要求**不还原 Flash**，测试镜像保留在 Flash；未操作选项字节；
- Flash 测试验证了向量表/VTOR、Flash 代码执行、异步任务调度/等待在 Flash 镜像下
  均可运行；未做 Flash 写保护/擦除性能测试。

## 6. 结论

- heap 增长与任务数量/体型线性一致；任务深度只影响共享栈，不影响持久堆帧；
- 共享栈水位在 16 KiB painting 内，最大实测 1120 B；
- 当前 v0.2 的“自动按需 heap 帧 + 共享栈”模型在测试规模下内存可控，
  但仍需要应用侧按本报告公式估算真实任务帧大小和最大栈深度；
- Flash 简单测试通过；测试镜像保留，未操作选项字节。
