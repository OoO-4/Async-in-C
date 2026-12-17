# v2 重构进度记录

> 规则：约每 10 分钟更新一次「已完成 / 待完成 / 问题记录」。分支：`refactor/v2`（基线 `main`）。

## 2026-12-13 14:20（启动）

**已完成**
- 创建分支 `refactor/v2`；目录骨架 `include/async/`、`src/`、`port/{cortex-m,host}/`、`tests/{host,compile,qemu}/`
- 派发两个并行子任务：QEMU 裸机测试骨架（tests/qemu）、Thumb 编译矩阵脚本（tests/compile）

**待完成**：公共头、内核模块、port 层、host 单测、编译矩阵、示例/文档

**问题记录**
- arm-none-eabi-gcc 未安装（网络限速），编译验证只能靠 Zig/clang；运行验证依赖 QEMU 方案

## 14:30（结构定稿）

**已完成**
- Windows 大小写不敏感导致 `inc/` 与旧 `Inc/`、`src/` 与旧 `Src/` 冲突：
  旧实现整体移至 `legacy/{Inc,Src}` 保留参考，新代码使用 `include/` + `src/`
- 8 个公共接口头完成：`async.h`/`async_config.h`/`async_types.h`/`async_port.h`/`async_task.h`/
  `async_coroutine.h`/`async_sync.h`/`async_time.h`
  - `Async_` 前缀 + `AsyncStatus` 错误码；等待对象直接声明（无需宏）；Subject 自带 user 指针；
    条件回调带 ctx（取代旧嵌套函数写法）；每个外部接口都有功能/参数/上下文注释

## 14:40（port + 纯逻辑模块）

**已完成**
- `src/async_timer.h/.c`：无序表 O(1) 插入 + 递归归并排序 + 任意删除 + 批量到期 + 最近 deadline（可独立单测）
- `src/async_time.c`：`AsyncTime_DecodeRaw` 纯函数解码、时间基准注册、tick 中断推进
- `port/cortex-m/async_port_cm.c`：PRIMASK 临界区、DMB/ISB、WFI、SP/FP 读写、DWT 周期计数（零 CMSIS 依赖）
- `port/host/async_port_host.c`：主机仿真 port

**问题记录**：`async_types.h` 漏 `AsyncReg`；`async_timer.h` include 路径需 `async/async_types.h`

## 14:50（内核主体）

**已完成**
- `src/async_sync.c`：Subject/Observer + Waitable 状态机（IDLE/WAITING/READY），通知/超时/唤醒短临界区
- `src/async_scheduler.c`：system TCB 作环形运行队列哨兵、ISR 就绪队列、睡眠决策、任务创建/结束/Yield/阻塞、弱符号钩子
- `src/async_context.c`：切换与协程入口/出口汇编，Thumb-1/Thumb-2 通用（`ldr`+`mov pc`、`.ltorg`）
- `src/async_coroutine.c`：堆帧迁移 helper、栈帧协程退出、Yield / YieldMigrate

**问题记录**
- Thumb-1 无 `mov sp, rX` 可用写法：改用「算差值 + `add sp, rX`」
- 栈帧协程退出去掉旧 SP 忙等循环（正常 C 返回已恢复 SP，只需恢复栈基准）

## 15:15（测试第一轮）

**已完成**
- `tests/host/test_main.c`（26 检查点）：定时器乱序插入/排序/任意删除/边界到期、时间戳解码、最近 deadline
- `tests/run-tests.ps1` 一键构建+运行；主机 gcc `-Wall -Wextra -Werror` 通过，**26 checks, 0 failed**
- Zig/clang 编译矩阵首轮：M3/M4/M7 通过；M0/M0+ 因 `ldr rX,[r1,#imm]` 偏移越界失败

**问题记录**
- Thumb-1 的 LDR 立即数偏移上限 124：内核结构体 `flags` 偏移 132
- 测试 `uint16_t counter=65536` 触发 `-Werror=overflow`

## 15:35（编译矩阵全绿）

**已完成**
- 内核结构体重排：`running`/`stack_base`/`flags` 移入前 124 字节（代码注释说明 Thumb-1 约束）
- 测试改用 60000 计数（=1ms@60kHz）
- **编译矩阵：Cortex-M0 / M0+ / M3 / M4 / M7 全部通过**（6 源文件 × 5 目标，Zig/clang）
- host 单测复跑通过

**下一迭代待办**
- [ ] QEMU 运行级测试接入（子任务骨架完成后合并）
- [ ] 示例工程迁移到 v2 接口
- [ ] README / 文档更新（当前以头文件注释为准）
- [ ] 运行期验证：上下文切换、ISR 通知、超时唤醒（需 QEMU 或真机）
- [ ] 旧 `legacy/` 目录清理

**遗留问题**
- 帧迁移/切换路径只做了编译验证，未做运行验证
- 子任务 `qemu-harness`/`compile-matrix` 产物：编译矩阵脚本已生成，QEMU 骨架仍在收尾

## 16:00（收尾：工具链验证与并行子任务合入）

**已完成**
- 合入并行子任务 `compile-matrix`：`tests/compile/matrix.ps1` + `selftest.c` + `README.md`
  - 自检 5/5 通过；修复内核结构体布局后，全量矩阵 **30/30 通过**（5 目标 × 6 源文件）
- 合入并行子任务 `qemu-harness`：`tests/qemu/an385/`（startup/link.ld/semihosting/main + build.ps1/run.ps1）
  - 实测 QEMU `-M mps2-an385` 输出 `QEMU-HARNESS-OK`、退出码 0，骨架可用
- 最终测试汇总：
  - host 单测：**26 checks, 0 failed**
  - Thumb 编译矩阵：**M0 / M0+ / M3 / M4 / M7，30/30**
  - QEMU 裸机骨架：PASS（构建+运行+输出断言）
- 分支与版本：`refactor/v2`（集成）、`refactor/v2-checkpoint`（检查点）、`tag v0.2.0-dev`

**当前测试入口**
```powershell
# host 单测（纯逻辑）
tests\run-tests.ps1
# Thumb 编译矩阵（默认 src\*.c）
powershell -File tests\compile\matrix.ps1
# QEMU 裸机骨架
.\tests\qemu\an385\run.ps1
```

**下一迭代待办（按优先级）**
- [ ] 把库真正跑进 QEMU：SysTick 时基 + 简易 malloc + 两个任务（Yield/等待/超时）运行级断言
- [ ] 示例工程迁移到 v2 接口；README / API 文档更新（当前以头文件注释为准）
- [ ] 运行期验证：上下文切换、ISR 通知、超时唤醒（QEMU/真机）
- [ ] 清理 `legacy/`（确认 v2 稳定后移除）

**已知限制（如实记录）**
- 上下文切换/帧迁移只做了编译验证，尚无运行级测试；旧实现的栈共享不变量在 v2 中沿用，需 QEMU 测试确认
- Cortex-M0 仅验证到编译与 Thumb-1 编码；运行期需在 QEMU `microbit`/`mps2-an385` 或真机验证
- 示例仍使用旧接口（在 `legacy/` 与 `examples/`），尚未迁移
## 2026-12-13 15:07–16:10（第二轮：接口调整 + 文档全量更新 + 真机接入）

**已完成**
- [x] **条件回调改回整型参数**：`bool (*)(size_t index, size_t user)`
      - `index`=0 为挂起前初始检查，1..N 为对应 Subject 触发；多条件等待对 `index` 用 switch-case 可生成 O(1) 跳转表
      - 用户上下文改为整型 `size_t user`（可存指针）；`Async_Notify` 按观察者在 waitable 中的序号传 index
- [x] **静态 TCB 接口修正**：公开 `AsyncTcbStorage`（8 字）替代不可用的不完整类型参数；
      `Async_TaskCreateStatic(AsyncTcbStorage*, fn)`，内部 `_Static_assert` 校验 TCB 容量；移除无实现的 `Async_TaskCreateFast`（v0.2.10 已按 v1 语义补实现，见下）
- [x] 尝试 v2 库级 QEMU 运行测试（临时 tests/qemu/an385_lib）：构建成功，但发现 **clang -Os/-O0 对协程局部变量使用 SP 相对寻址**，
      帧迁移后局部变量失效，QEMU 中进入 HardFault。结论：需 arm-none-eabi-gcc 或“每协程独立栈 + 切换保存/恢复 SP”设计；
      实验目录已移除，限制写入 README §7 / TOOLS §4
- [x] 清理临时调试代码（ASYNC_TRACE / Async_DebugTrace 等），恢复干净接口
- [x] **文档全量更新**：[README.md](../README.md)、[README.en.md](../README.en.md) 按 v2 重写；
      docs/TOOLS.md 更新 v2 测试入口与“仿真→实物”验证流程，并保留真机调试 §8；tests/qemu/README 补验证边界说明
- [x] 真机调试链路（用户实测）：ST-LINK/V2 + STM32H750 完成复位 halt、断点、step、寄存器/内存读写、detach 后运行；
      踩坑写入 docs/TOOLS.md §8，脚本 tools/debug-h750.ps1 纳入仓库

**最终测试结果**
- host 单测：26 checks, 0 failed
- Thumb 编译矩阵：30/30（M0/M0+/M3/M4/M7 × 6 源文件）
- QEMU 裸机骨架：PASS（QEMU-HARNESS-OK，退出码 0）
- 真机：ST-LINK + STM32H750 调试链路 PASS（库运行行为待 gcc 构建验证）

**待完成**
- [ ] 用 arm-none-eabi-gcc 构建 v2 并在 STM32H750 上验证运行（或实现 v2.1 独立栈方案）
- [ ] 示例工程迁移到 v2 接口
- [ ] CI 接入（host 单测 + 编译矩阵 + size 报告）
- [ ] `legacy/` 清理、v2 合入 `main`

## 2026-12-13 16:10–17:00（第三轮：GCC 验证、时间戳 seqlock、DWT 实测、调试友好性）

**已完成**
- [x] **clang/Zig 帧指针约束结论**：`-fno-omit-frame-pointer` 只维护 r7 链，不能强制局部变量按 r7 寻址；
      实测 `tests/compile/fp_probe.c`：GCC -Os/-O0 用 [r7]；Zig/clang 在 -Os/-O0 及 `-Xclang -mframe-pointer=all` 下仍用 [sp]。
      结论写入 README §8 / docs/TOOLS.md §10；确认不存在“禁用帧指针优化”的可用开关
- [x] **arm-none-eabi-gcc 全量验证**：新增 `tests/compile/matrix-gcc.ps1`（CubeIDE 12.3.1 自带路径，`-GccPath` 可覆盖）；
      M0/M0+/M3/M4/M7 × 7 源文件 = **35/35**，零警告；修复 GCC 兼容问题：
      `.syntax unified`（Thumb-16 下的 adds/subs）、FPU clobber 列表逗号、GCC 别名/未用参数警告、`ASYNC_FLAG_*` 简化
- [x] **时间戳三域竞争修复**：改为 seqlock（ISR seq 奇偶 + 屏障 + 64 位软件时钟追加），读者重试 ≤8；
      任务上下文兜底用临界区保证单调，ISR 上下文兜底置 valid=false；新增 `Async_TimeGetStats/ResetStats` 诊断计数
- [x] **host 测试扩充**：159 checks，含旧方案回退复现、读者重试单调、bit[16:31]→bit[32:64] 进位、fallback/统计
- [x] **QEMU 运行级测试**：
      - `tests/qemu/an385_lib`：堆/静态 TCB 创建→派发→自然退出→系统任务经 SysTick 恢复；PASS（3 任务）
      - `tests/qemu/an385_time`：SysTick 打断下 30273882 次读取，0 回退/0 无效/1250 重试/0 兜底/3003 tick；PASS
      - 修复调度循环恢复点：GCC 循环旋转会把 `&&begin` 合并到 WFI 块，测试用 SysTick 唤醒；经验写入 TOOLS §4.4
- [x] **真机 DWT 实测（RAM 加载，不写 Flash）**：新增 `examples/bench/h750` 一键脚本 + GDB 批处理；
      STM32H750 @HSI 64MHz：每 1ms tick 64000 cycles；`Async_Now()` min242/avg248 cycles；TIM2 ISR min177/max223；
      596397 次读取 0 回退/0 兜底/2101 重试。踩坑（VTOR、DWT->LAR 解锁、完成断点、恢复原固件复位向量）写入 TOOLS §9
- [x] **调试友好性**：新增公开 `Async_GetDebugInfo()`（任务/队列/定时器/tick/时间戳计数）、内部弱符号
      `Async_DebugHook(event,a,b)`、`Async_TimeGetStats()`；GDB 直接观察 `async_kernel`；文档 TOOLS §12
- [x] **文档全量更新**：README/README.en 增加实测表、时间戳章节、调试章节、GCC/矩阵/QEMU/硬件命令；
      docs/TOOLS.md 新增 §9 真机 DWT、§10 帧指针约束、§11 三域竞争、§12 调试友好性

**最终测试结果**
- host：159 checks, 0 failed
- GCC 矩阵：35/35；Zig/clang 矩阵：30/30
- QEMU：an385 骨架 PASS、an385_lib PASS、an385_time PASS（0 回退）
- STM32H750 DWT 基准：PASS（0 回退、0 兜底；Async_Now 242/248 cycles、ISR 177–223、tick 64000 cycles）

**待完成**
- [ ] v2.1：每协程独立栈 + 切换保存/恢复 SP，以运行级验证 Async_Wait/Yield 挂起-恢复（当前 QEMU 调度测试只覆盖不挂起任务）
- [ ] `examples/STM32H750VBTX` 迁移到 v2；CI 接入；legacy 清理；v2 合入 main

## 2026-12-13 17:20–18:05（v2.2：私有栈、挂起宏、无锁同步、双编译器运行验证）

**已完成**
- [x] **架构调整**：v1 共享栈在多任务同时挂起时会被覆盖（实测），改为**每任务私有栈**：
      堆任务 `malloc(TCB + ASYNC_TASK_STACK_SIZE)`，静态任务由用户提供栈；
      上下文切换只保存/恢复 SP/FP/PC，不再做栈帧迁移/拷贝。
- [x] **挂起点强制内联**：`Async_Yield/Wait/WaitAt/WaitFor` 为 `async_inline.h` 宏，
      `__COUNTER__` 唯一标签 + frame 为零 goto 锚点；恢复后**先 clobber 寄存器再读局部变量**
      （修复 clang 把 waitable 保存在 r4-r11 导致指针变成代码地址的问题）。
- [x] **无中断/无原子调度与同步**：ISR Notify 只置 pending + 推无锁唤醒环；
      等待链表/定时器/运行队列全部任务上下文；唯一可运行任务 Yield 时先回系统任务，避免定时器饿死。
- [x] **每任务私有栈 API**：`Async_TaskCreateStatic(storage, stack, bytes, fn)`；`ASYNC_TASK_STACK_SIZE`。
- [x] **时间戳**：无关中断三域多读 + 无分支记录函数；边界退化最新 tick 起点，不回退。
- [x] **QEMU 全路径运行测试 PASS**：Yield 并发、Notify 条件等待、纯超时、组合等待、
      AsyncFast、静态 TCB、迁移任务、DebugInfo；GCC 与 Zig/clang 两种构建均 PASS。
- [x] **文档**：README/README.en 重写为 v2.2；TOOLS 增加双编译器/QEMU 结果、v2.2 真机基准说明。
- [x] **真机基准固件更新**：Cache 开/关、Yield/条件/延时/组合等待 DWT 测量、时间戳单调性；
      结果块扩展；run.ps1 解析更新。

**验证结果**
- host：219 checks, 0 failed
- GCC 矩阵：35/35；Zig/clang 矩阵：30/30
- QEMU an385_lib（GCC）：PASS；QEMU an385_lib（Zig/clang）：PASS
- QEMU an385_time：约 4900 万读取，0 回退
- 真机 DWT：固件已更新，但本机 ST-LINK 出现 `DEV_USB_COMM_ERR`（USB 探针消失），待重新插拔后复测

**待完成**
- [ ] 重新插拔 ST-LINK 后跑真机 Cache 开/关、四类非业务耗时、RAM/ROM 占用
- [ ] 引入 FreeRTOS-Kernel（已获取 commit f388a5c）做同逻辑对比
- [ ] examples 迁移到 v2（当前 STM32H750 示例仍 v1）
- [ ] 文档补真实 DWT/占用数据；CI；legacy 清理

## 2026-12-13 18:05–18:45（第五轮：FreeRTOS 对比基准、examples 迁移、占用对比）

- [x] FreeRTOS-Kernel f388a5c 裁剪 vendor 到 `third_party/FreeRTOS-Kernel`（README/LICENSE/来源记录）
- [x] `examples/bench/h750`：Async v2.2 DWT 基准（任务切换/条件/延时/组合等待、Cache 开/关）
- [x] `examples/bench/freertos_h750`：FreeRTOS 同逻辑基准（ARM_CM7/r0p1 + heap_4）
- [x] 原 `tests/bench` 两个基准迁移到 `examples/bench`，文档/脚本路径同步更新
- [x] 统一 heap 16 KiB / 任务栈 ~1 KiB 后记录占用：
      Async `.text 4696 / .data 4 / .bss 17288`；FreeRTOS `.text 6160 / .data 12 / .bss 16768`
- [x] examples/README 说明 RAM 加载、GDB 结果读取、当前 ST-LINK 状态
- [ ] 待 ST-LINK 重新插拔：跑两个真机基准、补真实 DWT 数据
- [ ] 待完成：FreeRTOS 基准 run 脚本实机验证、QEMU 功能校验、STM32H750 示例 v2 迁移、最终 tag

## 2026-12-13 18:45–19:20（第六轮：真机数据、FreeRTOS 对比、最终验证）

- [x] ST-LINK 重新插拔恢复（SN 37FF71064E573436DF071343，V2J45S7）
- [x] **Async v2.2 真机 DWT 实测**（RAM 加载，Cache 关/开）：
      Async_Now 152/155 → 63/65 cycles；Yield 181 → 60；Notify 1257 → 529；
      WaitFor(2ms) 191870/191958；组合等待 128719/128268；
      时间戳 100000 次读 0 回退/11 重试/0 兜底；CFSR 0。
- [x] **FreeRTOS 同逻辑真机实测**（f388a5c + CM7 port + heap_4）：
      taskYIELD 188/91；二值信号量 3685/1848；vTaskDelay(2ms) 127914/127956；
      组合等待 63275/63693；SysTick ISR 73/492；CFSR 0。
- [x] 修复基准问题：每遍重建 peer、free-list allocator（含 header 尺寸修正）、
      结果区 NOLOAD 清零/CPU 与复位 PC 保留、D-Cache 关闭后写结果、bench_done noinline。
- [x] 统一 heap 16 KiB/任务栈 ~1 KiB 后占用：Async `.text 4876 / data 4 / bss 17288`；
      FreeRTOS `.text 6160 / data 12 / bss 16768`（合计 22168 vs 22940）。
- [x] README/README.en/TOOLS/examples/README 写入真机数据、对比结论与量化说明；
      新增两份 `RESULT.md` 作为实测记录。
- [x] 全量回归：host 219、GCC 35/35、Zig 30/30、QEMU GCC PASS、QEMU Zig PASS、
      QEMU 时间戳 4892 万读 0 回退、板级骨架 PASS。
- [x] 内核审计：src 与 include 无 IrqSave/关中断/ldrex/strex/__atomic；内核只用编译器屏障。

## 2026-12-13 21:00–21:30（v2.3：恢复自动按需堆帧 + AsyncFast 共享栈 LIFO）

目标（用户确认）：async 自动按需分配栈帧；保留 AsyncFast 非迁移共享栈实现（按原 v1 采用 LIFO）；
移除 v2.2 每任务固定私有栈，以提高数据密度、内存/缓存利用并减少过大/过小分配。

**已完成**
- [x] `AsyncTcb` 精简（next/prev/frame/pc/sp/fn/fast/heap）；`AsyncTcbStorage` 仍为 12 字。
- [x] `Async` 宏恢复 v1 入口/退出机制：
      `Async_CoroutineEnter` 按 `stack_base - sp` 实际帧大小 malloc + 拷贝，SP 回到共享栈边界；
      `Async_CoroutineExit` 把堆帧拷回原栈位置、free、恢复 FP/SP。
- [x] `AsyncFast` 宏恢复共享栈非迁移入口/出口；入口记录并下移栈边界，退出恢复。
- [x] 严格 LIFO：内核 `fast_top` 链 + 调度器暂缓非栈顶 fast 任务；退出校验 `fast_top`（v0.2.6 起取消暂缓，仅退出校验）。
- [x] 调度器切换 SP 规则：async/新任务使用当前共享栈边界；fast 使用保存的挂起 SP；
      系统任务使用自身快照。上下文切换不再假设每任务私有栈。
- [x] API：`Async_TaskCreateStatic(AsyncTcbStorage*, fn)`（移除 stack 参数）；删除
      `ASYNC_TASK_STACK_SIZE`/`ASYNC_ASYNC_STACK_MARGIN`；`AsyncTcbStorage` 仍兼容。
- [x] 挂起宏仍强制内联；普通函数含挂起不安全，基准测量函数已改为 `Async` 嵌套。
- [x] QEMU 测试新增 AsyncFast 嵌套 LIFO 用例；GCC 运行测试 PASS（全部旧用例 + LIFO）。
- [x] 真机重跑 Async H750 基准 PASS：Cache 关/开 = Yield 233/68、Notify 2621/1003、
      WaitFor(2ms) 188975/190953、组合 127013/127665、Async_Now 159/162 & 62/66。
- [x] RAM/ROM 更新：Async `.text 5272 / data 4 / bss 17280`（合计 22556），FreeRTOS 22940。
- [x] 删除 clang/Zig 运行测试脚本：v2.3 async 帧迁移依赖 r7 局部变量寻址，clang/Zig 仅编译，
      README/TOOLS 明确说明。
- [x] 回归：host 219、GCC 35/35、Zig 30/30、QEMU lib PASS、QEMU time 约 4382 万读 0 回退、
      QEMU harness PASS。

**注意/限制**
- `Async` 每次函数入口/退出一次 malloc/free + 帧拷贝；高频嵌套 async 需评估。
- `AsyncFast` 进入/退出顺序是共享栈的固有限制；v0.2.6 起内层存活时外层可运行/挂起，仅禁止提前退出。
- `Async` 运行路径仅 GCC 验证；Zig/clang 帧迁移不支持（编译矩阵仍通过）。

## 2026-12-13 21:35–21:50（v0.2 定版）

- [x] 复验完成：host 219；GCC 35/35；Zig 30/30（仅编译）；QEMU an385_lib PASS；
      QEMU 时间戳约 4780 万读 0 回退；QEMU 骨架 PASS；Async H750 PASS；FreeRTOS H750 PASS。
- [x] 当前提交定为 **v0.2.0（相对稳定分支 `v0.2`）**；开发分支 `refactor/v2.3` 保持同提交。
- [x] 原 v1 原理实验版本标记为 **v0.1**（对应 `main` 的 v0.1-dev preview）。
- [x] README/README.en 更新版本与分支说明；examples 检查通过。
- [ ] 远端推送（下一步执行）。
- [ ] 新建性能实验分支 `perf/single-thread-async`，针对单线程异步降低切换/唤醒/帧迁移开销。

## 2026-12-13 22:30–23:30（v0.2.1：功能/性能复验、N 任务 Yield、DTCM 跳板、帧优化合并）

- [x] 在 v0.2.0 上完整复验：host 219、GCC 35/35、Zig 30/30、QEMU 调度/等待 PASS、
      QEMU 时间戳约 5000 万读 0 回退、QEMU 骨架 PASS、H750 Async/FreeRTOS PASS。
- [x] 新增 Async/FreeRTOS **2~10 任务同时 Yield** 基准，同一 200 轮与相同优先级；
      Async 每切换 234/68 → 204/62 cycles，FreeRTOS 349/188 → 354/190 cycles。
- [x] 新增 `examples/bench/h750_stack`：共享栈 AXI SRAM（D-Cache）vs DTCM；
      DTCM 栈上 GCC 内嵌函数跳板可直接执行，AXI + D-Cache 需 clean/invalidate（约 91 cycles），
      否则曾触发 CFSR=0x00010000；DTCM 跳板等待 1836/821 cycles。
- [x] 性能实验：async 帧拷贝字宽 + 4 字展开（入口+出口 1208→455 / 325→138 cycles）
      **已合并到 v0.2**；单槽帧缓存、删除 Yield 链表操作均被数据/回归否决并记录在 PERF.md。
- [x] examples/README 与各 RESULT.md、README/TOOLS/VERIFY 更新真实数据。
- [x] 完整回归后把 v0.2 更新为 v0.2.1 候选；exampels 检查通过。

## 2026-12-13 23:00–23:50（v0.2.2：定时器/Yield/忙等优化、N~10 Yield、480 MHz）

- [x] 定时器队列按 v1 重写：无序头=最早、O(1) 头插/尾插；头消费触发排序合并；
      带 2^k 缓存归并；NextDeadline O(1)；deadline 早于下一 tick 时系统任务忙等。
- [x] Yield 专用队头→队尾旋转替代通用 remove/insert+PickNext；QEMU 全部通过，
      64 MHz Yield 233/68→191/62 cycles，N=2..10 约 234/68→201/61。
- [x] 直接删除 Yield 链表操作的失败原因分析：破坏 FIFO 唤醒顺序/非队头选取；后改用旋转修复。
- [x] 新增 2~10 任务 Yield、32 节点乱序定时器增删、2ms 抖动测试；
      新增 64/480 MHz 参数（HSI PLL 480，HCLK 240，TIM2 60MHz 计数）。
- [x] 真机测试：Async/FreeRTOS 64+480、DTCM/跳板全部 PASS；CFSR=0。
- [x] examples/RESULT/README/TOOLS/VERIFY 更新；完整测试记录见 docs/VERIFY_v0.2.2.md。

## 2026-12-14 00:00–01:00（v0.2.3：RAM 水位线、Flash 运行、内部符号清理）

- [x] 新增 `examples/bench/h750_ram`：heap 统计 + 共享栈 painting；
      TASK_COUNT 1/2/4/8、TASK_DEPTH 1/2/4/8、TASK_SIZE 16/64/256/1024 差异测试。
      TCB 32 B；size64 每 worker 192 B 分配；N=4 896 B；stack 160 B；
      size1024 N=4 heap 4736 B、stack 1120 B；完整理论/实测见 docs/RAM_REPORT.md。
- [x] 新增 `examples/bench/h750_flash`：内部 Flash 0x08000000 运行 counter/waiter/notifier，
      magic FLAS、CFSR=0、yields=10、waiter/notify=1；自动备份/恢复原 Flash 并 verify（v0.2.4 起改为不还原）。
- [x] 清理内部符号：删除未用的 AsyncScheduler_StackBase、dead helper 声明；
      scheduler 内部函数改 static；协程入口/出口内部函数改 __Async_ 前缀。
- [x] 完整回归：host 219、GCC 35/35、Zig 30/30、QEMU 调度/时间戳、RAM/Flash 测试 PASS。

## 2026-12-14 00:25–01:10（v0.2.4：Async 重命名、AsyncFast/FreeRTOS RAM、Flash 保留）

- [x] `async`/`asyncFast`/`async_end` 改为 `Async`/`AsyncFast`/`AsyncEnd`（v1 legacy 示例未改）；
      QEMU/host/GCC/Zig 全部通过。
- [x] `h750_ram -Fast` 增加 AsyncFast 共享栈水位测试：N=1/2/4/8、
      depth=1/2/4/8、size=16/64/256/1024；结果实测 TCB 40B/任务、无迁移帧。
- [x] 新增 `freertos_h750_ram`：heap_4 + 私有栈，N/深度/体型矩阵，
      实测 N=4 size64 heap used 5400 B，stack alloc 176 words、high-water 134 words。
- [x] 对比：N=4 size64 Async 896+160 B，AsyncFast 288+160 B，FreeRTOS 5400 B（含私有栈）；
      AsyncFast 峰值 RAM 约为 FreeRTOS 的 1/10，但严格 LIFO。
- [x] Flash 测试改为**不还原**；测试镜像保留，不操作选项字节；magic FLAS、CFSR=0。
- [x] examples/docs/RAM_REPORT 更新；host/GCC/Zig/QEMU + H750 RAM/FreeRTOS/Flash 回归 PASS。


## 2026-12-14 01:10–01:40（v0.2.5：文档检查、乱序退出回归）

- [x] 文档检查：README.en N 任务表/延时语义/Flash 行为修正；FRAMEWORK/ROADMAP 历史链接改为 legacy/；相对链接 0 broken。
- [x] 新增 Async 乱序退出 QEMU 回归：A(4ms) 先挂起、B(1ms) 先退出、A 后退出，
      跨挂起局部 guard 正常；确认栈帧入口立即回收、退出 free(heap)，Async 不需要 LIFO。
- [x] docs/RAM_REPORT 补充 AsyncFast/FreeRTOS 对比和栈帧释放分析；Flash 不还原、不改选项字节。
- [x] 回归：host 219、GCC 35/35、Zig 30/30、QEMU 调度/时间戳 PASS，examples 6 固件构建 OK。


## 2026-12-14 01:20–01:45（v0.2.6：AsyncFast 仅退出顺序检查）

- [x] 取消 `AsyncScheduler_NextRunnable` 的非栈顶 fast 暂缓过滤；所有任务从 `stack_base` 切换。
- [x] AsyncFast 允许内部挂起/运行/阻塞交错；仅 `Async_CoroutineExitFast` 检查 `fast_top`。
- [x] QEMU 嵌套 fast 回归：inner 挂起时 outer 运行 4 次，outer 局部 guard 保持；
      inner 退出后 outer 才返回；提前退出仍 panic。
- [x] H750 AXI/DTCM 共享栈、RAM AsyncFast、Async DWT、Flash 回归 PASS。
- [x] README/TOOLS/RAM_REPORT 更新，新增 docs/VERIFY_v0.2.6.md。


## 2026-12-14 19:00–20:00（v0.2.7：结果审计、交替 RAM、TCM 分析）

- [x] 新增 `docs/TEST_AUDIT.md`：列出非最新版本数据、可疑结果及原因。
- [x] 旧队列 Cache 开关异常分析：NextDeadline O(n) 下 Cache 关 48 cycles 低于理论下限；
      旧 worktree/Cache pass 条件不等价，对比表仅作趋势，不作精确定量。
- [x] Flash 镜像残留导致 RAM benchmark 读数的环境问题记录。
- [x] `h750_ram -Alternate`：Async/AsyncFast 交替完成 3 轮；N=1/2/4/8、size16/64/256、
      depth4 全部与理论一致，mismatch=0；每批 current 回到基线 160 B。
- [x] TCM/AXI 共享栈最新数据与原因分析写入 `h750_stack/RESULT.md`。
- [x] 修正旧 footprint 表与 README 64MHz 标准项；新增 `docs/VERIFY_v0.2.7.md`。


## 2026-12-14 19:30–21:00（v0.2.8：同时挂起交替、系统 SP 修复、静态 TCM、旧测试重跑）

- [x] 交替模式改为 2N 个任务同时挂起：先建 Fast 嵌套链 F0..F_last，再在其边界下建 N 个 Async；
      F0 非 FIFO 先运行不退出，然后 A0/F_last/A1/F_last-1 交替退出；2 轮验证恢复。
- [x] 修复系统任务覆盖 Fast 帧：system 也切到当前 stack_base；非栈顶 Fast 用边界，
      栈顶 Fast 恢复保存的 SP。修复前 F0 退出触发 CFSR=0x00020000。
- [x] 交替验收：N=1/2/4/8、size16/64/256、depth4；current 回基线，peak=理论，
      stack_base 前后一致，两轮栈高水位相同，mismatch=0。
- [x] `h750_stack -StaticTcm`：.data/.bss（含 64KiB heap）搬 DTCM；Cache 关下
      Async 入口+出口 316→239，跳板 1643→1340，Yield 225→169；Cache 开基本一致。
- [x] 重跑旧版本结果：H750 Async 64/480 全套、FreeRTOS 64/480、FreeRTOS RAM 矩阵、
      Async/Fast 持久 RAM 矩阵；更新 RESULT/README/audit。
- [x] TCM 最新数据/分析更新；QEMU/host/GCC/Zig 回归。


## 2026-12-14 20:00–20:40（v0.2.9：ITCM 代码、独立新旧定时器对比）

- [x] `h750_stack -CodeItcm`：代码/向量放 ITCM（64 KiB，实用约 5.2 KiB），VTOR 指向链接向量表。
- [x] ITCM 结果：Cache 关下 Yield 235→136、帧 413→316、跳板 1844→1198；
      ITCM+DTCM 栈/静态变量后 74/127/727，Cache 开/关相同；跳板维护仅 AXI+D-Cache 为 91/92。
- [x] 新增 `examples/bench/h750_timer` 独立新旧队列基准；每次单 Cache 状态、无调度器/中断。
- [x] 重测：旧队列 36/18、125/44、315/125、741/283；新队列 94/29、647/245、45/18、52/19
      （每项 Cache 关/开）。Cache 开对两者都更快，旧“Cache 开慢 5–6 倍”异常关闭。
- [x] h750/README/audit 的定时器表替换为独立结果；TCM 结果补充 ITCM 分析。


## 2026-12-14 20:40–21:00（v0.2.9 补充：同负载占用复核）

- [x] 旧占用表口径审计：Async 完整基准多出定时器数组/Waitable/N-抖动代码，且双方固定 16KiB heap，
      不能代表内核占用。
- [x] 新增 `examples/bench/footprint` 同负载最小固件：Async text 3572 B vs FreeRTOS 3740 B；
      bss（含 heap）17028 vs 16680 B；合计 20600 vs 20428 B（+0.84%）。
- [x] 非 heap bss：Async 644 B（内核静态约 280 + 3 Waitable 336），FreeRTOS 296 B；
      两边均运行完成 done=2、CFSR=0。
- [x] README/EN/EXAMPLES/TEST_AUDIT/VERIFY 更新为同负载结果；旧 25144/23240 仅作完整基准备注。


## 2026-12-14 21:00–21:15（heap 实际用量 / stack 水位分离）

- [x] FreeRTOS RAM 测试新增主栈 MSP painting（16 KiB）：稳态 MSP 水位 88 B（ISR/异常）。
- [x] FreeRTOS `heap actual used` 明确包含 worker 私有栈/TCB/idle/控制；worker 私有栈
      high-water 作为 heap 内明细单列，不重复加入 stack。
- [x] RAM_REPORT §4.2 拆为 heap、stack、合计三表：N=4[size64] Async 1056 B、
      AsyncFast 448 B、FreeRTOS 5488 B（heap 5400 + MSP 88）。
- [x] Async 共享栈是任务运行栈+ISR（160 B）；FreeRTOS 主栈 MSP 仅 88 B，worker 栈在 heap，
      明确两类 stack 不可直接等同。


## 2026-12-14 21:15–21:35（同功能链式 A/B：帧位置 heap vs stack）

- [x] 新增 `examples/bench/h750_chain`：相同 N 任务链式全挂起、LIFO 退出，仅 `-Fast` 切换
      AsyncFast/Async；相同 body/depth/guard/控制/退出顺序。
- [x] N=4 size64：Async heap peak 984 / stack 176；AsyncFast heap 312 / stack 744；
      heap 差 672=4 个帧；stack 差 568；全部 mismatch=0。
- [x] N=1..8、depth2/4/8、size16/256/1024 全矩阵验证：Async 帧在 heap（heap 随 N/体型增），
      AsyncFast 帧在 stack（v0.2.9 时 heap 只增 TCB；v0.2.10 起 TCB 也在 stack，见下）。
- [x] RAM_REPORT 新增 §4.0；旧 `h750_ram -Fast` 标明功能不同；README/audit/VERIFY 更新。


## 2026-12-14 21:35–22:00（v0.2.10：AsyncFast TCB 进共享栈）

- [x] 参考 v1 `Async_RunTaskFast`：新增 `Async_TaskCreateFast()`，任务级 TCB 定义在入口 wrapper
      栈帧（每任务一次，32 B），嵌套协程层共享；协程宏只定义每层 scope/帧（Async 帧仍按层 malloc）。
      普通 `Async_TaskCreate` 保持堆 TCB；`Async_TaskCreateStatic` 保持静态 TCB。
- [x] 任务开始时把临时堆 TCB 迁移到入口 wrapper 并释放；退出在 cleanup 中调用
      `AsyncScheduler_ExitCurrentFastTask`，避免 TaskExit 访问已回收的栈帧；QEMU 嵌套/乱序退出 PASS。
- [x] 链式 A/B：N=4 size64 Async heap 984/stack 176；AsyncFast heap 192/stack 872；
      N=1..8 AsyncFast heap 184/192/192/192、stack 296/488/872/1640；全部 mismatch=0。
- [x] 交替：peak 992、stack 904、mismatch=0；理论改为 `peak=B+N×(136+S)`。
- [x] TCM/ITCM 重跑：AXI 237/425/1893；ITCM+DTCM+static 72/127/741。
- [x] host 219、GCC 35/35、Zig 30/30、QEMU lib、Flash PASS；v0.2.9 已推送，v0.2.10 本地。
- 限制：创建瞬间仍分配临时堆 TCB；一次性创建 N 个 Fast 时 heap 峰值仍含 N 个临时 TCB；
  FastCreate 不能用于 Async 任务；AsyncFast 需作为任务函数运行，不能直接当普通函数调用。


## 2026-12-14 21:40–22:00（v0.2.10 补充：完全无堆 + FastStatic）

- [x] 新增 `Async_TaskCreateFastStatic(bootstrap, fn)`：静态 bootstrap -> 入口 wrapper 栈帧，
      全程无 malloc/free；bootstrap 在任务开始后可复用。
- [x] `ASYNC_ENABLE_HEAP=0` 的 `Async_Start` 使用内部静态入口 bootstrap；入口 wrapper 迁移到
      入口栈帧；`Async_TaskCreate`/`Async_TaskCreateFast` 返回错误；只允许 AsyncFast/静态 TCB。
- [x] QEMU 无堆回归 `run.ps1 -NoHeap`：`NOHEAP-PASS done=4 yields=15`；malloc/free 桩被调用即失败；
      覆盖入口 wrapper、FastStatic、Async_TaskCreateStatic 与裸汇编任务入口（`naked_task`）。
- [x] 注意：AsyncFast 仍要求 LIFO；无堆测试逐个创建/等待 worker，不用多个同级 fast 同时挂起。
- [x] 任务入口函数可为裸汇编（`naked_task` 已测）；入口 wrapper 仍为 C（不依赖堆），按许可也可替换为裸汇编。


## 2026-12-14 22:00–22:20（文档图解：内存/任务流程/API 选择）

- [x] 新增实测固件 `examples/bench/h750_memflow`（S0–S12 快照）+ `RESULT.md`；
      发现并修复两个回归：嵌套 fast 层退出提前结束任务、TaskExit 未 PrepareSwitch(next)。
- [x] 重做图解（替换原 5 张）：`memory-snapshots.svg`、`task-timeline.svg`、
      `heap-less-memory.svg`、`api-decision.svg`；删除 `memory-layout/task-lifecycle/task-flow.svg`。
- [x] 新增 `docs/DIAGRAMS.md`：图例、内存模型、无堆模型、生命周期、链式/交替、API 选择、常见错误。
- [x] README/README.en 增加图解章节（内存/生命周期/链式交替/API 选择）、创建 API 对照、
      无堆与常见错误说明；修正快速开始为 AsyncFast 使用 `Async_TaskCreateFast`。
- [x] 文档链接检查通过；图像由 Python XML 解析验证。


## 2026-12-14 22:20–23:20（实测内存快照 / 任务时间轴；两个回归修复）

- [x] 新增 `examples/bench/h750_memflow`：同一 `outer→inner→普通 helper` 分别 Async/AsyncFast，
      采集 S0–S12 的 SP/FP/stack_base/heap/TCB；完整数据见 `RESULT.md`。
- [x] 修复 1：`____Async_CoroutineExitFast` 只在最外层 fast scope（`!scope->prev_fast`）
      调 `ExitCurrentFastTask`，避免嵌套 fast 内层退出时提前结束任务。
- [x] 修复 2：`AsyncScheduler_TaskExit` 增加 `PrepareSwitch(next)`，Fast 退出后 control
      恢复 SP=stack_base（此前停在 inner SP 0x2407FEA0）。
- [x] 实测：Async S5 heap288/S8 SP=0x2407FFA0/S12 heap120；Fast S5 heap120+SP0x2407FF30+
      TCB0x2407FFA0/S8 SP=0x2407FE78/S12 SP=0x2407FFC8；mismatch=0。
- [x] 图解全部替换：`memory-snapshots.svg`（实测内存快照+前后对照）、`task-timeline.svg`
      （创建/调度/等待时间轴+活跃调用链）、`heap-less-memory.svg`、`api-decision.svg`；
      README/EN/DIAGRAMS/TOOLS 更新；旧图删除。
- [x] 回归：QEMU heap/noheap、host 219、GCC 35/35、Zig 30/30；链式/交替数据不变；
      ST-LINK 偶发 USB 错误，TCM 部分组合需以最新重跑为准。


## 2026-12-14 23:40（参考示例 drawio 重绘内存模型图）

- [x] 参考 `内存模型说明图——示例.drawio` 的**双行蛇形快照**布局重绘 `memory-snapshots.svg`：
      上排 S0→S8 进入/调用→，右侧下移到 S9，下排 S9→S12 返回/退出←；
      每列左=Heap、右=Shared Stack；Async/Fast 各一组；橙色 TCB、绿色 Async 堆帧、蓝色 Fast 栈帧、
      紫色普通 helper/静态 system TCB、灰色 main/start；S4 临时 TCB 虚线。
- [x] 按 h750_memflow 实测 S0–S12 填入 SP、heap、TCB、调用链；S3 同 S2、S6 同 S5 不重复；
      S10 为挂起前快照；S0–S12 完整地址表仍在 `examples/bench/h750_memflow/RESULT.md`。
- [x] README/EN/DIAGRAMS 更新读图说明；`python tools/gen_diagrams.py` 重新生成；SVG XML 校验通过。


## 2026-12-14 23:50–00:30（按更新示例补红框 FP 与 caller）

- [x] 参考示例已更新：红框=当前活跃帧（FP）；caller=帧内返回地址（lr）指向的调用者帧。
- [x] 重新拆分帧：Async control 64+entry8；outer 112+entry8；inner 144；TCB 对象 32、heap 块 40。
      TCB 定义 `struct AsyncTcb` 为 32 B；`AsyncTaskStartup` caller 帧 8 B 随 Async 任务帧拷入 heap。
- [x] Fast：wrapper 40 B = TCB32 + 保存 r7/lr 8；outer 112；inner 144；helper 40；
      wrapper 是共享栈新执行流根；outer 的 caller=wrapper。
- [x] 内存模型图 v3：红框=FP 帧；紫色虚线=caller；caller 箭头逐帧画出；
      Async control 与 outer 无 caller 关系（独立任务），不再暗示 control→outer。
- [x] 验证：独立 LR 采样构建 GDB 读 saved LR：control/outer→AsyncTaskStartup、inner→outer、
      helper→inner；Fast outer→wrapper 由调用点/反汇编确认。采样构建地址整体偏移，正式快照表保持未插桩地址。
- [x] README/EN/DIAGRAMS/RESULT/README（memflow）同步；SVG/link 校验。


## 2026-12-15 00:10–01:00（共享栈多活跃帧 / 无堆方案 / SP-FP 标注）

- [x] 新增无堆实测固件 `examples/bench/h750_shared_noheap`（ASYNC_ENABLE_HEAP=0）：
      Async_Start(entry) 静态 entry_bootstrap → wrapper 栈 TCB → entry→outer→inner→helper；
      S0–S11 采集 SP/FP/stack_base/TCB；heap=0；local_ok=3、mismatch=0、CFSR=0。
- [x] 实测 S5 5 个活跃帧：wrapper 40 + entry 48 + outer 112 + inner 144（均在 sb=0x2407FE70 之上）
      + helper 40（0x2407FE48..0x2407FE70，sb 之下）；SP=FP=当前帧底。
- [x] GDB 读取 S5 saved r7：helper FE48→inner FE70→outer FF00→entry FF70→wrapper FFA0；
      saved lr 目标：helper→inner、inner→outer、outer→entry、entry→wrapper。
- [x] 新图 `docs/images/shared-stack-noheap.svg`（参考蛇形；SP/FP 箭头+地址；每帧 FP 标签；
      stack_base 线；FP 链/5 活跃帧；无堆静态/heap=0）；DIAGRAMS §2、README/EN §2.2。
- [x] 现有 memory-snapshots Fast 组标为“heap 模式对照”，共享栈多帧/无堆以新图为例。
- [x] 新图生成器 `shared_stack_noheap()`；SVG/链接校验。


## 2026-12-15 22:20–（纯栈多任务 HTML 可视化接口）

- [x] 新增实测 `examples/bench/h750_pingpong_noheap`：无堆 entry→A→B 创建；A/B 条件等待+Notify
      两轮 ping-pong；S0–S11 SP/FP/sb/TCB/回合/标志；heap=0；local_ok=3、mismatch=0。
- [x] 关键实测：S7 A 恢复（B WAIT）SP=0x2407FE20=stack_base=B 边界、FP=0x2407FEC0=A 帧；
      B 帧 [FE20,FE90) 保留；S9 B 退出后 SP=FE20、sb=FEB8、FP=FEC0；FP=SP+8（entry/A/B）。
- [x] GDB 验证 S7 FP 链：A→wrapper_A FF28、B→wrapper_B FE90、entry→wrapper_entry FFA0；
      wrapper saved r7=0（根）。caller 不跨任务（entry 创建 A 但非 caller；A 创建 B 但非 caller）。
- [x] 新增 `docs/visualizer/` 纯栈版 HTML 接口：`index.html/styles.css/app.js/scenario.js` + README/SPEC；
      12 步动画，任务卡/共享栈/SP-FP/堆与静态区/等待条件/时间轴/静态表；模式 tabs 保留“堆+栈版（下一版）”。
- [x] 数据校验 `tools/validate-pure-stack-scenario.mjs`：12 步帧/状态/SP/FP/sb/ready/caller/静态迁移/
      S7/S9/S11 断言；README/EN/DIAGRAMS/TOOLS/TEST_AUDIT/VERIFY 同步。
- [x] 子代理：ui-builder 实现页面；scenario-verifier 独立校验场景语义（见 `docs/visualizer/SCENARIO_REVIEW.md`）。


## 2026-12-15 22:20–23:20（纯栈多任务 HTML 可视化：构建与审查）

- [x] `h750_pingpong_noheap` 实测与 `RESULT.md`：S0–S11；entry→A→B；A/B 两轮 ping-pong；S7 SP=FE20/FP=FEC0；
      S9 SP=FE20/sb=FEB8/FP=FEC0；heap=0；local_ok=3、mismatch=0。
- [x] 子代理 scenario-verifier 独立审查 `scenario.js`：实测/帧/LIFO/Notify/caller/FP 链 PASS；
      F1–F5 已处理（S4 wait_a→—、S6 PASS 说明、S8 SP/FP 文本、system desc、S11 措辞）；
      审查见 `docs/visualizer/SCENARIO_REVIEW.md`，追加 Lead response。
- [x] 子代理 ui-builder 实现 `docs/visualizer/{index.html,styles.css,app.js}`（零依赖、纯栈版接口、
      堆+栈版禁用 tab、动画/步进/速度/循环/键盘/静态表/图例）；数据完全由 `scenario.js` 驱动。
- [x] 子代理 ui-reviewer 独立审查：数据/教学点/交互/安全 PASS；F1 S6/S8 SP 标签裁切、F2 打印字号/分页
      及 F3–F9 低优先级项；Lead 已修 F1（pad-bottom 64、MAX_CENTER−22）、F2（打印 9px/表头/行不拆）、
      F4 skip scroll-margin、F5 checkbox 焦点键盘、F6 leaving badge、F7 表提示计数、F9 stage min-width；
      F3 对比度部分处理；审查见 `docs/visualizer/UI_REVIEW.md`。
- [x] 新增 `tools/validate-pure-stack-visualizer.mjs`（视图/alert/caller/TCB/table/pointer 几何）；
      README/EN/DIAGRAMS/TOOLS/TEST_AUDIT/VERIFY 链接与说明。
- [x] 浏览器限制：无真实浏览器截图；linkedom DOM 冒烟 + 静态 HTML/CSS/JS/几何校验通过。


## 2026-12-15 23:20–（S7 后补同步调用/返回，重新测量与 14 步可视化）

- [x] 场景扩展：S7 后 A 在 B 挂起时同步调用普通 C 函数 `sync_helper`（40 B 帧，0x2407FDF8..0x2407FE20）；
  新增 S8（调用）/ S9（返回）；原 S8–S11 顺延为 S10–S13；共 14 步 S0–S13。
- [x] 重新测量（H750）：S8 SP=FP=0x2407FDF8、sb=0x2407FE20、caller=A、B 帧保留；
  S9 SP=0x2407FE20、FP=0x2407FEC0；S7/S11 不变；local_ok=3、mismatch=0、CFSR=0。
  静态地址因 helper/g_sink +0x50：system TCB 0x24001490、entry_bootstrap 0x24001410、
  g_boot_a 0x24001258、g_boot_b 0x24001228、g_sink 0x24001288；栈帧/栈 TCB 不变。
- [x] GDB 验证 helper：saved r7=0x2407FEC0（A FP）、saved lr=0x24000509（task_a 中 bl helper 之后）；
  helper 序言 push {r7,lr}+sub32，FP=SP=帧底；caller=A；无 TCB/迁移/堆。
- [x] 可视化更新：14 步数据/时间轴/静态表；新增 sync_helper 帧、A→sync_helper caller 箭头、SYNC 徽标、
  S8 同步调用 alert、S9 返回、legend 同步调用说明；stackLow 0x2407FDF8（520 B 栈范围）；
  S13 system alert 不再误报同步调用。
- [x] 校验器更新：`validate-pure-stack-scenario.mjs`（14 步、sync 帧/调用/返回、A→sync 同任务、S13、地址）；
  `validate-pure-stack-visualizer.mjs`（14 步、S8 alert、caller/TCB、pointer 几何、S13 非同步）。
- [x] 文档更新：RESULT/README（demo）、visualizer README/UI、ROOT README/EN、DIAGRAMS、EXAMPLES、TOOLS、
  TEST_AUDIT、VERIFY；旧审查以附注说明编号顺延。
- [x] 独立子代理复核 14 步/同步扩展：scenario-verifier PASS（G1–G3 已修：system S1/S13、SPEC、index fallback）；
  ui-reviewer PASS（F1 几何/交互/leaving/reduced/XSS 全过；N1 caller 双轨、N2 文案、N3 helper 回收标签、N4 system 告警去掉同步字样已修；
  N5 40 B 空闲区紧凑化 + caller viewBox 36 已修并追加附注）。
- [x] 最终校验：`validate-pure-stack-scenario.mjs`、`validate-pure-stack-visualizer.mjs`、`node --check`、CSS 解析、
  linkedom N1–N5 冒烟全部通过；run.ps1 输出 S0–S13 + HELPER saved_r7/lr。
- [x] 最终整理：提交 c2c3522 + 本行；推送 `origin` 的 `main`/`v0.2`/`perf/single-thread-async`（均快进）及发布 tag `v0.2.7`/`v0.2.8`/`v0.2.10`；本地实验分支与 dev tags 不推送。
- [ ] 待办：真实浏览器目检/打印预览（本环境无浏览器）；本机打开 `docs/visualizer/index.html` 做最终目检。


## 2026-12-16 图解清理：仅保留 HTML + Markdown 入口

- [x] 删除 5 张静态 SVG（`docs/images/*.svg`）与生成器 `tools/gen_diagrams.py`；参考
  `内存模型说明图——示例.drawio` 移出仓库（备份在 `.tools/tmp/reference-backup/`，未跟踪）。
- [x] `docs/DIAGRAMS.md` 重写为“图解（仅 HTML 交互版）”：Markdown 入口 + 本地 iframe 嵌入预览
  + 14 步内容/校验/限制；不再保留旧静态图解章节。
- [x] README/README.en 移除所有静态图片嵌入与图-specific 描述，仅保留 HTML 图解入口；更新
  examples/README、memflow/shared_noheap README、TOOLS、TEST_AUDIT、VERIFY 中的图解引用。
- [x] 仓库现在只保留一种图解格式：`docs/visualizer/index.html`（纯栈多任务 14 步交互版）；
  Markdown 入口/嵌入见 `docs/DIAGRAMS.md`。数据/校验脚本未改。
- [ ] 待办：真实浏览器目检/打印预览。


## 2026-12-17 堆+栈版（同结构 14 步）

- [x] 新增实测 `examples/bench/h750_pingpong_heap`：entry/A 为 Async（heap TCB+帧），B 为 FastStatic
  （g_boot_b → wrapper_B 栈 TCB+帧）；同结构 A/B ping-pong、条件等待/Notify、S8/S9 sync_helper；
  heap 峰值 304 B、最终 0 B；8 次 alloc/free；local_ok=3、mismatch=0、CFSR=0。
- [x] 实测：S7 SP=0x2407FF30（stack，=sb=B 边界）、FP=0x24001880（heap）；S8 helper 0x2407FF08..0x2407FF30、
  saved r7=0x24001880、saved lr=0x2400067D；S11 A SP=stack_base=0x2407FFC8；S12 heap 304→136；S13 heap→0。
- [x] 新增 `docs/visualizer/scenario-heap.js`（14 步同结构 + heapBlocks/allocEvents/callers/statics）；
  `tools/validate-heap-stack-scenario.mjs` 校验 PASS（同结构对比纯栈版、heap 重放、S7–S13）。
- [x] 纯栈页 `index.html` 的“堆+栈版”tab 启用为链接；堆+栈页 `heap-stack.html` 同结构（UI 由 ui-builder 实现）。
- [x] 文档：DIAGRAMS（双模式链接/iframe）、README/EN、EXAMPLES、TOOLS、TEST_AUDIT、VERIFY、visualizer README/SPEC-HEAP。
- [x] 独立复核：scenario-verifier 发现 H1（AsyncTaskStartup caller 8 B 在帧块高地址端，非低端），
  修正 scenario/validator/UI/文档后复核 PASS（H1–H3 closed）；ui-reviewer 5,577 检查（H1 通过，S1 escaping 需修）。
- [x] 处理 UI 审查：S1（stack-notes 3 处未转义 → escapeHtml，XSS 107/0）、C1（cross/active/freed/inactive/未分配 对比度，最终 C1 残余 3 项已修并复核）、
  P1（打印表 8.2–8.8 px、显示 detail、地图可跨页）、W1（重复 B 文案）；heap_dom 3948/0、XSS 107/0、validators PASS；
  ui-reviewer 最终 5,581 checks/0 failed（C1 残余修完，静态对比度 7.1–10.35）。
- [x] 整理提交：新增堆+栈示例/页面/数据/校验/文档；`main`/`v0.2` 快进推送；`v0.2.10` 已发布 tag 不移动。
- [ ] 待办：真实浏览器目检/打印预览。
