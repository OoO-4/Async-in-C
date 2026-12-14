# 性能实验：单线程异步低开销

现行版本：`v0.2.10`。本文件记录 `Async` 自动堆帧、调度、定时器与 TCM/ITCM 的实验；
§1–§6 的最早基线为历史实验数据（已标注），当前完整数据见 README、`docs/RAM_REPORT.md`、
`examples/bench/*/RESULT.md`。字拷贝优化已合入；删除 Yield 链表操作的实验被否决（见 §4）。

## 1. 基线（v0.2 + 新增帧测量）

新增 `examples/bench/h750` 测量项：`Async` 函数入口 + 出口的每调用平均周期
（嵌套 async：进入时 malloc 精确帧 + 拷贝，退出时拷回 + free）。

STM32H750，HSI 64 MHz，DWT CYCCNT，RAM 加载，Cache 关/开：

| 项目 | Cache 关 | Cache 开 |
| --- | --- | --- |
| `Async` 入口+出口（每调用） | 1208 cycles（18.9 µs） | 325 cycles（5.1 µs） |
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

结果：QEMU 运行测试出现任务计数只到 38（期望 60），随后 `AsyncFast` 阶段 HardFault。
原因是原实现通过“移自己到队尾 + 取队头”保证了就绪队列 head 与 FIFO 入队语义；
直接取 `self->next` 在任务不在队头/唤醒插入尾部时会改变调度顺序，破坏等待/唤醒与
fast LIFO 的前后关系。已完整回退。

结论：该步骤不是无用的冗余代码，而是维持“就绪队列 head = 下一运行任务”语义的关键；
不能为了省几个周期删除。后续优化应集中在帧拷贝等局部路径，而不是调度队列顺序。

## 5. N 任务 Yield 结果（v0.2.9 当前）

Async/FreeRTOS 相同的 2~10 任务同时 Yield 测试（200 轮，每切换平均周期）：

| n | Async Cache 关/开 | FreeRTOS Cache 关/开 |
| --- | --- | --- |
| 2 | 194 / 60 | 354 / 188 |
| 3 | 184 / 59 | 350 / 188 |
| 4 | 183 / 57 | 352 / 189 |
| 5 | 175 / 56 | 353 / 190 |
| 6 | 173 / 55 | 352 / 190 |
| 7 | 169 / 56 | 352 / 190 |
| 8 | 169 / 55 | 355 / 190 |
| 9 | 168 / 55 | 354 / 190 |
| 10 | 168 / 55 | 354 / 190 |

由于 FreeRTOS 的 `taskYIELD` 只在同优先级/更高优先级任务间切换，peer/worker 必须与 bench
同优先级（本次为 2）；最初误用低优先级会导致虚假的低开销数据。

## 6. 后续候选方向（历史记录；部分已完成/被后续数据修正）

1. **帧拷贝进一步优化**：8 字展开、`ldm/stm` 批量拷贝，或按帧大小选择不同拷贝例程；
2. **帧分配池**：按尺寸分级（16/32/64/128/256/512）复用，目标降低 malloc 元数据与
   碎片；需同时评估数据密度/缓存占用；
3. **调度快速路径**：Yield 目前 221/68 cycles，可研究运行队列 direct-next / 更少链表
   更新；注意保持 FIFO 公平性与 fast LIFO 过滤；
4. **唤醒路径**：条件等待唤醒 1996/817 cycles（本次测量），可分析 Notify→Ready→切换
   的重复检查/epoch 逻辑；
5. **时间获取**：`Async_Now` 162/62 cycles，研究减少读取/解码路径；
6. **应用级建议**：把挂起逻辑集中在一层 `Async`/任务入口，避免高频嵌套 async 的
   malloc/free + 帧拷贝。

任何优化都必须通过：host 219、GCC 35/35、Zig 30/30、QEMU an385_lib、QEMU 时间戳、
H750 Async/FreeRTOS 基准；涉及编译器的改动需同时确认 `Async` 帧迁移仍只在 GCC 上有效。


## 7. 定时器队列重写（已合入 v0.2.2）

参考 v1：
- 无序表头节点保持最早 deadline，插入时比较头节点，O(1) 头插/尾插；
- 无序头被消费（到期或提前删除）时触发排序合并到有序表；
- 排序使用带 2^k 级缓存的归并，避免递归分割的多次遍历；
- `NextDeadline` 只比较 `ord_head`/`un_head`，O(1)；
- 系统任务发现 deadline 早于下一 tick 时忙等，不再睡到 tick 边界。

64 MHz 效果：
- 2 ms 延时：2983 → 2021.4 µs；1 ms 通知组合等待：2003 → 1061.2 µs（v0.2.9 复测）；
- 2 ms 抖动 min/max 从约 139996/191965（旧）收敛到 129255/129411（Cache 关，v0.2.9）；
- Yield 旋转优化：233/68 → 187/61 cycles；N=2..10 约 234/68 → 194/60（v0.2.9 复测）。

定时器操作已由独立固件 `examples/bench/h750_timer` 重测：旧队列 Cache 关/开为 插入36/18、删除125/44、到期315/125、Next741/283；新队列为 94/29、647/245、45/18、52/19。Cache 开对两者都更快，旧集成异常关闭；新队列收益是 O(1) NextDeadline 与到期批处理，代价是删除最早节点触发排序。

## 8. Yield 删除链表操作的失败分析

直接删除 `remove + insertBefore` 并切 `self->next` 在 QEMU 上任务计数只到 38/60，随后
AsyncFast 阶段 HardFault。原因是：
- 新唤醒任务插入队尾，而 `self` 可能位于队尾；直接取 `self->next` 会先运行新唤醒任务，
  破坏原实现“移自己到队尾、取队头”的 FIFO 顺序；
- 运行任务不在队头时，后续 Block/Exit 的 `PickNext(head)` 会选到已经运行过的任务。

修复：保留“当前为队头时”的队头→队尾旋转，但用专用指针更新替代通用 remove/insert +
PickNext 重新扫描；非队头/fast 情况走通用路径。QEMU 全部通过，H750 Yield 降低约 18%。

## 9. 480 MHz

新增 HSI PLL 480 MHz 构建/运行参数：`build.ps1 -Clock480` / `run.ps1 -Clock480`。
Async 与 FreeRTOS 均完成 480 MHz 测试，v0.2.10 说明见 `docs/VERIFY_v0.2.10.md`。
480 MHz 下 Async 2ms 延时 2004.3/2001.1 µs，抖动 962118–962244 / 960516–960572 cycles；组合等待 1012.9/1003.4 µs。


## 10. v0.2.8–v0.2.9 新增实验

- Async/AsyncFast 同时挂起交替：`docs/RAM_REPORT.md` §4.3；修复系统任务覆盖 Fast 帧
  （system 也切到当前 `stack_base`；栈顶 Fast 恢复保存的 SP）。
- TCM/ITCM：`examples/bench/h750_stack/RESULT.md`；ITCM 代码 + DTCM 数据/栈时 Cache 开关
  对 74/127/727 cycles 无影响；AXI+D-Cache 跳板维护 91 cycles，TCM 0。
- 旧/新定时器独立对比：`examples/bench/h750_timer/README.md`。


## 11. v0.2.10：AsyncFast TCB 进栈

- 参考 v1：`Async_TaskCreateFast` 的快速任务在入口 wrapper 栈帧定义 TCB（每任务一次，
  32 B），所有嵌套协程层共享；协程宏只定义每层作用域/帧；任务开始时释放临时堆 TCB。
  退出在 cleanup 中切换到调度器，TCB 随入口 wrapper 帧回收。
- 同功能链式 A/B（N=4 size64）：Async heap peak 984/stack 176；AsyncFast heap 192/stack 872；
  AsyncFast 的 TCB（32 B）与帧都在栈，heap 仅瞬时 40 B 临时 TCB。
- N=1..8：Async heap 352→1816、stack 176；AsyncFast heap 184/192、stack 296→1640。
- TCM/ITCM 与同时挂起交替数据见 `docs/VERIFY_v0.2.10.md`。
