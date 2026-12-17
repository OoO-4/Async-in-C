# Examples / test samples

本目录放 v0.2.10 的可运行测试样例。除 `h750_flash` 外，真机样例统一用 **RAM 加载**（ST-LINK + GDB，不写 Flash）。

## `bench/h750` — Async DWT 基准

- `Async` 自动按需堆帧；有序/无序软件定时器；deadline 早于下一 tick 时忙等；
- 同一固件 Cache 关/开两遍；
- 测：`Async_Now`、任务切换、条件等待、2ms 延时抖动、组合等待、时间戳、
  **2~10 任务同时 Yield**、**32 节点乱序定时器增删**；
- 480 MHz：`run.ps1 -Clock480`（HSI PLL 480 MHz，TIM2 60 MHz 计数）。

## `bench/h750_ram` / `freertos_h750_ram` — RAM 水位线对比

- `h750_ram` 支持 `-Fast`（AsyncFast 共享栈）与 `-Alternate`（同时挂起交替）；
- 任务数量/深度/体型参数化；`run.ps1 -TaskCount N -TaskDepth D -TaskSize S [-Fast]`；
- FreeRTOS 用 `xTaskCreate` 私有栈 + heap_4，测 heap 已用和
  `uxTaskGetStackHighWaterMark`；
- 交替模式 `-Alternate`：N 个 Async + N 个 Fast 同时挂起后交替退出；检查 current 回基线、peak 对理论；
- 详细理论/实测见 [docs/RAM_REPORT.md](../docs/RAM_REPORT.md) 与 [docs/TEST_AUDIT.md](../docs/TEST_AUDIT.md)。

## `bench/h750_chain` — Async/AsyncFast 同功能链式 A/B

- N 个任务链式创建后全部挂起，再 LIFO 退出；相同 body/depth/guard；仅 `-Fast` 切换帧位置；
- N=4 size64：Async heap peak 984 B / stack 176 B；AsyncFast heap 192 B / stack 872 B（TCB 也在栈）；
- AsyncFast heap 只剩 40 B 临时 TCB，帧与 TCB 都在栈；全部配置 mismatch=0；
- 详见 [examples/bench/h750_chain/README.md](bench/h750_chain/README.md)。

## `bench/h750_memflow` — 实测内存数据（Async vs AsyncFast）

- 同一函数体 `control(Async)→outer→inner→普通 helper` 分别编译 Async/AsyncFast；
- S0–S12 采集 SP/FP、stack_base、heap、TCB；覆盖调度器入口、创建、嵌套、普通调用、等待、退出；
- S8：Async SP=0x2407FFA0 / heap440；Fast SP=0x2407FE78 / heap120；两模式 mismatch=0；
- caller=保存的 lr 指向的调用者帧（Async outer→entry8；Fast outer→wrapper）；
- 详细数据见 [bench/h750_memflow/RESULT.md](bench/h750_memflow/RESULT.md)；图解仅保留纯栈多任务 HTML：[docs/visualizer/index.html](../docs/visualizer/index.html)（[DIAGRAMS.md](../docs/DIAGRAMS.md)），本示例无单独静态图。

## `bench/h750_shared_noheap` — 无堆共享栈多活跃帧（SP/FP/stack_base）

- `ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 静态 bootstrap → wrapper 栈 TCB → entry → outer → inner → helper；
- S5 时 wrapper/entry/outer/inner 在 `stack_base=0x2407FE70` 之上，helper 40 B 在 sb 之下；
- SP/FP 均为当前帧底；FP 链 helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 → wrapper 0x2407FFA0；
- heap=0，无临时 TCB/free；S0–S11 数据见 [bench/h750_shared_noheap/RESULT.md](bench/h750_shared_noheap/RESULT.md)；图解仅保留纯栈多任务 HTML：[docs/visualizer/index.html](../docs/visualizer/index.html)（[DIAGRAMS.md](../docs/DIAGRAMS.md)），本示例无单独静态图。

## `bench/h750_pingpong_noheap` — 纯栈多任务创建/交替/条件等待/同步调用

- `ASYNC_ENABLE_HEAP=0`；`entry` 静态 bootstrap；`Async_TaskCreateFastStatic` 创建 A、B；
- A/B 用 `Async_Wait` + `Async_Notify` 两轮 ping-pong；S7 A 恢复（B WAIT）体现 SP≠FP：
  SP=stack_base=0x2407FE20（B 边界），FP=0x2407FEC0（A 帧）；B 帧保留；
- **S8/S9 同步调用/返回**：A 调用普通 C 函数 `sync_helper`；helper 帧 0x2407FDF8..0x2407FE20（40 B）
  位于 B 帧下方，SP=FP=0x2407FDF8，sb 仍为 0x2407FE20，B 帧保留；返回后 helper 帧释放，
  SP=0x2407FE20、FP=0x2407FEC0；GDB 验证 helper saved r7=0x2407FEC0、saved lr=0x24000509；
- S11 B 退出后 A 恢复：SP=0x2407FE20，sb=0x2407FEB8，FP=0x2407FEC0；S13 退出后 system；
- heap=0；S0–S13（14 步）见 [bench/h750_pingpong_noheap/RESULT.md](bench/h750_pingpong_noheap/RESULT.md)；
- 交互式 HTML：`docs/visualizer/index.html`（纯栈版；见 [visualizer/README.md](../docs/visualizer/README.md)）。

## `bench/h750_pingpong_heap` — 堆+栈版：Async entry/A + FastStatic B（同结构 14 步）

- `ASYNC_ENABLE_HEAP=1`；entry/A 为 Async（heap TCB+帧），B 为 FastStatic（静态 g_boot_b → wrapper_B 栈 TCB + 栈帧）；
- 与纯栈版同一结构：A/B 两轮 ping-pong、条件等待/Notify、S7 后 `sync_helper` 同步调用/返回；
- heap 峰值 304 B、最终 0 B；S7 SP=0x2407FF30（stack）、FP=0x24001880（heap）；S8 helper 0x2407FF08..0x2407FF30；
  S11 B 栈帧回收后 A 的 SP=stack_base=0x2407FFC8；S12 A heap 帧/TCB 释放（304→136）；S13 heap→0；
- 数据见 [bench/h750_pingpong_heap/RESULT.md](bench/h750_pingpong_heap/RESULT.md)；
- 交互式 HTML：`docs/visualizer/heap-stack.html`（堆+栈版；见 [visualizer/README.md](../docs/visualizer/README.md)）。

## `bench/freertos_h750` — FreeRTOS 同逻辑对比

- FreeRTOS-Kernel `f388a5c`（ARM_CM7/r0p1、heap_4）；
- 相同等待与 2~10 任务 Yield 测试；peer/worker 与 bench 同优先级；
- 480 MHz：`run.ps1 -Clock480`（FreeRTOSConfig 的 `configCPU_CLOCK_HZ` 由构建参数覆盖）。

## `bench/h750_stack` — 共享栈 DTCM vs D-Cache / 内嵌函数跳板

- AXI SRAM 共享栈（D-Cache）vs DTCM 共享栈；
- AXI + D-Cache 开时栈上 GCC nested-function 跳板需 clean/invalidate（约 91 cycles）；
  DTCM 无需维护，跳板直接执行；
- 运行：`run.ps1 -Stack axi` / `-Stack dtcm`；静态变量/heap 一起放 DTCM：`-Stack dtcm -StaticTcm`；
  代码/向量放 ITCM：加 `-CodeItcm`（可与 `-Stack dtcm -StaticTcm` 组合）。

## `bench/footprint` — Async/FreeRTOS 同负载最小占用

- 相同 2 worker + 控制任务、20×(Yield+1ms)、16 KiB heap；
- Async text 3572 B vs FreeRTOS 3740 B；总静态 20600 vs 20428 B（+0.84%）；
- 差异主要是 3 个 Waitable；旧完整基准占用表不是同负载比较；
- 详见 [examples/bench/footprint/README.md](bench/footprint/README.md)。

## `bench/h750_flash` — Flash 简单运行测试

- 代码/向量表在内部 Flash 0x08000000，栈/结果在 AXI SRAM；
- 运行 `run.ps1` 通过 GDB 编程 Flash、运行并读取结果；**不还原 Flash**，不操作选项字节；
- 实测 `magic=0x464C4153`，CFSR=0，yields=10，waiter/notify 完成。

## 64 MHz 实测摘要

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 187 / 61 | 350 / 91 |
| 条件等待唤醒 | 1861 / 763 | 3670 / 1849 |
| 延时等待 2ms | 129368 / 128512 | 127933 / 127960 |
| 组合等待 1ms+10ms | 67914 / 65464 | 63176 / 63607 |

2ms 延时抖动（8 次 min/max）：Async 129255/129411（Cache 关）、128495/128526（Cache 开）。

## 480 MHz 实测摘要

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 342 / 67 | 526 / 90 |
| 条件等待唤醒 | 3013 / 835 | 5511 / 1984 |
| 延时等待 2ms | 962078 / 960526 | 959874 / 959969 |
| 组合等待 1ms+10ms | 486172 / 481611 | 478751 / 479608 |

## TCM / ITCM 实测（64 MHz，cycles，Cache 关/开）

| 配置 | 快速 Yield | Async 入口+出口 | 嵌套跳板 | 跳板维护 |
| --- | --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 218 / 70 | 415 / 129 | 1980 / 798 | 0 / 92 |
| ITCM 代码 + AXI 栈/静态 | 149 / 71 | 316 / 131 | 1258 / 770 | 0 / 92 |
| ITCM 代码 + DTCM 栈 | 110 / 74 | 213 / 127 | 1041 / 775 | 0 / 0 |
| ITCM 代码 + DTCM 栈/静态 TCM | 74 / 74 | 127 / 127 | 771 / 771 | 0 / 0 |

详见 [examples/bench/h750_stack/RESULT.md](bench/h750_stack/RESULT.md)。

## 软件定时器（独立固件 `h750_timer`，32 节点，8 轮平均，64 MHz）

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 36 / 18 | 94 / 29 |
| 删除（含最早节点提前删） | 125 / 44 | 647 / 245 |
| 到期（排序+摘取） | 315 / 125 | 45 / 18 |
| NextDeadline | 741 / 283 | 52 / 19 |

Cache 开对两个实现都更快；此前集成基准中旧队列 Cache 开异常偏慢是 pass/状态干扰，
已由独立脚本重测关闭。取舍：旧队列删除便宜、NextDeadline O(n)；新队列 NextDeadline O(1)、
到期便宜，但删除最早节点会触发排序合并。详见 `examples/bench/h750_timer/README.md`。

## 同负载最小占用（`examples/bench/footprint`，16 KiB heap）

| 项 | Async | FreeRTOS | 差 |
| --- | --- | --- | --- |
| `.text` | 3572 B | 3740 B | −168 B |
| `.data` | 0 B | 8 B | −8 B |
| `.bss`（含 16 KiB heap） | 17028 B | 16680 B | +348 B |
| 合计 | 20600 B | 20428 B | +172 B |
| 非 heap `.bss` | 644 B | 296 B | +348 B |

差异主要是 Async 的 3 个 Waitable（336 B）；内核静态约 280 B vs 280–296 B。完整基准 ELF
（含定时器/N/抖动测试）Async 25144 B、FreeRTOS 23240 B 不作为内核比较。详见
`examples/bench/footprint/README.md`。

`examples/STM32H750VBTX` 仍是 v0.1 原理示例；v0.2 的可运行测试样例以本目录为准。
