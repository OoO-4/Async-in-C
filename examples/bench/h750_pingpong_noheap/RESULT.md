# 纯栈多任务（无堆）：创建 / 交替 / 条件等待 / 同步调用与返回 — 实测

`ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 用内部静态 `entry_bootstrap`；`entry` 通过
`Async_TaskCreateFastStatic` 创建 A，A 再创建 B；A/B 通过 `Async_Wait` + `Async_Notify` 两轮
ping-pong 交替执行；**S7 后 A 在 B 挂起时同步调用普通 C 函数 `sync_helper` 并返回**。
所有任务帧、普通 C 调用帧、wrapper TCB 都在共享栈上；heap 全程为 0。

运行：`.\examples\bench\h750_pingpong_noheap\run.ps1`。

## 任务、等待与同步调用

```
entry (AsyncFast, entry_bootstrap)
  ├─ A (FastStatic g_boot_a)   wait: g_b_done || g_turn == 0
  │    ├─ (S8) sync_helper()   普通 C 同步调用；caller=A；无 TCB/无迁移/无堆
  │    └─ B (FastStatic g_boot_b)   wait: g_turn == 1
  └─ wait: g_a_done != 0
```

- A 创建 B 后置 `g_turn=1` + Notify，等待 `g_turn==0 || g_b_done`；
- B 首次运行：初始条件 `g_turn==1` 成立，不阻塞；第 1 轮后置 `g_turn=0` + Notify，等待 `g_turn==1`；
- A 被唤醒（S7）：置 `SP=stack_base=0x2407FE20`、`FP=0x2407FEC0`；**S8 同步调用 `sync_helper`**，
  helper 帧在 B 帧下方；S9 返回后 SP/FP 回 A；再置 `g_turn=1` + Notify，等待 `g_b_done`；
- B 被唤醒（S10）：置 `g_b_done=1, g_turn=0` + Notify，返回退出；
- A 被唤醒（S11）：置 `g_a_done=1` + Notify，返回退出；
- entry 被唤醒（S12）：完成并返回；wrapper 退出，任务结束（S13）。

最终：`local_ok=3`、`mismatch=0`、`CFSR=0`，`g_turn=0`、`g_b_done=1`、`g_a_done=1`，
A rounds=1、B rounds=2。

## 快照（H750，64 MHz，RAM 加载；14 步 S0–S13）

| 点 | 含义 | 运行 | SP | FP | stack_base | 当前 TCB | turn/b/a |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | main | 0x2407FFE8 | 0x2407FFE8 | — | — | 0/0/0 |
| S1 | system LoopHook；entry READY | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001490 | 0/0/0 |
| S2 | entry 入口 | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/0/0 |
| S3 | entry 创建 A 后 | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/0/0 |
| S4 | A 入口 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 0/0/0 |
| S5 | A 创建 B 后 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 1/0/0 |
| S6 | B 入口 | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 | 1/0/0 |
| S7 | A 恢复（B 挂起） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FE20 | wrapper_A 0x2407FF28 | 0/0/0 |
| **S8** | **A 同步调用 sync_helper** | A | **0x2407FDF8** | **0x2407FDF8** | **0x2407FE20** | wrapper_A 0x2407FF28 | 0/0/0 |
| **S9** | **sync_helper 返回** | A | **0x2407FE20** | **0x2407FEC0** | **0x2407FE20** | wrapper_A 0x2407FF28 | 0/0/0 |
| S10 | B 恢复（A 挂起） | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 | 1/0/0 |
| S11 | A（B 已退出） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 0/1/0 |
| S12 | entry（A 已退出） | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/1/1 |
| S13 | 退出后 system | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001490 | 0/1/1 |

- 帧地址范围：0x2407FDF8–0x24080000（520 B）。
- entry/A/B 在各自栈顶运行时 `FP=SP+8`；`system/main` 的 `FP=SP`；S7/S9/S11 是 A 的 SP/FP 分离点；
  S8 的 `sync_helper` 帧 `FP=SP`。
- **S8 是新增的同步调用点**；旧版 S8–S11 对应现在的 S10–S13。

## 栈帧（真实地址）

| 帧 | 地址范围 | 大小 | FP | SP | caller / 说明 |
| --- | --- | --- | --- | --- | --- |
| main | 0x2407FFE8..0x24080000 | 24 | 0x2407FFE8 | 0x2407FFE8 | 仅 S0 |
| main/start | 0x2407FFC8..0x24080000 | 56 | — | — | 启动/main |
| system | 0x2407FFB0..0x2407FFC8 | 24 | 0x2407FFB0 | 0x2407FFB0 | 仅 S1/S13 |
| wrapper_entry + TCB | 0x2407FFA0..0x2407FFC8 | 40 | 0x2407FFA0 | — | entry 的 caller/根；TCB32+保存8 |
| entry | 0x2407FF50..0x2407FFA0 | 80 | 0x2407FF58 | 0x2407FF50 | caller=wrapper_entry |
| wrapper_A + TCB | 0x2407FF28..0x2407FF50 | 40 | 0x2407FF28 | — | A 的 caller/根；TCB32+保存8 |
| A | 0x2407FEB8..0x2407FF28 | 112 | 0x2407FEC0 | 0x2407FEB8 | caller=wrapper_A |
| wrapper_B + TCB | 0x2407FE90..0x2407FEB8 | 40 | 0x2407FE90 | — | B 的 caller/根；TCB32+保存8 |
| B | 0x2407FE20..0x2407FE90 | 112 | 0x2407FE28 | 0x2407FE20 | caller=wrapper_B |
| **sync_helper** | **0x2407FDF8..0x2407FE20** | **40** | **0x2407FDF8** | **0x2407FDF8** | **普通 C 同步调用；caller=A；无 TCB** |

- 帧连续排列；帧范围低端是首次进入时的 SP；entry/A/B 在各自栈顶运行时 FP=SP+8；
  wrapper 帧的 TCB 在帧底；helper 的 FP=SP=帧底。
- **caller 链不跨任务**：entry→wrapper_entry、A→wrapper_A、B→wrapper_B；wrapper 为各自根；
  helper→A（A 是 helper 的 caller，普通 C 调用，**A 仍然是 FastStatic 任务的栈帧，不是 wrapper**）。
  entry 创建 A，但 entry 不是 A 的 caller；A 创建 B，但 A 不是 B 的 caller。
- FP 链（GDB 读 saved r7 验证）：A `[A+80]=0x2407FF28`（wrapper_A）；B `[B+80]=0x2407FE90`（wrapper_B）；
  entry `[entry+48]=0x2407FFA0`（wrapper_entry）；wrapper saved r7 = 0（根）。
- **helper 调用/返回（GDB 验证）**：S8 时 `[0x2407FE18]=0x2407FEC0`（helper saved r7 = A FP）、
  `[0x2407FE1C]=0x24000509`（helper saved lr，thumb；返回 `task_a` 中 `bl sync_helper` 之后的 0x24000508）。
  helper 序言 `push {r7,lr}; sub sp,#32; add r7,sp,#0` → 帧 40 B；`r7=sp=0x2407FDF8`。
  `run.ps1` 在 S8 断点输出 `HELPER saved_r7=2407fec0 saved_lr=24000509`，可直接复现。

## S7：SP 与 FP 分离（共享栈多活跃帧）

- `stack_base = 0x2407FE20`（最内层 Fast = B 作用域底 / B 帧底）；
- `SP = 0x2407FE20`（A 恢复时停在 B 边界）；
- `FP = 0x2407FEC0`（A 帧内）；
- B 帧 `0x2407FE20..0x2407FE90`、wrapper_B `0x2407FE90..0x2407FEB8`、A 帧
  `0x2407FEB8..0x2407FF28`、wrapper_A、entry、wrapper_entry 全部保留；
- A 的局部变量经 FP 访问；A 的调用栈从 SP 向下增长（SP 以下为空闲栈），不会覆盖 B 的挂起帧。

## S8/S9：同步调用与返回（新增）

S8（helper 内部）：

- A 在 `SP=0x2407FE20`（B 帧底 / stack_base）处执行普通 C 调用 `bl sync_helper`；
- helper 序言 `push {r7,lr}`（8 B）+ `sub sp,#32`（32 B）→ 40 B 帧
  `0x2407FDF8..0x2407FE20`，**位于 B 帧（0x2407FE20..0x2407FE90）下方**；
- `SP=FP=0x2407FDF8`；`stack_base` 仍为 0x2407FE20（A 的作用域 / B 边界，普通 C 调用不改变它）；
- B 帧、wrapper_B、A 帧及其上方帧全部保留；helper 的 caller 是 A；
- helper 保存的 r7=0x2407FEC0（A FP），保存的 lr=0x24000509 → 返回 task_a；
- 不迁移 TCB、不分配堆、不改任务状态（A 仍 RUN，B/entry 仍 WAIT）。

S9（helper 返回）：

- `add sp,#32; pop {r7,pc}` 返回：helper 帧释放；`SP=0x2407FE20`、`FP=0x2407FEC0`；
- B 帧仍完整保留；`stack_base=0x2407FE20`；
- A 继续第 1 轮；随后设置 `g_turn=1` + Notify 并等待 → S10 B 恢复。

S11（B 退出后）：B 帧/wrapper_B 已回收；`SP` 仍为 0x2407FE20（旧 B 边界），
`stack_base` 回到 A 的 0x2407FEB8；`FP=0x2407FEC0`；SP 低于 sb 152 B，下方为空闲栈。

## 无堆/静态区

- heap = 0 B；`malloc/free` 为失败桩，从未调用；无临时 TCB、无 `free`。
- 静态 `.bss`（加入 `sync_helper`/`g_sink` 后重新测量）：
  - `system TCB 0x24001490`
  - `entry_bootstrap 0x24001410`
  - `g_boot_a 0x24001258`
  - `g_boot_b 0x24001228`
  - `g_sink 0x24001288`（helper 写回用的静态变量，不是 TCB）
- 任务首次调度时，wrapper 把静态 bootstrap TCB 迁到自己的栈帧（wrapper_entry/A/B），
  旧 bootstrap 不再引用；S11 B 退出回收 wrapper_B/B 帧；S12 A 退出回收 wrapper_A/A 帧；
  S13 entry 退出回收 wrapper_entry/entry 帧；system 回静态 TCB。
- 普通 C 同步调用 `sync_helper` 只使用共享栈帧，不涉及任何 TCB/静态 bootstrap/heap。

## 与 HTML 可视化的关系

`docs/visualizer/` 的纯栈版页面以本文件的 S0–S13 数据为唯一数据源：
S7 SP/FP 分离、**S8 同步调用（helper 帧在 B 帧下方，caller=A）**、**S9 同步返回**、
S11 B 退出后回收、S13 system；见 `docs/visualizer/README.md`。
