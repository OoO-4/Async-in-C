# H750 新旧软件定时器队列独立对比

目的：把旧队列（v0.2 之前）与新队列（v0.2.7 当前）放在**只运行定时器队列**的独立固件中，
排除调度器、系统任务、C 缓存 pass 顺序、其他基准代码对数据的干扰。

## 运行

```powershell
# 旧队列 / 新队列 × Cache 关/开，各自独立构建、加载、运行
.\examples\bench\h750_timer\run.ps1 -Nodes 32 -Reps 8
.\examples\bench\h750_timer\run.ps1 -Nodes 32 -Reps 8 -CacheOn
.\examples\bench\h750_timer\run.ps1 -Nodes 32 -Reps 8 -OldTimer
.\examples\bench\h750_timer\run.ps1 -Nodes 32 -Reps 8 -OldTimer -CacheOn
```

- 旧实现快照：`old/async_timer.c`、`old/async_timer.h`（v0.2 旧队列）。
- 新实现：`src/async_timer.c`（当前队列）。
- 每次只启用一种 Cache 状态（`-CacheOn` 编译参数），不混跑 off/on。
- 无 Async 调度器、无 TIM2 中断；DWT 只测定时器操作。
- 32 节点乱序插入；先测 1000 次 NextDeadline，再删最早节点+一半乱序节点，最后 Sort+TakeExpired。

## 实测（v0.2.9，64 MHz，H750，8 轮平均，每节点周期）

| 操作 | 旧队列 Cache 关 | 旧队列 Cache 开 | 新队列 Cache 关 | 新队列 Cache 开 |
| --- | --- | --- | --- | --- |
| 插入 | 36 | 18 | 94 | 29 |
| 删除（含最早节点提前删） | 125 | 44 | 647 | 245 |
| 到期（排序+摘取） | 315 | 125 | 45 | 18 |
| NextDeadline | 741 | 283 | 52 | 19 |

## 分析

- **Cache 开对两个实现都更快**：旧队列 NextDeadline 741→283，删除 125→44；
  新队列 NextDeadline 52→19，删除 647→245。此前“旧队列 Cache 开反而慢 5–6 倍”的
  集成基准异常未在独立测量中复现，属于旧集成测试的 pass/状态干扰；该异常已关闭。
- **旧队列**：插入/删除为 O(1) 追加/摘链，删除便宜（125/44）；`NextDeadline` 每次扫描
  无序表，741/283 最贵；到期先排序再摘取，315/125。
- **新队列**：`NextDeadline` O(1)（52/19）；无序头=最早，删除最早节点会触发排序合并，
  所以删除均值 647/245 明显高于旧队列；到期时通常已完成排序，45/18 很便宜。
- 取舍取决于工作负载：
  - 大量提前删除、少到期查询：旧队列更便宜；
  - 频繁 `NextDeadline`（系统任务每 tick 查询）、到期批量处理：新队列更便宜；
  - 本库主循环每 tick 需要 `NextDeadline`，因此新队列设计更适合调度器；
  - 若应用大量“取消最早定时器”，新队列的排序触发成本需要评估。

独立脚本和 Cache 单状态测量是后续定时器性能数据的基准；集成 `h750` 中的定时器表已被
本结果替换。相关分析见 [docs/TEST_AUDIT.md](../../../docs/TEST_AUDIT.md)。
