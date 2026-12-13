# Async v2.2 H750 DWT 实测结果

- 日期：2026-12-13
- 板卡：STM32H750VBTX，HSI 64 MHz（实测 64000 DWT cycles / 1 ms tick）
- 加载：AXI SRAM（不写 Flash），结束后恢复原 Flash 复位向量 `0x08001581`
- 命令：`.\examples\bench\h750\run.ps1`
- 结果 magic `0x44575442`，CFSR `0x00000000`

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| `Async_Now()` min/avg | 152 / 155 cycles | 63 / 65 cycles |
| TIM2 1ms ISR min/max | 44 / 154 cycles | 44 / 154 cycles |
| 任务切换（每 Yield） | 181 cycles（2.8 µs） | 60 cycles（0.9 µs） |
| 条件等待（Notify 唤醒） | 1257 cycles（19.6 µs） | 529 cycles（8.3 µs） |
| 延时等待（请求 2 ms） | 191870 cycles（2998 µs） | 191958 cycles（2999 µs） |
| 组合等待（1ms 通知 + 10ms 超时） | 128719 cycles（2011 µs） | 128268 cycles（2004 µs） |
| 时间戳压测 | 100000 次读取，0 回退，11 次重试，0 兜底 | 同左 |

说明：延时类等待使用 16.16 时间戳 + 1 ms tick 判定，起点余数会使实际唤醒落在下一
tick 边界，故 2 ms 请求实测约 3 ms、1 ms 通知约 2 ms（最多 +1 tick 量化）。
