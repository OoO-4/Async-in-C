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

#endif /* ASYNC_PORT_H */
