# v0.2.5 验证记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-14
基线：v0.2.4

## 变更

- 检查并修正文档：README.en 的 N 任务 Yield 表、延时语义说明、Flash 行为说明；
  FRAMEWORK/ROADMAP 的 v1 历史链接改为 `legacy/` 路径；全部相对链接检查 0 broken。
- 新增 Async 乱序退出 QEMU 回归：
  - A 等待 4ms、B 等待 1ms；A 先挂起、B 先恢复并退出，A 后退出；
  - 两者跨挂起局部 guard 保持正确；
  - 确认 Async 入口拷贝后已通过 `mov sp, stack_base` 回收栈帧，退出时 `free(heap)`；
    Async 不需要 LIFO，AsyncFast 才需要。
- RAM 测试报告补充 AsyncFast / FreeRTOS 对比及栈帧释放分析；
  Flash 测试保持“不还原、不操作选项字节”。

## 回归

| 测试 | 结果 |
| --- | --- |
| host | 219 checks，0 failed |
| GCC 矩阵 | 35/35 |
| Zig 矩阵 | 30/30（仅编译） |
| QEMU 调度/等待 | PASS：out-of-order exits=2 / locals=2，failures=0 |
| QEMU 时间戳 | PASS：约 4990 万读，0 回退 |
| examples 6 个固件构建 | 全部 OK |

RAM 完整报告：[`docs/RAM_REPORT.md`](RAM_REPORT.md)。
