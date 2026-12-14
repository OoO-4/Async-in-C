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

## 实测（v0.2.10，2026-12-14，HSI 64 MHz，DWT CYCCNT，RAM 加载；快速任务 TCB 在入口 wrapper 栈帧）

| 项目 | AXI 栈 Cache 关 | AXI 栈 Cache 开 | DTCM 栈 Cache 关 | DTCM 栈 Cache 开 |
| --- | --- | --- | --- | --- |
| 快速任务 Yield（每切换） | 237 | 69 | 205 | 72 |
| `Async` 入口+出口（每调用） | 425 | 144 | 327 | 141 |
| 内嵌函数跳板等待路径 | 1893 | 770 | 1907 | 768 |
| 跳板 D-Cache 维护 | 0 | **92** | 0 | **0** |
| 跳板回调命中 / 完成 | 1 / 9 | 1 / 9 | 1 / 9 | 1 / 9 |
| TIM2 ISR min/max | 44 / 151 | 44 / 151 | 44 / 142 | 44 / 142 |
| 运行 tick 数 | 64 | 64 | 64 | 64 |

### 静态变量 + heap 也搬到 DTCM（`-StaticTcm`）

`run.ps1 -Stack dtcm -StaticTcm` 使用 `link_ram_dtcm.ld`：代码/向量/结果仍在 AXI，
`.data/.bss`（含 64 KiB 静态 heap `g_heap`）放到 DTCM；栈顶仍为 `0x20020000`。

| 项目 | DTCM 栈（静态 AXI）关/开 | DTCM 栈 + 静态 TCM 关/开 |
| --- | --- | --- |
| 快速任务 Yield | 205 / 72 | 166 / 72 |
| `Async` 入口+出口 | 327 / 141 | 246 / 126 |
| 嵌套跳板等待路径 | 1907 / 768 | 1428 / 764 |
| 跳板维护 | 0 / 0 | 0 / 0 |

DTCM 布局：`.data` 0x20000000–0x20000004，`.bss` 0x20000008–0x20010248
（含 heap 0x20000130–0x20010130）；`_estack` 0x20020000，剩余约 65 KiB 栈空间。

单位：cycles。AXI Cache 开的跳板总成本 = 770 + 92 = **862 cycles**；
DTCM = **768 cycles**，DTCM 总成本低约 94 cycles（10.9%）。

### 代码/向量搬到 ITCM（`-CodeItcm`）

`run.ps1 -CodeItcm` 使用 `link_ram_itcm*.ld`：`.isr_vector/.text/.rodata` 放 ITCM
（`0x00000000`，64 KiB），代码实际占用约 5.3 KiB；数据/栈按 `-Stack` 与 `-StaticTcm` 组合。
启动时 VTOR 指向链接后的向量表（本变体为 0x00000000）。

| 配置 | Cache 关：Yield / 帧入口+出口 / 跳板 | Cache 开：Yield / 帧入口+出口 / 跳板 | 维护（开） |
| --- | --- | --- | --- |
| AXI 代码 + AXI 栈/静态 | 237 / 425 / 1893 | 69 / 144 / 770 | 92 |
| ITCM 代码 + AXI 栈/静态 | 149 / 316 / 1226 | 69 / 131 / 747 | 92 |
| ITCM 代码 + DTCM 栈（静态 AXI） | 113 / 213 / 1010 | 72 / 127 / 745 | 0 |
| ITCM 代码 + DTCM 栈/静态 | 72 / 127 / 741 | 72 / 127 / 761 | 0 |

说明：
- ITCM 代码 + AXI 数据/栈，Cache 关时相对 AXI 代码：
  Yield 237→149（−37.1%），帧 425→316（−25.6%），跳板 1893→1226（−35.2%）；
  Cache 开时差异缩小（69 vs 69、144 vs 131、770 vs 747），说明 AXI 代码的 I-Cache
  已基本抵消取指延迟。
- ITCM 代码 + DTCM 栈后 Cache 关进一步降到 113/213/1010；
  再把静态变量/heap 放 DTCM，则 **72/127/741**（Cache 开 72/127/761）；
  Cache 开/关在 Yield/帧上相同，跳板略受布局影响，但代码、数据、栈都不再经过可缓存总线。
- 跳板维护：仅 AXI 栈 + D-Cache 需要 92 cycles；DTCM/ITCM 组合均为 0。
- 约束：ITCM 仅 64 KiB，需要给代码/向量留空间；本测试代码约 5.3 KiB，余量充足；
  `Async` 帧 heap 位置由 `-StaticTcm` 决定，结果块固定 AXI 便于 GDB 读取。

## 结果分析

1. **Cache 关时 DTCM 对帧/快速 Yield 明显更快，跳板受布局影响**
   - `Async` 入口+出口：AXI 425 → DTCM 327（−98 cycles，约 −23.1%）；
   - 快速 Yield：AXI 237 → DTCM 205（−32 cycles，约 −13.5%）；
   - 嵌套跳板：AXI 1893 vs DTCM 1907（+14 cycles，约 +0.7%），本次布局下基本持平；
   - 原因：Cache 关时 AXI SRAM 每次栈读写都走总线；DTCM 紧耦合、固定低延迟。
     `Async` 入口/出口要做整帧拷贝，栈访问次数多，所以收益最明显。
   - 再把 `.data/.bss`（含 64 KiB heap）也放 DTCM 后：
     `Async` 入口+出口 327 → 246（−24.8%），跳板 1907 → 1428（−25.1%），
     Yield 205 → 166（−19.0%）；说明 Async 帧的 heap 拷贝/清零和全局状态访问
     同样受 AXI 延迟影响。

2. **Cache 开时两者接近**
   - `Async` 入口+出口：AXI 144 vs DTCM 141；
   - 跳板等待路径：AXI 770 vs DTCM 768；
   - 快速 Yield：AXI 69 vs DTCM 72。
   - 原因：AXI 栈被 D-Cache 缓存后，热访问延迟与 TCM 接近；TCM 固定低延迟，
     但不会因缓存命中进一步降低。差异在约 ±5% 的测量波动内。
   - 静态变量/heap 搬到 TCM 后 Cache 开数值仍接近（126/764/72 vs 141/768/72），
     说明 Cache 开时 AXI 静态数据/堆的缓存命中已基本抵消总线延迟；
     Cache 关时静态 TCM 的收益才明显。

3. **AXI + D-Cache 的跳板维护成本**
   - GCC nested-function 跳板代码生成在共享栈帧上；
   - AXI 栈 + D-Cache 开时，新写入的跳板代码可能还在 D-Cache 脏行中，
     I-Cache 也可能保留旧行；直接执行曾触发 `CFSR=0x00010000`（UNALIGNED）；
   - 因此回调安装/调用前执行 **D-Cache clean + I-Cache invalidate**，实测 92 cycles；
   - DTCM 不经过 D-Cache/I-Cache 一致性路径，`maintain=0`，跳板可直接执行。

4. **共享栈位置与 `Async` 堆帧的关系**
   - 两种配置下 `Async` 的持久帧都由 AXI heap 分配；本测试只改变共享栈位置；
   - 因此 `Async` 入口+出口的差异来自入口/退出时的栈读写，不是 heap 分配器差异；
   - 若把共享栈放 DTCM，`Async` 仍能从 AXI heap 正常迁移/恢复，说明两者可共存。

5. **静态变量放 TCM 的代价/边界**
   - 本变体把 `.data/.bss` 全部放 DTCM，其中含 64 KiB 静态 heap；DTCM 共 128 KiB，
     `.bss` 结束于 0x20010248，栈顶 0x20020000，约剩 65 KiB 栈空间；
   - 若应用 DTCM 还放其他数据，需要重新核算栈余量；heap 若仍放 AXI，收益会介于
     “仅栈 TCM”和“静态+heap 全 TCM”之间；
   - 静态 TCM 不影响 `Async` 的 heap 分配器语义，只改变其物理位置；结果块仍在 AXI，
     便于 GDB 读取。

6. **测量边界**
   - 单次运行、64 MHz、每项 1 组样本；数值受代码布局、Cache 预热和
     tick ISR 影响，存在约 5–10% 波动；
   - 未测 480 MHz、FreeRTOS 或更大栈深度；
   - `maintain` 只统计 clean/invalidate 本身，总成本需与等待路径相加；
   - 本测试不写 Flash。

## 备注

- 运行脚本通过 GDB 设置 SP；结果块 `0x24040000`，`run.ps1` 在 `bench_done` 断点读取；
- 不写 Flash，结束后恢复原 Flash 复位向量；
- 若目标板 DTCM 配置/启动方式不同，需相应调整栈顶地址。
