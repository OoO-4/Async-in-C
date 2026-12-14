# 图解：实测内存快照、任务时间轴与 API 选择

所有图由 [tools/gen_diagrams.py](../tools/gen_diagrams.py) 生成（纯 SVG，无外部依赖）：

```powershell
python tools\gen_diagrams.py
```

图解数据来自新增的实测固件 [examples/bench/h750_memflow](../examples/bench/h750_memflow/RESULT.md)：
同一份 `control(Async) → outer → inner → normal_helper` 函数体，分别编译为 `Async` / `AsyncFast`，
在 H750 上采集 S0–S12 的 SP/FP、`stack_base`、heap current/peak、当前 TCB 和 phase。
数值均为 H750 64 MHz、RAM 加载、N=1 的实测值；`mismatch=0`、`local_ok=2`、`CFSR=0`。

## 图例

| 颜色/标记 | 区域/对象 |
| --- | --- |
| 橙色 | Heap TCB；S4 虚线=临时 TCB |
| 绿色 | Async 堆帧（outer/inner 等） |
| 蓝色 | AsyncFast 共享栈帧（outer/inner/wrapper TCB） |
| 紫色 | 普通 helper 栈帧；静态 BSS（`async_kernel`、system TCB；无堆时 bootstrap/静态 TCB） |
| 灰色 | main/start 共享栈帧 |
| 左/右列 | 每列左=Heap，右=Shared Stack |

## 1. 实测内存快照（Async vs AsyncFast）

![实测内存快照](images/memory-snapshots.svg)

按参考示例的**双行蛇形快照流程**重绘：上排 S0→S8 为进入/调用，向下到 S9 后下排
S9→S12 为返回/退出；每列左=Heap、右=Shared Stack；橙=TCB、绿=Async 帧、蓝=Fast 栈帧、
紫=普通 helper/静态 system TCB、灰=main/start。S3 与 S2 相同、S6 与 S5 相同（仅调用前），
图中不重复；S10 为 inner 即将挂起前快照。实际 SP/TCB 地址写在每列底部，完整 S0–S12
的 SP/FP/sb/heap 表见 `h750_memflow/RESULT.md`。

固定场景：`control` 为 `Async`；`outer`、`inner` 是同一任务内的嵌套协程调用；`normal_helper`
是普通 C 函数；`inner` 在 helper 返回后 `Async_Yield()` 一次，`control` 等待 `outer` 结束。

### 1.1 调度器入口与新执行流（实测）

| 点 | 含义 | SP | stack_base | heap | 说明 |
| --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | 0x2407FFE8 | 未建立 | 0 B | 尚未创建任务 |
| S1 | system 首次 LoopHook | 0x2407FFC4 | 0x2407FFC8 | 40 B | 仅 control TCB；system TCB 在静态 BSS |
| S2 | control 入口 | 0x2407FFC8 | 0x2407FFC8 | 120 B | control TCB 40 + 帧 72（块 80） |
| S4 | 创建 outer 后 | 0x2407FFC8 | 0x2407FFC8 | 160 B | +outer TCB 40；outer 尚未运行 |
| S5 | outer 入口 | Async 0x2407FFC8 / Fast 0x2407FF30 | Async 0x2407FFC8 / Fast 0x2407FF30 | Async 288 / Fast 120 | Async 帧入 heap；Fast 入口 wrapper TCB 在栈 |

### 1.2 Async（帧/TCB 在 heap）

- control：TCB 40 B（0x24000E30）+ 帧 72 B（块 80，0x24000E58）→ 基线 120 B；
- outer：TCB 40 B（0x24000EA8）+ 帧 120 B（块 128，FP=0x24000ED0）；
- inner：帧 144 B（块 152，FP=0x24000F50），**直接嵌套调用，不新建 TCB**；
- `normal_helper`：普通 C 帧 **40 B**（0x2407FFA0..0x2407FFC8），在共享栈上，不迁移/不分配；
- 峰值 heap 440 B = 120 + 168 + 152；堆块地址范围约 0x24000E28..0x24000FE0；
- 运行期共享栈只被 helper 临时使用 40 B；control/outer/inner 的 SP 都是 `stack_base`；
- S12 退出后 heap 回到 120 B；`stack_base` 前/后一致。

### 1.3 AsyncFast（帧 + TCB 在共享栈）

- control（Async）基线仍 120 B；control TCB 0x24000F00；
- S4 创建 outer 时 heap 临时 TCB 40 B（0x24000F78），heap 160 B；
- S5 outer 入口 wrapper 把 TCB 迁到入口栈帧 `0x2407FFA0`（32 B）并释放临时 TCB→ heap 120 B；
  `SP` 从 `0x2407FFC8` 降到 `0x2407FF30`（152 B = wrapper/TCB 约 40 + outer 帧 112）；
- S7 inner 入口：`SP` 0x2407FF30→0x2407FEA0（inner 帧 144 B）；heap 仍 120 B；TCB 仍 0x2407FFA0；
- S8 helper：`SP` 0x2407FEA0→0x2407FE78（40 B）；返回后回 0x2407FEA0；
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

## 2. 任务模型时间轴（创建 / 调度 / 等待）

![任务模型时间轴](images/task-timeline.svg)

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

## 3. 完全无堆（`ASYNC_ENABLE_HEAP=0`）

![完全无堆内存模型](images/heap-less-memory.svg)

- `Async_Start` 使用内部静态入口 bootstrap，入口 wrapper 把 TCB 迁到入口栈帧；
- `Async_TaskCreateFastStatic(&boot, fn)`：静态 bootstrap 只用到任务开始执行，之后 TCB 在
  入口 wrapper 栈帧，bootstrap 可复用；
- `Async_TaskCreateStatic(&tcb, fn)`：静态 TCB 直接驻留；
- 全程无 `malloc/free`；`Async_TaskCreate` / `Async_TaskCreateFast` 返回错误；`Async` 帧不可用；
- 入口/任务函数可以是 `AsyncFast`、普通返回函数或裸汇编入口（`naked_task` 已验证）；
  AsyncFast 仍要求 LIFO，无堆测试逐个创建/等待；
- 回归：`tests\qemu\an385_lib\run.ps1 -NoHeap` → `NOHEAP-PASS done=4 yields=15`。

## 4. API 选择

![API 选择](images/api-decision.svg)

| 需求 | 任务函数 | 创建 API | TCB 位置 | 帧位置 | 堆 | 退出顺序 |
| --- | --- | --- | --- | --- | --- | --- |
| 任意挂起/任意退出 | `Async` | `Async_TaskCreate` | heap | 每层 heap | TCB + 帧 | 任意 |
| 短任务、嵌套 LIFO、TCB 进栈 | `AsyncFast` | `Async_TaskCreateFast` | 入口 wrapper 栈 | 共享栈 | 临时 TCB（S4→S5 释放） | LIFO |
| 静态 TCB + AsyncFast | `AsyncFast` | `Async_TaskCreateStatic` | 静态 | 共享栈 | 无 | LIFO |
| 完全无堆 | `AsyncFast`/普通/裸汇编 | `Async_TaskCreateFastStatic` | 入口 wrapper 栈 | 共享栈 | 无 | LIFO |
| 完全无堆静态 TCB | `AsyncFast`/普通 | `Async_TaskCreateStatic` | 静态 | 共享栈/无 | 无 | LIFO |
| AsyncFast 但堆 TCB | `AsyncFast` | `Async_TaskCreate` | heap | 共享栈 | TCB | LIFO |

## 5. 常见错误与排查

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
