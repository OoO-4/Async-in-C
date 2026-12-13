# Examples / test samples

本目录放 v2.2 的可运行测试样例。真机样例统一用 **RAM 加载**（ST-LINK + GDB，不写 Flash），
结果写入 AXI SRAM 固定地址，由 GDB 读回；这样不会破坏板上原有固件。

## `bench/h750` — Async 库 DWT 基准

- 每任务私有栈；三任务（bench/peer/notifier）；
- 同一固件跑两遍：Cache 关 → 打开 I/D-Cache；
- 测量：`Async_Now`、两任务 Yield 单次切换、条件等待（Notify）、2ms 延时等待、
  1ms 通知 + 10ms 组合等待、时间戳单调性；
- 构建/运行：

```powershell
.\examples\bench\h750\build.ps1
.\examples\bench\h750\run.ps1       # 需 ST-LINK + 目标板
```

## `bench/freertos_h750` — FreeRTOS 同逻辑对比

- FreeRTOS-Kernel `f388a5c`（ARM_CM7/r0p1、heap_4，见 `third_party/FreeRTOS-Kernel`）；
- 同样的四类测量（taskYIELD / 二值信号量 / vTaskDelay / 信号量+超时），Cache 关/开；
- 构建/运行：

```powershell
.\examples\bench\freertos_h750\build.ps1
.\examples\bench\freertos_h750\run.ps1
```

## 占用对比（同 heap 16 KiB、任务栈 1 KiB、Cortex-M7，`arm-none-eabi-size`）

| 项 | Async v2.2 | FreeRTOS（同逻辑） |
| --- | --- | --- |
| `.text` | 4876 B | 6160 B |
| `.data` | 4 B | 12 B |
| `.bss`（含 16 KiB heap） | 17288 B | 16768 B |
| 合计 | 22168 B | 22940 B |

说明：两者应用逻辑接近但不完全相同（Async 版含时间戳单调性统计）；该表用于量级对比，
真机耗时数据待 ST-LINK 恢复后用 `run.ps1` 采集。

## 真机实测（STM32H750，HSI 64 MHz，DWT CYCCNT）

| 项目 | Async v2.2 Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 181 / 60 cycles | 188 / 91 cycles |
| 条件等待唤醒 | 1257 / 529 cycles | 3685 / 1848 cycles |
| 延时等待 2ms | 191870 / 191958 cycles | 127914 / 127956 cycles |
| 组合等待 1ms+10ms | 128719 / 128268 cycles | 63275 / 63693 cycles |

> Async 的延时等待受 1ms tick 量化影响（2ms 请求实测约 3ms）；FreeRTOS vTaskDelay 按
> 整数 tick 计数（2ms≈2ms）。该差异是超时语义，不是 CPU 开销。详见仓库根 README §6.2。

`examples/STM32H750VBTX` 仍为 v1 示例，迁移到 v2 的工作将在后续提交中完成。
