# 图解：实测内存快照、共享栈多活跃帧、任务时间轴与 API 选择

**交互式动画**：纯栈多任务可视化（创建/交替/条件等待/同步调用返回/SP-FP 分离）见
[docs/visualizer/index.html](visualizer/index.html)（说明：[visualizer/README.md](visualizer/README.md)）。

所有静态图由 [tools/gen_diagrams.py](../tools/gen_diagrams.py) 生成（纯 SVG，无外部依赖）：

```powershell
python tools\gen_diagrams.py
```

图解数据来自新增的实测固件 [examples/bench/h750_memflow](../examples/bench/h750_memflow/RESULT.md)：
同一份 `control(Async) → outer → inner → normal_helper` 函数体，分别编译为 `Async` / `AsyncFast`，
在 H750 上采集 S0–S12 的 SP/FP、`stack_base`、heap current/peak、当前 TCB 和 phase。
数值均为 H750 64 MHz、RAM 加载、N=1 的实测值；`mismatch=0`、`CFSR=0`。
共享栈多活跃帧/无堆方案的数据来自 [examples/bench/h750_shared_noheap](../examples/bench/h750_shared_noheap/RESULT.md)
（`ASYNC_ENABLE_HEAP=0`，wrapper→entry→outer→inner→helper，S0–S11）。

## 图例

| 颜色/标记 | 区域/对象 |
| --- | --- |
| 红框 | 当前活跃栈帧（与快照 FP 对应）：S0 main、S1 system、S2–S4 control、S5–S6 outer、S7/S9/S10/S11 inner、S8 helper、S12 control |
| 橙色 | TCB 块 40（TCB 对象 32 + 分配头 8）；S4 虚线=临时 TCB |
| 绿色 | Async 堆帧（control/outer/inner 的函数帧，不含 caller entry） |
| 蓝色 | AsyncFast 共享栈帧（outer/inner；helper 用紫色） |
| 紫色 | 普通 helper 栈帧；静态 BSS（`async_kernel`、system TCB；无堆时 bootstrap/静态 TCB） |
| 灰色 | main/start 共享栈帧；`entry` = AsyncTaskStartup 8 B caller 帧 |
| 琥珀色 | `wrapper` = AsyncFastTaskStartup 帧 40 B（TCB 32 + 保存 r7/lr 8） |
| 紫色虚线箭头 | caller：本帧保存的返回地址（lr）指向的调用者帧 |
| 绿色虚线/`sb` | `stack_base`：最内层 AsyncFast 作用域边界；普通 helper 帧可在其下方 |
| `SP` / `FP` 标记 | 当前栈指针/帧指针指向的地址（本例快照 `SP=FP`，均为当前帧底） |
| 左/右列 | 每列左=Heap，右=Shared Stack |

## 1. 实测内存快照（Async vs AsyncFast）

![实测内存快照](images/memory-snapshots.svg)

参考示例已更新为：**红框=当前活跃栈帧（与 FP 对应）**；**caller=栈帧中记录的返回地址（lr）指向的调用者帧**。
本图按此语义和双行蛇形快照流程重绘：上排 S0→S8 为进入/调用，向下到 S9 后下排
S9→S12 为返回/退出；每列左=Heap、右=Shared Stack。**红框=当前活跃帧（FP）**；
**紫色虚线箭头=caller（本帧 lr 指向的调用者帧）**；橙=TCB、绿=Async 堆帧、蓝=Fast 栈帧、
紫=helper/静态、灰=main/start、琥珀=wrapper。S3 与 S2 相同、S6 与 S5 相同（仅调用前），
图中不重复；S10 为 inner 即将挂起前快照。实际 SP/TCB 地址写在每列底部，完整 S0–S12
的 SP/FP/sb/heap 表见 `h750_memflow/RESULT.md`。

**新执行流与 caller（实测）**：

- **Async**：control/outer 由 `AsyncTaskStartup` 调用；它的 8 B caller 帧随任务帧一起拷入 heap
  （control 64+8=72 payload；outer 112+8=120 payload）。**control 是独立任务，不是 outer 的 caller**；
  inner→outer，helper→inner；outer 的 caller 是入口 entry8。
- **AsyncFast**：`AsyncFastTaskStartup` 的 wrapper（40 B = TCB 32 + 保存 8）是共享栈新执行流的根；
  outer→wrapper，inner→outer，helper→inner；wrapper 没有 caller 帧。
- 因此红框（FP）与 caller 箭头在两种模式下的落点不同：Async 的 caller 帧在 heap；Fast 的
  caller 帧（wrapper）在共享栈。
- 列方向：Heap 按分配顺序低→高；Stack 按栈增长方向高→低。caller 箭头落在保存 lr 的帧上，
  所以 heap 中的箭头可能向上或向下（取决于 caller 帧与当前帧的分配位置）。

固定场景：`control` 为 `Async`；`outer`、`inner` 是同一任务内的嵌套协程调用；`normal_helper`
是普通 C 函数；`inner` 在 helper 返回后 `Async_Yield()` 一次，`control` 等待 `outer` 结束。

> 这里 AsyncFast 组是 **heap 模式对照**（含 control 的 heap 帧与 S4 临时 TCB）。
> 共享栈上多个活跃帧如何用 SP/FP/stack_base 实现，以无堆方案为例见 §2。

### 1.1 调度器入口与新执行流（实测）

| 点 | 含义 | SP | stack_base | heap | 说明 |
| --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | 0x2407FFE8 | 未建立 | 0 B | 尚未创建任务 |
| S1 | system 首次 LoopHook | 0x2407FFC4 | 0x2407FFC8 | 40 B | 仅 control TCB；system TCB 在静态 BSS |
| S2 | control 入口 | 0x2407FFC8 | 0x2407FFC8 | 120 B | TCB块40 + 帧块80（control 64 + entry8 + 头8） |
| S4 | 创建 outer 后 | 0x2407FFC8 | 0x2407FFC8 | 160 B | +outer TCB 块 40；outer 尚未运行 |
| S5 | outer 入口 | Async 0x2407FFC8 / Fast 0x2407FF30 | Async 0x2407FFC8 / Fast 0x2407FF30 | Async 288 / Fast 120 | Async 帧入 heap；Fast 入口 wrapper TCB 在栈 |

### 1.2 Async（帧/TCB 在 heap）

- control：TCB 块 40 B（对象 32 + 头 8，对象 0x24000E30）+ 帧块 80 B（control 64 +
  **AsyncTaskStartup entry 8** + 头 8，FP=0x24000E58）→ 基线 120 B；
- outer：TCB 块 40 B（0x24000EA8）+ 帧块 128 B（outer 112 + **entry 8** + 头 8，FP=0x24000ED0）；
- inner：帧块 152 B（inner 144 + 头 8，FP=0x24000F50），**直接嵌套调用，不新建 TCB**；
- `normal_helper`：普通 C 帧 **40 B**（0x2407FFA0..0x2407FFC8），在共享栈上，不迁移/不分配；
- 峰值 heap 440 B = 120 + 168 + 152；堆块地址范围约 0x24000E28..0x24000FE0；
- 运行期共享栈只被 helper 临时使用 40 B；control/outer/inner 的 SP 都是 `stack_base`；
- caller：control/outer → `AsyncTaskStartup`（entry 8 B，拷贝在各自 heap 块的末尾）；
  inner → outer；helper → inner；**control 与 outer 是两个独立任务，control 不是 outer 的 caller**；
- S12 退出后 heap 回到 120 B；`stack_base` 前/后一致。

### 1.3 AsyncFast（帧 + TCB 在共享栈）

- control（Async）基线仍 120 B；control TCB 0x24000F00；control 的 caller 是 heap 中的
  `AsyncTaskStartup` entry 8 B；
- S4 创建 outer 时 heap 临时 TCB 块 40 B（0x24000F78），heap 160 B；
- S5 outer 入口 wrapper 把 TCB 迁到入口栈帧 `0x2407FFA0` 并释放临时 TCB→ heap 120 B；
  wrapper 帧 40 B = TCB 32 + 保存 r7/lr 8；`SP` 从 `0x2407FFC8` 降到 `0x2407FF30`
  （152 B = wrapper 40 + outer 函数帧 112）；outer 的 caller 就是 wrapper（新执行流根）；
- S7 inner 入口：`SP` 0x2407FF30→0x2407FEA0（inner 帧 144 B）；heap 仍 120 B；TCB 仍 0x2407FFA0；
  inner 的 caller 是 outer；
- S8 helper：`SP` 0x2407FEA0→0x2407FE78（40 B）；返回后回 0x2407FEA0；helper 的 caller 是 inner；
- S10 wait：outer/inner 帧留在栈上；S12 outer 退出后 SP 回到 0x2407FFC8、heap 120 B、
  TCB 回 heap control 0x24000F00。

### 1.4 前后对照（S3 → S12）

| 点 | Async heap / 活跃链 | AsyncFast heap / 活跃链 |
| --- | --- | --- |
| S3 创建前 | 120 B；control | 120 B；control |
| S4 创建 outer 后 | 160 B（+TCB40）；control | 160 B（+临时 TCB40）；control |
| S5 outer 入口 | 288 B；outer（control 挂起） | 120 B；outer（临时 TCB 释放） |
| S7 inner 入口 | 440 B；outer→inner | 120 B；outer→inner（栈帧） |
| S8 helper 内部 | 440 B；outer→inner→helper（栈 40 B） | 120 B；outer→inner→helper（栈 40 B） |
| S10 inner 挂起前 | 440 B；帧保持 | 120 B；栈帧保持 |
| S12 outer 退出后 | 120 B；control | 120 B；control |

完整快照表（S0–S12 的 SP/FP/sb/heap/TCB）见
[examples/bench/h750_memflow/RESULT.md](../examples/bench/h750_memflow/RESULT.md)。

## 2. 共享栈多活跃帧：无堆方案（SP/FP/stack_base）

![共享栈多活跃帧：无堆方案](images/shared-stack-noheap.svg)

场景：`ASYNC_ENABLE_HEAP=0`，`Async_Start(entry)` 用内部静态 `entry_bootstrap`；入口 wrapper
`AsyncFastTaskStartup` 将 TCB 迁到共享栈；同一任务内直接嵌套
`entry → outer → inner → helper`，无堆、无临时 TCB。S5 时 5 个活跃帧同时在共享栈上。

### 2.1 地址与帧（S5 峰值）

| 帧 | 地址范围 | 大小 | FP | 说明 |
| --- | --- | --- | --- | --- |
| main/start | 0x2407FFC8..0x24080000 | 56 B | — | 启动/main |
| wrapper+TCB | 0x2407FFA0..0x2407FFC8 | 40 B | 0x2407FFA0 | `AsyncFastTaskStartup`：TCB32+保存 r7/lr8；新执行流根 |
| entry | 0x2407FF70..0x2407FFA0 | 48 B | 0x2407FF70 | `AsyncFast` 任务入口；caller=wrapper |
| outer | 0x2407FF00..0x2407FF70 | 112 B | 0x2407FF00 | 直接嵌套；caller=entry |
| inner | 0x2407FE70..0x2407FF00 | 144 B | 0x2407FE70 | 直接嵌套；caller=outer |
| helper | 0x2407FE48..0x2407FE70 | 40 B | 0x2407FE48 | 普通 C 函数；caller=inner；在 stack_base 之下 |

- **SP/FP**：每个函数序言把 `r7` 设为 `sp=本帧底`；快照处 `SP=FP=当前帧底`。图中当前
  SP/FP 箭头指向该地址，每帧右侧另标 `FP=该帧底`。S5 FP 链（由各帧 saved r7 读回）：
  `helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 → wrapper 0x2407FFA0`。
- **多个活跃帧**：帧连续向下排列；每帧保存 caller 的 FP/LR，因此挂起/调用时互不覆盖。
  caller 链：helper→inner→outer→entry→wrapper（wrapper 为根）。
- **stack_base**：随最内层 AsyncFast 作用域移动：entry `0x2407FF70`（S2）→ outer
  `0x2407FF00`（S3）→ inner `0x2407FE70`（S4）；S5 helper 期间保持 `0x2407FE70`，
  helper `SP=FP=0x2407FE48`（低于 sb 40 B）；返回后恢复 `0x2407FE70`。wrapper/entry/outer/inner
  在 sb 之上；普通 helper 在 sb 之下。
- **无堆/静态**：heap=0；S1 静态 `entry_bootstrap`（0x24000CD4）→ S2 wrapper 栈 TCB
  （0x2407FFA0）；S11 entry 返回后 wrapper 退出回 system，wrapper/entry 帧与栈 TCB 回收；
  system TCB 0x24000D58；无临时 TCB、无 `free`。
- S6/S7/S8 为 inner 的 helper 返回/挂起前/恢复；S9 inner 返回 outer；S10 outer 返回 entry；
  S11 退出后 system。S0 只有 main 24 B，S1 起 main/start 56 B。

### 2.2 实测点（SP/FP/sb/TCB）

| 点 | 含义 | SP=FP | stack_base | 当前 TCB |
| --- | --- | --- | --- | --- |
| S0 | main 启动前 | 0x2407FFE8 | — | — |
| S1 | system 首次 LoopHook | 0x2407FFB8 | 0x2407FFC8 | system（static 0x24000D58） |
| S2 | entry 入口 | 0x2407FF70 | 0x2407FF70 | wrapper 栈 0x2407FFA0 |
| S3 | outer 入口 | 0x2407FF00 | 0x2407FF00 | wrapper 栈 0x2407FFA0 |
| S4 | inner 入口 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S5 | helper 内部 | 0x2407FE48 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S6 | helper 返回（inner） | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S7 | inner 挂起前 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S8 | inner 恢复 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S9 | inner 返回→outer | 0x2407FF00 | 0x2407FF00 | wrapper 栈 0x2407FFA0 |
| S10 | outer 返回→entry | 0x2407FF70 | 0x2407FF70 | wrapper 栈 0x2407FFA0 |
| S11 | 退出后 system | 0x2407FFB8 | 0x2407FFC8 | system（static 0x24000D58） |

校验：`local_ok=3`、`mismatch=0`、`CFSR=0`；S1/S11 `stack_base` 一致；无 `malloc/free` 调用。
完整数据与 FP 链 GDB 验证见
[examples/bench/h750_shared_noheap/RESULT.md](../examples/bench/h750_shared_noheap/RESULT.md)。

> **交互式动画**：`docs/visualizer/index.html` 在无堆共享栈的基础上加入多任务创建、A/B 交替、
> 条件等待与同步调用/返回；S7 展示 SP/FP 分离，S8/S9 展示 A 调用 `sync_helper` 的 40 B 帧
> 在 B 帧下方生长并返回，S11/S13 展示回收。数据来自
> [examples/bench/h750_pingpong_noheap](../examples/bench/h750_pingpong_noheap/RESULT.md)（S0–S13）。

## 3. 任务模型时间轴（创建 / 调度 / 等待）

![任务模型时间轴](images/task-timeline.svg)

> 任务时间轴按“聚合帧块”（含 caller entry）显示，用于看创建/调度/等待；红框 FP 与逐帧 caller 箭头见上面的内存模型图。

- 每个时间点列出：运行者、活跃调用链、heap 用量、栈帧（位置与地址）；
- **S4 创建**：outer 进入 READY；Async 此时只多了 TCB，Fast 多了临时 TCB；
- **S5 调度**：control 让出，outer 运行；Async 把此前的栈帧放到 heap，Fast 在入口 wrapper
  把 TCB 放到栈上并释放临时 TCB；
- **S7 嵌套**：inner 是直接协程调用（不是新任务），Async 增独立 heap 帧，Fast 帧在栈上向下增长；
- **S8 普通调用**：helper 帧只在执行期间位于共享栈底部（40 B），返回即回弹；
- **S10 等待**：inner 即将 `Async_Yield`；Async 的 outer/inner 帧保持 heap；Fast 的
  outer/inner 帧保持栈；`S10` 是挂起前快照；
- **S11 恢复**：回到 inner 的挂起点继续；
- **S12 退出**：outer 退出后 control 恢复；Async 帧 free、Fast 栈帧/TCB 回收；
- 两种模式最终 `SP=stack_base`、heap current=120 B、`mismatch=0`。

## 4. 完全无堆（`ASYNC_ENABLE_HEAP=0`）

![完全无堆内存模型](images/heap-less-memory.svg)

- `Async_Start` 使用内部静态入口 bootstrap，入口 wrapper 把 TCB 迁到入口栈帧；
- `Async_TaskCreateFastStatic(&boot, fn)`：静态 bootstrap 只用到任务开始执行，之后 TCB 在
  入口 wrapper 栈帧，bootstrap 可复用；
- `Async_TaskCreateStatic(&tcb, fn)`：静态 TCB 直接驻留；
- 全程无 `malloc/free`；`Async_TaskCreate` / `Async_TaskCreateFast` 返回错误；`Async` 帧不可用；
- 入口/任务函数可以是 `AsyncFast`、普通返回函数或裸汇编入口（`naked_task` 已验证）；
  AsyncFast 仍要求 LIFO，无堆测试逐个创建/等待；
- 回归：`tests\qemu\an385_lib\run.ps1 -NoHeap` → `NOHEAP-PASS done=4 yields=15`。

## 5. API 选择

![API 选择](images/api-decision.svg)

| 需求 | 任务函数 | 创建 API | TCB 位置 | 帧位置 | 堆 | 退出顺序 |
| --- | --- | --- | --- | --- | --- | --- |
| 任意挂起/任意退出 | `Async` | `Async_TaskCreate` | heap | 每层 heap | TCB + 帧 | 任意 |
| 短任务、嵌套 LIFO、TCB 进栈 | `AsyncFast` | `Async_TaskCreateFast` | 入口 wrapper 栈 | 共享栈 | 临时 TCB（S4→S5 释放） | LIFO |
| 静态 TCB + AsyncFast | `AsyncFast` | `Async_TaskCreateStatic` | 静态 | 共享栈 | 无 | LIFO |
| 完全无堆 | `AsyncFast`/普通/裸汇编 | `Async_TaskCreateFastStatic` | 入口 wrapper 栈 | 共享栈 | 无 | LIFO |
| 完全无堆静态 TCB | `AsyncFast`/普通 | `Async_TaskCreateStatic` | 静态 | 共享栈/无 | 无 | LIFO |
| AsyncFast 但堆 TCB | `AsyncFast` | `Async_TaskCreate` | heap | 共享栈 | TCB | LIFO |

## 6. 常见错误与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| AsyncFast 嵌套内层退出后任务提前结束/崩溃 | 旧实现所有 `task->stack` 退出都结束任务；v0.2.10 已修复：仅最外层 fast scope（`!scope->prev_fast`）退出任务 | 使用当前版本；内层 fast 直接调用只退出内层，不结束任务 |
| Fast 任务退出后 control 的 SP 不在 `stack_base` | 旧 `TaskExit` 未调用 `PrepareSwitch(next)`；v0.2.10 已修复 | S12 `SP==stack_base` 已由 `h750_memflow` 验证 |
| AsyncFast 同时挂起多个同级任务 | 退出顺序不满足 LIFO | 链式嵌套或逐个创建/等待 |
| 外层提前返回 | 内层仍存活 | 外层可运行/挂起/阻塞，不能返回 |
| Fast heap 峰值随 N 涨 | 一次性创建 N 个 Fast 任务，先分配 N 个临时 TCB | 逐个创建/启动，或接受 `B+N×40` 峰值；无堆用 FastStatic |
| 无堆下 `Async_TaskCreate` 失败 | `ASYNC_ENABLE_HEAP=0` | 用 `Async_TaskCreateFastStatic`/`Async_TaskCreateStatic` |
| 无堆下入口不运行 | 入口用了 `Async`（需要帧 malloc） | 入口用 `AsyncFast` 或普通返回函数 |
| Async heap 比预期大 | 每层 Async 独立帧；大数组/递归被拷贝 | 挂起逻辑集中一层；短小辅助用 AsyncFast；看 `h750_memflow/RESULT.md` |
| FreeRTOS 对比中 Async stack 看起来比 MSP 大 | Async 共享栈含任务+ISR；FreeRTOS worker 栈在 heap | 按 `heap+MSP` 合计比较（见 `RAM_REPORT.md` §4.2） |

更详细数据与测试方法见 [RAM_REPORT.md](RAM_REPORT.md)、[TEST_AUDIT.md](TEST_AUDIT.md)、
[VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[h750_memflow/RESULT.md](../examples/bench/h750_memflow/RESULT.md)。
