/**
 * @file async_port_host.c
 * @brief 主机仿真移植层（用于在 PC 上单测不依赖硬件的模块）。
 *
 * 只实现可安全仿真的部分；上下文切换/中断在主机上直接中止。
 */
#include "async/async_port.h"

#include <stdio.h>
#include <stdlib.h>

AsyncIrqState AsyncPort_IrqSave(void) { return 0u; }
void AsyncPort_IrqRestore(AsyncIrqState state) { (void)state; }
void AsyncPort_Barrier(void) { __asm__ volatile("" ::: "memory"); }
void AsyncPort_InstructionBarrier(void) { __asm__ volatile("" ::: "memory"); }
void AsyncPort_WaitForInterrupt(void) { }
AsyncReg AsyncPort_ReadSP(void) { return 0; }
AsyncReg AsyncPort_ReadFP(void) { return 0; }
void AsyncPort_WriteFP(AsyncReg fp) { (void)fp; }
void AsyncPort_WriteSP(AsyncReg sp) { (void)sp; }
bool AsyncPort_InInterrupt(void) { return false; }
uint32_t AsyncPort_Cycles(void) { return 0; }
