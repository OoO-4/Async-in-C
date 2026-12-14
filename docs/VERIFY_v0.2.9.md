# v0.2.9 验证记录

> 历史版本测试记录；v0.2.10 的 AsyncFast TCB 栈上实验见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)。

日期：2026-12-14
基线：v0.2.8

## 变更

- `h750_stack` 新增 `-CodeItcm`：代码/向量表放 ITCM（0x00000000，64 KiB），
  数据/栈可按 `-Stack` 与 `-StaticTcm` 组合；启动 VTOR 改为指向链接后的向量表。
- 新增独立定时器基准 `examples/bench/h750_timer`：
  - 只运行定时器队列，无调度器/TIM2 中断；
  - 旧实现快照 `old/async_timer.c`，新实现为 `src/async_timer.c`；
  - 每次只启用一种 Cache 状态（单独构建运行），排除集成 pass 干扰。
- 重测旧/新定时器队列，替换集成 h750 的旧表；关闭旧 Cache 开关异常。

## ITCM / TCM 结果（Cache 关/开，cycles）

| 配置 | Yield | Async 帧入口+出口 | 跳板 | 维护（开） |
| --- | --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 235/69 | 413/129 | 1844/755 | 91 |
| ITCM 代码 + AXI 栈/静态 | 136/71 | 316/131 | 1198/731 | 92 |
| ITCM 代码 + DTCM 栈（静态 AXI） | 148/74 | 213/127 | 1001/733 | 0 |
| ITCM 代码 + DTCM 栈/静态 | 74/74 | 127/127 | 727/727 | 0 |

ITCM 代码占用约 5.2 KiB；ITCM+DTCM+静态 TCM 时 Cache 开/关数值相同。
详见 `examples/bench/h750_stack/RESULT.md`。

## 旧/新定时器队列（独立固件，32 节点，8 轮平均）

| 操作 | 旧队列 Cache 关/开 | 新队列 Cache 关/开 |
| --- | --- | --- |
| 插入 | 36 / 18 | 94 / 29 |
| 删除 | 125 / 44 | 647 / 245 |
| 到期 | 315 / 125 | 45 / 18 |
| NextDeadline | 741 / 283 | 52 / 19 |

- Cache 开对两者都更快；旧的 Cache 开关异常由独立测量关闭；
- 新队列 NextDeadline O(1)、到期便宜，但删除最早节点触发排序；
- 旧队列删除便宜、NextDeadline O(n)、到期排序贵。

## 同负载最小占用（`examples/bench/footprint`）

| 项 | Async | FreeRTOS | 差 |
| --- | --- | --- | --- |
| `.text` | 3572 B | 3740 B | −168 B |
| `.data` | 0 B | 8 B | −8 B |
| `.bss`（含 16 KiB heap） | 17028 B | 16680 B | +348 B |
| 合计 | 20600 B | 20428 B | +172 B |
| 非 heap `.bss` | 644 B | 296 B | +348 B |

差异主要是 3 个 AsyncWaitable（336 B）；内核静态约 280 B vs 280–296 B。旧完整基准表
（25144/23240 B）不是同负载比较。实测两边均完成：done=2、CFSR=0。

## FreeRTOS heap/stack 分离复核

- FreeRTOS `heap actual used`（heap_4，含 worker 私有栈/TCB/idle/控制）：N=4 5400 B；
- 主栈 MSP 用 16 KiB painting 测得 88 B（ISR/异常），所有 N/depth/size 配置相同；
- worker 私有栈 high-water 单列为 heap 内明细（N=4：alloc 176 words / high 134 words）；
- Async 共享栈 160 B（N=4），FreeRTOS 主栈 88 B；worker 栈已在 FreeRTOS heap 内，不重复加；
- 合计（N=4）：Async 1056 B、AsyncFast 448 B、FreeRTOS 5488 B。

## 同功能链式 A/B（帧位置）

- N=4 size64：Async heap peak 984 B / stack 176 B；AsyncFast heap peak 312 B / stack 744 B；
  heap 差 672 B = 4 个任务帧；stack 差 568 B；
- N=1..8：Async heap 每任务 +208 B、stack 恒 176 B；AsyncFast heap 每任务 +40 B、
  stack 每任务约 +160 B；全部 mismatch=0。

## 回归

| 测试 | 结果 |
| --- | --- |
| host / GCC / Zig | PASS（219、35/35、30/30） |
| QEMU lib / time | PASS |
| H750 Async 64/480 + FreeRTOS | PASS（旧数据重跑） |
| RAM 同时挂起交替 | PASS，mismatch=0 |
| TCM AXI/DTCM/StaticTcm/ITCM | PASS |
| 新旧定时器独立基准 | 4 种组合 PASS |
| Flash | PASS；镜像保留，不操作选项字节 |

详见 [docs/TEST_AUDIT.md](TEST_AUDIT.md)、[docs/RAM_REPORT.md](RAM_REPORT.md)、
[examples/bench/h750_stack/RESULT.md](../examples/bench/h750_stack/RESULT.md)、
[examples/bench/h750_timer/README.md](../examples/bench/h750_timer/README.md)。
