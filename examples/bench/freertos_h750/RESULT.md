# FreeRTOS 同逻辑 H750 DWT 实测结果

- 日期：2026-12-13
- 板卡：STM32H750VBTX，HSI 64 MHz（SysTick 1 ms，实测 64000 DWT cycles / tick）
- Kernel：FreeRTOS-Kernel `f388a5c`，`portable/GCC/ARM_CM7/r0p1`，heap_4
- 加载：AXI SRAM（不写 Flash），结束后恢复原 Flash 复位向量 `0x08001581`
- 命令：`.\examples\bench\freertos_h750\run.ps1`
- 结果 magic `0x44575442`，CFSR `0x00000000`

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| SysTick 1ms ISR min/max | 73 / 492 cycles | 73 / 492 cycles |
| 任务切换（每 taskYIELD） | 188 cycles（2.9 µs） | 91 cycles（1.4 µs） |
| 条件等待（二值信号量） | 3685 cycles（57.6 µs） | 1848 cycles（28.9 µs） |
| `vTaskDelay(2ms)` | 127914 cycles（1999 µs） | 127956 cycles（1999 µs） |
| 组合等待（1ms 通知 + 10ms 超时） | 63275 cycles（989 µs） | 63693 cycles（995 µs） |

说明：`vTaskDelay` 按整数 tick 计数，2 ms 请求实测约 2 ms；与 Async 的 16.16 时间戳
超时语义不同，对比时不应把该差值当作 CPU 开销。
