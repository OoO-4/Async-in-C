# Async v0.2 H750 DWT 实测结果

- 日期：2026-12-13
- 分支：`v0.2`（v0.2.1 候选，含字拷贝帧迁移优化 + 2..10 任务 Yield 测试）
- 板卡：STM32H750VBTX，HSI 64 MHz（实测 64000 DWT cycles / 1 ms tick）
- 加载：AXI SRAM（不写 Flash），结束后恢复原 Flash 复位向量 `0x08001581`
- 命令：`.\examples\bench\h750\run.ps1`
- 结果 magic `0x44575442`，CFSR `0x00000000`

## 常规测量

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| I-Cache / D-Cache | off / off | on / on |
| `Async_Now()` min/avg | 151 / 159 cycles | 62 / 66 cycles |
| TIM2 1ms ISR min/max | 44 / 154 cycles | 44 / 154 cycles |
| 任务切换（每 Yield） | 234 cycles（3.7 µs） | 68 cycles（1.1 µs） |
| 条件等待（Notify 唤醒） | 2054 cycles（32.1 µs） | 814 cycles（12.7 µs） |
| 延时等待（请求 2 ms） | 190906 cycles（2982.9 µs） | 191630 cycles（2994.2 µs） |
| 组合等待（1ms 通知 + 10ms 超时） | 128206 cycles（2003.2 µs） | 128105 cycles（2001.6 µs） |
| 时间戳压测 | 100000 次读取，0 回退，33 次重试，0 兜底 | 同左 |

## N 任务同时 Yield（每切换平均周期）

`n` 个 async 任务同时循环 Yield，测量 200 轮；周期数 / (200*n)。

| n | Cache 关 | Cache 开 |
| --- | --- | --- |
| 2 | 234 | 68 |
| 3 | 218 | 66 |
| 4 | 215 | 64 |
| 5 | 210 | 63 |
| 6 | 211 | 63 |
| 7 | 207 | 62 |
| 8 | 208 | 62 |
| 9 | 203 | 62 |
| 10 | 204 | 62 |

说明：延时类等待使用 16.16 时间戳 + 1 ms tick 判定，2 ms 请求实测约 3 ms（最多 +1 tick 量化）；
N 任务表与 FreeRTOS 同逻辑测试使用相同的 200 轮、相同任务数范围。
