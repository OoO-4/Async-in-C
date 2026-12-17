# 测试结果审计（2026-12-14）

审计对象：`main` / `v0.2` 的测试文档、`RESULT.md`、`VERIFY_*`、README/TOOLS/PERF。
最新基线：v0.2.10；本轮新增/重跑测试均在本版本完成。

## 1. 非最新版本下进行的测试项目

| 测试项目 | 记录位置 | 当时版本 | 最新版本是否完整重跑 |
| --- | --- | --- | --- |
| H750 64/480 MHz 标准项、N=2..10 Yield、2ms 抖动、32 节点定时器 | `examples/bench/h750/RESULT.md`、README | v0.2.2 | **已全部重跑并更新（v0.2.9）** |
| FreeRTOS H750 64/480 MHz、N=2..10 Yield | `examples/bench/freertos_h750/RESULT.md`、README | v0.2.1–v0.2.2 | **已重跑（64/480）** |
| FreeRTOS RAM N/深度/体型矩阵 | `examples/bench/freertos_h750_ram/README.md`、RAM_REPORT | v0.2.4 | **已全部重跑，数值一致** |
| Async/AsyncFast RAM N/深度/体型全矩阵 | `examples/bench/h750_ram`、RAM_REPORT | v0.2.3–v0.2.4 | **已全部重跑，数值一致** |
| 旧队列 vs 新队列定时器操作对比 | `examples/bench/h750_timer`、`h750/RESULT.md` | 旧队列 v0.2；新队列 v0.2.7 | **已用独立固件重测；旧的集成表已替换** |
| AXI/DTCM 共享栈与跳板 / 静态变量 TCM | `examples/bench/h750_stack/RESULT.md` | v0.2.1–v0.2.2 | **已重跑并新增 -StaticTcm** |
| 帧缓存、Yield 删除链表、480 PLL 等实验记录 | `docs/PERF.md` | v0.2.0–v0.2.2 | 历史实验，未重跑 |
| 占用表（.text/.bss） | `examples/bench/footprint`、README | v0.2.4 | **已发现旧表口径不公平，新增同负载最小固件重测** |
| 旧版验证记录 | `VERIFY_v0.2.1/2/4/5/6/7/8` | 各自版本 | 历史归档，保留；当前见 VERIFY_v0.2.10 |

## 2. 结果可能有误的测试

### 2.1 旧队列 Cache 开比 Cache 关慢 5–6 倍（已用独立脚本重测并关闭）

原集成 `h750` 表中的旧队列数据（Cache 关/开）为：
插入 52/330、删除 22/126、到期 125/648、NextDeadline 48/282。
其中 Cache 关的 `NextDeadline=48` 低于 32 节点 O(n) 扫描的理论下限，明显异常。

本轮新增独立固件 `examples/bench/h750_timer`：
- 只运行定时器队列，不启动调度器、无 TIM2 中断；
- 每次只启用一种 Cache 状态（`-CacheOn` 编译参数），旧/新队列分别构建运行；
- 32 节点、8 轮平均，操作序列与原基准相同。

重测结果（v0.2.9，64 MHz，每节点周期）：

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 36 / 18 | 94 / 29 |
| 删除 | 125 / 44 | 647 / 245 |
| 到期 | 315 / 125 | 45 / 18 |
| NextDeadline | 741 / 283 | 52 / 19 |

结论：

- **Cache 开对旧/新队列都更快**；之前“旧队列 Cache 开慢 5–6 倍”没有复现，
  属于旧集成基准的 pass/状态/代码布局干扰（不是 D-Cache 的普遍行为）。
- 旧队列 `NextDeadline` 扫描 O(n)（741/283）；新队列 O(1)（52/19），
  但删除最早节点会触发排序（647/245 vs 旧 125/44）；到期新队列便宜（45/18 vs 315/125）。
- 集成 `h750` 的定时器表已替换为独立结果；旧数据不再作为性能依据。
- 脚本用法与分析见 `examples/bench/h750_timer/README.md`。

### 2.2 Flash 测试镜像保留时，RAM benchmark 读数可能失真

- 现象：在 Flash 中保留 `h750_flash` 测试镜像时，运行 `h750` RAM benchmark
  曾出现 Cache 开结果全 0、2ms 延时仅约 848µs、magic 不完整/停在 Reset_Handler；
  恢复原 Flash 并 reset 后，同一代码得到正常结果（延时 2019/2008µs，magic `DWTB`）。
- 原因判断：RAM benchmark 通过 GDB 加载并直接设置 SP/PC，未做完整目标复位；
  Flash 中残留的测试镜像、D-Cache/外设/目标状态会影响后续 RAM 加载运行。
- 处理：本报告中 RAM/DWT 数据均在恢复原 Flash 或干净目标状态下采集；
  Flash 测试放在最后执行。该现象属于**测试环境/流程问题**，不是被测代码结果。
- 建议：RAM benchmark 前显式恢复/擦除 Flash 或做可靠复位，并在结果中记录环境。

### 2.3 FreeRTOS heap used 与 Async worker 直接对比的口径

FreeRTOS RAM 的 `heap actual used` 含 worker 私有栈、TCB、idle/control/boot：
N=1 为 3024 B，N=4 为 5400 B，N=8 为 8568 B；worker 私有栈已在这部分内，
不能额外再加。另以 painting 测得 FreeRTOS **主栈 MSP** 稳态水位为 88 B（ISR/异常），
worker 私有栈 high-water（`uxTaskGetStackHighWaterMark` 的剩余 words）作为 heap 内明细单列。
因此对比时使用：
- heap：Async 896 / AsyncFast 288 / FreeRTOS 5400（N=4 size64）；
- stack：Async 共享栈 160 / AsyncFast 160 / FreeRTOS 主栈 88（worker 栈在 heap 内）；
- 合计：Async 1056 / AsyncFast 448 / FreeRTOS 5488（N=4 size64）。
详见 `docs/RAM_REPORT.md` §4.2。

### 2.4 其他口径/版本问题

- `h750_stack` 旧表为 v0.2.1/2 数据（跳板 2043/822、1836/821），已重跑；
  v0.2.10 数据为 AXI 跳板 1980/798、DTCM 1760/804，另有 92 cycles 维护成本；
  差异主要来自 AsyncFast TCB 进栈后的帧增大与代码布局。
- `h750_stack` 旧表把 `maintain` 与等待路径分列，阅读时需把 AXI Cache 开的总成本
  798+92=890 与 DTCM 804 比较；新 RESULT 已明确写出。
- RAM 交替模式的 `maxalloc` 曾读取旧结果字段（显示 317 B），原因是 ALT 分支漏写
  `heap_allocs/heap_max_alloc`；已修复为 112 B（S=64）并记录在 `docs/RAM_REPORT.md`。
- 旧版 `README`/`RESULT` 中还有 v0.2.2 的 N-Yield/480/定时器数据，现已在文档中
  标注数据版本；精确数值应看对应版本记录。
- QEMU 时间戳压测的 `reads` 计数随运行速度变化（约 3800–5000 万），
  判定标准是 0 rollback/max_back，不是固定 reads 数。

## 2.5 本轮新发现并修复的问题

### Async + AsyncFast 同时挂起时系统任务覆盖 Fast 帧

新增“2N 任务同时挂起 + 交替退出”测试最初在 F0 退出时触发
`CFSR=0x00020000`（INVSTATE）。原因是系统任务切换时 `PrepareSwitch` 跳过 system，
`system.sp` 仍停留在旧栈顶；系统任务处理 tick/唤醒时覆盖了挂起的 Fast 帧。

修复：
- system 任务也切换到当前 `async_kernel.stack_base`；
- 非栈顶 Fast 使用当前边界；
- 栈顶 Fast 恢复上次保存的 SP（外层可能在内层存活时运行过，不能强行抬高）。

修复后 N=1/2/4/8、size16/64/256、depth4 全部通过，heap/stack 恢复校验 mismatch=0。

### 代码/向量搬到 ITCM

`h750_stack -CodeItcm`：`.text/.isr_vector` 放 ITCM（约 5.3 KiB/64 KiB），VTOR=0。
Cache 关：Yield 218→149、帧 415→316、跳板 1980→1258；
ITCM+DTCM 栈/静态后 74/127/771（Cache 开 74/127/771），一致。详见 `h750_stack/RESULT.md`。

### 静态变量/heap 搬到 DTCM

`h750_stack -Stack dtcm -StaticTcm`：代码/向量/结果 AXI，`.data/.bss`（含 64KiB heap）
DTCM；Cache 关时 Async 入口+出口 327→245（−25.1%），跳板 1760→1449（−17.7%），
Yield 185→161（−13.0%）；Cache 开时与 DTCM-stack/AXI-static 基本一致。

### 2.5.1 嵌套 fast 层退出提前结束任务（h750_memflow 发现）

`____Async_CoroutineExitFast` 原对所有 `task->stack` 调用 `AsyncScheduler_ExitCurrentFastTask`；
当 AsyncFast 外层**直接调用** AsyncFast 内层（同一任务）时，内层退出会结束整个任务（PC 跑到
0xa05f0000 的损坏上下文）。修复：仅 `!scope->prev_fast`（任务入口最外层 fast scope）才结束
任务；内层退出返回外层。

### 2.5.2 TaskExit 未准备下一任务 SP（h750_memflow 发现）

`AsyncScheduler_TaskExit` 原直接 `SwitchTo(next)`；Fast 任务退出后 control 的 SP 停在挂起时的
inner SP（示例为 0x2407FEA0），而不是 `stack_base`。修复：切换前调用
`AsyncScheduler_PrepareSwitch(next)`；S12 实测 SP 回到 0x2407FFC8。

### 2.5.3 实测快照示例

- Async：S5 heap288、S7 heap440、S8 helper 栈 40B（SP=0x2407FFA0）、S12 heap120；
- AsyncFast：S5 heap120（临时 TCB 释放）、S8 helper（SP=0x2407FE78）、S12 heap120/SP=stack_base；
- 两模式 mismatch=0、CFSR=0；同一函数体直接嵌套调用（非新任务），TCB 共用 outer。
- 数据见 `examples/bench/h750_memflow/RESULT.md`；图解仅保留纯栈多任务 HTML（`docs/visualizer/index.html`），本示例无单独静态图。
- 无堆共享栈：S5 活跃帧 wrapper/entry/outer/inner 在 sb=0x2407FE70 之上，helper 在 0x2407FE48..0x2407FE70；
  FP 链 helper FE48→inner FE70→outer FF00→entry FF70→wrapper FFA0（GDB 读取 saved r7 验证）；
  SP=FP=当前帧底；heap=0；S11 退出回 system，wrapper/TCB 回收。
- 堆+栈多任务（h750_pingpong_heap，14 步 S0–S13）：entry/A 为 Async（heap TCB+帧），B 为 FastStatic（静态 g_boot_b→wrapper_B 栈 TCB+帧）；
  heap 峰值 304 B/最终 0 B；S7 SP=0x2407FF30（stack）、FP=0x24001880（heap）；S8 helper 0x2407FF08..0x2407FF30、saved r7=0x24001880/saved lr=0x2400067D；
  S11 B 栈帧回收后 A SP=stack_base=0x2407FFC8；S12 A heap 帧/TCB 释放（304→136）；S13 heap→0；mismatch=0。
- 纯栈多任务（h750_pingpong_noheap，14 步 S0–S13）：entry 创建 A、A 创建 B，A/B 通过 Async_Wait/Notify 两轮交替；
  S7 A 恢复（B WAIT）：SP=0x2407FE20=stack_base=B 边界，FP=0x2407FEC0=A 帧；B 帧保留；
  **S8 A 同步调用 sync_helper**：helper 帧 0x2407FDF8..0x2407FE20（40 B）位于 B 帧下方，SP=FP=0x2407FDF8，
  sb 仍为 0x2407FE20，B 帧保留；caller=A；**S9 返回**：SP=0x2407FE20，FP=0x2407FEC0；
  S11 B 退出后：SP=0x2407FE20，stack_base=0x2407FEB8，FP=0x2407FEC0；heap=0；
  caller 不跨任务：entry→wrapper_entry、A→wrapper_A、B→wrapper_B、A→sync_helper（普通 C）；wrapper 为根；
  helper saved r7=0x2407FEC0（A FP）、saved lr=0x24000509。
- caller/FP 口径：caller=保存的 lr 指向的帧（静态红框图已移除）。实测 Async control/outer→AsyncTaskStartup（8B，heap）；
  inner→outer；helper→inner；Fast outer→AsyncFastTaskStartup wrapper（40B，TCB32+保存8）；inner→outer；helper→inner。

## 3. 本轮在最新代码上已重跑的项目

| 测试 | 结果 |
| --- | --- |
| host / GCC 5×7 / Zig 5×6 / QEMU lib / QEMU time | 全部 PASS（见 VERIFY_v0.2.10） |
| H750 Async 64 MHz 标准项（干净 Flash） | Yield 187/61；2ms 129368/128512；组合 67914/65464 |
| H750 AXI/DTCM 共享栈与跳板 | 已更新 RESULT（见 `examples/bench/h750_stack/RESULT.md`） |
| H750 RAM Async/Fast 持久模式 n4 | Async heap 896/stack160；Fast heap 128/288、stack 192（TCB 已进栈） |
| **H750 RAM Async/AsyncFast 同时挂起+交替退出** | 新增，全部 mismatch=0（见 §4） |
| Flash 简单运行 | PASS；最后保留测试镜像，不操作选项字节 |
| **完全无堆（`-NoHeap`）** | PASS：静态入口 bootstrap、FastStatic、静态 TCB、裸汇编任务入口；malloc/free 未调用（见 §2.6） |
| **实测内存快照/时间轴** | `h750_memflow` Async/Fast 各 S0–S12；mismatch=0（见 §2.5） |
| **无堆共享栈多活跃帧** | `h750_shared_noheap` S0–S11，heap=0，SP/FP/stack_base/FP 链实测；mismatch=0（见 §2.5） |
| **纯栈多任务创建/交替/等待/同步调用** | `h750_pingpong_noheap` S0–S13；A/B 两轮、S7 SP≠FP、S8/S9 sync_helper 调用/返回、S11 回收；heap=0；mismatch=0（见 §2.5） |
| **堆+栈多任务（Async entry/A + FastStatic B）** | `h750_pingpong_heap` S0–S13；heap 峰值 304/最终 0 B；S7 跨区 SP/FP；S8 helper saved r7/lr；S11/S12/S13 回收；mismatch=0 |
| **堆+栈可视化数据/同结构/视图** | `node tools/validate-heap-stack-scenario.mjs` + `validate-heap-stack-visualizer.mjs`：14 步同结构、heap 块/current/peak、caller/静态区/alert、S7–S13 断言 |
| **纯栈 HTML 可视化** | `node tools/validate-pure-stack-scenario.mjs` + `validate-pure-stack-visualizer.mjs`：14 步、S7/S8/S9/S11、caller 不跨任务（含 A→sync_helper）、S13 回收、pointer/alert；独立语义审查 PASS；DOM 审查 PASS（2 Medium 已修复）；同步扩展后重跑校验 |
| **AsyncFast TCB 进栈（v0.2.10）** | 链式/交替/RAM/TCM/ITCM 重跑；全部 mismatch=0（见 §4.0） |

## 4. 新增交替与 TCM 分析

- 同时挂起 + 交替退出：见 `docs/RAM_REPORT.md` §4.3；2N 任务全部同时挂起，
  `peak = B + N*(136+S)`（v0.2.10：Fast TCB 在栈，不再加 N*40），每轮后 current 回到 B、
  stack_base 恢复、stack 高水位两轮相同；N=1/2/4/8、size=16/64/256、depth=4 全部 mismatch=0。
- TCM/ITCM 结果分析：见 `examples/bench/h750_stack/RESULT.md`：
  Cache 关时 DTCM 帧/快速 Yield/跳板比 AXI 快约 11–21%；Cache 开后两者接近；
  AXI+D-Cache 跳板需 92 cycles 维护，DTCM/ITCM 为 0；AXI 跳板总成本 890 vs DTCM 804 cycles；
  ITCM 代码 + DTCM 数据/栈时为 74/127/771 cycles（Cache 开 74/127/771），一致。
