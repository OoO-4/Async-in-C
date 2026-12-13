# FreeRTOS 同逻辑 H750 DWT 实测结果

- 日期：2026-12-13
- 分支：`v0.2`
- 板卡：STM32H750VBTX，HSI 64 MHz（SysTick 1 ms，实测 64000 DWT cycles / tick）
- Kernel：FreeRTOS-Kernel `f388a5c`，`portable/GCC/ARM_CM7/r0p1`，heap_4
- 加载：AXI SRAM（不写 Flash），结束后恢复原 Flash 复位向量 `0x08001581`
- 命令：`.\examples\bench\freertos_h750\run.ps1`
- 结果 magic `0x44575442`，CFSR `0x00000000`

## 常规测量

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| SysTick 1ms ISR min/max | 73 / 487 cycles | 73 / 487 cycles |
| 任务切换（每 taskYIELD） | 351 cycles（5.5 µs） | 91 cycles（1.4 µs） |
| 条件等待（二值信号量） | 3670 cycles（57.3 µs） | 1849 cycles（28.9 µs） |
| `vTaskDelay(2ms)` | 127936 cycles（1999 µs） | 127957 cycles（1999.3 µs） |
| 组合等待（1ms 通知 + 10ms 超时） | 63180 cycles（987.2 µs） | 63612 cycles（993.9 µs） |

## N 任务同时 Yield（每 taskYIELD 平均周期）

bench、peer、worker 任务均为**相同优先级 2**（否则 FreeRTOS 的 taskYIELD 不会切到低优先级任务，
会得到虚假的低开销数据）；200 轮；周期数 / (200*n)。

| n | Cache 关 | Cache 开 |
| --- | --- | --- |
| 2 | 349 | 188 |
| 3 | 350 | 188 |
| 4 | 352 | 189 |
| 5 | 353 | 190 |
| 6 | 352 | 190 |
| 7 | 352 | 190 |
| 8 | 355 | 190 |
| 9 | 354 | 190 |
| 10 | 354 | 190 |

说明：`vTaskDelay` 按整数 tick 计数，2 ms 请求实测约 2 ms；与 Async 的 16.16 时间戳超时语义不同，
对比时不应把该差值当作 CPU 开销。
