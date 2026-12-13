# 性能实验：单线程异步低开销

分支：`perf/single-thread-async`（基于 `v0.2` / `v0.2.0`）。

本文件记录针对 `async` 自动堆帧与调度路径的实验；稳定分支 `v0.2` 不包含这些改动。

## 1. 基线（v0.2 + 新增帧测量）

新增 `examples/bench/h750` 测量项：`async` 函数入口 + 出口的每调用平均周期
（嵌套 async：进入时 malloc 精确帧 + 拷贝，退出时拷回 + free）。

STM32H750，HSI 64 MHz，DWT CYCCNT，RAM 加载，Cache 关/开：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| `async` 入口+出口（每调用） | 1208 cycles（18.9 µs） | 325 cycles（5.1 µs） |
| 任务切换（每 Yield） | 231 cycles | 68 cycles |
| 条件等待唤醒 | 2981 cycles | 1006 cycles |

## 2. 实验 1：字拷贝 + 4 字展开（已采用）

`Async_CoroutineEnterBody` / `ExitBody` 原按字节逐字节拷贝帧；实际 `scope->size`
已按 4 字节对齐。改为 `uint32_t` 字拷贝 + 4 字展开：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| 优化前 | 1208 cycles（18.9 µs） | 325 cycles（5.1 µs） |
| 优化后 | **455 cycles（7.1 µs）** | **138 cycles（2.2 µs）** |
| 提升 | 2.65× | 2.36× |

同一固件、同一测量函数、同一 Cache 配置；DWT 单次运行结果稳定复现。
其余指标（切换/唤醒）受代码体积/链接布局影响有波动，不作为本实验结论。

## 3. 实验 2：单槽堆帧缓存（已否决）

尝试在 `async_kernel.callee_frame` 中保留最近释放的帧，入口按容量复用，减少
重复 malloc/free（v1 曾使用类似思路）。

结果（Word 拷贝基础上）：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| 无缓存（实验 1） | 455 cycles | 138 cycles |
| 单槽缓存 | 523 cycles | 152 cycles |

更慢：基准的 malloc/free 本身是低成本 free-list；缓存增加了容量比较/分支与跨任务
保留内存，收益为负。已回退，不进入 `v0.2`。

## 4. 后续候选方向

1. **帧拷贝进一步优化**：8 字展开、`ldm/stm` 批量拷贝，或按帧大小选择不同拷贝例程；
2. **帧分配池**：按尺寸分级（16/32/64/128/256/512）复用，目标降低 malloc 元数据与
   碎片；需同时评估数据密度/缓存占用；
3. **调度快速路径**：Yield 目前 221/68 cycles，可研究运行队列 direct-next / 更少链表
   更新；注意保持 FIFO 公平性与 fast LIFO 过滤；
4. **唤醒路径**：条件等待唤醒 1996/817 cycles（本次测量），可分析 Notify→Ready→切换
   的重复检查/epoch 逻辑；
5. **时间获取**：`Async_Now` 162/62 cycles，研究减少读取/解码路径；
6. **应用级建议**：把挂起逻辑集中在一层 `async`/任务入口，避免高频嵌套 async 的
   malloc/free + 帧拷贝。

任何优化都必须通过：host 219、GCC 35/35、Zig 30/30、QEMU an385_lib、QEMU 时间戳、
H750 Async/FreeRTOS 基准；涉及编译器的改动需同时确认 `async` 帧迁移仍只在 GCC 上有效。
