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
| `.text` | 4696 B | 6160 B |
| `.data` | 4 B | 12 B |
| `.bss`（含 16 KiB heap） | 17288 B | 16768 B |
| 合计 | 21988 B | 22940 B |

说明：两者应用逻辑接近但不完全相同（Async 版含时间戳单调性统计）；该表用于量级对比，
真机耗时数据待 ST-LINK 恢复后用 `run.ps1` 采集。

## 当前硬件状态

本机 ST-LINK 连续调试后出现 `DEV_USB_COMM_ERR`，设备管理器中探针消失；重新插拔 USB 后
重新运行上述 `run.ps1` 即可。`examples/STM32H750VBTX` 仍为 v1 示例，迁移到 v2 的工作
将在后续提交中完成。
