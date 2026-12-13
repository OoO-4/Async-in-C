# H750 RAM 分配 / 水位线测试

- build/run：`build.ps1 -TaskCount N -TaskDepth D -TaskSize S`、`run.ps1 -TaskCount ...`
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
