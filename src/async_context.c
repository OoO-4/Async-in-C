/**
 * @file async_context.c
 * @brief 上下文切换的 Thumb 汇编（Thumb-1 / Thumb-2 通用写法）。
 *
 * v2.2：每个任务有私有栈，切换时恢复 SP/FP/PC 即可；不迁移栈帧。
 */
#include "async/async.h"
#include "async_internal.h"

#if defined(__ARM_ARCH)

__attribute__((naked, noreturn)) void AsyncContext_SwitchTo(AsyncTcb *next __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "ldr r1, =async_kernel\n\t"
                     "str r0, [r1, %[running]]\n\t"
                     "ldr r3, [r0, %[sp]]\n\t"
                     "cmp r3, #0\n\t"
                     "beq 1f\n\t"
                     "mov sp, r3\n\t"
                     "1:\n\t"
                     "ldr r7, [r0, %[frame]]\n\t"
                     "ldr r2, [r0, %[pc]]\n\t"
                     "mov pc, r2\n\t"
                     ".ltorg\n\t" ::
                         [running] "i"(offsetof(AsyncKernel, running)),
                     [sp] "i"(offsetof(AsyncTcb, sp)),
                     [frame] "i"(offsetof(AsyncTcb, frame)),
                     [pc] "i"(offsetof(AsyncTcb, pc)));
}

#else /* 主机仿真：上下文切换不可用，直接中止。 */

#include <stdlib.h>

__attribute__((noreturn)) void AsyncContext_SwitchTo(AsyncTcb *next __attribute__((unused)))
{
    (void)next;
    abort();
}

#endif
