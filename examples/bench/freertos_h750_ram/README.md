# FreeRTOS RAM 占用对比测试（v0.2.9 重测）

- heap_4，`configTOTAL_HEAP_SIZE = 64 KiB`；
- 每个 worker 用 `xTaskCreate` 私有栈：
  `TASK_STACK_WORDS = (TASK_SIZE + TASK_DEPTH*128 + 512)/4`；
- 结果：heap 已用/剩余、最小剩余、`uxTaskGetStackHighWaterMark`；
- 运行：`build.ps1 -TaskCount N -TaskDepth D -TaskSize S`，`run.ps1 -TaskCount ...`。

## 实测

| 配置 | heap used | stack alloc words | high-water words |
| --- | --- | --- | --- |
| N=1, size64, depth1 | 3024 | 176 | 134 |
| N=2 | 3816 | 176 | 134 |
| N=4 | 5400 | 176 | 134 |
| N=8 | 8568 | 176 | 134 |
| N=4, depth4 | 6936 | 272 | 170 |
| N=4, depth8 | 8984 | 400 | 218 |
| N=4, size256 | 6168 | 224 | 134 |
| N=4, size1024 | 9240 | 416 | 134 |

对比结论见 [docs/RAM_REPORT.md](../../../docs/RAM_REPORT.md)：
FreeRTOS 每个任务都保留完整私有栈；AsyncFast 只保留 TCB 并共享栈，
但 AsyncFast 要求严格 LIFO。
