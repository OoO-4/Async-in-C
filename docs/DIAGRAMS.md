# 图解：内存模型、任务流程与 API 选择

本目录的图全部由 [tools/gen_diagrams.py](../tools/gen_diagrams.py) 生成（纯 SVG，无外部依赖）：

```powershell
python tools\gen_diagrams.py
```

图片位于 `docs/images/`，可直接在 GitHub / VS Code / 浏览器中查看。数据来自
`docs/RAM_REPORT.md`、`examples/bench/h750_chain/README.md` 与 `docs/VERIFY_v0.2.10.md`
（N=4、size64、depth1，H750 64 MHz，Cache 关；同功能链式 A/B）。

## 图例

| 颜色 | 含义 |
| --- | --- |
| 橙色 | AXI SRAM Heap / TCB / 临时 bootstrap |
| 绿色 | Async 帧（heap）或共享栈上的任务帧 |
| 蓝色 | 共享栈（MSP）、AsyncFast 入口 wrapper TCB / 帧 |
| 紫色 | 静态 BSS（无堆路径的 bootstrap / 静态 TCB） |
| 粉色 | FreeRTOS 私有栈 / TCB（heap_4） |

## 1. 内存模型（Async vs AsyncFast vs FreeRTOS）

![内存模型](images/memory-layout.svg)

要点：

- **Async**：`Async_TaskCreate` 在 heap 分配 TCB；每层 `Async` 函数入口把实际栈帧 malloc
  到 heap 并拷贝；共享栈只保留运行中调用/ISR，栈水位 176 B（N=4）不随 N 增长；
  heap 峰值 984 B（N=4，size64；TCB 40 + 帧 160 + 8 B 头 ×4 + 基线 152）。
- **AsyncFast**：`Async_TaskCreateFast` 创建时有一个 40 B 临时堆 TCB（任务开始执行时释放）；
  入口 wrapper `AsyncFastTaskStartup` 的栈帧定义 TCB（32 B，每任务一次）；`AsyncFast` 宏
  只定义每层 scope/帧，帧留在共享栈。链式逐个创建时 heap 峰值 192 B（B+40），
  stack 872 B；N 个 Fast 任务一次性创建再运行，heap 峰值仍含 N 个临时 TCB。
- **FreeRTOS**：worker 的 TCB + 私有栈都在 heap（N=4 约 5400 B）；主栈 MSP 独立，
  ISR 稳态水位 88 B。不能把 MSP 88 B 与 Async 共享栈 176 B 直接当作同类 stack 比较；
  合计口径为 `heap + MSP = 5488 B`。
- 无堆内存模型见下一节。

## 2. 完全无堆内存模型（`ASYNC_ENABLE_HEAP=0`）

![无堆内存模型](images/heap-less-memory.svg)

- `Async_Start` 使用内部静态入口 bootstrap，入口 wrapper 把 TCB 迁到入口栈帧；
- `Async_TaskCreateFastStatic(&boot, fn)`：静态 bootstrap 只用到任务开始执行，之后 TCB 在
  入口 wrapper 栈帧，bootstrap 可复用；
- `Async_TaskCreateStatic(&tcb, fn)`：静态 TCB 直接驻留；
- `malloc/free` 不参与；`Async_TaskCreate` / `Async_TaskCreateFast` 返回错误；
- 入口/任务函数可以是 `AsyncFast`、普通返回函数或裸汇编入口（`naked_task` 已验证）；
  但 AsyncFast 仍要求 LIFO，无堆测试逐个创建/等待 worker；
- 回归：`tests\qemu\an385_lib\run.ps1 -NoHeap` → `NOHEAP-PASS done=4 yields=15`。

## 3. 任务生命周期（创建 → 运行 → 退出 → 回收）

![任务生命周期](images/task-lifecycle.svg)

- **Async**：入口 malloc 帧并拷贝、SP 回 `stack_base`；挂起时帧在 heap；退出时拷回并 free；
  TCB 在 `TaskExit` 中 free；任意挂起/退出顺序。
- **AsyncFast**：入口 wrapper 把 bootstrap TCB 迁到栈帧；宏只记录 scope；帧留在共享栈；
  `ExitFast` 必须满足 `fast_top == scope`（LIFO），恢复 `stack_base`，再切走；
  栈 TCB 随入口 wrapper 帧回收。外层可在内层存活时运行/挂起，但不能提前返回。
- 无堆路径通过 `FastStatic`/静态 TCB 进入同一条 AsyncFast 生命周期，只是没有堆 TCB。

## 4. 任务流程：同功能链式 A/B 与交替退出

![任务流程](images/task-flow.svg)

### A. 同功能链式 A/B（唯一差别是帧/TCB 位置）

- `task(i)` 创建 `task(i+1)` 后等待；N 个任务全部同时挂起；再按 LIFO 退出。
- Async：帧/TCB 在 heap；共享栈只留入口临时帧；stack 176 B。
- AsyncFast：帧/TCB 在共享栈；heap 只剩瞬时 TCB；stack 872 B（N=4）。
- 所有配置 `current == baseline`、`stack_base` 前/后一致、`mismatch=0`。

### B. 2N 同时挂起 + 交替退出（`-Alternate`）

- 先建 Fast 嵌套链 F0..F3，再在边界下建 Async A0..A3；全部同时挂起；
- F0 在内层存活时先运行、重新挂起（不退出）；
- 退出顺序：A0、F3、A1、F2、A2、F1、A3、F0；
- N=4：peak 992 B、stack 904 B、mismatch 0；N=1/2/4/8 stack = 352/536/904/1640。

## 5. API 选择

![API 选择](images/api-decision.svg)

| 需求 | 任务函数 | 创建 API | TCB 位置 | 帧位置 | 堆 | 退出顺序 |
| --- | --- | --- | --- | --- | --- | --- |
| 任意挂起/任意退出 | `Async` | `Async_TaskCreate` | heap | 每层 heap | TCB + 帧 | 任意 |
| 短任务、嵌套 LIFO，TCB 也进栈 | `AsyncFast` | `Async_TaskCreateFast` | 入口 wrapper 栈 | 共享栈 | 仅瞬时 TCB | LIFO |
| 静态 TCB + AsyncFast | `AsyncFast` | `Async_TaskCreateStatic` | 静态 | 共享栈 | 无 | LIFO |
| 完全无堆 | `AsyncFast`/普通/裸汇编 | `Async_TaskCreateFastStatic` | 入口 wrapper 栈 | 共享栈 | 无 | LIFO |
| 完全无堆静态 TCB | `AsyncFast`/普通 | `Async_TaskCreateStatic` | 静态 | 共享栈/无 | 无 | LIFO |
| AsyncFast 但堆 TCB | `AsyncFast` | `Async_TaskCreate` | heap | 共享栈 | TCB | LIFO |

## 6. 常见错误与排查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| AsyncFast 退出时 panic / HardFault | 内层未退出就返回外层；或同时挂起多个同级 fast 任务 | 必须后进先出；外层可运行/挂起但不能返回；多个任务用链式嵌套或逐个创建/等待 |
| heap 里看不到 Fast TCB，但创建时 heap 峰值随 N 涨 | `Async_TaskCreateFast` 创建阶段先分配临时 TCB；一次性创建 N 个再运行 | 逐个创建/启动，或接受 `B+N×40` 峰值；无堆用 `FastStatic` |
| 无堆下 `Async_TaskCreate` 失败 | `ASYNC_ENABLE_HEAP=0` 关闭堆创建 | 用 `Async_TaskCreateFastStatic` / `Async_TaskCreateStatic` |
| 无堆下入口不运行 | 入口用了 `Async`（需要帧 malloc） | 入口用 `AsyncFast` 或普通返回函数 |
| Async 任务 heap 比预期大 | 局部数组/递归在 `Async` 入口被拷贝；每层 Async 独立帧 | 把真正挂起逻辑集中一层，短小辅助用 AsyncFast；看 `docs/RAM_REPORT.md` |
| FreeRTOS 对比中 Async stack 看起来比 MSP 大 | Async 共享栈是任务运行栈（含 ISR）；FreeRTOS worker 栈在 heap | 按 `heap+MSP` 合计口径比较（见 `docs/RAM_REPORT.md` §4.2） |

更详细数据与测试方法见 [RAM_REPORT.md](RAM_REPORT.md)、[TEST_AUDIT.md](TEST_AUDIT.md)、
[VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)。
