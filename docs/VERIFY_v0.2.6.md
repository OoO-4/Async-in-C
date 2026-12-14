# v0.2.6 验证记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-14
基线：v0.2.5

## 变更：AsyncFast 只检查进入/退出顺序

- 取消调度器对“非栈顶 fast 任务”的暂缓过滤；
- 所有任务从当前共享栈边界 `stack_base` 开始运行，FP 独立指向各自的持久帧；
- 内层 fast 挂起时，外层 fast 可以运行/继续挂起/阻塞；
- 退出时由 `Async_CoroutineExitFast` 检查 `fast_top`：
  外层若在内层退出前返回，直接 `Async_Panic(ASYNC_ERR_STATE)`；
- 这样既利用 FP/SP 分离保护内层栈帧，又只强制真正需要的进入/退出顺序。

## 回归

| 测试 | 结果 |
| --- | --- |
| host | 219 checks，0 failed |
| GCC 矩阵 | 35/35 |
| Zig 矩阵 | 30/30（仅编译） |
| QEMU 调度/等待 | PASS：inner 挂起期间 outer 运行 4 次，局部 guard 保持；failures=0 |
| H750 stack AXI/DTCM | PASS，CFSR=0 |
| H750 RAM AsyncFast n4 | PASS：heap 288 B、stack 160 B |
| H750 Async DWT | PASS，CFSR=0 |
| Flash | PASS，magic FLAS，CFSR=0 |

详细说明：[README.md](../README.md) §1、`docs/RAM_REPORT.md` §4.3。
