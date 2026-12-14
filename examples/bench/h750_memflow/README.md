# H750 实测内存快照（Async vs AsyncFast）

目的：用**同一份函数体**分别编译为 `Async` / `AsyncFast`，在真实 H750 上逐步采集
SP/FP、`stack_base`、heap current/peak、当前 TCB，验证：

- 调度器入口（main → system LoopHook → control）；
- 新执行流（创建 outer、调度运行、入口迁移）；
- 协程函数嵌套直接调用（outer → inner，不是新任务）；
- 协程函数调用普通 C 函数（helper，帧在共享栈、不迁移/不分配）；
- Async 与 AsyncFast 的帧/TCB 位置差异与等待/退出恢复。

## 运行

```powershell
.\examples\bench\h750_memflow\run.ps1          # Async
.\examples\bench\h750_memflow\run.ps1 -Fast    # AsyncFast
```

固件：`control(Async) → outer → inner → normal_helper`；`outer`/`inner` 各带 `body[64]`
和 guard；`inner` 调用普通 `normal_helper`（`buf[32]`）后 `Async_Yield()` 一次；
`control` 等待 `outer` 结束。两种模式共享同一 control 基线。

## 实测摘要（N=1，size64，H750 64 MHz；完整 S0–S12 见 RESULT.md）

| 点 | Async SP / heap | AsyncFast SP / heap |
| --- | --- | --- |
| S1 system 首次 LoopHook | 0x2407FFC4 / 40 B（control TCB） | 同左 |
| S2 control 入口 | 0x2407FFC8 / 120 B | 同左 |
| S4 创建 outer 后 | 0x2407FFC8 / 160 B（+TCB40） | 0x2407FFC8 / 160 B（+临时 TCB40） |
| S5 outer 入口 | 0x2407FFC8 / 288 B | 0x2407FF30 / 120 B；TCB=0x2407FFA0 |
| S7 inner 入口 | 0x2407FFC8 / 440 B | 0x2407FEA0 / 120 B |
| S8 helper 内部 | 0x2407FFA0 / 440 B | 0x2407FE78 / 120 B |
| S10 inner 挂起前 | 0x2407FFC8 / 440 B | 0x2407FEA0 / 120 B |
| S12 outer 退出后 | 0x2407FFC8 / 120 B | 0x2407FFC8 / 120 B |

- Async：outer TCB 40 + 帧 120（块 128）；inner 帧 144（块 152），无新 TCB；helper 栈 40 B；
- AsyncFast：outer 入口 wrapper 栈 TCB 32 B（0x2407FFA0）+ outer 栈帧 112 B；inner 栈帧 144 B；
  helper 栈帧 40 B；heap 仅 control 120 B（S4 临时 TCB 前 peak 160）；
- 两模式 `mismatch=0`、`local_ok=2`、`CFSR=0`，`stack_base` 前/后 0x2407FFC8。

## 发现并修复

1. **嵌套 fast 层退出提前结束任务**：`____Async_CoroutineExitFast` 对所有 `task->stack`
   调用 `AsyncScheduler_ExitCurrentFastTask`；改为仅最外层 fast scope（`!scope->prev_fast`）
   退出任务，内层直接调用返回外层。
2. **TaskExit 未准备下一任务 SP**：`AsyncScheduler_TaskExit` 缺 `PrepareSwitch(next)`；
   Fast 任务退出后 control 会以旧 SP 继续；已补，S12 `SP==stack_base`。

这两个修复由本示例发现；`h750_chain`/`h750_ram -Alternate` 数据保持
Async heap 984/stack 176、AsyncFast heap 192/stack 872、交替 peak 992/stack 904、mismatch=0。

数据与推导见 [RESULT.md](RESULT.md)；图解见 [docs/DIAGRAMS.md](../../../docs/DIAGRAMS.md)。
