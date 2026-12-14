# v0.2.7 验证记录

> 历史版本测试记录；当前 v0.2.10 数据与结论见 [VERIFY_v0.2.10.md](VERIFY_v0.2.10.md)、[README](../README.md)。

日期：2026-12-14
基线：v0.2.6

## 变更

- 新增测试审计：[docs/TEST_AUDIT.md](TEST_AUDIT.md)；
- `h750_ram` 新增 `-Alternate`：Async/AsyncFast 交替完成 3 轮，校验 current/peak 与理论；
- `h750_stack/RESULT.md` 更新为 v0.2.6/7 实测并补充 DTCM/AXI/D-Cache 结果分析；
- 修正旧 footprint 表、README 64 MHz 标准项，标注历史数据版本；
- 修正 ALT 分支 `heap_allocs/heap_max_alloc` 漏写（曾残留 317 B，实为 112 B）。

## 交替完成结果（N=4，D=1，S=64）

| 项 | 实测 | 理论 |
| --- | --- | --- |
| 基线 B（控制任务） | 160 B | 160 B |
| Async 批 current | 160 B | 160 B |
| Async 批 peak | 440 B | B+40N+(56+S)=440 B |
| Fast 批 current | 160 B | 160 B |
| Fast 批 peak | 320 B | B+40N=320 B |
| mismatch | 0 | — |

N=1/2/8：Async peak 320/360/600，Fast peak 200/240/480，全部与理论一致；
S=16/64/256：Async peak 392/440/632；depth=4 stack=400、heap 不变。

## TCM 最新实测

| 项目 | AXI 关/开 | DTCM 关/开 |
| --- | --- | --- |
| fast/async Yield | 209 / 63 | 199 / 66 |
| Async 入口+出口 | 400 / 129 | 317 / 127 |
| 嵌套跳板 | 1828 / 750 | 1629 / 751 |
| 跳板维护 | 0 / 91 | 0 / 0 |

AXI Cache 开跳板总成本 841 cycles vs DTCM 751 cycles；详细分析见
[examples/bench/h750_stack/RESULT.md](../examples/bench/h750_stack/RESULT.md)。

## 回归

| 测试 | 结果 |
| --- | --- |
| host | 219 checks，0 failed |
| GCC / Zig 矩阵 | 35/35、30/30 |
| QEMU lib / time | PASS |
| H750 RAM 交替矩阵 | 全部 mismatch=0 |
| Flash | PASS；镜像保留，不操作选项字节 |
| 文档链接检查 | 0 broken |
