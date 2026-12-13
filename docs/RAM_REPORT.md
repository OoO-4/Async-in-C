# v0.2 RAM 分配 / 水位线测试报告

日期：2026-12-14
分支：`test/v0.2-ram`（基于 v0.2.2）
目标板：STM32H750VBTX（ST-LINK/V2），AXI SRAM 512 KiB，HSI 64 MHz，RAM 加载。
工具：`examples/bench/h750_ram/run.ps1`（heap 统计 + 共享栈 painting）。

## 1. 测试方法

### 1.1 Heap 统计

测试固件提供带边界标记的 first-fit heap（64 KiB），统计：

- 当前占用 `current`；
- 历史峰值 `peak`；
- 分配次数 `allocs`；
- 单次最大分配 `maxalloc`。

每个 `malloc` 块包含 8 字节 `HeapBlock` 头，请求大小按 8 字节向上取整。
`async` 的每个函数入口会按实际帧大小分配一块；任务 TCB 也来自同一 heap。

### 1.2 共享栈 painting

`main()` 在 `Async_Start` 前把当前 SP 以下 16 KiB 栈区域填 `0xA5A5A5A5`，
测试完成后从低地址向高地址扫描，第一次出现非 pattern 的位置即最高水位线：

```
stack_used = paint_high - first_changed
```

任务函数帧会被 `async` 迁移到 heap；正常递归/call 链仍使用共享栈，因此栈水位
主要反映“运行中的调用深度”，heap 反映“持久挂起帧”。

### 1.3 任务模型

每个 worker 任务：

- 入口 `async` 自动分配帧；
- 本地 `volatile uint8_t body[TASK_SIZE]`（TASK_SIZE 可通过编译参数变化）；
- `depth_probe(TASK_DEPTH)` 递归，每层 64 字节本地数组（影响共享栈）；
- 进入 `Async_WaitFor(60000ms)` 长期挂起（帧持续存活）；
- 控制任务等 N 个 worker 全部就绪 + 5ms 后读取 heap/stack 水位并写结果。

测试参数：`TASK_COUNT`、`TASK_DEPTH`、`TASK_SIZE`，由 build/run 脚本传入。

## 2. 理论分析

### 2.1 heap

对 N 个 worker（TASK_SIZE=64、TASK_DEPTH=1）：

- `AsyncTcb` = **32 B**；
- worker async 帧 payload = **144 B**（实测 `maxalloc=144`，随 TASK_SIZE 变化）；
- 每个 worker 两次分配（TCB + frame），各加 8 B 头：
  - block = (32 + 8) + (144 + 8) = **192 B**；
- 控制任务 TCB+帧约 128 B；
- 理论 `current ≈ 128 + N × 192 B`。

资源增长是**线性**的：任务数量增加只增加 heap 帧/TCB，不增加共享栈峰值
（同一时刻只有一个任务在共享栈上运行）；任务“体型”增加本地数组会同时增加
async 帧 payload 和入口时共享栈水位；任务“深度”递归只增加共享栈水位，不增加
持久 heap 帧（递归帧在挂起前已展开）。

### 2.2 共享栈

- 基线上水位约 160 B（调度/控制/单层调用）；
- TASK_SIZE 增加会同步增加入口帧和栈峰值；
- TASK_DEPTH 每增加一层 64 B 本地数组，栈峰值增加约 64 B；
- 16 KiB painting 区域远大于实测水位，未发现越界。

## 3. 实测结果

### 3.1 任务数量（TASK_DEPTH=1，TASK_SIZE=64）

| N | heap current | heap peak | allocs | maxalloc | stack used |
| --- | --- | --- | --- | --- | --- |
| 1 | 320 | 320 | 4 | 144 | 160 |
| 2 | 512 | 512 | 6 | 144 | 160 |
| 4 | 896 | 896 | 10 | 144 | 160 |
| 8 | 1672 | 1672 | 18 | 144 | 160 |

- N=1→2→4 的增量精确为 192 B/任务；
- N=8 比线性外推多 8 B（allocator 对齐/控制路径小差异）；
- stack used 不随 N 变化，符合“帧已迁移到 heap、共享栈只承载运行中调用”的模型。

### 3.2 任务深度（TASK_COUNT=4，TASK_SIZE=64）

| TASK_DEPTH | heap current | heap peak | stack used |
| --- | --- | --- | --- |
| 1 | 896 | 896 | 160 |
| 2 | 896 | 896 | 160 |
| 4 | 896 | 896 | 288 |
| 8 | 896 | 896 | 608 |

- 深度不改变持久 async 帧大小（递归在挂起前已返回）；
- 共享栈水位随递归深度增加（每层约 64 B + call 开销）；
- depth=8 实测 608 B，仍远低于 16 KiB 栈 painting 上限。

### 3.3 任务体型（TASK_COUNT=4，TASK_DEPTH=1）

| TASK_SIZE | heap current | heap peak | maxalloc | stack used |
| --- | --- | --- | --- | --- |
| 16 | 704 | 704 | 96 | 120 |
| 64 | 896 | 896 | 144 | 160 |
| 256 | 1664 | 1664 | 336 | 352 |
| 1024 | 4736 | 4736 | 1104 | 1120 |

- 每增加 1 B 本地数组，4 个 worker 的 heap 增加 4 B；实测与理论一致
  （size 64→256：+768 B = 4×192；256→1024：+3072 B = 4×768）；
- `maxalloc = 80 + TASK_SIZE`（16→96，64→144，256→336，1024→1104）；
- 共享栈水位也随体型增加（入口帧在迁移前占用共享栈）。

## 4. 内存使用细节

- `AsyncTcb`：32 B；
- 每 worker 持久占用（TASK_SIZE=64）：TCB 32 B + frame payload 144 B + 2×8 B 头 =
  **192 B**；4 个 worker + 控制任务 = 896 B；
- 控制任务固定开销约 128 B；
- 16 KiB stack painting 实测最高 1120 B（TASK_SIZE=1024），余量充足；
- 未观察到 heap 分配失败（64 KiB heap 远大于测试峰值 4736 B）；
- 所有任务挂起帧持久存活，`heap current == heap peak`；无频繁分配/释放抖动。

## 5. Flash 可运行测试

RAM 测试通过后，使用内部 Flash 运行简单调度测试：

- 代码/向量表写入 Flash `0x08000000`（128 KiB），data/bss/栈/结果在 AXI SRAM；
- 测试内容：counter 任务 10 次 Yield、waiter 任务等待 Subject、notifier 通知；
- GDB 结果：`magic=0x464C4153 ("FLAS")`、`cfsr=0`、`yields=10`、
  `waiter_done=1`、`notify_done=1`、ticks=2；
- 测试前使用 GDB 备份原 Flash 128 KiB，测试后用 STM32CubeProgrammer 写回并
  verify 成功（原固件已恢复）；
- Flash 测试验证了向量表/VTOR、Flash 代码执行、异步任务调度/等待在 Flash 镜像下
  均可运行；未做 Flash 写保护/擦除性能测试。

## 6. 结论

- heap 增长与任务数量/体型线性一致；任务深度只影响共享栈，不影响持久堆帧；
- 共享栈水位在 16 KiB painting 内，最大实测 1120 B；
- 当前 v0.2 的“自动按需 heap 帧 + 共享栈”模型在测试规模下内存可控，
  但仍需要应用侧按本报告公式估算真实任务帧大小和最大栈深度；
- Flash 简单测试通过，原固件已恢复。
