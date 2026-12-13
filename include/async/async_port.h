/**
 * @file async_port.h
 * @brief 移植层契约。内核只依赖这里声明的接口，换 CPU/编译器时实现本层即可。
 *
 * 所有 port 实现必须满足：
 * - `AsyncPort_IrqSave/Restore` 可嵌套，保存并在恢复时还原原中断状态；
 * - `AsyncPort_Barrier` 同时包含编译器屏障与硬件内存屏障语义（能保证跨执行流可见性）；
 * - `AsyncPort_SwitchTo` 为任务切换的最终跳转：保存现场后绝不返回；
 * - 除 `AsyncPort_SwitchTo` 外，其余接口允许在任意上下文调用。
 */
#ifndef ASYNC_PORT_H
#define ASYNC_PORT_H

#include "async_types.h"

/** 中断状态快照。 */
typedef unsigned int AsyncIrqState;

/** 关闭本核可屏蔽中断并返回之前的状态。 */
AsyncIrqState AsyncPort_IrqSave(void);

/** 恢复由 AsyncPort_IrqSave 保存的状态。 */
void AsyncPort_IrqRestore(AsyncIrqState state);

/** 全屏障：编译器屏障 + 硬件内存屏障（Cortex-M: DMB）。 */
void AsyncPort_Barrier(void);

/**
 * @brief 纯编译器屏障（`asm volatile("":::"memory")`，不产生指令）。
 *
 * 单核 Cortex-M 内核内部只用编译器屏障保护"中断写、任务读"的软件标志/队列；
 * 不使用关中断或 LDREX/STREX。硬件屏障只在客户应用确实需要跨总线可见性时使用。
 */
static inline void AsyncPort_CompilerBarrier(void)
{
#if defined(__GNUC__) || defined(__clang__)
    __asm__ volatile("" ::: "memory");
#endif
}

/** 指令同步屏障（修改代码/跳转后需要时使用）。 */
void AsyncPort_InstructionBarrier(void);

/** 进入低功耗等待，直到有中断发生。调用前应已允许中断。 */
void AsyncPort_WaitForInterrupt(void);

/** 读取当前栈指针（仅任务上下文，调试/迁移用）。 */
AsyncReg AsyncPort_ReadSP(void);

/** 读取当前帧指针（编译器需 `-fno-omit-frame-pointer`）。 */
AsyncReg AsyncPort_ReadFP(void);

/** 写帧指针（仅上下文切换/帧迁移内部使用）。 */
void AsyncPort_WriteFP(AsyncReg fp);

/** 写栈指针（仅帧迁移内部使用）。 */
void AsyncPort_WriteSP(AsyncReg sp);

/** 返回 `true` 表示当前处于中断上下文（若平台无法判断，返回 false）。 */
bool AsyncPort_InInterrupt(void);

/** 读取周期计数器（性能测试可选，无则返回 0）。 */
uint32_t AsyncPort_Cycles(void);

/* ---------------- 强制内联辅助（挂起点需要读"调用者"的 r7/sp） ---------------- */

#if defined(__arm__) || defined(__thumb__) || defined(__ARM_ARCH)

/** 读取调用者的帧指针 r7（必须内联，否则读到的是本函数的帧）。 */
static inline AsyncReg AsyncPort_ReadFPInline(void)
{
    AsyncReg fp;
    __asm__ volatile("mov %0, r7" : "=r"(fp));
    return fp;
}

/** 读取调用者的栈指针。 */
static inline AsyncReg AsyncPort_ReadSPInline(void)
{
    AsyncReg sp;
    __asm__ volatile("mov %0, sp" : "=r"(sp));
    return sp;
}

/** 当前是否在中断上下文（读 IPSR，内联避免函数帧开销）。 */
static inline bool AsyncPort_InInterruptInline(void)
{
    uint32_t ipsr;
    __asm__ volatile("mrs %0, ipsr" : "=r"(ipsr));
    return ipsr != 0u;
}

#if defined(__ARM_FP) && (__ARM_FP > 0)
#define ASYNC_PORT_FPU_CLOBBER , "d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", \
                               "d8", "d9", "d10", "d11", "d12", "d13", "d14", "d15"
#else
#define ASYNC_PORT_FPU_CLOBBER
#endif

/**
 * @brief 让编译器把所有可能失联的寄存器落栈（只保留 r7 帧指针）。
 *
 * 用寄存器约束而不是手写保存指令，恢复现场后编译器会自动重新加载所需值。
 */
static inline void AsyncPort_ClobberRegisters(void)
{
    __asm__ volatile("" ::: "r0", "r1", "r2", "r3", "r4", "r5", "r6",
                     "r8", "r9", "r10", "r11", "r12", "r14"
                     ASYNC_PORT_FPU_CLOBBER, "memory");
}

#else /* 主机仿真：无寄存器约束 */

static inline AsyncReg AsyncPort_ReadFPInline(void) { return 0; }
static inline AsyncReg AsyncPort_ReadSPInline(void) { return 0; }
static inline bool AsyncPort_InInterruptInline(void) { return false; }
static inline void AsyncPort_ClobberRegisters(void) { __asm__ volatile("" ::: "memory"); }

#endif

#endif /* ASYNC_PORT_H */
