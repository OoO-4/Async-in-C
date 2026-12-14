# Examples / test samples

本目录放 v0.2 的可运行测试样例。真机样例统一用 **RAM 加载**（ST-LINK + GDB，不写 Flash）。

## `bench/h750` — Async DWT 基准

- `Async` 自动按需堆帧；有序/无序软件定时器；deadline 早于下一 tick 时忙等；
- 同一固件 Cache 关/开两遍；
- 测：`Async_Now`、任务切换、条件等待、2ms 延时抖动、组合等待、时间戳、
  **2~10 任务同时 Yield**、**32 节点乱序定时器增删**；
- 480 MHz：`run.ps1 -Clock480`（HSI PLL 480 MHz，TIM2 60 MHz 计数）。

## `bench/h750_ram` / `freertos_h750_ram` — RAM 水位线对比

- `h750_ram` 支持 `-Fast`：Async 自动堆帧 vs AsyncFast 共享栈；
- 任务数量/深度/体型参数化；`run.ps1 -TaskCount N -TaskDepth D -TaskSize S [-Fast]`；
- FreeRTOS 用 `xTaskCreate` 私有栈 + heap_4，测 heap 已用和
  `uxTaskGetStackHighWaterMark`；
- 交替模式 `-Alternate`：N 个 Async + N 个 Fast 同时挂起后交替退出；检查 current 回基线、peak 对理论；
- 详细理论/实测见 [docs/RAM_REPORT.md](../docs/RAM_REPORT.md) 与 [docs/TEST_AUDIT.md](../docs/TEST_AUDIT.md)。

## `bench/freertos_h750` — FreeRTOS 同逻辑对比

- FreeRTOS-Kernel `f388a5c`（ARM_CM7/r0p1、heap_4）；
- 相同等待与 2~10 任务 Yield 测试；peer/worker 与 bench 同优先级；
- 480 MHz：`run.ps1 -Clock480`（FreeRTOSConfig 的 `configCPU_CLOCK_HZ` 由构建参数覆盖）。

## `bench/h750_stack` — 共享栈 DTCM vs D-Cache / 内嵌函数跳板

- AXI SRAM 共享栈（D-Cache）vs DTCM 共享栈；
- AXI + D-Cache 开时栈上 GCC nested-function 跳板需 clean/invalidate（约 91 cycles）；
  DTCM 无需维护，跳板直接执行；
- 运行：`run.ps1 -Stack axi` / `-Stack dtcm`；静态变量/heap 一起放 DTCM：`-Stack dtcm -StaticTcm`。

## `bench/h750_flash` — Flash 简单运行测试

- 代码/向量表在内部 Flash 0x08000000，栈/结果在 AXI SRAM；
- 运行 `run.ps1` 自动备份原 Flash、编程、运行、读取结果并写回备份；
- 实测 `magic=0x464C4153`，CFSR=0，yields=10，waiter/notify 完成。

## 64 MHz 实测摘要

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 191 / 62 | 350 / 91 |
| 条件等待唤醒 | 2048 / 836 | 3670 / 1849 |
| 延时等待 2ms | 129345 / 128512 | 127933 / 127960 |
| 组合等待 1ms+10ms | 68054 / 65616 | 63176 / 63607 |

2ms 延时抖动（8 次 min/max）：Async 129415/129465（Cache 关）、128508/128572（Cache 开）。

## 480 MHz 实测摘要

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 346 / 64 | 526 / 90 |
| 条件等待唤醒 | 3217 / 872 | 5511 / 1984 |
| 延时等待 2ms | 962378 / 960526 | 959874 / 959969 |
| 组合等待 1ms+10ms | 486608 / 481612 | 478751 / 479608 |

## 软件定时器（32 节点乱序增删，8 轮平均，64 MHz）

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 52 / 330 | 87 / 54 |
| 删除（含最早节点提前删除） | 22 / 126 | 31 / 19 |
| 到期（排序+摘取） | 125 / 648 | 657 / 52 |
| NextDeadline | 48 / 282 | 253 / 19 |

> **注意：旧队列对比表存疑**：Cache 关的 NextDeadline=48 cycles 低于 32 节点 O(n) 扫描的
> 理论下限；该表只用于说明算法趋势，不作精确倍数结论。详见 [docs/TEST_AUDIT.md](../docs/TEST_AUDIT.md)。

## 占用（RAM 加载 ELF，含全部基准代码，非纯内核）

| 项 | Async | FreeRTOS |
| --- | --- | --- |
| `.text` | 6572 B | 6388 B |
| `.data` | 4 B | 12 B |
| `.bss` | 18568 B | 16840 B |
| 合计 | 25144 B | 23240 B |

`examples/STM32H750VBTX` 仍是 v0.1 原理示例；v0.2 的可运行测试样例以本目录为准。
