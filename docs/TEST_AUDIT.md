# 测试结果审计（2026-12-14）

审计对象：`main` / `v0.2` 的测试文档、`RESULT.md`、`VERIFY_*`、README/TOOLS/PERF。
最新基线：v0.2.8；本轮新增/重跑测试均在本版本完成。

## 1. 非最新版本下进行的测试项目

| 测试项目 | 记录位置 | 当时版本 | 最新版本是否完整重跑 |
| --- | --- | --- | --- |
| H750 64/480 MHz 标准项、N=2..10 Yield、2ms 抖动、32 节点定时器 | `examples/bench/h750/RESULT.md`、README | v0.2.2 | **已全部重跑并更新（v0.2.7/8）** |
| FreeRTOS H750 64/480 MHz、N=2..10 Yield | `examples/bench/freertos_h750/RESULT.md`、README | v0.2.1–v0.2.2 | **已重跑（64/480）** |
| FreeRTOS RAM N/深度/体型矩阵 | `examples/bench/freertos_h750_ram/README.md`、RAM_REPORT | v0.2.4 | **已全部重跑，数值一致** |
| Async/AsyncFast RAM N/深度/体型全矩阵 | `examples/bench/h750_ram`、RAM_REPORT | v0.2.3–v0.2.4 | **已全部重跑，数值一致** |
| 旧队列 vs 新队列定时器操作对比 | `h750/RESULT.md`、RAM/README | 旧队列 v0.2；新队列 v0.2.2 | 未重跑；结果存疑（见 §2） |
| AXI/DTCM 共享栈与跳板 / 静态变量 TCM | `examples/bench/h750_stack/RESULT.md` | v0.2.1–v0.2.2 | **已重跑并新增 -StaticTcm** |
| 帧缓存、Yield 删除链表、480 PLL 等实验记录 | `docs/PERF.md` | v0.2.0–v0.2.2 | 历史实验，未重跑 |
| 占用表（.text/.bss） | README / examples/README | v0.2.4 | 已按当前 ELF 重测更新：Async text 6572 B、FreeRTOS 6388 B |
| 旧版验证记录 | `VERIFY_v0.2.1/2/4/5/6` | 各自版本 | 历史归档，保留 |

## 2. 结果可能有误的测试

### 2.1 旧队列 Cache 开比 Cache 关慢约 5–6 倍

`examples/bench/h750/RESULT.md`、README/examples/README 中：

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 52 / 330 | 91 / 49 |
| 删除 | 22 / 126 | 31 / 18 |
| 到期 | 125 / 648 | 659 / 51 |
| NextDeadline | 48 / 282 | 254 / 19 |

**结论：该对比表不能作为严格定量结论，至少旧队列 Cache 关的 NextDeadline=48 有明显异常。**

依据：

1. 旧队列 `NextDeadline` 会遍历 32 个无序节点；48 cycles/call 相当于 1.5 cycles/节点，
   低于合理的指令/内存访问下限。Cache 开的 282 cycles/call（约 8.8 cycles/节点）
   才符合 O(n) 扫描量级。
2. 旧队列插入/删除是 O(1)，Cache 开却是 Cache 关的 5–6 倍；
   D-Cache 开启不会让简单 O(1) 操作统一变慢 6 倍。新队列在同一 benchmark 中
   Cache 开反而更快（54/19 cycles）。
3. 为排查“开启 D-Cache 前未清理缓存”，在旧 worktree 的 Cache 开前加入
   `SCB_InvalidateDCache()` 后重跑，四个值完全不变（52/330、22/126、125/648、48/282），
   因此不只是残留 D-Cache 行导致的。
4. 旧 worktree 与新实现代码布局/数据地址不同（旧 text 6404 B vs 新 6572 B；
   `g_timer_nodes` 0x240019c8 vs 0x24001a30），且旧队列算法本身就是 O(n) NextDeadline。
   旧 Cache 关数据的异常更像“两个 pass 的队列状态/测量条件不等价”，
   或旧 worktree 的代码/数据布局与缓存冲突；当前证据不足以精确归因。

建议：把定时器操作放进**独立最小固件**，每轮只做一种操作，Cache 关/开分别冷启动
或显式 clean/invalidate，增加节点数（16/32/64）与运行时间校验；在此之前只引用
“旧队列 NextDeadline 为 O(n)、新队列为 O(1)”这一算法结论，不引用该表的精确倍数。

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

FreeRTOS RAM 的 `heap used` 含 idle/control 任务和 boot 任务：
N=1 为 3024 B，N=4 为 5400 B，N=8 为 8568 B。
所以不能用“5400 vs Async 896”直接得出纯 worker 倍数；正确口径是：
FreeRTOS N=4 的 worker 增量约 4×792 B（私有栈 + TCB），
而 Async/AsyncFast 的 worker 增量分别为 768/160 B。报告已按此说明。

### 2.4 其他口径/版本问题

- `h750_stack` 旧表为 v0.2.1/2 数据（跳板 2043/822、1836/821），已重跑；
  新数据为 AXI 1828/750、DTCM 1629/751，另有 91 cycles 维护成本；
  旧表与新表相差约 5–10%，属于 Cache/代码布局和单次采样波动。
- `h750_stack` 旧表把 `maintain` 与等待路径分列，阅读时需把 AXI Cache 开的总成本
  750+91=841 与 DTCM 751 比较；新 RESULT 已明确写出。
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

### 静态变量/heap 搬到 DTCM

`h750_stack -Stack dtcm -StaticTcm`：代码/向量/结果 AXI，`.data/.bss`（含 64KiB heap）
DTCM；Cache 关时 Async 入口+出口 316→239（−24.4%），跳板 1643→1340（−18.4%），
Yield 225→169（−24.9%）；Cache 开时与 DTCM-stack/AXI-static 基本一致。

## 3. 本轮在最新代码上已重跑的项目

| 测试 | 结果 |
| --- | --- |
| host / GCC 5×7 / Zig 5×6 / QEMU lib / QEMU time | 全部 PASS（见 VERIFY_v0.2.8） |
| H750 Async 64 MHz 标准项（干净 Flash） | Yield 194/58；2ms 129240/128498；组合 67700/65477 |
| H750 AXI/DTCM 共享栈与跳板 | 已更新 RESULT（见 `examples/bench/h750_stack/RESULT.md`） |
| H750 RAM Async/Fast 持久模式 n4 | heap 896/288 B，stack 160 B |
| **H750 RAM Async/AsyncFast 同时挂起+交替退出** | 新增，全部 mismatch=0（见 §4） |
| Flash 简单运行 | PASS；最后保留测试镜像，不操作选项字节 |

## 4. 新增交替与 TCM 分析

- 同时挂起 + 交替退出：见 `docs/RAM_REPORT.md` §4.3；2N 任务全部同时挂起，
  `peak = B + N*(136+S) + N*40`，每轮后 current 回到 B、stack_base 恢复、
  stack 高水位两轮相同；N=1/2/4/8、size=16/64/256、depth=4 全部 mismatch=0。
- TCM 结果分析：见 `examples/bench/h750_stack/RESULT.md`：
  Cache 关时 DTCM 比 AXI 快 5–21%；Cache 开后两者接近；AXI+D-Cache 跳板需
  91 cycles 维护，DTCM 为 0；AXI 跳板总成本 841 vs DTCM 751 cycles。
