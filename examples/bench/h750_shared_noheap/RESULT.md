# 无堆共享栈多活跃帧：实测数据与推导

`ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 使用内部静态 `entry_bootstrap`；入口 wrapper
`AsyncFastTaskStartup` 将 TCB 迁到共享栈；同一任务内直接嵌套 `entry → outer → inner → helper`。
全程无 heap、无临时 TCB、无 `malloc/free`（桩调用即失败）。

运行：`.\examples\bench\h750_shared_noheap\run.ps1`。

## 快照（H750，64 MHz，RAM 加载）

| 点 | 含义 | SP | FP | stack_base | 当前 TCB | phase |
| --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | 0x2407FFE8 | 0x2407FFE8 | — | — | 0 |
| S1 | system 首次 LoopHook | 0x2407FFB8 | 0x2407FFB8 | 0x2407FFC8 | 0x24000D58（system static） | 0 |
| S2 | entry 入口 | 0x2407FF70 | 0x2407FF70 | 0x2407FF70 | 0x2407FFA0（wrapper 栈） | 0 |
| S3 | outer 入口 | 0x2407FF00 | 0x2407FF00 | 0x2407FF00 | 0x2407FFA0 | 0 |
| S4 | inner 入口 | 0x2407FE70 | 0x2407FE70 | 0x2407FE70 | 0x2407FFA0 | 0 |
| S5 | helper 内部 | 0x2407FE48 | 0x2407FE48 | 0x2407FE70 | 0x2407FFA0 | 0 |
| S6 | helper 返回（inner） | 0x2407FE70 | 0x2407FE70 | 0x2407FE70 | 0x2407FFA0 | 0 |
| S7 | inner 挂起前 | 0x2407FE70 | 0x2407FE70 | 0x2407FE70 | 0x2407FFA0 | 1 |
| S8 | inner 恢复 | 0x2407FE70 | 0x2407FE70 | 0x2407FE70 | 0x2407FFA0 | 2 |
| S9 | inner 返回→outer | 0x2407FF00 | 0x2407FF00 | 0x2407FF00 | 0x2407FFA0 | 2 |
| S10 | outer 返回→entry | 0x2407FF70 | 0x2407FF70 | 0x2407FF70 | 0x2407FFA0 | 2 |
| S11 | 退出后 system | 0x2407FFB8 | 0x2407FFB8 | 0x2407FFC8 | 0x24000D58（system static） | 2 |

结果：`local_ok=3`、`mismatch=0`、`CFSR=0`；`S1.stack_base == S11.stack_base`；heap = 0。

## 帧（S5 峰值；地址实测）

| 帧 | 地址范围 | 大小 | FP（帧底） | 说明 |
| --- | --- | --- | --- | --- |
| main/start | `0x2407FFC8..0x24080000` | 56 B | — | 启动/main |
| wrapper+TCB | `0x2407FFA0..0x2407FFC8` | 40 B | `0x2407FFA0` | `AsyncFastTaskStartup`：TCB32+保存 r7/lr8；新执行流根 |
| entry | `0x2407FF70..0x2407FFA0` | 48 B | `0x2407FF70` | AsyncFast；caller=wrapper |
| outer | `0x2407FF00..0x2407FF70` | 112 B | `0x2407FF00` | 直接嵌套；caller=entry |
| inner | `0x2407FE70..0x2407FF00` | 144 B | `0x2407FE70` | 直接嵌套；caller=outer |
| helper | `0x2407FE48..0x2407FE70` | 40 B | `0x2407FE48` | 普通 C 函数；caller=inner；在 stack_base 之下 |

- 每个函数序言把 `r7` 设为 `sp=本帧底`；快照处 `SP=FP=当前帧底`；帧连续排列，调用时 SP
  向下增长，返回时逐层回弹。
- **S5 活跃帧**：wrapper、entry、outer、inner 在 `stack_base=0x2407FE70` 之上；helper 40 B
  在其下（`SP=FP=0x2407FE48`，低于 sb 40 B）。
- `stack_base` 随最内层 AsyncFast 作用域移动：S2 entry `0x2407FF70` → S3 outer
  `0x2407FF00` → S4 inner `0x2407FE70`；S5 helper 期间保持 `0x2407FE70`；S9 回 outer
  `0x2407FF00`；S10 回 entry `0x2407FF70`；S11 回 base `0x2407FFC8`。
- S11 wrapper/entry 帧与栈 TCB 回收；system 帧 [0x2407FFB8,0x2407FFC8) 16 B 在 base 之下。
- S0 只有 main 24 B；S1 起 main/start 56 B（含启动代码）。

## 无堆/静态区

- heap = 0 B；`malloc/free` 为失败桩，未调用；无临时 TCB、无 TCB `free`。
- S1 静态 `entry_bootstrap`（`0x24000CD4`）作为入口 TCB；S2 wrapper 迁到栈 TCB
  `0x2407FFA0` 后不再引用 static bootstrap；S11 任务退出后仅系统静态状态保留。
- system TCB：`0x24000D58`（`async_kernel.system`，静态）。

## FP 链 / caller 链验证（GDB，S5）

在 S5 的 `snapshot_record(idx=5)` 断点读取各帧保存的 r7（saved FP）与 lr：

```
helperFP=0x2407FE48  innerFP=0x2407FE70  outerFP=0x2407FF00
entryFP=0x2407FF70   wrapperFP=0x2407FFA0
```

`helper` saved r7 → inner；`inner` saved r7 → outer；`outer` saved r7 → entry；`entry` saved r7
→ wrapper。caller 链（saved lr 目标）：
`helper→inner`（0x2400026B → inner）、`inner→outer`（0x24000331 → outer）、
`outer→entry`（0x24000389 → entry）、`entry→wrapper`（0x2400061B = wrapper+0x43，`fn()` 返回点）、
wrapper 为根（0x2400078D 是调度器上下文，不是 caller 帧）。

## 与有堆 memflow 的对照

| 项 | 有堆 AsyncFast（`h750_memflow -Fast`） | 无堆（本示例） |
| --- | --- | --- |
| 新执行流根 | wrapper（TCB 从临时 heap TCB 迁入） | wrapper（TCB 从静态 bootstrap 迁入） |
| heap | control 120 B；S4 临时 TCB 40 → S5 释放 | 0 B，全程无 heap |
| 调用链 | wrapper→outer→inner→helper（outer 为新任务） | wrapper→entry→outer→inner→helper（同一任务直接嵌套） |
| 活跃帧 | 4 个（wrapper/outer/inner/helper） | 5 个（wrapper/entry/outer/inner/helper） |
| S8/S5 helper | SP=FP=0x2407FE78；stack_base=0x2407FEA0 | SP=FP=0x2407FE48；stack_base=0x2407FE70 |
