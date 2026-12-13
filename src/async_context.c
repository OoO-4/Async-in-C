/**
 * @file async_context.c
 * @brief 上下文切换与协程入口/出口的 Thumb 汇编（Thumb-1 / Thumb-2 通用写法）。
 *
 * 移植约定：仅使用 ARMv6-M 与 ARMv7-M 共同支持的指令；跳转统一用
 * `ldr rX, [Rn, #imm]` + `mov pc, rX`（Thumb-1 不支持直接 ldr 到 PC）。
 * 字面量池使用 `.ltorg` 就地放置，避免 Thumb-1 ±1KB 范围问题。
 */
#include "async/async.h"
#include "async_internal.h"

#if defined(__ARM_ARCH)

__attribute__((naked, noreturn)) void AsyncContext_SwitchTo(AsyncTcb *next __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "ldr r1, =async_kernel\n\t"
                     "str r0, [r1, %[running]]\n\t"
                     "ldr r7, [r0, %[frame]]\n\t"
                     "ldr r2, [r0, %[pc]]\n\t"
                     "mov pc, r2\n\t"
                     ".ltorg\n\t" ::
                         [running] "i"(offsetof(AsyncKernel, running)),
                     [frame] "i"(offsetof(AsyncTcb, frame)),
                     [pc] "i"(offsetof(AsyncTcb, pc)));
}

/* 协程进入（堆帧迁移版本）：scope->flags/sp/hp/size 由 helper 填写。 */
__attribute__((naked)) void Async_CoroutineEnter(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "mov r1, sp\n\t"
                     "push {lr}\n\t"
                     "bl AsyncCoroutine_EnterHelper\n\t"
                     "adds r7, r7, r0\n\t"
                     "ldr r0, [sp]\n\t"
                     "ldr r1, =async_kernel\n\t"
                     "ldr r1, [r1, %[stack_base]]\n\t"
                     "mov r2, sp\n\t"
                     "subs r2, r1, r2\n\t"
                     "add sp, r2\n\t"
                     "bx r0\n\t"
                     ".ltorg\n\t" ::
                         [stack_base] "i"(offsetof(AsyncKernel, stack_base)));
}

/* 协程退出（堆帧迁移版本）：把堆帧拷回栈并恢复 FP/SP。 */
__attribute__((naked)) void Async_CoroutineExit(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "ldr r1, [r0, %[scope_sp]]\n\t"
                     "ldr r2, [r0, %[scope_hp]]\n\t"
                     "subs r2, r1, r2\n\t"
                     "adds r7, r7, r2\n\t"
                     "mov r3, sp\n\t"
                     "subs r3, r1, r3\n\t"
                     "add sp, r3\n\t"
                     "b AsyncCoroutine_ExitHelper\n\t" ::
                         [scope_sp] "i"(offsetof(AsyncCoroutineScope, sp)),
                     [scope_hp] "i"(offsetof(AsyncCoroutineScope, hp)));
}

/* 协程进入（栈帧版本）：记录边界，不做任何分配/拷贝。 */
__attribute__((naked)) void Async_CoroutineEnterFast(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "ldr r1, =async_kernel\n\t"
                     "ldr r2, [r1, %[flags]]\n\t"
                     "str r2, [r0, %[scope_flags]]\n\t"
                     "mov r2, sp\n\t"
                     "str r2, [r0, %[scope_sp]]\n\t"
                     "str r2, [r0, %[scope_hp]]\n\t"
                     "movs r3, #0\n\t"
                     "str r3, [r0, %[scope_size]]\n\t"
                     "str r2, [r1, %[stack_base]]\n\t"
                     "bx lr\n\t"
                     ".ltorg\n\t" ::
                         [flags] "i"(offsetof(AsyncKernel, flags)),
                     [stack_base] "i"(offsetof(AsyncKernel, stack_base)),
                     [scope_flags] "i"(offsetof(AsyncCoroutineScope, flags)),
                     [scope_sp] "i"(offsetof(AsyncCoroutineScope, sp)),
                     [scope_hp] "i"(offsetof(AsyncCoroutineScope, hp)),
                     [scope_size] "i"(offsetof(AsyncCoroutineScope, size)));
}

#else /* 主机仿真：上下文切换不可用，直接中止。 */

#include <stdlib.h>

__attribute__((noreturn)) void AsyncContext_SwitchTo(AsyncTcb *next __attribute__((unused)))
{
    (void)next;
    abort();
}

void Async_CoroutineEnter(AsyncCoroutineScope *scope __attribute__((unused))) { (void)scope; abort(); }
void Async_CoroutineExit(AsyncCoroutineScope *scope __attribute__((unused))) { (void)scope; abort(); }
void Async_CoroutineEnterFast(AsyncCoroutineScope *scope __attribute__((unused))) { (void)scope; abort(); }

#endif
