# H750 RAM 分配 / 水位线测试

- build/run：`build.ps1 -TaskCount N -TaskDepth D -TaskSize S [-Fast|-Alternate]`、`run.ps1 ...`
- 记录 heap 当前/峰值/分配次数、单次最大分配、共享栈 painting 水位；
- 任务模型：worker 带 `TASK_SIZE` 本地数组、`TASK_DEPTH` 层递归；Async worker 挂起 60s，AsyncFast worker 顺序执行完退出；
- 完整理论分析、实测表格、Flash 测试见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)。

## 实测摘要（TASK_DEPTH=1，TASK_SIZE=64）

| N | heap current/peak | allocs | maxalloc | stack used |
| --- | --- | --- | --- | --- |
| 1 | 320 / 320 | 4 | 144 | 160 |
| 2 | 512 / 512 | 6 | 144 | 160 |
| 4 | 896 / 896 | 10 | 144 | 160 |
| 8 | 1672 / 1672 | 18 | 144 | 160 |

任务体型（N=4）：TASK_SIZE 16/64/256/1024 → heap 704/896/1664/4736 B，
maxalloc 96/144/336/1104 B，stack 112/160/352/1120 B。

任务深度（N=4，size64）：depth 1/4/8 → heap 896 B 不变，stack 160/288/608 B。


## AsyncFast（`-Fast`）

> 注意：本模式是 Async 持久挂起 vs AsyncFast 顺序执行完，功能不同；同功能帧位置 A/B 见
> `examples/bench/h750_chain`。以下只用来说明 TCB/栈的极端差异。

任务顺序执行、无 heap 迁移帧；AsyncFast 任务用 `Async_TaskCreateFast` 创建，TCB 在入口 wrapper
栈帧（每任务一次，32 B），旧堆 TCB 在任务开始时释放；本模式一次只运行一个 worker，
所以栈水位在旧值上 +32 B。heap peak 仍含创建阶段一次性分配的 N 个临时 TCB（40 B/个）：

| N/配置 | heap current/peak | stack used |
| --- | --- | --- |
| N=1 size64 d1 | 128/168 | 192 |
| N=2 | 128/208 | 192 |
| N=4 | 128/288 | 192 |
| N=8 | 136/456 | 192 |
| N=4 d4 | 128/288 | 432 |
| N=4 d8 | 128/288 | 752 |
| N=4 size256 | 128/288 | 384 |
| N=4 size1024 | 128/288 | 1152 |

FreeRTOS 私有栈对比见 [freertos_h750_ram](../freertos_h750_ram/README.md) 与
[docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)。


## Async/AsyncFast 同时挂起 + 交替退出（`-Alternate`）

2 轮：先建 N 个 AsyncFast 嵌套链并挂起，再在其边界下建 N 个 Async 并挂起；
全部 2N 个任务同时挂起。先唤醒最外层 F0（运行后重新挂起、不退出），再按
A0、F_last、A1、F_last-1… 交替退出；Fast 必须 LIFO。

理论：基线 `B` 为控制任务 heap 占用（实测 N=1 为 184 B，N≥2 为 192 B）；
Async 每任务 `40(TCB)+88+S+8(frame)`；AsyncFast 每任务帧和 TCB 都在共享栈
（TCB 32 B），创建瞬间仅一个 40 B 临时堆 TCB；
`peak = B + N*(136+S)`；结束后 `current=B`；2 轮分配次数 `2+6N`。

| N（S=64） | baseline/结束 | peak / 理论 | stack r1/r2 | mismatch |
| --- | --- | --- | --- | --- |
| 1 | 184 / 184 | 384 / 384 | 352 / 352 | 0 |
| 2 | 192 / 192 | 592 / 592 | 536 / 536 | 0 |
| 4 | 192 / 192 | 992 / 992 | 904 / 904 | 0 |
| 8 | 192 / 192 | 1792 / 1792 | 1640 / 1640 | 0 |

N=4：size16 peak800/stack664，size256 peak1760/stack1864，depth4 peak992/stack1024；
全部 mismatch=0；`stack_base` 前后一致。详见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md) §4.3。
