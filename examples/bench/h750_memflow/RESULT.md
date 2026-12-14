# H750 实测内存快照（Async vs AsyncFast）

同一份函数体分别编译为 `Async` / `AsyncFast`：

```
control(Async) → outer → inner → normal_helper
```

- `outer` / `inner` 各带 `volatile uint8_t body[64]` 和一个 guard；
- `normal_helper` 是普通 C 函数（`buf[32]`），不迁移、不分配；
- `inner` 在 helper 返回后 `Async_Yield()` 一次，控制任务等待 `outer` 结束；
- `Async` 模式用 `Async_TaskCreate(outer)`；`AsyncFast` 模式用 `Async_TaskCreateFast(outer)`；
- 控制任务始终是 `Async`，两种模式共享同一控制基线。

构建/运行：

```powershell
.\examples\bench\h750_memflow\run.ps1          # Async
.\examples\bench\h750_memflow\run.ps1 -Fast    # AsyncFast
```

数据（STM32H750，64 MHz，RAM 加载；`sp/fp/sb` 为十六进制，`heap` 为字节）：

## 快照（Async）

| 点 | 含义 | sp | fp | stack_base | heap cur/peak | 当前 TCB | phase |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | 2407FFE8 | 2407FFE8 | 0 | 0/0 | 0 | 0 |
| S1 | system 首次 LoopHook | 2407FFC4 | 2407FFC4 | 2407FFC8 | 40/40 | 24010E78 | 0 |
| S2 | control 入口 | 2407FFC8 | 24000E58 | 2407FFC8 | 120/120 | 24000E30 | 0 |
| S3 | 创建 outer 前 | 2407FFC8 | 24000E58 | 2407FFC8 | 120/120 | 24000E30 | 0 |
| S4 | 创建 outer 后 | 2407FFC8 | 24000E58 | 2407FFC8 | 160/160 | 24000E30 | 0 |
| S5 | outer 入口 | 2407FFC8 | 24000ED0 | 2407FFC8 | 288/288 | 24000EA8 | 0 |
| S6 | 调用 inner 前 | 2407FFC8 | 24000ED0 | 2407FFC8 | 288/288 | 24000EA8 | 0 |
| S7 | inner 入口 | 2407FFC8 | 24000F50 | 2407FFC8 | 440/440 | 24000EA8 | 0 |
| S8 | 普通 helper 内部 | 2407FFA0 | 2407FFA0 | 2407FFC8 | 440/440 | 24000EA8 | 0 |
| S9 | helper 返回后 | 2407FFC8 | 24000F50 | 2407FFC8 | 440/440 | 24000EA8 | 0 |
| S10 | inner 挂起前（wait） | 2407FFC8 | 24000F50 | 2407FFC8 | 440/440 | 24000EA8 | 1 |
| S11 | inner 恢复后 | 2407FFC8 | 24000F50 | 2407FFC8 | 440/440 | 24000EA8 | 2 |
| S12 | outer 退出后（control） | 2407FFC8 | 24000E58 | 2407FFC8 | 120/440 | 24000E30 | 2 |

## 快照（AsyncFast）

| 点 | 含义 | sp | fp | stack_base | heap cur/peak | 当前 TCB | phase |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | 2407FFE8 | 2407FFE8 | 0 | 0/0 | 0 | 0 |
| S1 | system 首次 LoopHook | 2407FFC4 | 2407FFC4 | 2407FFC8 | 40/40 | 24010F48 | 0 |
| S2 | control 入口 | 2407FFC8 | 24000F28 | 2407FFC8 | 120/120 | 24000F00 | 0 |
| S3 | 创建 outer 前 | 2407FFC8 | 24000F28 | 2407FFC8 | 120/120 | 24000F00 | 0 |
| S4 | 创建 outer 后 | 2407FFC8 | 24000F28 | 2407FFC8 | 160/160 | 24000F00 | 0 |
| S5 | outer 入口 | 2407FF30 | 2407FF30 | 2407FF30 | 120/160 | 2407FFA0 | 0 |
| S6 | 调用 inner 前 | 2407FF30 | 2407FF30 | 2407FF30 | 120/160 | 2407FFA0 | 0 |
| S7 | inner 入口 | 2407FEA0 | 2407FEA0 | 2407FEA0 | 120/160 | 2407FFA0 | 0 |
| S8 | 普通 helper 内部 | 2407FE78 | 2407FE78 | 2407FEA0 | 120/160 | 2407FFA0 | 0 |
| S9 | helper 返回后 | 2407FEA0 | 2407FEA0 | 2407FEA0 | 120/160 | 2407FFA0 | 0 |
| S10 | inner 挂起前（wait） | 2407FEA0 | 2407FEA0 | 2407FEA0 | 120/160 | 2407FFA0 | 1 |
| S11 | inner 恢复后 | 2407FEA0 | 2407FEA0 | 2407FEA0 | 120/160 | 2407FFA0 | 2 |
| S12 | outer 退出后（control） | 2407FFC8 | 24000F28 | 2407FFC8 | 120/160 | 24000F00 | 2 |

`mismatch=0`、`local_ok=2`、`CFSR=0`；两种模式 `stack_base` 前/后均为 `0x2407FFC8`，
结束后 heap current 均回到 control 基线 120 B。

## 推导（由快照差值）

### Async（帧/TCB 在 Heap）

- control：TCB 40 B（`0x24000E30`）+ 帧块 80 B（payload 72 + 8 B 头，`0x24000E58`）→ 基线 120 B；
- outer：TCB 40 B（`0x24000EA8`）+ 帧块 128 B（payload 120 + 头，`0x24000ED0`）；
- inner：帧块 152 B（payload 144 + 头，`0x24000F50`），**不新建 TCB**；
- helper：普通函数帧 40 B（`0x2407FFA0..0x2407FFC8`），不迁移、不分配；
- 峰值 heap 440 B = 120 + 168 + 152；S12 回到 120 B。
- 入口瞬间：outer 的 120 B 帧在栈上被测量/拷贝后 SP 回 `stack_base`；inner 的 144 B 同理；
  因此运行期共享栈只被 helper 短暂使用 40 B。

### AsyncFast（帧 + TCB 在 Stack）

- control 基线仍 120 B（control 是 Async）；
- 创建 outer 时 heap 临时 TCB 40 B（S4 heap=160，`0x24000F78`）；outer 入口 wrapper 迁到栈帧后释放，
  S5 heap 回到 120 B（峰值 160）；栈 TCB 在 `0x2407FFA0`（32 B，wrapper 帧内）；
- outer 入口 SP 从 `0x2407FFC8` 降到 `0x2407FF30`（152 B = wrapper/TCB 40 + outer 帧 112）；
- inner 入口 SP 从 `0x2407FF30` 降到 `0x2407FEA0`（inner 帧 144 B；无新 TCB/堆）；
- helper 再降到 `0x2407FE78`（40 B）；返回回到 `0x2407FEA0`；
- wait 时 outer/inner 帧保持在栈上；恢复后沿原 SP 返回；outer 退出后 control SP 回到
  `stack_base 0x2407FFC8`，帧/TCB 全部回收，heap current=120 B。

## 发现并修复的回归

1. **嵌套 fast 层退出不应结束整个任务**：`____Async_CoroutineExitFast` 原来对所有
   `task->stack` 都调用 `AsyncScheduler_ExitCurrentFastTask()`；当 `AsyncFast` 外层直接调用
   `AsyncFast` 内层（同一任务）时，内层退出会提前结束任务。现仅在 `!scope->prev_fast`
   （任务入口的最外层 fast scope）结束任务。
2. **TaskExit 到下一任务的 SP 未准备**：`AsyncScheduler_TaskExit` 未调用
   `AsyncScheduler_PrepareSwitch(next)`，Fast 任务退出后 control 会以挂起时的旧 SP 继续
   （示例中 SP 停在 inner SP 而不是回到 `stack_base`）。现先 PrepareSwitch 再切换。

两个修复后本示例两模式均 `mismatch=0`、`CFSR=0`，S12 `SP == stack_base`。
