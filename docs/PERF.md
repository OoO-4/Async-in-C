# 性能实验：单线程异步低开销

分支：`perf/single-thread-async` 实验，优化已合入 `v0.2`（v0.2.1 候选）。

本文件记录针对 `async` 自动堆帧与调度路径的实验。字拷贝优化已合入稳定分支；
删除 Yield 链表操作的实验被否决（见 §4）。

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

## 4. 实验 3：删除 Yield 的 remove/insertBefore（已否决）

尝试把 `AsyncScheduler_YieldCurrent` 中的“当前 TCB 摘除 + 插到系统任务前”删除，
直接切到 `self->next`（保留 fast LIFO 过滤），以省两次链表操作。

结果：QEMU 运行测试出现任务计数只到 38（期望 60），随后 `asyncFast` 阶段 HardFault。
原因是原实现通过“移自己到队尾 + 取队头”保证了就绪队列 head 与 FIFO 入队语义；
直接取 `self->next` 在任务不在队头/唤醒插入尾部时会改变调度顺序，破坏等待/唤醒与
fast LIFO 的前后关系。已完整回退。

结论：该步骤不是无用的冗余代码，而是维持“就绪队列 head = 下一运行任务”语义的关键；
不能为了省几个周期删除。后续优化应集中在帧拷贝等局部路径，而不是调度队列顺序。

## 5. N 任务 Yield 结果（v0.2 融合后）

新增 Async/FreeRTOS 相同的 2~10 任务同时 Yield 测试（200 轮，每切换平均周期）：

| n | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 2 | 234 / 68 | 349 / 188 |
| 3 | 218 / 66 | 350 / 188 |
| 4 | 215 / 64 | 352 / 189 |
| 5 | 210 / 63 | 353 / 190 |
| 6 | 211 / 63 | 352 / 190 |
| 7 | 207 / 62 | 352 / 190 |
| 8 | 208 / 62 | 355 / 190 |
| 9 | 203 / 62 | 354 / 190 |
| 10 | 204 / 62 | 354 / 190 |

由于 FreeRTOS 的 `taskYIELD` 只在同优先级/更高优先级任务间切换，peer/worker 必须与 bench
同优先级（本次为 2）；最初误用低优先级会导致虚假的低开销数据。

## 6. 后续候选方向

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


## 7. 定时器队列重写（已合入 v0.2.2）

参考 v1：
- 无序表头节点保持最早 deadline，插入时比较头节点，O(1) 头插/尾插；
- 无序头被消费（到期或提前删除）时触发排序合并到有序表；
- 排序使用带 2^k 级缓存的归并，避免递归分割的多次遍历；
- `NextDeadline` 只比较 `ord_head`/`un_head`，O(1)；
- 系统任务发现 deadline 早于下一 tick 时忙等，不再睡到 tick 边界。

64 MHz 效果：
- 2 ms 延时：2983 → 2021 µs；1 ms 通知组合等待：2003 → 1063 µs；
- 2 ms 抖动 min/max 从约 139996/191965（旧）收敛到 129415/129465（Cache 关）；
- Yield 旋转优化：233/68 → 191/62 cycles；N=2..10 约 234/68 → 201/61。

定时器操作微基准（32 节点乱序增删，8 轮平均）：见 `docs/VERIFY_v0.2.2.md` §5。
旧队列 Cache 开数据偏大，需更严格隔离测量；新队列的 O(1) NextDeadline 与批量到期路径是主要收益。

## 8. Yield 删除链表操作的失败分析

直接删除 `remove + insertBefore` 并切 `self->next` 在 QEMU 上任务计数只到 38/60，随后
asyncFast 阶段 HardFault。原因是：
- 新唤醒任务插入队尾，而 `self` 可能位于队尾；直接取 `self->next` 会先运行新唤醒任务，
  破坏原实现“移自己到队尾、取队头”的 FIFO 顺序；
- 运行任务不在队头时，后续 Block/Exit 的 `PickNext(head)` 会选到已经运行过的任务。

修复：保留“当前为队头时”的队头→队尾旋转，但用专用指针更新替代通用 remove/insert +
PickNext 重新扫描；非队头/fast 情况走通用路径。QEMU 全部通过，H750 Yield 降低约 18%。

## 9. 480 MHz

新增 HSI PLL 480 MHz 构建/运行参数：`build.ps1 -Clock480` / `run.ps1 -Clock480`。
Async 与 FreeRTOS 均完成 480 MHz 测试，数据见 `docs/VERIFY_v0.2.2.md` §4。
480 MHz 下 Async 2ms 延时约 2001–2005 µs，抖动 <100 cycles；组合等待约 1003–1014 µs。
