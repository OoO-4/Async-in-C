# Async vs AsyncFast 同功能链式 A/B（v0.2.10：帧与 TCB 位置：heap vs stack）

目的：在**完全相同的任务功能**下比较 Async/AsyncFast，验证差异只来自任务函数栈帧存放位置：

- N 个任务链式创建：`task(id)` 创建 `task(id+1)` 后等待；AsyncFast 任务用 `Async_TaskCreateFast` 创建，TCB 在入口 wrapper 栈帧（每任务一次）；
- 每个任务使用相同 `TASK_SIZE` 本地数组、`TASK_DEPTH` 层递归、相同局部 guard；
- 全部 N 个任务**同时挂起**，再按 LIFO 顺序唤醒退出；
- 仅编译宏 `CHAIN_FAST` 决定任务函数用 `Async`（`Async_TaskCreate`）还是 `AsyncFast`（`Async_TaskCreateFast`）；
- 控制任务相同，结果块/时序/退出顺序相同。

## 构建/运行

```powershell
# Async（任务函数帧迁移到 heap）
.\examples\bench\h750_chain\run.ps1 -TaskCount 4 -TaskDepth 1 -TaskSize 64
# AsyncFast（任务函数帧留在共享栈）
.\examples\bench\h750_chain\run.ps1 -TaskCount 4 -TaskDepth 1 -TaskSize 64 -Fast
```

## 实测（64 MHz，Cache 关）

### N=4，size64，depth1（`Async_TaskCreateFast`：TCB 在入口 wrapper 栈帧）

| 项 | Async | AsyncFast | 差 |
| --- | --- | --- | --- |
| heap current（结束后） | 152 B | 152 B | 0 |
| heap peak | 984 B | 192 B | −792 B |
| heap allocations | 10 | 6 | −4 |
| maxalloc | 160 B（任务帧） | 104 B（控制帧） | — |
| 共享栈水位 | 176 B | 872 B | +696 B |
| stack_base 前/后 | 0x2407FFD0 / 同 | 同 | — |
| mismatch | 0 | 0 | — |

- Async 每任务在 heap：TCB 40 + 帧 160 + header 8 = 208 B；B+4×208=984 B；
- AsyncFast 每层帧在共享栈（协程宏中），TCB 在入口 wrapper 栈帧（`AsyncFastTcbStorage` 32 B/任务，每任务一次）；
  heap 只剩创建瞬间的 40 B 临时 TCB（首次进入时迁移到栈帧并释放），
  所以链式创建时 heap peak = B+40 = 192 B；结束后 current=B；
- heap 差 792 B = Async 4×(40+168) − Fast 瞬间 40 B；
  其中 4 个帧 672 B + 4 个 TCB 160 B 在 Async 走 heap，Fast 改为栈；
- AsyncFast 栈多 696 B = 4 个帧+4 个 TCB 的栈增量减去 Async 的入口临时帧。

### N 扫描（size64，depth1）

| N | Async heap peak / stack | AsyncFast heap peak / stack |
| --- | --- | --- |
| 1 | 352 / 176 | 184 / 296 |
| 2 | 568 / 176 | 192 / 488 |
| 4 | 984 / 176 | 192 / 872 |
| 8 | 1816 / 176 | 192 / 1640 |

Async：heap 每任务 +208 B；stack 恒 176 B。
AsyncFast：heap 只保留创建瞬间 1 个 TCB（+40，不随 N 增长）；stack 每任务约 +192 B
（160 B 帧 + 32 B TCB 存储）。若一次性创建 N 个 Fast 任务后才运行，heap 峰值仍会出现
N 个临时 TCB（B+N×40）；本链式测试逐个创建，峰值仅 B+40。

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

- 体型增加：Async heap 随帧线性增加；AsyncFast heap 不变（仅 40 B 临时 TCB），
  帧 + TCB 全部增量落在 stack（每任务 +32 B TCB）；
- 深度增加：两者 heap 不变；Async 栈只增加递归调用，AsyncFast 栈同时包含嵌套任务帧/TCB + 递归；
- 所有配置 `current == baseline`、`stack_base` 恢复、`mismatch=0`。

## 结论

同功能下差异确实只在任务函数栈帧：

- **Async**：每任务帧在 heap；heap 随任务数/体型线性增长，共享栈水位不随 N 增长；
- **AsyncFast**：每任务帧与 TCB 都在共享栈；heap 只保留创建瞬间临时 TCB，栈水位随任务数/体型/深度线性增长；
- 之前 `h750_ram -Fast` 是“Async 持久挂起 vs AsyncFast 顺序执行完”，二者功能不同，
  不能用来证明帧位置差异；本链式 A/B 才是同功能对照。
- 选择建议：任务多且需任意挂起/退出 → Async（堆帧）；任务数量少、短小、严格 LIFO →
  AsyncFast（共享栈），需核算最大嵌套帧深度与 16 KiB/实际栈上限。
