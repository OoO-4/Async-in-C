/**
 * @file async_context.c
 * @brief 上下文切换与协程入口/出口的 Thumb 汇编（Thumb-1 / Thumb-2 通用写法）。
 *
 * async 协程在入口把整个活动栈段复制到堆缓冲区，并把 SP/FP 重定位到堆上：
 * - 之后协程运行在私有堆栈，挂起时保存/恢复 SP 是安全的，不会与其他任务互相覆盖；
 * - 编译器用 r7 或 sp 存取局部变量都能工作（SP 指向堆栈中与旧栈同偏移的位置）。
 *
 * 仅使用 ARMv6-M 与 ARMv7-M 共同支持的指令；跳转统一用
 * `ldr rX, [Rn, #imm]` + `mov pc, rX`（Thumb-1 不支持直接 ldr 到 PC）。
 * 字面量池使用 `.ltorg` 就地放置，避免 Thumb-1 ±1KB 范围问题。
 */
#include "async/async.h"
#include "async_internal.h"

#if defined(__ARM_ARCH)

__attribute__((naked, noreturn)) void AsyncContext_SwitchTo(AsyncTcb *next __attribute__((unused)))
{
    /* 恢复 SP：async 协程运行在私有堆栈，保存/恢复 SP 不会互相覆盖。 */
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

/* 协程进入（堆帧迁移版本）：scope->flags/sp/hp/size 由 helper 填写；
 * helper 返回 delta，随后 SP 指向堆栈中的等价位置。 */
__attribute__((naked)) void Async_CoroutineEnter(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "push {r4, r5, lr}\n\t"
                     "mov r4, r0\n\t"
                     "mov r1, sp\n\t"
                     "bl AsyncCoroutine_EnterHelper\n\t"
                     "adds r7, r7, r0\n\t"
                     "ldr r2, [r4, %[scope_hp]]\n\t"
                     "mov sp, r2\n\t"
                     "pop {r4, r5, pc}\n\t"
                     ".ltorg\n\t" ::
                         [scope_hp] "i"(offsetof(AsyncCoroutineScope, hp)));
}

/* 协程退出（堆帧迁移版本）：恢复 FP/SP，把堆帧拷回原栈段。 */
__attribute__((naked)) void Async_CoroutineExit(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
	                     "ldr r1, [r0, %[scope_sp]]\n\t"
                     "ldr r2, [r0, %[scope_hp]]\n\t"
                     "mov r3, r1\n\t"
                     "subs r3, r3, r2\n\t"
                     "adds r7, r7, r3\n\t"
                     "adds r1, #12\n\t"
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
