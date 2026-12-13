/**
 * @file async_port_cm.c
 * @brief Cortex-M 移植层：Thumb-1（ARMv6-M，M0/M0+）与 Thumb-2（ARMv7-M，M3/M4/M7）通用实现。
 *
 * 只使用两个内核都支持的指令；`mov sp, rX` 等编码差异由编译器/汇编器选择。
 */
#include "async/async_config.h"

#if ASYNC_PORT_CORTEX_M

#include "async/async_port.h"

#if !defined(__ARM_ARCH)
#error "async_port_cm.c requires an ARM target"
#endif

AsyncIrqState AsyncPort_IrqSave(void)
{
    AsyncIrqState state;
    __asm__ volatile("mrs %0, primask\n\tcpsid i" : "=r"(state)::"memory");
    return state;
}

void AsyncPort_IrqRestore(AsyncIrqState state)
{
    __asm__ volatile("msr primask, %0" ::"r"(state) : "memory");
}

void AsyncPort_Barrier(void)
{
#if defined(__ARM_ARCH_6M__) || defined(__ARM_ARCH_8M_BASE__)
    __asm__ volatile("dmb" ::: "memory");
#else
    __asm__ volatile("dmb" ::: "memory");
#endif
}

void AsyncPort_InstructionBarrier(void)
{
    __asm__ volatile("isb" ::: "memory");
}

void AsyncPort_WaitForInterrupt(void)
{
    __asm__ volatile("wfi" ::: "memory");
}

AsyncReg AsyncPort_ReadSP(void)
{
    AsyncReg sp;
    __asm__ volatile("mov %0, sp" : "=r"(sp));
    return sp;
}

AsyncReg AsyncPort_ReadFP(void)
{
    AsyncReg fp;
    __asm__ volatile("mov %0, r7" : "=r"(fp));
    return fp;
}

void AsyncPort_WriteFP(AsyncReg fp)
{
    __asm__ volatile("mov r7, %0" ::"r"(fp) : "memory");
}

void AsyncPort_WriteSP(AsyncReg sp)
{
    __asm__ volatile("mov sp, %0" ::"r"(sp) : "memory");
}

bool AsyncPort_InInterrupt(void)
{
    uint32_t ipsr;
    __asm__ volatile("mrs %0, ipsr" : "=r"(ipsr));
    return ipsr != 0u;
}

uint32_t AsyncPort_Cycles(void)
{
#if defined(DWT)
    return DWT->CYCCNT;
#else
    /* 不依赖 CMSIS：直接读 DWT->CYCCNT（若未使能则返回 0） */
    return *(volatile uint32_t *)0xE0001004u;
#endif
}

#endif /* ASYNC_PORT_CORTEX_M */
