# H750 共享栈 DTCM vs D-Cache 对比

`examples/bench/h750_stack` 验证同一 `AsyncFast`/共享栈运行时在两种栈内存上的行为：

- **AXI SRAM 共享栈**：栈顶 `0x24080000`，受 D-Cache 影响；
- **DTCM 共享栈**：栈顶 `0x20020000`（DTCM 128 KiB），不经过 D-Cache。

同一 ELF，通过 GDB 设置初始 SP 选择栈；固件内部再跑 Cache 关/开两遍。
`Async` 的自动堆帧仍从 AXI SRAM 的 heap 分配，只有共享栈位置变化。

## 运行

```powershell
.\examples\bench\h750_stack\run.ps1 -Stack axi
.\examples\bench\h750_stack\run.ps1 -Stack dtcm
```

## 实测（v0.2.7，2026-12-14，HSI 64 MHz，DWT CYCCNT，RAM 加载）

| 项目 | AXI 栈 Cache 关 | AXI 栈 Cache 开 | DTCM 栈 Cache 关 | DTCM 栈 Cache 开 |
| --- | --- | --- | --- | --- |
| 快速任务 Yield（每切换） | 209 | 63 | 199 | 66 |
| `Async` 入口+出口（每调用） | 400 | 129 | 317 | 127 |
| 内嵌函数跳板等待路径 | 1828 | 750 | 1629 | 751 |
| 跳板 D-Cache 维护 | 0 | **91** | 0 | **0** |
| 跳板回调命中 / 完成 | 1 / 9 | 1 / 9 | 1 / 9 | 1 / 9 |
| TIM2 ISR min/max | 44 / 147 | 44 / 147 | 44 / 150 | 44 / 150 |
| 运行 tick 数 | 64 | 64 | 64 | 64 |

单位：cycles。AXI Cache 开的跳板总成本 = 750 + 91 = **841 cycles**；
DTCM = **751 cycles**，DTCM 总成本低约 90 cycles（10.7%）。

## 结果分析

1. **Cache 关时 DTCM 明显更快**
   - `Async` 入口+出口：AXI 400 → DTCM 317（−83 cycles，约 −20.8%）；
   - 嵌套跳板：AXI 1828 → DTCM 1629（−199 cycles，约 −10.9%）；
   - 快速 Yield：AXI 209 → DTCM 199（−10 cycles，约 −4.8%）。
   - 原因：Cache 关时 AXI SRAM 每次栈读写都走总线；DTCM 紧耦合、固定低延迟。
     `Async` 入口/出口要做整帧拷贝，栈访问次数多，所以收益最明显。

2. **Cache 开时两者接近**
   - `Async` 入口+出口：AXI 129 vs DTCM 127；
   - 跳板等待路径：AXI 750 vs DTCM 751；
   - 快速 Yield：AXI 63 vs DTCM 66。
   - 原因：AXI 栈被 D-Cache 缓存后，热访问延迟与 TCM 接近；TCM 固定低延迟，
     但不会因缓存命中进一步降低。差异在约 ±5% 的测量波动内。

3. **AXI + D-Cache 的跳板维护成本**
   - GCC nested-function 跳板代码生成在共享栈帧上；
   - AXI 栈 + D-Cache 开时，新写入的跳板代码可能还在 D-Cache 脏行中，
     I-Cache 也可能保留旧行；直接执行曾触发 `CFSR=0x00010000`（UNALIGNED）；
   - 因此回调安装/调用前执行 **D-Cache clean + I-Cache invalidate**，实测 91 cycles；
   - DTCM 不经过 D-Cache/I-Cache 一致性路径，`maintain=0`，跳板可直接执行。

4. **共享栈位置与 `Async` 堆帧的关系**
   - 两种配置下 `Async` 的持久帧都由 AXI heap 分配；本测试只改变共享栈位置；
   - 因此 `Async` 入口+出口的差异来自入口/退出时的栈读写，不是 heap 分配器差异；
   - 若把共享栈放 DTCM，`Async` 仍能从 AXI heap 正常迁移/恢复，说明两者可共存。

5. **测量边界**
   - 单次运行、64 MHz、每项 1 组样本；数值受代码布局、Cache 预热和
     tick ISR 影响，存在约 5–10% 波动；
   - 未测 480 MHz、FreeRTOS 或更大栈深度；
   - `maintain` 只统计 clean/invalidate 本身，总成本需与等待路径相加；
   - 本测试不写 Flash。

## 备注

- 运行脚本通过 GDB 设置 SP；结果块 `0x24040000`，`run.ps1` 在 `bench_done` 断点读取；
- 不写 Flash，结束后恢复原 Flash 复位向量；
- 若目标板 DTCM 配置/启动方式不同，需相应调整栈顶地址。
