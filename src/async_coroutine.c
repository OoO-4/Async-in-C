/**
 * @file async_coroutine.c
 * @brief v2.3 协程入口/出口：
 *  - async：按入口实际栈帧大小自动 malloc 精确堆帧，拷贝后把 SP 恢复到共享栈边界；
 *           退出时把堆帧拷回原栈位置、释放，并恢复 FP/SP 供函数正常返回。
 *  - asyncFast：不迁移栈帧，记录共享栈边界；内部挂起/执行/阻塞可交错，
 *    但退出顺序必须后进先出，只在 cleanup 时检查 fast_top；
 *    默认 TCB 在首次进入时从临时堆 TCB 迁移到任务帧内（ASYNC_FAST_TCB_IN_STACK）。
 */
#include "async/async.h"
#include "async_internal.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

/* ---------------- async：自动堆帧 ---------------- */

AsyncReg ____Async_CoroutineEnterBody(AsyncCoroutineScope *scope, AsyncReg sp)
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
    /* 帧大小已按 4 字节对齐：按字拷贝并 4 字展开，减少入口迁移开销。 */
    const uint32_t *src = (const uint32_t *)scope->sp;
    uint32_t *dst = (uint32_t *)scope->hp;
    size_t n = scope->size / sizeof(uint32_t);
    size_t i = 0;
    for (; i + 4u <= n; i += 4u) {
        dst[i + 0u] = src[i + 0u];
        dst[i + 1u] = src[i + 1u];
        dst[i + 2u] = src[i + 2u];
        dst[i + 3u] = src[i + 3u];
    }
    for (; i < n; ++i) {
        dst[i] = src[i];
    }
    /* 拷贝完成后由下面的 naked 入口把 SP 拉回共享栈边界：
     * 原栈帧立即从当前执行栈中回收（栈不是堆，无需 free）；
     * scope->sp 仅保留给退出时拷回。 */
    AsyncPort_CompilerBarrier();
    return scope->hp - scope->sp;
}

__attribute__((naked, used)) void __Async_CoroutineEnter(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "mov r1, sp\n\t"
                     "push {lr}\n\t"
                     "bl ____Async_CoroutineEnterBody\n\t"
                     "adds r7, r7, r0\n\t"
                     "ldr r0, [sp]\n\t"
                     "ldr r1, =async_kernel\n\t"
                     "ldr r1, [r1, %[sb]]\n\t"
                     /* 栈帧已拷到 heap；SP 回到共享栈边界，逻辑释放栈上帧。 */
                     "mov sp, r1\n\t"
                     "bx r0\n\t"
                     ".ltorg\n\t" ::
                         [sb] "i"(offsetof(AsyncKernel, stack_base)));
}

void ____Async_CoroutineExitBody(AsyncCoroutineScope *scope)
{
    /* 与入口对应的字拷贝/4 字展开。 */
    uint32_t *dst = (uint32_t *)scope->sp;
    const uint32_t *src = (const uint32_t *)scope->hp;
    size_t n = scope->size / sizeof(uint32_t);
    size_t i = 0;
    for (; i + 4u <= n; i += 4u) {
        dst[i + 0u] = src[i + 0u];
        dst[i + 1u] = src[i + 1u];
        dst[i + 2u] = src[i + 2u];
        dst[i + 3u] = src[i + 3u];
    }
    for (; i < n; ++i) {
        dst[i] = src[i];
    }
#if ASYNC_ENABLE_HEAP
    free((void *)scope->hp);
#endif
    scope->hp = 0;
    scope->flags = 0;
}

__attribute__((naked, used)) void __Async_CoroutineExit(AsyncCoroutineScope *scope __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "ldr r1, [r0, %[sp]]\n\t"
                     "mov sp, r1\n\t"
                     "ldr r2, [r0, %[hp]]\n\t"
                     "subs r2, r1, r2\n\t"
                     "add r7, r7, r2\n\t"
                     "b ____Async_CoroutineExitBody\n\t"
                     ".ltorg\n\t" ::
                         [sp] "i"(offsetof(AsyncCoroutineScope, sp)),
                     [hp] "i"(offsetof(AsyncCoroutineScope, hp)));
}

/* ---------------- asyncFast：共享栈，不迁移，LIFO ---------------- */

_Static_assert(sizeof(AsyncTcb) <= sizeof(AsyncFastTcbStorage),
               "AsyncFastTcbStorage is too small");

#if ASYNC_FAST_TCB_IN_STACK
/* 首次进入 AsyncFast：把创建时分配的 TCB（通常在堆上）迁移到任务帧内的栈上 TCB，
 * 释放旧堆 TCB，并替换运行队列中的节点。之后该任务一直使用栈上 TCB；
 * 退出时 TCB 随任务帧回收。 */
static AsyncTcb *AsyncFast_MigrateTcb(AsyncTcb *old, AsyncFastTcbStorage *storage)
{
    AsyncTcb *nw = (AsyncTcb *)(void *)storage;
    *nw = *old;
    nw->heap = 0;
    nw->stack = 1;
    if (old->next == old) {
        nw->next = nw;
        nw->prev = nw;
    } else {
        AsyncTcb *nx = old->next;
        AsyncTcb *pv = old->prev;
        nw->next = nx;
        nw->prev = pv;
        nx->prev = nw;
        pv->next = nw;
    }
    async_kernel.running = nw;
#if ASYNC_ENABLE_HEAP
    if (old->heap) {
        free(old);
    }
#endif
    return nw;
}
#endif

void ______Async_CoroutineEnterFastBody(AsyncCoroutineScope *scope, AsyncReg sp,
                                       AsyncFastTcbStorage *stack_tcb)
{
    if (!scope || async_kernel.stack_base < sp) {
        Async_Panic(ASYNC_ERR_STATE);
    }
    AsyncTcb *task = async_kernel.running;
#if ASYNC_FAST_TCB_IN_STACK
    if (task && task != &async_kernel.system && !task->stack && stack_tcb) {
        task = AsyncFast_MigrateTcb(task, stack_tcb);
    }
#else
    (void)stack_tcb;
#endif
    scope->task = task;
    scope->sp = sp;
    scope->hp = sp;
    scope->size = async_kernel.stack_base - sp;
    scope->flags = ASYNC_FLAG_RUN;
    scope->prev_fast = async_kernel.fast_top;
    async_kernel.fast_top = scope;
    async_kernel.stack_base = sp;
    task->fast = scope;
}

__attribute__((naked, used)) void ____Async_CoroutineEnterFast(AsyncCoroutineScope *scope __attribute__((unused)),
                                                              AsyncFastTcbStorage *stack_tcb __attribute__((unused)))
{
    __asm__ volatile(".syntax unified\n\t"
                     "mov r2, r1\n\t"
                     "mov r1, sp\n\t"
                     "push {lr}\n\t"
                     "bl ______Async_CoroutineEnterFastBody\n\t"
                     "ldr r0, [sp]\n\t"
                     "add sp, sp, #4\n\t"
                     "bx r0\n\t"
                     ".ltorg\n\t");
}

void ____Async_CoroutineExitFast(AsyncCoroutineScope *scope)
{
    if (async_kernel.fast_top != scope) {
        /* 进入/退出顺序检查：如果仍有更内层 fast 作用域存活，直接报错。
     * 内部运行/挂起/阻塞是允许的；只要退出顺序正确即可。 */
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
    if (task && task->stack) {
        /* 栈上 TCB 在任务函数帧内；必须在函数返回前完成调度器退出并切走，
         * 否则 TaskExit 会访问已回收的栈帧。 */
        AsyncScheduler_ExitCurrentFastTask();
    }
}
