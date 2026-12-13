# Async-in-C

[English](README.en.md) | 简体中文

> 用 **C 语言的同步语法**编写嵌入式异步/多任务程序：**栈式协程 + 协作式调度内核**。
> 面向单核 Cortex-M（Thumb），无需为每个任务预留固定栈。

**项目状态：实验原型（v0.2.0-dev，分支 `refactor/v2`）——不可用于生产环境。**
本版本是一次分层重构：公共接口与内核/移植层分离、零 CMSIS 依赖、Thumb-1/Thumb-2 双内核支持、
接口全部带功能注释。`main` 分支保留 v1 实现，`legacy/` 目录保留 v1 源码作参考。

| 维度 | 状态 |
| --- | --- |
| 协作式调度 / 上下文切换 | ✅ 可用（切换仅保存/恢复 FP、PC） |
| `asyncFast` 栈帧协程（无堆、无拷贝） | ✅ 可用（必须 LIFO 结束） |
| `async` 堆帧迁移协程（可跨普通函数挂起） | ⚠️ 实验性（依赖编译器帧指针寻址局部变量，见 §7） |
| 等待/通知（Subject + Waitable） | ✅ 可用；条件回调整型参数，可生成 O(1) 跳转表 |
| 软件定时器（无序表 + 归并排序） | ✅ 可用；host 单测覆盖 |
| 系统时钟（16.16 定点、1ms tick、16 位硬件计数器） | ✅ 可用 |
| 移植层（port） | ✅ Cortex-M / host 两套实现，无 CMSIS/HAL 依赖 |
| Thumb 内核支持 | ✅ M0 / M0+ / M3 / M4 / M7 编译矩阵通过 |
| 构建系统 / 自动化测试 / CI | ⚠️ 提供脚本（host 单测、编译矩阵、QEMU 骨架），CI 待接入 |

---

## 1. 设计目标

RTOS 用抢占式调度和**每任务固定栈**换实时性，代价是任务栈按最坏情况静态预留、切换要进中断。
本项目换一条路：

- **协作式调度**：只在显式挂起点（`Async_Yield` / `Async_Wait*`）切换，切换不进中断；
- **没有"每任务固定栈"**：`asyncFast` 直接用共享栈上的帧；`async` 在需要跨普通函数挂起时把栈帧迁移到堆；
- **同步写法**：`Async_WaitFor(&w, Async_Ms(500))` 就像阻塞调用，背后是协程挂起；
- **统一等待**：任意数量任务的超时可挂在一起，不额外占用硬件定时器；
- **可移植**：CPU/编译器相关代码全部收敛到 `port/`，内核不依赖 CMSIS、HAL 或具体 MCU。

## 2. 成本模型

| 操作 | 堆分配 | 栈拷贝 | 说明 |
| --- | --- | --- | --- |
| 任务切换（`Async_Yield`） | 无 | 无 | 只保存/恢复 FP、PC 两个寄存器，O(1)，与任务数无关 |
| 等待挂起 / 事件唤醒 | 无 | 无 | 链表摘除/插入 O(1)；定时等待插入无序表 O(1) |
| `asyncFast` 进入/退出 | 无 | 无 | 仅记录栈边界，必须 LIFO 结束 |
| `async` 进入/退出 | 可能 `malloc` | 拷贝未迁移栈段 | 用于跨普通函数挂起；开销与栈深度相关 |
| 超时到期处理 | 无 | 无 | 无序表 + 有序表按需归并排序 |

> `asyncFast` 是长期多任务流的主路径；`async` 只用于必须"跨普通函数挂起"的少数场景。

## 3. 目录结构

```
include/async/   公共接口（async.h 为入口；每个外部接口都有功能注释）
src/             内核实现：scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M 移植层（PRIMASK、DMB/ISB、WFI、SP/FP、DWT；Thumb-1/2 通用）
port/host/       主机仿真移植层（host 单测用）
tests/host/      host 单元测试（26 个检查点）
tests/compile/   Thumb 编译矩阵脚本（5 内核 × 全部源文件）
tests/qemu/      QEMU mps2-an385 裸机测试骨架（启动/链接/semihosting）
tools/           便携工具链安装、真机调试脚本
examples/        STM32H750 示例（当前仍为 v1 接口，见 §7）
legacy/          v1 实现（参考用，后续移除）
```

## 4. 快速开始

### 4.1 环境要求

- 生产/真机：**arm-none-eabi-gcc**，必须 `-fno-omit-frame-pointer`；
- 编译检查：Zig/clang（`tests/compile/matrix.ps1` 使用），freestanding 无 libc 时需要 `tests/qemu/shim/stdlib.h` 之类的 shim；
- 目标：Cortex-M（Thumb）。Cortex-M0/M0+/M3/M4/M7 已通过编译矩阵；运行级验证需满足 §7 的编译器条件。

工具安装与网络限制见 [docs/TOOLS.md](docs/TOOLS.md)。

### 4.2 最小接线

```c
#include "async/async.h"

// 1) 板级定时器：内核只要求“配置回调 + 一个 16 位硬件计数器”
static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;
    /* 启动 1ms tick 中断，并在中断里调用 g_tick_irq() */
}

// 2) 条件回调整型参数：index=0 初始检查，1..N 表示第几个事件源触发
static bool btn_cond(size_t index, size_t user)
{
    (void)index;
    return *(bool *)(uintptr_t)user;    // user 可存指针
}

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

asyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);          // 挂起直到条件成立
        LED_Toggle();
    }
}
async_end

static void entry(void) { (void)Async_TaskCreate(app); }

int main(void) {
    /* 时钟 / GPIO / 定时器初始化 */
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);                 // 正常情况不返回
}
```

想只等一段时间时用 `Async_WaitFor(&waitable, Async_Ms(500))`（可把条件设为恒 `false`）。

说明：
- `AsyncSubject_Init(&subject, user)` 可携带用户数据指针；
- 等待对象直接声明变量即可，无需宏；
- 任务函数用 `async` / `asyncFast` 宏定义，结尾 `async_end`；`Async_TaskCreate` 从堆创建 TCB，`Async_TaskCreateStatic(&storage, fn)` 使用调用者提供的静态存储（无堆环境）。

## 5. 接口清单

公共接口都在 `include/async/` 下，头文件注释是权威说明。

| 分组 | 接口 |
| --- | --- |
| 启动/调度 | `Async_Start`、`Async_TaskCreate`、`Async_TaskCreateStatic`、`Async_LoopHook`、`Async_IdleHook`、`Async_Panic` |
| 协程 | `async` / `asyncFast` / `async_end`、`Async_Yield`、`Async_YieldMigrate` |
| 等待/通知 | `AsyncSubject_Init`、`Async_Notify`、`Async_WaitInstall`、`Async_Wait`、`Async_WaitAt`、`Async_WaitFor`、`Async_WaitUninstall` |
| 时间 | `Async_SetTimebase`、`Async_Now`、`Async_NowBase`、`Async_Decode`、`Async_Ms`、`Async_Us` |
| 移植层 | `AsyncPort_*`（`port/cortex-m` 提供 Cortex-M 实现；换 MCU 只改这一层） |

## 6. 已验证内容

| 验证 | 命令 | 结果 |
| --- | --- | --- |
| host 单元测试 | `tests\run-tests.ps1` | 26 checks, 0 failed（定时器排序/删除/边界到期、时间戳解码、最近 deadline） |
| Thumb 编译矩阵 | `powershell -File tests\compile\matrix.ps1` | 30/30：Cortex-M0/M0+/M3/M4/M7 × 6 源文件，`-Os -fno-omit-frame-pointer -Wall -Wextra` |
| QEMU 裸机骨架 | `.\tests\qemu\an385\run.ps1` | PASS：mps2-an385 构建/运行/semihosting 输出 `QEMU-HARNESS-OK`、退出码 0 |
| 真机调试链路 | `.\tools\debug-h750.ps1` | ST-LINK/V2 + STM32H750：复位 halt、硬件断点、step、寄存器/内存读写、detach 后运行均通过（详见 [docs/TOOLS.md](docs/TOOLS.md) §8） |

## 7. 已知限制（重要）

1. **运行级仿真受编译器寻址方式限制**：挂起/帧迁移路径要求协程局部变量按帧指针寻址。
   本机 clang/Zig 在 `-Os/-O0` 下对部分函数使用 SP 相对寻址，帧迁移后局部变量失效（QEMU 上实测可见）。
   因此：v2 的运行行为需要 arm-none-eabi-gcc 构建验证（与 CubeIDE 真机一致），或改为
   "每协程独立栈 + 切换保存/恢复 SP" 的设计（v2.1 方向）。
2. `async`（堆帧迁移）仍为实验性；`asyncFast` 要求严格 LIFO 结束。
3. `examples/STM32H750VBTX` 仍是 v1 接口，尚未迁移到 v2。
4. Cortex-M0/M0+ 仅通过编译矩阵，尚无运行级验证。
5. 尚无优先级、tickless 低功耗、信号量/事件组等原语；`malloc` 失败统一走 panic。
6. 无 CI、无静态分析接入；`legacy/` 待清理。

## 8. 开发与测试

```powershell
# 工具链（便携安装，见 docs/TOOLS.md）
node tools/install-tools.mjs
. .\.tools\env.ps1

# v2 测试
tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1
.\tests\qemu\an385\run.ps1

# 真机调试（ST-LINK + STM32H750）
.\tools\debug-h750.ps1
```

分支约定：`refactor/v2` 为 v2 开发分支（tag `v0.2.0-dev`）；`main` 为 v1 稳定线。

## 9. 许可

Apache License 2.0，见 [LICENSE](LICENSE)。
