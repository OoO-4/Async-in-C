# Examples / test samples

本目录放 v0.2（v2.3 内核）的可运行测试样例。真机样例统一用 **RAM 加载**
（ST-LINK + GDB，不写 Flash），结果写入 AXI SRAM 固定地址，由 GDB 读回。

## `bench/h750` — Async DWT 基准

- `async` 自动按需堆帧（无每任务固定栈）；bench/peer/notifier 任务；
- 同一固件跑两遍：Cache 关 → 打开 I/D-Cache；
- 测量：`Async_Now`、任务切换、条件等待、2ms 延时等待、组合等待、时间戳单调性，
  以及 **2~10 个任务同时 Yield** 的每切换平均周期；
- 构建/运行：

```powershell
.\examples\bench\h750\build.ps1
.\examples\bench\h750\run.ps1
```

## `bench/freertos_h750` — FreeRTOS 同逻辑对比

- FreeRTOS-Kernel `f388a5c`（ARM_CM7/r0p1、heap_4，见 `third_party/FreeRTOS-Kernel`）；
- 相同的四类等待 + 相同的 2~10 任务 Yield 测试；bench/peer/worker 使用**相同优先级**；
- 构建/运行：

```powershell
.\examples\bench\freertos_h750\build.ps1
.\examples\bench\freertos_h750\run.ps1
```

## `bench/h750_stack` — 共享栈 DTCM vs D-Cache

- 同一 `asyncFast`/共享栈运行时分别使用 AXI SRAM（D-Cache）和 DTCM 栈；
- 测快速任务切换、`async` 自动堆帧入口/出口、GCC 内嵌函数跳板；
- AXI + D-Cache 下栈上跳板需要 clean/invalidate（约 91 cycles）；DTCM 无需维护；
- 运行：`.\examples\bench\h750_stack\run.ps1 -Stack axi` 或 `-Stack dtcm`；
- 详细数据见该目录 `RESULT.md`。

## 占用对比（RAM 加载 ELF，heap 16 KiB，Cortex-M7，`arm-none-eabi-size`）

| 项 | Async v0.2（含优化） | FreeRTOS（同逻辑） |
| --- | --- | --- |
| `.text` | 5740 B | 6356 B |
| `.data` | 4 B | 12 B |
| `.bss`（含 16 KiB heap） | 17352 B | 16840 B |
| 合计 | 23096 B | 23208 B |

## 真机实测（STM32H750，HSI 64 MHz，DWT CYCCNT）

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 234 / 68 cycles | 351 / 91 cycles |
| 条件等待唤醒 | 2054 / 814 cycles | 3670 / 1849 cycles |
| 延时等待 2ms | 190906 / 191630 cycles | 127936 / 127957 cycles |
| 组合等待 1ms+10ms | 128206 / 128105 cycles | 63180 / 63612 cycles |

### 2~10 任务同时 Yield（每切换平均周期，Cache 关/开）

| n | Async | FreeRTOS |
| --- | --- | --- |
| 2 | 234 / 68 | 349 / 188 |
| 3 | 218 / 66 | 350 / 188 |
| 4 | 215 / 64 | 352 / 189 |
| 5 | 210 / 63 | 353 / 190 |
| 6 | 211 / 63 | 352 / 190 |
| 7 | 207 / 62 | 352 / 190 |
| 8 | 208 / 62 | 355 / 190 |
| 9 | 203 / 62 | 354 / 190 |
| 10 | 204 / 62 | 354 / 190 |

> Async 的延时等待受 1ms tick 量化影响（2ms 请求实测约 3ms）；FreeRTOS `vTaskDelay`
> 按整数 tick 计数（2ms≈2ms）。该差异是超时语义，不是 CPU 开销。
> 详细数据见各 benchmark 目录的 `RESULT.md`。

`examples/STM32H750VBTX` 仍是 v0.1 接口的原理示例；v0.2 的可运行测试样例以本目录为准。
