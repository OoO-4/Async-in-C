# v0.2.8 验证记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-14
基线：v0.2.7

## 本轮改动

- Async/AsyncFast 交替测试改为 **2N 任务同时挂起**：Fast 嵌套链 F0..F_last，再在其
  边界下创建 N 个 Async；F0 非 FIFO 先运行不退出，随后 A0/F_last/A1/F_last-1 交替退出。
- 修复系统任务覆盖 Fast 帧的问题：
  - system 切换到当前 `stack_base`；
  - 非栈顶 Fast 使用当前边界；
  - 栈顶 Fast 恢复上次保存的 SP。
- `h750_stack` 新增 `-StaticTcm`：`.data/.bss`（含 64KiB heap）放 DTCM。
- 重跑旧版本数据：H750 Async 64/480、FreeRTOS 64/480、FreeRTOS RAM、Async/Fast RAM。

## 交替结果（2 轮）

| N（S=64） | baseline/current | peak/理论 | stack r1/r2 | mismatch |
| --- | --- | --- | --- | --- |
| 1 | 184/184 | 424/424 | 320/320 | 0 |
| 2 | 192/192 | 672/672 | 472/472 | 0 |
| 4 | 192/192 | 1152/1152 | 776/776 | 0 |
| 8 | 192/192 | 2112/2112 | 1384/1384 | 0 |

N=4：S=16 peak960/stack536，S=256 peak1920/stack1736，depth4 peak1152/stack896；
`stack_base` 前后均为 0x2407FFD0。

## TCM（最新）

| 项目 | AXI 关/开 | DTCM 栈 关/开 | DTCM 栈+静态 TCM 关/开 |
| --- | --- | --- | --- |
| fast/async Yield | 235 / 69 | 225 / 72 | 169 / 72 |
| Async 入口+出口 | 413 / 129 | 316 / 127 | 239 / 127 |
| 嵌套跳板 | 1844 / 755 | 1643 / 757 | 1340 / 750 |
| 跳板维护 | 0 / 91 | 0 / 0 | 0 / 0 |

## 回归

| 测试 | 结果 |
| --- | --- |
| host | 219 checks |
| GCC / Zig | 35/35、30/30 |
| QEMU lib / time | PASS（含 fast 嵌套/乱序退出） |
| H750 Async 64/480 | PASS |
| FreeRTOS 64/480 | PASS |
| FreeRTOS RAM 矩阵 | PASS |
| Async/Fast RAM 持久矩阵 | PASS |
| TCM AXI/DTCM/StaticTcm | PASS |
| Flash | PASS；镜像保留 |

详细分析：[docs/TEST_AUDIT.md](TEST_AUDIT.md)、[docs/RAM_REPORT.md](RAM_REPORT.md)、
[examples/bench/h750_stack/RESULT.md](../examples/bench/h750_stack/RESULT.md)。
