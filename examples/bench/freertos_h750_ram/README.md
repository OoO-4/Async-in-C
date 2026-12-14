# FreeRTOS RAM 占用对比测试（v0.2.9 重测）

- heap_4，`configTOTAL_HEAP_SIZE = 64 KiB`；
- 每个 worker 用 `xTaskCreate` 私有栈：
  `TASK_STACK_WORDS = (TASK_SIZE + TASK_DEPTH*128 + 512)/4`；
- 结果：heap 已用/剩余、最小剩余、`uxTaskGetStackHighWaterMark`；
- 运行：`build.ps1 -TaskCount N -TaskDepth D -TaskSize S`，`run.ps1 -TaskCount ...`。

## 实测

| 配置 | heap actual used | worker stack alloc/high (words, heap-allocated) | main stack MSP used |
| --- | --- | --- | --- |
| N=1, size64, depth1 | 3024 | 176 / 134 | 88 B |
| N=2 | 3816 | 176 / 134 | 88 B |
| N=4 | 5400 | 176 / 134 | 88 B |
| N=8 | 8568 | 176 / 134 | 88 B |
| N=4, depth4 | 6936 | 272 / 170 | 88 B |
| N=4, depth8 | 8984 | 400 / 218 | 88 B |
| N=4, size256 | 6168 | 224 / 134 | 88 B |
| N=4, size1024 | 9240 | 416 / 134 | 88 B |

**口径说明**：`heap actual used` 是 heap_4 实际占用，已包含 worker 私有栈、TCB、idle/控制任务；
`worker stack alloc/high` 是 `uxTaskGetStackHighWaterMark` 的私有栈明细（其内存已在 heap 中，
不要重复加到 heap）。`main stack MSP used` 是用 painting 测得的 **主栈（MSP，异常/ISR）** 水位，
32 节点/8 深度/1024 体型下均为 88 B，不含 worker 私有栈。
Async/AsyncFast 的任务运行在共享主栈上，因此其 stack 水位包含任务+ISR；FreeRTOS worker 在 PSP
私有栈，heap 已包含该部分。详见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)。
