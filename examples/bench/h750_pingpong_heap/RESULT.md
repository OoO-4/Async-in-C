# 堆+栈版实测：Async entry/A（heap）+ FastStatic B（栈），同结构 14 步

`ASYNC_ENABLE_HEAP=1`。与纯栈版 `h750_pingpong_noheap` **同一结构**：
`entry → A → B`、A/B 两轮 ping-pong、条件等待/Notify、S7 后 `sync_helper` 同步调用/返回；
区别只在分配方式：

- **entry、A = Async**：TCB 与任务帧在 **heap**（各含 8 B `AsyncTaskStartup` caller 帧）；
- **B = AsyncFast + FastStatic**：静态 `g_boot_b` → `wrapper_B` 栈 TCB + 共享栈帧；
- **helper**：普通 C，帧在共享栈；
- heap 峰值 **304 B**，最终 **0 B**；共享栈最大使用 **248 B**。

运行：`.\examples\bench\h750_pingpong_heap\run.ps1`。

## 任务、分配与等待

```
entry (Async, heap TCB 0x240017C8 + heap 帧 0x240017F0..0x24001840，FP=0x240017F8；caller 0x24001840..0x24001848)
  ├─ A (Async, heap TCB 0x24001850 + heap 帧 0x24001878..0x240018E8，FP=0x24001880；caller 0x240018E8..0x240018F0)
  │    ├─ (S8) sync_helper()  普通 C；共享栈帧 0x2407FF08..0x2407FF30
  │    └─ B (FastStatic, g_boot_b 0x240015F8 → wrapper_B 0x2407FFA0 + 栈帧 0x2407FF30..0x2407FFA0)
  └─ 等待 g_a_done
```

- 条件/Notify/回合/退出顺序与纯栈版完全相同（见 `h750_pingpong_noheap`）；
- entry/A 的 caller 是各自帧块**高地址端**的 8 B `AsyncTaskStartup` caller 帧（entry 0x24001840..0x24001848 / A 0x240018E8..0x240018F0；heap 根）；
  B 的 caller 是 `wrapper_B`（栈根）；helper caller=A（跨区普通 C）；
- **A→B 是创建关系，不是 caller**；entry/A 的帧不在共享栈上。

## 快照（H750，64 MHz，RAM 加载；S0–S13）

| 点 | 含义 | 运行 | SP | FP | stack_base | heap cur/peak | 当前 TCB |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | main | 0x2407FFE8 | 0x2407FFE8 | — | 0/0 | — |
| S1 | system LoopHook；entry READY | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | 40/40 | system 0x24011810 |
| S2 | entry 入口（Async heap 帧） | entry | 0x2407FFC8 | 0x240017F8 | 0x2407FFC8 | 136/136 | entry 0x240017C8 |
| S3 | entry 创建 A（heap TCB） | entry | 0x2407FFC8 | 0x240017F8 | 0x2407FFC8 | 176/176 | entry 0x240017C8 |
| S4 | A 入口（Async heap 帧） | A | 0x2407FFC8 | 0x24001880 | 0x2407FFC8 | 304/304 | A 0x24001850 |
| S5 | A 创建 B（FastStatic 栈 bootstrap） | A | 0x2407FFC8 | 0x24001880 | 0x2407FFC8 | 304/304 | A 0x24001850 |
| S6 | B 入口（wrapper_B 迁栈 TCB） | B | 0x2407FF30 | 0x2407FF38 | 0x2407FF30 | 304/304 | wrapper_B 0x2407FFA0 |
| S7 | A 恢复（B 挂起；SP 在栈、FP 在 heap） | A | 0x2407FF30 | 0x24001880 | 0x2407FF30 | 304/304 | A 0x24001850 |
| **S8** | **A 同步调用 sync_helper（共享栈）** | A | **0x2407FF08** | **0x2407FF08** | **0x2407FF30** | 304/304 | A 0x24001850 |
| **S9** | **helper 返回（SP 回 stack_base；FP 仍 heap）** | A | **0x2407FF30** | **0x24001880** | **0x2407FF30** | 304/304 | A 0x24001850 |
| S10 | B 恢复（第 2 轮） | B | 0x2407FF30 | 0x2407FF38 | 0x2407FF30 | 304/304 | wrapper_B 0x2407FFA0 |
| S11 | B 退出；A 恢复（SP 回 stack_base） | A | 0x2407FFC8 | 0x24001880 | 0x2407FFC8 | 304/304 | A 0x24001850 |
| S12 | A 退出；entry 恢复（heap 304→136） | entry | 0x2407FFC8 | 0x240017F8 | 0x2407FFC8 | 136/304 | entry 0x240017C8 |
| S13 | entry 退出；system（heap 清空） | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | 0/304 | system 0x24011810 |

结果：`local_ok=3`、`mismatch=0`、`CFSR=0`；`turn=0`、`b_done=1`、`a_done=1`、A rounds=1、B rounds=2；
heap 峰值 304 B、最终 0 B；8 次 alloc/free 事件；无 heap 泄漏。

## 帧、块与地址

### 共享栈帧（0x24080000..0x2407FF08，248 B）

| 帧 | 地址范围 | 大小 | FP | SP | 说明 |
| --- | --- | --- | --- | --- | --- |
| main | 0x2407FFE8..0x24080000 | 24 | 0x2407FFE8 | 0x2407FFE8 | 仅 S0 |
| main/start | 0x2407FFC8..0x24080000 | 56 | — | — | 启动/main |
| system | 0x2407FFB0..0x2407FFC8 | 24 | 0x2407FFB0 | 0x2407FFB0 | S1/S13；静态 TCB 0x24011810 |
| wrapper_B + TCB | 0x2407FFA0..0x2407FFC8 | 40 | 0x2407FFA0 | — | B 的 caller/栈根；TCB32+保存8 |
| B | 0x2407FF30..0x2407FFA0 | 112 | 0x2407FF38 | 0x2407FF30 | caller=wrapper_B；FP=SP+8 |
| sync_helper | 0x2407FF08..0x2407FF30 | 40 | 0x2407FF08 | 0x2407FF08 | 仅 S8；caller=A（heap）；FP=SP |

### Heap 块（arena 0x240017C0..0x240117C0，64 KiB）

| 块 | 地址范围（含 8 B 头） | 大小 | 内容 | 存活 | 释放 |
| --- | --- | --- | --- | --- | --- |
| entry TCB | 0x240017C0..0x240017E8 | 40 | TCB 对象 0x240017C8..0x240017E8（32 B） | S1–S12 | S12 后（→S13） |
| entry 帧块 | 0x240017E8..0x24001848 | 96 | 8 B 头 + entry 帧 0x240017F0..0x24001840（80 B，FP=0x240017F8）+ 8 B AsyncTaskStartup caller 0x24001840..0x24001848 | S2–S12 | S12 后（→S13） |
| A TCB | 0x24001848..0x24001870 | 40 | TCB 对象 0x24001850..0x24001870（32 B） | S3–S11 | S11 后（→S12） |
| A 帧块 | 0x24001870..0x240018F0 | 128 | 8 B 头 + A 帧 0x24001878..0x240018E8（112 B，FP=0x24001880）+ 8 B caller 0x240018E8..0x240018F0 | S4–S11 | S11 后（→S12） |

- 4 个块首尾连续，使用 304 B（0x240017C0..0x240018F0）；heap 峰值 = 304 B。
- heap current：S0 0 → S1 40 → S2 136 → S3 176 → S4–S11 304 → S12 136 → S13 0。
- 8 次分配/释放事件（GDB 从 `g_result.allocs[8]` 读出）：

| # | seq | op | payload | 块大小 | req | 事件 |
| --- | --- | --- | --- | --- | --- | --- |
| H0 | 0 | alloc | 0x240017C8 | 40 | 32 | entry TCB（S1 前） |
| H1 | 1 | alloc | 0x240017F0 | 96 | 88 | entry 帧块（8 头 + 80 帧 + 8 caller；S2 前） |
| H2 | 2 | alloc | 0x24001850 | 40 | 32 | A TCB（S3 前） |
| H3 | 3 | alloc | 0x24001878 | 128 | 120 | A 帧块（8 头 + 112 帧 + 8 caller；S4 前） |
| H4 | 11 | free | 0x24001878 | 128 | 0 | 释放 A 帧块（S11 后/→S12） |
| H5 | 11 | free | 0x24001850 | 40 | 0 | 释放 A TCB（→S12） |
| H6 | 12 | free | 0x240017F0 | 96 | 0 | 释放 entry 帧块（S12 后/→S13） |
| H7 | 12 | free | 0x240017C8 | 40 | 0 | 释放 entry TCB（→S13） |

### 静态区（重新测量）

- `system TCB 0x24011810`（`async_kernel.system`）
- `g_boot_b 0x240015F8`（B 初始静态 bootstrap；S5 READY 使用，S6 迁到 wrapper_B 后 stale）
- `g_sink 0x24001628`（helper 写回用静态变量，非 TCB）
- `g_heap 0x240017C0`（64 KiB 堆区 0x240017C0..0x240117C0）
- 无 `entry_bootstrap` / `g_boot_a`（entry/A 为 Async，使用 heap TCB/frame）。

## S7/S8/S9：跨区 SP/FP 与共享栈 helper

- **S7**：B 挂起（B 栈帧 + wrapper_B 保留在 stack），A 恢复：
  - SP=0x2407FF30（stack）=stack_base=B 帧底；FP=0x24001880（heap）=A 帧；
  - A/entry 的 heap 帧与 TCB 保留（304 B）；B 栈帧 `0x2407FF30..0x2407FFA0` + `wrapper_B 0x2407FFA0..0x2407FFC8` 保留；
  - SP 在 stack、FP 在 heap——跨区分离；A 的普通回调可用共享栈向下增长，不覆盖 B 栈帧。
- **S8**：A 调用普通 C `sync_helper`：
  - entry/A 的帧块布局：`8 头 + 任务帧 + 8 caller`（caller 在块高地址端）；普通 C helper 帧 `0x2407FF08..0x2407FF30`（40 B）位于 B 栈帧下方；
  - SP=FP=0x2407FF08；stack_base 仍为 0x2407FF30；B 栈帧保留；
  - A/entry heap 帧保留；caller=A（heap FP 0x24001880）；
  - GDB：[0x2407FF28]=0x24001880（helper saved r7 = A heap FP）；
    [0x2407FF2C]=0x2400067D（saved lr/thumb → 返回 `task_a` 的 0x2400067C，`bl sync_helper` 位于 0x24000678）。
- **S9**：helper 返回：SP 回 0x2407FF30；FP 仍为 A heap 帧 0x24001880；B 栈帧保留。

## S11/S12/S13：退出与回收（与纯栈版的关键差异）

- **S11**：B 退出：
  - wrapper_B/B 栈帧与栈 TCB 回收；stack 仅剩 mainbase；
  - **SP=stack_base=0x2407FFC8**（调度器把 Async A 的 SP 设为 stack_base；不同于纯栈版 A 的 SP 停在旧 B 边界 0x2407FE20、sb=0x2407FEB8）；
  - FP 仍为 A heap 帧 0x24001880；A/entry heap 帧与 TCB 保留（heap 304 B）。
- **S12**：A 退出：
  - A heap 帧块（128 B）+ TCB（40 B）释放；heap 304→136 B；
  - entry 恢复：SP=stack_base=0x2407FFC8，FP=entry heap 帧 0x240017F8；stack 仅 mainbase。
- **S13**：entry 退出：
  - entry heap 帧块（96 B）+ TCB（40 B）释放；heap 136→0 B（峰值 304 B 保留记录）；
  - system 用静态 TCB 0x24011810；stack 仅 mainbase+system；静态区保留 g_boot_b/g_sink/g_heap。

## 与纯栈版对照

| 项 | 纯栈版（`h750_pingpong_noheap`） | 堆+栈版（`h750_pingpong_heap`） |
| --- | --- | --- |
| entry/A/B | 全部 FastStatic，栈 TCB/帧 | entry/A = Async（heap TCB/帧）；B = FastStatic（栈 TCB/帧） |
| heap | 0 B | 峰值 304 B（entry/A TCB+帧），最终 0 B |
| S7 SP/FP | SP=0x2407FE20（stack=B 边界）；FP=0x2407FEC0（stack=A 帧）；均 stack | SP=0x2407FF30（stack=B 边界）；FP=0x24001880（heap=A 帧）；跨区 |
| S8 helper | 0x2407FDF8..0x2407FE20；A FP stack 0x2407FEC0 | 0x2407FF08..0x2407FF30；A FP heap 0x24001880 |
| S11 | B 退出后 A SP 停在旧 B 边界 0x2407FE20，sb=0x2407FEB8 | B 栈帧回收，SP=stack_base=0x2407FFC8，sb=0x2407FFC8；A heap 帧保留 |
| 回收 | S11 B、S12 A、S13 entry（栈帧/TCB） | B 栈帧（S11）；A heap 帧+TCB（S12）；entry heap 帧+TCB（S13） |
| 数据 | `h750_pingpong_noheap` | 本示例；`scenario-heap.js` 与纯栈版同 14 步结构 |

## 与 HTML 可视化的关系

`docs/visualizer/heap-stack.html` 使用本文件的 S0–S13 数据（`scenario-heap.js`）：
heap 块图 + 共享栈图、跨区 SP/FP、caller（AsyncTaskStartup heap caller / wrapper_B / A→sync_helper）、
alloc/free 事件与静态区。说明见 `docs/visualizer/README.md`。
