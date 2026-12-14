# v0.2.1 验证与性能记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-13
分支：`v0.2`（相对稳定分支；在 v0.2.0 基础上合入字拷贝帧迁移优化与新增测试）
目标板：STM32H750VBTX（HSI 64 MHz，ST-LINK/V2），所有固件 RAM 加载、不写 Flash。

## 1. 功能验证（完整回归）

| 层级 | 命令 | 结果 |
| --- | --- | --- |
| host 单测 | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC 编译矩阵 | `tests\compile\matrix-gcc.ps1` | 35/35（M0/M0+/M3/M4/M7 × 7 源） |
| Zig/clang 编译矩阵 | `tests\compile\matrix.ps1` | 30/30（仅编译；`Async` 帧迁移运行仅 GCC） |
| QEMU 调度/等待 | `tests\qemu\an385_lib\run.ps1` | PASS（Yield/Notify/超时/组合/静态 TCB/`Async` 帧迁移/`AsyncFast` 嵌套 LIFO） |
| QEMU 时间戳竞争 | `tests\qemu\an385_time\run.ps1` | PASS（约 4600–5100 万次读取，0 回退，随宿主负载波动） |
| QEMU 板级骨架 | `tests\qemu\an385\run.ps1` | PASS |
| 真机 Async | `examples\bench\h750\run.ps1` | PASS，CFSR=0 |
| 真机 FreeRTOS | `examples\bench\freertos_h750\run.ps1` | PASS，CFSR=0 |
| 真机 DTCM/跳板 | `examples\bench\h750_stack\run.ps1`（AXI/DTCM） | PASS，CFSR=0 |

## 2. 性能对比（Async v0.2 vs FreeRTOS 同逻辑）

STM32H750，DWT CYCCNT，Cache 关/开：

| 项目 | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 任务切换（每 Yield） | 234 / 68 cycles | 351 / 91 cycles（同优先级 taskYIELD） |
| 条件等待唤醒 | 2054 / 814 cycles | 3670 / 1849 cycles |
| 延时等待 2 ms | 190906 / 191630 cycles | 127936 / 127957 cycles |
| 组合等待 1 ms+10 ms | 128206 / 128105 cycles | 63180 / 63612 cycles |
| `Async_Now()` min/avg | 151/159 → 62/66 cycles | — |

延时差异来自 Async 的 16.16 时间戳 + 1 ms tick 量化（2 ms 请求可能到下一 tick），
FreeRTOS `vTaskDelay` 按整数 tick 计数；不是 CPU 执行开销。

## 3. 2~10 任务同时 Yield（每切换平均周期）

| n | Async Cache 关/开 | FreeRTOS Cache 关/开 |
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

FreeRTOS peer/worker 与 bench 同为优先级 2；最初使用低优先级会得到虚假低开销数据。

## 3.1 RAM/ROM（heap 16 KiB，`arm-none-eabi-size`）

| 项 | Async v0.2 | FreeRTOS |
| --- | --- | --- |
| `.text` | 5740 B | 6356 B |
| `.data` | 4 B | 12 B |
| `.bss` | 17352 B | 16840 B |
| 合计 | 23096 B | 23208 B |

## 4. 共享栈 DTCM vs D-Cache / 内嵌函数跳板

| 项目 | AXI Cache 关 | AXI Cache 开 | DTCM Cache 关 | DTCM Cache 开 |
| --- | --- | --- | --- | --- |
| 快速任务 Yield | 249 | 73 | 239 | 75 |
| `Async` 入口+出口 | 400 | 129 | 317 | 127 |
| 跳板等待路径 | 2043 | 822 | 1836 | 821 |
| 跳板 D-Cache 维护 | 0 | 91 | 0 | 0 |

结论：
- AXI 栈 + D-Cache 开时，GCC 内嵌函数跳板在栈上生成，直接执行会触发
  `CFSR=0x00010000`（UNALIGNED）；需 clean D-Cache + invalidate I-Cache（约 91 cycles）。
- DTCM 不受 D-Cache 影响，跳板无需维护即可执行；回调命中/完成正常。
- DTCM 共享栈 + async 自动堆帧（AXI heap）可共存。

## 5. 本轮性能优化

| 优化 | 结果 | 处理 |
| --- | --- | --- |
| `Async` 帧迁移拷贝：逐字节 → 字拷贝 + 4 字展开 | 入口+出口 1208→455 cycles（Cache 关）、325→138（Cache 开），约 2.6×/2.4× | 已合入 v0.2 |
| 删除 Yield 的 remove/insertBefore 链表操作 | QEMU 任务计数 38/60 后 HardFault，调度顺序被破坏 | **否决并回退** |
| 单槽堆帧缓存 | 帧入口+出口 455→523 cycles（Cache 关），更慢 | 否决 |

## 6. 产物

- Async 结果：[`examples/bench/h750/RESULT.md`](../examples/bench/h750/RESULT.md)
- FreeRTOS 结果：[`examples/bench/freertos_h750/RESULT.md`](../examples/bench/freertos_h750/RESULT.md)
- DTCM/跳板结果：[`examples/bench/h750_stack/RESULT.md`](../examples/bench/h750_stack/RESULT.md)
- 性能实验记录：[`docs/PERF.md`](PERF.md)
- 解析器：各 benchmark 目录 `run.ps1`（结果 magic `0x44575442`，CFSR 应为 0）
