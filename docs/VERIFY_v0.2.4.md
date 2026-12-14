# v0.2.4 验证记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-14

## 变更

- 任务宏改名：`async` → `Async`、`asyncFast` → `AsyncFast`、`async_end` → `AsyncEnd`；
  v1 legacy 示例/`legacy/` 保持旧名。
- `h750_ram` 增加 `-Fast`：AsyncFast 共享栈水位测试。
- 新增 `freertos_h750_ram`：heap_4 + 私有栈，与 Async/AsyncFast 做 RAM 对比。
- Flash 测试改为**不还原**测试镜像，不操作选项字节。

## 回归

| 测试 | 结果 |
| --- | --- |
| host | 219 checks，0 failed |
| GCC 矩阵 | 35/35 |
| Zig 矩阵 | 30/30（仅编译） |
| QEMU 调度/等待 | PASS |
| QEMU 时间戳 | PASS（约 4563 万读，0 回退） |
| H750 Async DWT 64 MHz | PASS，CFSR=0 |
| RAM Async/Fast n4 | PASS：896 B vs 288 B peak；stack 160 B |
| FreeRTOS RAM n4 | PASS：heap used 5400 B；stack alloc/high 176/134 words |
| Flash 内部运行 | PASS：magic FLAS，CFSR=0，yields=10；镜像保留 |

详细 RAM 理论与实测：[`docs/RAM_REPORT.md`](RAM_REPORT.md)。
