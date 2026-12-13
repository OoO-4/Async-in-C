/**
 * @file async_coroutine.c
 * @brief v2.3 协程入口/出口：
 *  - async：按入口实际栈帧大小自动 malloc 精确堆帧，拷贝后把 SP 恢复到共享栈边界；
 *           退出时把堆帧拷回原栈位置、释放，并恢复 FP/SP 供函数正常返回。
 *  - asyncFast：不迁移栈帧，记录共享栈边界；严格要求 LIFO（调度器保证栈顶）。
 */
#include "async/async.h"
#include "async_internal.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

/* ---------------- async：自动堆帧 ---------------- */

AsyncReg Async_CoroutineEnterBody(AsyncCoroutineScope *scope, AsyncReg sp)
{
    if (!scope || !async_kernel.stack_base || async_kernel.stack_base <= sp) {
        Async_Panic(ASYNC_ERR_STATE);
    }
    scope->task = async_kernel.running;
    scope->sp = sp;
    scope->size = async_kernel.stack_base - sp;
    scope->size = (scope->size + 3u) & ~(size_t)3u;
    scope->flags = ASYNC_FLAG_RUN;

#if ASYNC_ENABLE_HEAP
    scope->hp = (AsyncReg)malloc(scope->size);
    if (!scope->hp) {
        Async_Panic(ASYNC_ERR_NOMEM);
    }
#else
    Async_Panic(ASYNC_ERR_NOMEM);
#endif
    const uint8_t *src = (const uint8_t *)scope->sp;
    uint8_t *dst = (uint8_t *)scope->hp;
    for (size_t i = 0; i < scope->size; ++i) {
        dst[i] = src[i];
    }
    AsyncPort_CompilerBarrier();
    return scope->hp - scope->sp;
}

__attribute__((naked, used)) void Async_CoroutineEnter(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "mov r1, sp\n\t"
                     "push {lr}\n\t"
                     "bl Async_CoroutineEnterBody\n\t"
                     "adds r7, r7, r0\n\t"
                     "ldr r0, [sp]\n\t"
                     "ldr r1, =async_kernel\n\t"
                     "ldr r1, [r1, %[sb]]\n\t"
                     "mov sp, r1\n\t"
                     "bx r0\n\t"
                     ".ltorg\n\t" ::
                         [sb] "i"(offsetof(AsyncKernel, stack_base)));
}

void Async_CoroutineExitBody(AsyncCoroutineScope *scope)
{
    uint8_t *dst = (uint8_t *)scope->sp;
    const uint8_t *src = (const uint8_t *)scope->hp;
    for (size_t i = 0; i < scope->size; ++i) {
        dst[i] = src[i];
    }
#if ASYNC_ENABLE_HEAP
    free((void *)scope->hp);
#endif
    scope->hp = 0;
    scope->flags = 0;
}

__attribute__((naked, used)) void Async_CoroutineExit(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "ldr r1, [r0, %[sp]]\n\t"
                     "mov sp, r1\n\t"
                     "ldr r2, [r0, %[hp]]\n\t"
                     "subs r2, r1, r2\n\t"
                     "add r7, r7, r2\n\t"
                     "b Async_CoroutineExitBody\n\t"
                     ".ltorg\n\t" ::
                         [sp] "i"(offsetof(AsyncCoroutineScope, sp)),
                     [hp] "i"(offsetof(AsyncCoroutineScope, hp)));
}

/* ---------------- asyncFast：共享栈，不迁移，LIFO ---------------- */

void Async_CoroutineEnterFastBody(AsyncCoroutineScope *scope, AsyncReg sp)
{
    if (!scope || async_kernel.stack_base < sp) {
        Async_Panic(ASYNC_ERR_STATE);
    }
    scope->task = async_kernel.running;
    scope->sp = sp;
    scope->hp = sp;
    scope->size = async_kernel.stack_base - sp;
    scope->flags = ASYNC_FLAG_RUN;
    scope->prev_fast = async_kernel.fast_top;
    async_kernel.fast_top = scope;
    async_kernel.stack_base = sp;
    async_kernel.running->fast = scope;
}

__attribute__((naked, used)) void Async_CoroutineEnterFast(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "mov r1, sp\n\t"
                     "push {lr}\n\t"
                     "bl Async_CoroutineEnterFastBody\n\t"
                     "ldr r0, [sp]\n\t"
                     "add sp, sp, #4\n\t"
                     "bx r0\n\t"
                     ".ltorg\n\t");
}

void Async_CoroutineExitFast(AsyncCoroutineScope *scope)
{
    if (async_kernel.fast_top != scope) {
        /* 违反 LIFO：继续运行会覆盖更内层 fast 任务的栈帧，直接报错。 */
        Async_Panic(ASYNC_ERR_STATE);
    }
    async_kernel.stack_base = scope->sp + scope->size;
    async_kernel.fast_top = scope->prev_fast;
    AsyncTcb *task = scope->task;
    if (task) {
        task->fast = (scope->prev_fast && scope->prev_fast->task == task)
                         ? scope->prev_fast
                         : NULL;
    }
    scope->flags = 0;
}
