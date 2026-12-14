# H750 RAM 分配 / 水位线测试

- build/run：`build.ps1 -TaskCount N -TaskDepth D -TaskSize S [-Fast]`、`run.ps1 ...`
- 记录 heap 当前/峰值/分配次数、单次最大分配、共享栈 painting 水位；
- 任务模型：worker 带 `TASK_SIZE` 本地数组、`TASK_DEPTH` 层递归，挂起 60s；
- 完整理论分析、实测表格、Flash 测试见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)。

## 实测摘要（TASK_DEPTH=1，TASK_SIZE=64）

| N | heap current/peak | allocs | maxalloc | stack used |
| --- | --- | --- | --- | --- |
| 1 | 320 / 320 | 4 | 144 | 160 |
| 2 | 512 / 512 | 6 | 144 | 160 |
| 4 | 896 / 896 | 10 | 144 | 160 |
| 8 | 1672 / 1672 | 18 | 144 | 160 |

任务体型（N=4）：TASK_SIZE 16/64/256/1024 → heap 704/896/1664/4736 B，
maxalloc 96/144/336/1104 B，stack 120/160/352/1120 B。

任务深度（N=4，size64）：depth 1/4/8 → heap 896 B 不变，stack 160/288/608 B。


## AsyncFast（`-Fast`）

任务顺序执行、无 heap 迁移帧；N 增加只增加 TCB（每任务 40 B，含 allocator 头），
共享栈峰值由单任务 depth/size 决定：

| N/配置 | heap current/peak | stack used |
| --- | --- | --- |
| N=1 size64 d1 | 128/168 | 160 |
| N=2 | 128/208 | 160 |
| N=4 | 128/288 | 160 |
| N=8 | 136/456 | 160 |
| N=4 d4 | 128/288 | 400 |
| N=4 d8 | 128/288 | 720 |
| N=4 size256 | 128/288 | 352 |
| N=4 size1024 | 128/288 | 1120 |

FreeRTOS 私有栈对比见 [freertos_h750_ram](../freertos_h750_ram/README.md) 与
[docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)。


## Async/AsyncFast 交替完成（`-Alternate`）

每轮 Async 一批、AsyncFast 一批，共 3 轮；worker run-to-completion。
基线 `B=160 B`（控制 TCB+帧+头）；Async 批峰值 `B + 40N + 56 + TASK_SIZE`，
Fast 批峰值 `B + 40N`，每批结束 current 回到 `B`。

| N（S=64） | Async peak / 理论 | Fast peak / 理论 | current | mismatch |
| --- | --- | --- | --- | --- |
| 1 | 320 / 320 | 200 / 200 | 160 | 0 |
| 2 | 360 / 360 | 240 / 240 | 160 | 0 |
| 4 | 440 / 440 | 320 / 320 | 160 | 0 |
| 8 | 600 / 600 | 480 / 480 | 160 | 0 |

TASK_SIZE=16/64/256 时 Async peak=392/440/632（理论一致）；depth=4 时 stack=400，
heap 不变。详见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md) §4.3。
