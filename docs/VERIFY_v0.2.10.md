# v0.2.10 验证记录：AsyncFast TCB 也放进共享栈

日期：2026-12-14
基线：v0.2.9（已推送 `7e82cc2`，tag `v0.2.9`）

## 变更

- `AsyncFast` 任务首次进入时，把创建时分配的临时堆 TCB 迁移到任务帧内的
  `AsyncFastTcbStorage`（目标 32 B/任务），释放旧堆 TCB；TCB 与任务帧一起留在共享栈。
- 退出时由 `____Async_CoroutineExitFast` 在函数帧回收前调用
  `AsyncScheduler_ExitCurrentFastTask()` 完成调度器退出/切换，避免访问已回收的 TCB。
- 配置项 `ASYNC_FAST_TCB_IN_STACK`（默认 1；置 0 可回到 v0.2.9 的堆 TCB 行为）。
- `AsyncTcb` 增加 `stack` 标志；`AsyncTcbStorage`/`AsyncFastTcbStorage` 容量由 static_assert 保证。
- 限制：创建时仍需一个临时堆 TCB（首次进入后释放）；若一次性创建 N 个 Fast 任务再运行，
  heap 峰值仍包含 N 个临时 TCB（B+N×40）。AsyncFast 必须以任务函数方式运行，不能直接当作
  普通函数在别的任务里调用。

## 同功能链式 A/B（N=4 size64 depth1）

| 项 | Async | AsyncFast |
| --- | --- | --- |
| heap current（结束） | 152 B | 152 B |
| heap peak | 984 B | 192 B |
| stack 水位（共享栈） | 176 B | 872 B |
| heap allocs / maxalloc | 10 / 160 B | 6 / 104 B |
| mismatch | 0 | 0 |

- Async：每任务 TCB 40 + 帧 160 + header 8 = 208 B 在 heap；
- AsyncFast：帧 + 32 B TCB 在栈；heap 只剩创建瞬间 40 B 临时 TCB；
- N=1..8：Async heap 352/568/984/1816、stack 恒 176；AsyncFast heap 184/192/192/192、
  stack 296/488/872/1640；全部 mismatch=0。
- depth=2/4/8、size=16/64/256/1024 矩阵全部 mismatch=0。

## 同时挂起交替（N=4 size64）

| 项 | v0.2.9（堆 TCB） | v0.2.10（栈 TCB） |
| --- | --- | --- |
| peak / 理论 | 1152 / 1152 | 992 / 992 |
| stack r1/r2 | 776 / 776 | 904 / 904 |
| current == baseline | 192 | 192 |
| mismatch | 0 | 0 |

理论更新为 `peak = B + N×(136+S)`（Fast TCB 不再占 heap）；栈包含 Fast 帧 + 32 B/TCB。
N=1/2/4/8 peak = 384/592/992/1792；size16/256、depth4 均 mismatch=0。

## TCM/ITCM（AsyncFast TCB 在栈，64 MHz，Cache 关/开）

| 配置 | Yield | Async 帧 | 嵌套跳板 | 维护（开） |
| --- | --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 225/69 | 415/144 | 1956/770 | 91 |
| ITCM 代码 + AXI 栈/静态 | 147/70 | 316/131 | 1243/744 | 92 |
| ITCM 代码 + DTCM 栈 | 112/73 | 213/127 | 1012/750 | 0 |
| ITCM 代码 + DTCM 栈/静态 | 74/73 | 127/127 | 746/746 | 0 |

## 回归

| 测试 | 结果 |
| --- | --- |
| host 单测 | 219 checks, 0 failed |
| GCC 编译矩阵 | 35/35 |
| Zig/clang 编译矩阵 | 30/30 |
| QEMU an385_lib | PASS，failures=0 loops=60（fast 嵌套/外内运行/乱序退出；新增静态 TCB+AsyncFast 迁移） |
| H750 链式 A/B | 全矩阵 PASS，mismatch=0 |
| H750 同时挂起交替 | PASS，mismatch=0 |
| H750 RAM Fast | PASS；stack +32 B，heap 峰值仍含创建阶段临时 TCB |
| TCM/ITCM 6 组合 | PASS |
| Flash | PASS；保留测试镜像，不改选项字节 |
| 未重跑 | H750 DWT 标准项（Async 路径，数据沿用 v0.2.9）、FreeRTOS（不受影响） |

详见 [docs/RAM_REPORT.md](RAM_REPORT.md)、[examples/bench/h750_chain/README.md](../examples/bench/h750_chain/README.md)、
[examples/bench/h750_stack/RESULT.md](../examples/bench/h750_stack/RESULT.md)、
[examples/bench/h750_ram/README.md](../examples/bench/h750_ram/README.md)。
