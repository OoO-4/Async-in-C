# Async vs AsyncFast 同功能链式 A/B（帧位置：heap vs stack）

目的：在**完全相同的任务功能**下比较 Async/AsyncFast，验证差异只来自任务函数栈帧存放位置：

- N 个任务链式创建：`task(id)` 创建 `task(id+1)` 后等待；
- 每个任务使用相同 `TASK_SIZE` 本地数组、`TASK_DEPTH` 层递归、相同局部 guard；
- 全部 N 个任务**同时挂起**，再按 LIFO 顺序唤醒退出；
- 仅编译宏 `CHAIN_FAST` 决定任务函数用 `Async` 还是 `AsyncFast`；
- 控制任务相同，结果块/时序/退出顺序相同。

## 构建/运行

```powershell
# Async（任务函数帧迁移到 heap）
.\examples\bench\h750_chain\run.ps1 -TaskCount 4 -TaskDepth 1 -TaskSize 64
# AsyncFast（任务函数帧留在共享栈）
.\examples\bench\h750_chain\run.ps1 -TaskCount 4 -TaskDepth 1 -TaskSize 64 -Fast
```

## 实测（64 MHz，Cache 关）

### N=4，size64，depth1

| 项 | Async | AsyncFast | 差 |
| --- | --- | --- | --- |
| heap current（结束后） | 152 B | 152 B | 0 |
| heap peak | 984 B | 312 B | −672 B |
| heap 分配次数 | 10 | 6 | −4 |
| maxalloc | 160 B（帧） | 104 B（控制帧） | — |
| 共享栈水位 | 176 B | 744 B | +568 B |
| stack_base 前/后 | 同 | 同 | — |
| mismatch | 0 | 0 | — |

- heap 差 672 B = 4 × (帧 payload 160 + 8 B header)：正好是 4 个任务函数帧；
- AsyncFast 的 heap 只有 4 个 TCB（40 B/任务）加控制任务；帧在共享栈上；
- Async 共享栈只保留控制/入口临时帧，水位不随 N 增长；AsyncFast 共享栈随 N 个嵌套帧增长。

### N 扫描（size64，depth1）

| N | Async heap peak / stack | AsyncFast heap peak / stack |
| --- | --- | --- |
| 1 | 352 / 176 | 184 / 264 |
| 2 | 568 / 176 | 232 / 424 |
| 4 | 984 / 176 | 312 / 744 |
| 8 | 1816 / 176 | 472 / 1384 |

Async：heap 每任务 +208 B（TCB 40 + 帧 160 + 头 8）；stack 恒为 176 B。
AsyncFast：heap 每任务 +40 B（仅 TCB）；stack 每任务约 +160 B。

### 深度/体型（N=4）

| 配置 | Async heap peak / stack | AsyncFast heap peak / stack |
| --- | --- | --- |
| depth=2 | 984 / 176 | 312 / 768 |
| depth=4 | 984 / 288 | 312 / 928 |
| depth=8 | 984 / 608 | 312 / 1248 |
| size=16 | 792 / 128 | 312 / 552 |
| size=64 | 984 / 176 | 312 / 744 |
| size=256 | 1752 / 368 | 312 / 1512 |
| size=1024 | 4824 / 1136 | 312 / 4584 |

- 体型增加：Async heap 随帧线性增加；AsyncFast heap 不变，全部增量落在 stack；
- 深度增加：两者 heap 不变；Async 栈只增加递归调用，AsyncFast 栈同时包含嵌套任务帧 + 递归；
- 所有配置 `current == baseline`、`stack_base` 恢复、`mismatch=0`。

## 结论

同功能下差异确实只在任务函数栈帧：

- **Async**：每任务帧在 heap；heap 随任务数/体型线性增长，共享栈水位不随 N 增长；
- **AsyncFast**：每任务帧在共享栈；heap 只保留 TCB，栈水位随任务数/体型/深度线性增长；
- 之前 `h750_ram -Fast` 是“Async 持久挂起 vs AsyncFast 顺序执行完”，二者功能不同，
  不能用来证明帧位置差异；本链式 A/B 才是同功能对照。
- 选择建议：任务多且需任意挂起/退出 → Async（堆帧）；任务数量少、短小、严格 LIFO →
  AsyncFast（共享栈），需核算最大嵌套帧深度与 16 KiB/实际栈上限。
