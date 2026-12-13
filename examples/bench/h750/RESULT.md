# Async v2.3 H750 DWT 实测结果

- 日期：2026-12-13
- 板卡：STM32H750VBTX，HSI 64 MHz（实测 64000 DWT cycles / 1 ms tick）
- 加载：AXI SRAM（不写 Flash），结束后恢复原 Flash 复位向量 `0x08001581`
- 命令：`.\examples\bench\h750\run.ps1`
- 结果 magic `0x44575442`，CFSR `0x00000000`

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| `Async_Now()` min/avg | 159 / 162 cycles | 62 / 66 cycles |
| TIM2 1ms ISR min/max | 44 / 154 cycles | 44 / 154 cycles |
| 任务切换（每 Yield） | 233 cycles（3.6 µs） | 68 cycles（1.1 µs） |
| 条件等待（Notify 唤醒） | 2621 cycles（41.0 µs） | 1003 cycles（15.7 µs） |
| 延时等待（请求 2 ms） | 188975 cycles（2952.6 µs） | 190953 cycles（2983.5 µs） |
| 组合等待（1ms 通知 + 10ms 超时） | 127013 cycles（1984.5 µs） | 127665 cycles（1994.7 µs） |
| 时间戳压测 | 100000 次读取，0 回退，39 次重试，0 兜底 | 同左 |

说明：延时类等待使用 16.16 时间戳 + 1 ms tick 判定，起点余数会使实际唤醒落在下一
tick 边界，故 2 ms 请求实测约 3 ms、1 ms 通知约 2 ms（最多 +1 tick 量化）。
