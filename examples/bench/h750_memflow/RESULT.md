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

- control：TCB 块 40 B（TCB 对象 32 + 分配头 8，对象在 `0x24000E30`）+ 帧块 80 B
  （control 64 + **AsyncTaskStartup caller 帧 8** + 分配头 8，FP=`0x24000E58`）→ 基线 120 B；
- outer：TCB 块 40 B（`0x24000EA8`）+ 帧块 128 B（outer 112 + **AsyncTaskStartup 8** + 头 8，
  FP=`0x24000ED0`）；
- inner：帧块 152 B（inner 144 + 头 8，FP=`0x24000F50`），**不新建 TCB**；它的 caller 是 outer；
- helper：普通函数帧 40 B（`0x2407FFA0..0x2407FFC8`），不迁移、不分配；它的 caller 是 inner；
- 峰值 heap 440 B = 120 + 168 + 152；S12 回到 120 B。
- 入口瞬间：outer 的 112 B 函数帧 + 8 B caller 帧（共 120 B payload）在栈上被测量/拷贝后
  SP 回 `stack_base`；inner 的 144 B 同理；因此运行期共享栈只被 helper 短暂使用 40 B。
- `AsyncTaskStartup` 是 8 B caller 帧（`push {r7,lr}`）：它随 Async 任务帧一起被拷入 heap，
  所以 control/outer 的 saved lr 指向它；**control 是独立任务，不是 outer 的 caller**。

### AsyncFast（帧 + TCB 在 Stack）

- control 基线仍 120 B（control 是 Async）；
- 创建 outer 时 heap 临时 TCB 块 40 B（S4 heap=160，`0x24000F78`）；outer 入口 wrapper 迁到栈帧后释放，
  S5 heap 回到 120 B（峰值 160）；栈 TCB 在 `0x2407FFA0`（TCB 对象 32 B，位于 wrapper 帧内）；
- **wrapper 帧 40 B** = TCB 32 + 保存 r7/lr 8（`AsyncFastTaskStartup`，`0x2407FFA0..0x2407FFC8`）；
  它是共享栈新执行流的**根**，没有 caller 帧；outer 的 caller 就是它（outer saved lr 指向 wrapper）；
- outer 入口 SP 从 `0x2407FFC8` 降到 `0x2407FF30`（152 B = wrapper 40 + outer 函数帧 112）；
- inner 入口 SP 从 `0x2407FF30` 降到 `0x2407FEA0`（inner 帧 144 B；无新 TCB/堆）；
- helper 再降到 `0x2407FE78`（40 B）；返回回到 `0x2407FEA0`；
- wait 时 outer/inner 帧保持在栈上；恢复后沿原 SP 返回；outer 退出后 control SP 回到
  `stack_base 0x2407FFC8`，帧/TCB 全部回收，heap current=120 B。

## caller / FP 语义

- **活跃帧** = 当前 `FP`（r7）所在函数帧（原静态图中的红框；静态图已移除，数据口径保留）：S0 main、S1 system、S2–S4 control、
  S5–S6 outer、S7/S9/S10/S11 inner、S8 helper、S12 control。
- **caller 箭头**（图中紫色虚线）= 本帧保存的返回地址（lr）指向的调用者帧：

| 帧 | caller（lr 指向） | 说明 |
| --- | --- | --- |
| Async control | `AsyncTaskStartup`（8 B） | 随 control 帧一起拷入 heap；与 control 64 合成 72 payload |
| Async outer | `AsyncTaskStartup`（8 B） | 随 outer 帧一起拷入 heap；**不是 control**（control 是独立任务） |
| Async inner | outer | inner 直接嵌套调用，帧在 heap；outer 再指向 entry8 |
| Async helper | inner | 普通函数帧在共享栈，caller 是 heap 中的 inner |
| Fast outer | `AsyncFastTaskStartup`（wrapper 40 B） | wrapper 含 TCB32+saved8；新执行流根，无 caller |
| Fast inner | outer | 同一任务内的嵌套 fast 直接调用 |
| Fast helper | inner | 普通函数帧在共享栈 |
| Fast control | `AsyncTaskStartup`（8 B） | control 仍是 Async 任务，caller 帧在 heap |
| main / system | 启动/调度器根 | 图中不画 caller 帧 |

验证方式：在独立 LR 采样构建中用 GDB 读取帧内保存的 LR：control/outer 的 FP+60/+108 → `AsyncTaskStartup`；
inner 的 FP+140 → `outer`；helper 在 S8 时的当前 LR → `inner`；Fast outer 的 saved lr 由
`AsyncFastTaskStartup` 的 `blx r3` 调用点/反汇编确认指向 wrapper。采样构建因多存 LR 字段地址会整体偏移，
函数/symbol 关系不变，本文件快照表仍是未插桩构建的地址。

## 发现并修复的回归

1. **嵌套 fast 层退出不应结束整个任务**：`____Async_CoroutineExitFast` 原来对所有
   `task->stack` 都调用 `AsyncScheduler_ExitCurrentFastTask()`；当 `AsyncFast` 外层直接调用
   `AsyncFast` 内层（同一任务）时，内层退出会提前结束任务。现仅在 `!scope->prev_fast`
   （任务入口的最外层 fast scope）结束任务。
2. **TaskExit 到下一任务的 SP 未准备**：`AsyncScheduler_TaskExit` 未调用
   `AsyncScheduler_PrepareSwitch(next)`，Fast 任务退出后 control 会以挂起时的旧 SP 继续
   （示例中 SP 停在 inner SP 而不是回到 `stack_base`）。现先 PrepareSwitch 再切换。

两个修复后本示例两模式均 `mismatch=0`、`CFSR=0`，S12 `SP == stack_base`。
