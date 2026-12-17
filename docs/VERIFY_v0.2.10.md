# v0.2.10 验证记录：AsyncFast TCB 也放进共享栈

日期：2026-12-14
基线：v0.2.9（已推送 `7e82cc2`，tag `v0.2.9`）

## 变更

- 参考 v1 `Async_RunTaskFast` 的内存分层：新增 `Async_TaskCreateFast()`。
  - **任务级/嵌套共享**：TCB 定义在快速任务的**入口 wrapper 栈帧**（`AsyncFastTaskStartup`
    内 `AsyncFastTcbStorage`，每任务一次，目标 32 B），所有嵌套协程层共享；
  - **每层协程独立**：`Async`/`AsyncFast` 协程宏只定义每层 `AsyncCoroutineScope`/帧；
    Async 帧由宏入口按层 malloc，AsyncFast 帧留在共享栈；
  - 普通 `Async_TaskCreate` 仍使用堆 TCB；`Async_TaskCreateStatic` 仍用调用者静态 TCB。
- 快速任务创建时先分配临时堆 TCB；任务开始执行时，入口 wrapper 把它迁移到 wrapper 栈帧并
  释放旧堆 TCB；退出由 `____Async_CoroutineExitFast` 在函数帧回收前调用
  `AsyncScheduler_ExitCurrentFastTask()` 完成切换。
- `AsyncTcb` 增加 `stack` 标志；`AsyncTcbStorage`/`AsyncFastTcbStorage` 容量由 static_assert 保证。
- 限制：创建时仍需一个临时堆 TCB（任务开始时释放）；若一次性创建 N 个 Fast 任务再运行，
  heap 峰值仍包含 N 个临时 TCB（B+N×40）。`Async_TaskCreateFast` 不能用于 Async 任务；
  AsyncFast 必须以任务函数方式运行，不能直接当作普通函数在别的任务里调用。

## 同功能链式 A/B（N=4 size64 depth1）

| 项 | Async | AsyncFast |
| --- | --- | --- |
| heap current（结束） | 152 B | 152 B |
| heap peak | 984 B | 192 B |
| stack 水位（共享栈） | 176 B | 872 B |
| heap allocs / maxalloc | 10 / 160 B | 6 / 104 B |
| mismatch | 0 | 0 |

- Async：每任务 TCB 40 + 帧 160 + header 8 = 208 B 在 heap；
- AsyncFast：帧 + 32 B TCB 在栈；heap 只剩创建瞬间 40 B 临时 TCB；
- N=1..8：Async heap 352/568/984/1816、stack 恒 176；AsyncFast heap 184/192/192/192、
  stack 296/488/872/1640；全部 mismatch=0。
- depth=2/4/8、size=16/64/256/1024 矩阵全部 mismatch=0。

## 同时挂起交替（N=4 size64）

| 项 | v0.2.9（堆 TCB） | v0.2.10（入口 wrapper TCB） |
| --- | --- | --- |
| peak / 理论 | 1152 / 1152 | 992 / 992 |
| stack r1/r2 | 776 / 776 | 904 / 904 |
| current == baseline | 192 | 192 |
| mismatch | 0 | 0 |

理论更新为 `peak = B + N×(136+S)`（Fast TCB 不再占 heap）；栈包含 Fast 帧 + 32 B/TCB。
N=1/2/4/8 peak = 384/592/992/1792；size16/256、depth4 均 mismatch=0。

## TCM/ITCM（快速任务 TCB 在入口 wrapper 栈帧，64 MHz，Cache 关/开）

| 配置 | Yield | Async 帧 | 嵌套跳板 | 维护（开） |
| --- | --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 218/70 | 415/129 | 1980/798 | 92 |
| ITCM 代码 + AXI 栈/静态 | 149/71 | 316/131 | 1258/770 | 92 |
| ITCM 代码 + DTCM 栈 | 110/74 | 213/127 | 1041/775 | 0 |
| ITCM 代码 + DTCM 栈/静态 | 74/74 | 127/127 | 771/771 | 0 |

> 采样说明：以上 6 个组合均在嵌套 fast/TaskExit 修复后重跑；ST-LINK 偶发 USB 错误，
> 每次失败后经复位重试。完整分析见 `examples/bench/h750_stack/RESULT.md`。

## 完全无堆（`ASYNC_ENABLE_HEAP=0`）

- 新增 `Async_TaskCreateFastStatic(bootstrap, fn)`：静态 bootstrap TCB -> 入口 wrapper 栈帧，
  全程不 malloc/free；bootstrap 在任务开始后可复用。
- 无堆 `Async_Start`：使用内部静态入口 bootstrap；入口 wrapper 迁移到入口栈帧。
- `Async_TaskCreate` / `Async_TaskCreateFast` 返回错误；`Async_TaskCreateStatic` 可创建静态 TCB 任务。
- 入口/任务函数为 `AsyncFast` 或普通返回函数；AsyncFast 仍要求 LIFO（测试中逐个创建/等待）。
- 无堆 QEMU 回归：`tests\qemu\an385_lib\run.ps1 -NoHeap` -> `NOHEAP-PASS done=4 yields=15`；
  测试中 `malloc/free` 被调用会立即失败，覆盖静态入口 bootstrap、FastStatic、静态 TCB 与裸汇编任务入口（`naked_task`）。

## 实测内存快照（`h750_memflow`）与回归修复

> 静态内存模型图已移除；仓库仅保留纯栈多任务 HTML 图解（`docs/visualizer/index.html`）。
> 实测 caller：Async control/outer → AsyncTaskStartup（8 B，heap）；inner→outer；helper→inner；
> Fast outer → AsyncFastTaskStartup wrapper（40 B，TCB32+保存8）；inner→outer；helper→inner。
> 数据取自本节 S0–S12 实测，见 `examples/bench/h750_memflow/RESULT.md`。

- 同一 `control(Async)→outer→inner→普通 helper` 分别 Async/AsyncFast；S0–S12 实测见
  `examples/bench/h750_memflow/RESULT.md`；
- Async：S5 heap288、S7 heap440、S8 helper 栈40B（SP=0x2407FFA0）、S12 heap120；
- AsyncFast：S5 heap120（临时 TCB 释放）、S8 SP=0x2407FE78、S12 heap120/SP=stack_base；
  两模式 mismatch=0、CFSR=0。
- 修复 1：`____Async_CoroutineExitFast` 只对任务入口最外层 fast scope（`!scope->prev_fast`）
  调 `ExitCurrentFastTask`；嵌套 fast 直接调用内层退出不再结束任务。
- 修复 2：`AsyncScheduler_TaskExit` 切换前调用 `PrepareSwitch(next)`；Fast 退出后 control
  的 SP 回到 `stack_base`（此前停在 inner SP）。
- QEMU 新增直接嵌套 fast 回归；链式/交替数据不变。

## 无堆共享栈多活跃帧（`h750_shared_noheap`）

- `ASYNC_ENABLE_HEAP=0`，`Async_Start(entry)` 静态 bootstrap → wrapper 栈 TCB → entry → outer → inner → helper；
- S5：wrapper/entry/outer/inner 在 `stack_base=0x2407FE70` 之上，helper 40B 在 `0x2407FE48..0x2407FE70`；
  SP=FP=当前帧底；FP 链 helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 →
  entry 0x2407FF70 → wrapper 0x2407FFA0（GDB 读 saved r7 验证）；
- heap=0、local_ok=3、mismatch=0、CFSR=0；S1 静态 entry_bootstrap → S2 wrapper 栈 TCB
  0x2407FFA0 → S11 回 system，wrapper/TCB 回收；system TCB 0x24000D58。
- 数据见 `examples/bench/h750_shared_noheap/RESULT.md`；仓库仅保留纯栈多任务 HTML 图解（`docs/visualizer/index.html`），本示例无单独静态图。

## 纯栈多任务：创建 / 交替 / 条件等待（`h750_pingpong_noheap`）

- `ASYNC_ENABLE_HEAP=0`；entry 静态 bootstrap → wrapper 栈 TCB；`Async_TaskCreateFastStatic` 创建 A、B；
  A/B 用 `Async_Wait` + `Async_Notify` 两轮 ping-pong；**S7 后 A 同步调用普通 C 函数 `sync_helper` 并返回**；
  heap=0；无临时 TCB/free；14 步 S0–S13。
- 结果：`local_ok=3`、`mismatch=0`、`CFSR=0`；`turn=0`、`b_done=1`、`a_done=1`、`a_rounds=1`、`b_rounds=2`。
- S7（A 恢复、B WAIT）：SP=0x2407FE20=stack_base=B 边界，FP=0x2407FEC0=A 帧；B 帧/wrapper_B 保留；
  S8（同步调用）：helper 帧 0x2407FDF8..0x2407FE20（40 B）位于 B 帧下方，SP=FP=0x2407FDF8，
  sb=0x2407FE20；B 帧保留；caller=A；S9（返回）：SP=0x2407FE20，FP=0x2407FEC0；
  S11（B 退出后）：SP=0x2407FE20，stack_base=0x2407FEB8，FP=0x2407FEC0；B 帧/TCB 回收；S13 回 system。
- caller：entry→wrapper_entry、A→wrapper_A、B→wrapper_B、A→sync_helper（普通 C 调用；wrapper 为根）；
  GDB 读 S7 saved r7：A→0x2407FF28、B→0x2407FE90、entry→0x2407FFA0；wrapper saved r7=0；
  helper saved r7=0x2407FEC0（A FP）、saved lr=0x24000509（返回 task_a）。
- 重新测量：加入 helper/g_sink 后静态地址 +0x50：system TCB 0x24001490、entry_bootstrap 0x24001410、
  g_boot_a 0x24001258、g_boot_b 0x24001228；栈帧/栈 TCB 地址不变（S0–S7 与 S9–S13 同上）。
- 交互式 HTML：`docs/visualizer/index.html`（纯栈版；14 步数据 `scenario.js`）；数据校验
  `node tools/validate-pure-stack-scenario.mjs` PASS；S0–S13 见 `RESULT.md`。

## 堆+栈多任务（`h750_pingpong_heap`，14 步 S0–S13）

- `ASYNC_ENABLE_HEAP=1`；entry/A 为 Async（heap TCB+帧）；B 为 FastStatic（静态 g_boot_b 0x240015F8 → wrapper_B 0x2407FFA0 栈 TCB + 栈帧 0x2407FF30..0x2407FFA0）。
- 与纯栈版同一结构：A/B 两轮 ping-pong、条件等待/Notify、S7 后 sync_helper 同步调用/返回。
- heap 峰值 304 B（entry TCB 40 + entry 帧块 96 + A TCB 40 + A 帧块 128）、最终 0 B；8 次 alloc/free。
- S7：SP=0x2407FF30（stack，=stack_base=B 边界）、FP=0x24001880（heap，A 帧）；B/wrapper_B 栈帧保留；S8：helper 0x2407FF08..0x2407FF30、SP=FP=0x2407FF08、sb=0x2407FF30；saved r7=0x24001880、saved lr=0x2400067D（→0x2400067C）。
- S11：B 栈帧回收，A SP=stack_base=0x2407FFC8、FP=A heap；S12：A heap 帧/TCB 释放（304→136）；S13：entry 释放（136→0）；system 静态 TCB 0x24011810。
- 结果：local_ok=3、mismatch=0、CFSR=0；turn/b_done/a_done=0/1/1；rounds 1/2。
- HTML：`docs/visualizer/heap-stack.html`；数据 `scenario-heap.js`；校验 `node tools/validate-heap-stack-scenario.mjs` + `validate-heap-stack-visualizer.mjs` PASS。

## 纯栈多任务 HTML 可视化（`docs/visualizer/`）

- 14 步 S0–S13 动画：多任务创建（entry→A→B）、A/B 两轮 ping-pong 交替、条件等待/Notify、
  S8/S9 同步调用/返回；真实地址栈图；SP/FP/stack_base；5 任务状态；Heap 0 B + 静态 bootstrap/TCB 迁移；静态表。
- 堆+栈版：`docs/visualizer/heap-stack.html`（同一 14 步结构；heap 块图 + 共享栈图、跨区 SP/FP、caller、alloc/free 账本）。
- 数据来自 `h750_pingpong_noheap`；`scenario.js` 经独立语义审查 PASS（5 处文字/状态标签已修正）；
  页面经独立 DOM 审查 PASS（2 Medium + 7 Low；F1 SP 标签裁切、F2 打印字号/分页及低优先级项已修复）。
- 校验：`node tools/validate-pure-stack-scenario.mjs`、`node tools/validate-pure-stack-visualizer.mjs`、
  `node --check`、linkedom DOM 冒烟（S4/S6/S7/S8/S9/S11、播放/键盘/重置）全部通过。

## 回归

| 测试 | 结果 |
| --- | --- |
| host 单测 | 219 checks, 0 failed |
| GCC 编译矩阵 | 35/35 |
| Zig/clang 编译矩阵 | 30/30 |
| QEMU an385_lib | PASS，failures=0 loops=60（fast 嵌套/外内运行/乱序退出；静态 TCB+AsyncFast、普通创建 AsyncFast 堆 TCB 回退） |
| QEMU no-heap (`-NoHeap`) | PASS：`NOHEAP-PASS done=4 yields=15`，malloc/free 未调用 |
| H750 链式 A/B | 全矩阵 PASS，mismatch=0 |
| H750 同时挂起交替 | PASS，mismatch=0 |
| H750 RAM Fast | PASS；stack +32 B，heap 峰值仍含创建阶段临时 TCB |
| TCM/ITCM 6 组合 | PASS |
| Flash | PASS；保留测试镜像，不改选项字节 |
| 未重跑 | H750 DWT 标准项（Async 路径，数据沿用 v0.2.9）、FreeRTOS（不受影响） |

详见 [docs/RAM_REPORT.md](RAM_REPORT.md)、[examples/bench/h750_chain/README.md](../examples/bench/h750_chain/README.md)、
[examples/bench/h750_stack/RESULT.md](../examples/bench/h750_stack/RESULT.md)、
[examples/bench/h750_ram/README.md](../examples/bench/h750_ram/README.md)。
