# 纯栈多任务（无堆）：创建 / 交替 / 条件等待实测

`ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 用内部静态 `entry_bootstrap`；`entry` 通过
`Async_TaskCreateFastStatic` 创建 A，A 再创建 B；A/B 通过 `Async_Wait` + `Async_Notify` 两轮 ping-pong
交替执行；所有任务帧 / wrapper TCB 都在共享栈上，heap 全程为 0。

运行：`.\examples\bench\h750_pingpong_noheap\run.ps1`。

## 任务与等待

```
entry (AsyncFast, entry_bootstrap)
  ├─ A (FastStatic g_boot_a)   wait: g_b_done || g_turn == 0
  │    └─ B (FastStatic g_boot_b)   wait: g_turn == 1
  └─ wait: g_a_done != 0
```

- A 创建 B 后置 `g_turn=1` + Notify，等待 `g_turn==0 || g_b_done`；
- B 首次运行：初始条件 `g_turn==1` 成立，不阻塞；第 1 轮后置 `g_turn=0` + Notify，等待 `g_turn==1`；
- A 被唤醒（A 第 1 轮）：置 `g_turn=1` + Notify，等待 `g_b_done`；
- B 被唤醒（B 第 2 轮）：置 `g_b_done=1, g_turn=0` + Notify，返回退出；
- A 被唤醒：置 `g_a_done=1` + Notify，返回退出；
- entry 被唤醒：完成并返回；wrapper 退出，任务结束。

最终：`local_ok=3`、`mismatch=0`、`CFSR=0`，`g_turn=0`、`g_b_done=1`、`g_a_done=1`，
A rounds=1、B rounds=2。

## 快照（H750，64 MHz，RAM 加载）

| 点 | 含义 | 运行 | SP | FP | stack_base | 当前 TCB | turn/b/a |
| --- | --- | --- | --- | --- | --- | --- | --- |
| S0 | main 启动前 | main | 0x2407FFE8 | 0x2407FFE8 | — | — | 0/0/0 |
| S1 | system LoopHook；entry READY | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001440 | 0/0/0 |
| S2 | entry 入口 | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/0/0 |
| S3 | entry 创建 A 后 | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/0/0 |
| S4 | A 入口 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 0/0/0 |
| S5 | A 创建 B 后 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 1/0/0 |
| S6 | B 入口 | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 | 1/0/0 |
| S7 | A 恢复（B 挂起） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FE20 | wrapper_A 0x2407FF28 | 0/0/0 |
| S8 | B 恢复（A 挂起） | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 | 1/0/0 |
| S9 | A（B 已退出） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 | 0/1/0 |
| S10 | entry（A 已退出） | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 | 0/1/1 |
| S11 | 退出后 system | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001440 | 0/1/1 |

entry/A/B 作为所在栈顶运行时 `FP=SP+8`；`system/main` 的 FP=SP。`S7`/`S9` 是关键的 SP≠FP 分离点
（A 以 B 边界/旧边界为 SP 运行，FP 仍为 A 帧）。

## 栈帧（真实地址）

| 帧 | 地址范围 | 大小 | FP | SP | caller / 说明 |
| --- | --- | --- | --- | --- | --- |
| main | 0x2407FFE8..0x24080000 | 24 | 0x2407FFE8 | 0x2407FFE8 | 仅 S0 |
| main/start | 0x2407FFC8..0x24080000 | 56 | — | — | 启动/main |
| system | 0x2407FFB0..0x2407FFC8 | 24 | 0x2407FFB0 | 0x2407FFB0 | 仅 S1/S11 |
| wrapper_entry + TCB | 0x2407FFA0..0x2407FFC8 | 40 | 0x2407FFA0 | — | entry 的 caller/根；TCB32+保存8 |
| entry | 0x2407FF50..0x2407FFA0 | 80 | 0x2407FF58 | 0x2407FF50 | caller=wrapper_entry |
| wrapper_A + TCB | 0x2407FF28..0x2407FF50 | 40 | 0x2407FF28 | — | A 的 caller/根；TCB32+保存8 |
| A | 0x2407FEB8..0x2407FF28 | 112 | 0x2407FEC0 | 0x2407FEB8 | caller=wrapper_A |
| wrapper_B + TCB | 0x2407FE90..0x2407FEB8 | 40 | 0x2407FE90 | — | B 的 caller/根；TCB32+保存8 |
| B | 0x2407FE20..0x2407FE90 | 112 | 0x2407FE28 | 0x2407FE20 | caller=wrapper_B |

- 帧连续排列；帧范围低端是首次进入时的 SP；entry/A/B 在各自栈顶运行时 FP=SP+8；wrapper 帧的 TCB 在帧底。
  S7/S9 时 A 不在自身栈顶：SP 为 B 边界/旧 B 边界，FP 仍为 A 帧（0x2407FEC0），见下文。
- **caller 不跨任务**：entry→wrapper_entry、A→wrapper_A、B→wrapper_B；wrapper 为各自根。
  entry 创建 A，但 entry 不是 A 的 caller；A 创建 B，但 A 不是 B 的 caller。
- FP 链（S7 GDB 读取 saved r7 验证）：
  A `[A+80]=0x2407FF28`（wrapper_A）；B `[B+80]=0x2407FE90`（wrapper_B）；
  entry `[entry+48]=0x2407FFA0`（wrapper_entry）；wrapper 的 saved r7 = 0（根）。

## S7：SP 与 FP 分离（共享栈多活跃帧的关键）

S7：`entry WAIT`、`B WAIT`、`A RUN`。

- `stack_base = 0x2407FE20`（最内层 Fast = B 的作用域底 / B 帧底）；
- `SP = 0x2407FE20`（A 恢复时停在 B 边界）；
- `FP = 0x2407FEC0`（A 帧内）；
- B 帧 `0x2407FE20..0x2407FE90`、wrapper_B `0x2407FE90..0x2407FEB8`、A 帧
  `0x2407FEB8..0x2407FF28`、wrapper_A、entry、wrapper_entry 全部保留；
- A 的局部变量经 FP 访问；A 的调用栈从 SP 向下增长（SP 以下为空闲栈），不会覆盖 B 的挂起帧。
  这就是“FP/SP 分离保护栈帧”的机制：A 是外层 Fast，B 是内层 Fast；A 在 B 挂起时以
  `SP=stack_base` 运行，而 `FP` 仍指向 A 自己的帧。
- A 恢复后（S9）：B 帧/wrapper_B 已回收；`SP` 仍为 0x2407FE20（挂起时的旧 B 边界），
  `stack_base` 回到 A 的 0x2407FEB8；`FP=0x2407FEC0`；SP 低于 sb，下方为空闲栈。

## 无堆/静态区

- heap = 0 B；`malloc/free` 为失败桩，从未调用；无临时 TCB、无 `free`。
- 静态 `.bss`：`system TCB 0x24001440`、`entry_bootstrap 0x240013C0`、
  `g_boot_a 0x24001208`、`g_boot_b 0x240011D8`。
- 任务首次调度时，wrapper 把静态 bootstrap TCB 迁到自己的栈帧（wrapper_entry/A/B），
  旧 bootstrap 不再引用；S9 B 退出回收 wrapper_B/B 帧；S10 A 退出回收 wrapper_A/A 帧；
  S11 entry 退出回收 wrapper_entry/entry 帧；system 回静态 TCB。

## 与 HTML 可视化的关系

`docs/visualizer/` 的纯栈版页面以本文件的 S0–S11 数据为唯一数据源，重点展示：
多任务创建（静态 bootstrap→wrapper 栈 TCB）、A/B 交替执行、条件等待/Notify、S7/S9 的
SP/FP/stack_base 分离与帧保留/回收。见 `docs/visualizer/README.md`。
