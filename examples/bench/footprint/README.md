# Async vs FreeRTOS 最小同负载占用

目的：检查此前“Async 占用比 FreeRTOS 高”的结论是否公平。此前的 `h750` / `freertos_h750`
是两个**功能集合不同**的完整基准固件：Async 侧包含 32 节点定时器数组、N 任务数组、
抖动测试与 4 个 Waitable；FreeRTOS 侧没有这些测试数组。而且两者 `.bss` 都固定预留
16 KiB heap，直接比较 `.bss` 不能反映内核本身。

本目录构造**相同任务负载**的最小固件：

- 2 个 worker + 1 个控制任务；
- 每个 worker 循环 20 次：Yield + 1 ms 等待；
- 两边都用 16 KiB heap；
- 相同启动、链接脚本与结果块；
- 不包含 N 任务、定时器操作、抖动等额外基准数组；
- 实测都运行完成：`done=2`、`CFSR=0`（magic 分别为 FPAS/FPRT）。

## 构建/运行

```powershell
.\examples\bench\footprint\build.ps1
# 产物：footprint_async.elf、footprint_rtos.elf
```

## 体积（H750，64 MHz，`-Os`，16 KiB heap）

| 项 | Async | FreeRTOS | 差（Async−FreeRTOS） |
| --- | --- | --- | --- |
| `.text` | 3572 B | 3740 B | **−168 B（Async 更小）** |
| `.data` | 0 B | 8 B | −8 B |
| `.bss`（含 16 KiB heap） | 17028 B | 16680 B | +348 B |
| 合计 | 20600 B | 20428 B | +172 B（+0.84%） |
| 非 heap `.bss` | 644 B | 296 B | +348 B |
| heap 预留（两边相同） | 16384 B | 16384 B | 0 |

非 heap `.bss` 分解：

- Async：`async_kernel` 264 B + `async_timers` 16 B（内核静态约 280 B）；
  3 个 `AsyncWaitable` 336 B（2 worker + 控制任务，是超时等待 API 的用户对象）；
  全局计数/结果约 28 B；合计 644 B；
- FreeRTOS：内核静态变量/链表/结果约 296 B；超时 `vTaskDelay` 不需要用户 Waitable 对象；
- 因此 348 B 的差异主要是 Async 侧的 3 个 Waitable 对象，不是调度器/内核本身更大。
  Async 内核静态约 280 B，FreeRTOS 内核静态约 280–296 B，基本相当。

## 为什么此前看起来 Async 更高

1. **测试功能不对称**：`h750` 的 `.bss` 多了 `g_timer_nodes` 1024 B、`g_timer_order` 128 B、
   4 个 Waitable 448 B、定时器/抖动/N 基准代码（`.text` 也增加）；FreeRTOS benchmark 没有这些。
   旧表 Async `.bss` 18568 B vs FreeRTOS 16840 B，其中约 1.6 KiB 是基准数组，不是内核。
2. **两边都固定预留 16 KiB heap**：`.bss` 大部分是 heap，不代表实际任务 RAM。
3. **动态 RAM 应看实际使用**：`docs/RAM_REPORT.md` 中 N=4、size64 时：
   - Async heap 896 B + 共享栈 160 B；
   - FreeRTOS heap used 5400 B（含私有栈和 idle/控制任务）。
   Async 的动态任务内存明显更低；静态 `.bss` 只反映“预留了 16 KiB heap”。

## 结论

- 在相同最小负载下：**Async `.text` 更小 168 B**；静态总占用仅高 172 B（+0.84%），
  差异主要是超时等待所需的 Waitable 用户对象；
- Async 的运行时任务内存远低于 FreeRTOS（见 RAM_REPORT）；
- 旧“Async 占用更高”的表格不是同负载比较，已从 README 的主占用表替换为本结果，
  旧完整基准 ELF 大小仅作为“含全部测试代码的固件大小”另行备注。
