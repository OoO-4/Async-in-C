# v0.2.2 验证与性能记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-13
分支：`v0.2`（相对稳定；在 v0.2.1 基础上合入定时器队列/Yield/忙等优化与 480 MHz 测试）
目标板：STM32H750VBTX（ST-LINK/V2），所有固件 RAM 加载、不写 Flash。

## 1. 功能回归

| 层级 | 命令 | 结果 |
| --- | --- | --- |
| host | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC 矩阵 | `tests\compile\matrix-gcc.ps1` | 35/35 |
| Zig/clang 矩阵 | `tests\compile\matrix.ps1` | 30/30（仅编译） |
| QEMU 调度/等待 | `tests\qemu\an385_lib\run.ps1` | PASS |
| QEMU 时间戳 | `tests\qemu\an385_time\run.ps1` | PASS（约 3800 万读，0 回退） |
| QEMU 骨架 | `tests\qemu\an385\run.ps1` | PASS |
| H750 Async 64/480 | `examples\bench\h750\run.ps1 [-Clock480]` | PASS，CFSR=0 |
| H750 FreeRTOS 64/480 | `examples\bench\freertos_h750\run.ps1 [-Clock480]` | PASS，CFSR=0 |
| DTCM / 跳板 | `examples\bench\h750_stack\run.ps1 -Stack axi/dtcm` | PASS，CFSR=0 |

## 2. 本轮优化

| 优化 | 实测 | 处理 |
| --- | --- | --- |
| 定时器队列：无序头=最早、O(1) 头插/尾插、头被消费时排序合并、缓存式归并 | `NextDeadline` O(1)；删除/到期 Cache 开显著下降 | 已合入 |
| deadline < 下一 tick 时系统任务忙等 | 2ms 等待 2983→2021 µs；组合等待 2003→1063 µs；抖动收敛 | 已合入 |
| Yield 队头→队尾专用旋转（替代通用 remove/insert + PickNext 重置） | Yield 233/68→191/62 cycles；N 任务 234/68→201/61 | 已合入 |
| 直接删除 Yield 的 remove/insert | QEMU 任务计数异常 + HardFault；顺序/唤醒语义被破坏 | 否决，改为旋转 |

## 3. 64 MHz 结果

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换 | 191 / 62 | 350 / 91 |
| 条件等待唤醒 | 2048 / 836 | 3670 / 1849 |
| 延时 2 ms | 129345 / 128512 | 127933 / 127960 |
| 组合等待 | 68054 / 65616 | 63176 / 63607 |
| 2ms 抖动 min/max | 129415/129465；128508/128572 | — |

N 任务 Yield（Cache 关/开）：Async n=2 201/61，n=10 172/56；
FreeRTOS n=2 349/188，n=10 354/190。

## 4. 480 MHz 结果

配置：HSI 64 MHz → PLL1 M=8/N=120/P=2 = 480 MHz；HCLK 240 MHz；TIM2 60 MHz 计数。

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换 | 346 / 64 | 526 / 90 |
| 条件等待唤醒 | 3217 / 872 | 5511 / 1984 |
| 延时 2 ms | 962378 / 960526 | 959874 / 959969 |
| 组合等待 | 486608 / 481612 | 478751 / 479608 |
| 2ms 抖动 min/max | 962188/962280；960529/960572 | — |

## 5. 软件定时器操作（32 节点乱序增删，8 轮平均，64 MHz）

| 操作 | 旧队列 关/开 | 新队列 关/开 |
| --- | --- | --- |
| 插入 | 52 / 330 | 87 / 54 |
| 删除（含最早节点提前删） | 22 / 126 | 31 / 19 |
| 到期（排序+摘取） | 125 / 648 | 657 / 52 |
| NextDeadline | 48 / 282 | 253 / 19 |

旧队列 Cache 开数据受遍历/代码布局影响偏大，作为趋势对比；更严格隔离测量待后续补充。
新队列 `NextDeadline` O(1)，删除/到期在 Cache 开时明显下降。

## 6. 产物

- Async 数据：[`examples/bench/h750/RESULT.md`](../examples/bench/h750/RESULT.md)
- FreeRTOS 数据：[`examples/bench/freertos_h750/RESULT.md`](../examples/bench/freertos_h750/RESULT.md)
- DTCM/跳板：[`examples/bench/h750_stack/RESULT.md`](../examples/bench/h750_stack/RESULT.md)
- 优化记录：[`docs/PERF.md`](PERF.md)
