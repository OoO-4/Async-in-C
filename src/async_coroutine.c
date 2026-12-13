/**
 * @file async_coroutine.c
 * @brief 协程帧管理：堆帧迁移 helper、栈帧协程退出、Yield 实现。
 */
#include "async/async.h"
#include "async_internal.h"


#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

/* 由 async_context.c 的汇编入口调用（堆帧迁移版本）。 */
AsyncReg AsyncCoroutine_EnterHelper(AsyncCoroutineScope *scope, AsyncReg sp)
{
    unsigned flags = *(const unsigned *)&async_kernel.flags;
    scope->flags = flags;
    scope->sp = sp;
    scope->size = async_kernel.stack_base - sp;

    if (flags & ASYNC_SCOPE_FREE) {
        /* 需要独立堆帧（可跨普通函数挂起） */
        if (async_kernel.callee_frame_size < scope->size) {
            scope->hp = (AsyncReg)malloc(scope->size);
            if (!scope->hp) {
                Async_Panic(ASYNC_ERR_NOMEM);
            }
        } else {
            async_kernel.callee_frame += scope->size;
            async_kernel.callee_frame_size -= scope->size;
            scope->hp = async_kernel.callee_frame;
        }
    } else {
        async_kernel.callee_frame += scope->size;
        async_kernel.callee_frame_size -= scope->size;
        scope->hp = async_kernel.callee_frame;
    }

    /* 整段复制（按字） */
    for (size_t i = 0; i < scope->size; i += sizeof(uint32_t)) {
        *(uint32_t *)(scope->hp + i) = *(uint32_t *)(scope->sp + i);
    }
    return scope->hp - scope->sp;
}

/* 由汇编出口调用。 */
void AsyncCoroutine_ExitHelper(AsyncCoroutineScope *scope)
{
    for (size_t i = 0; i < scope->size; i += sizeof(uint32_t)) {
        *(uint32_t *)(scope->sp + i) = *(uint32_t *)(scope->hp + i);
    }
    if (scope->flags & ASYNC_SCOPE_FREE) {
        if (scope->hp != async_kernel.callee_frame - scope->size) {
            free((void *)async_kernel.callee_frame);
        }
        free((void *)scope->hp);
        async_kernel.callee_frame = 0;
        async_kernel.callee_frame_size = 0;
    } else {
        async_kernel.callee_frame = scope->hp;
        async_kernel.callee_frame_size = scope->size;
    }
}

/* 栈帧协程退出：只需要恢复栈基准（正常 C 返回已恢复 SP）。 */
void Async_CoroutineExitFast(AsyncCoroutineScope *scope)
{
    async_kernel.stack_base = scope->sp;
}

/* 主动让出：保存 FP/PC 后切换到下一个任务，恢复后继续。 */
void Async_Yield(void)
{
    AsyncTcb *self = async_kernel.running;
    self->frame = AsyncPort_ReadFP();
    if (!self->frame) {
        goto async_yield_resume;
    }
    self->pc = (void *)(1 + (uintptr_t)&&async_yield_resume);
    AsyncScheduler_YieldCurrent();
async_yield_resume:
    Async_ClobberRegisters();
}

/* 带帧迁移的让出：在普通函数里调用也能安全挂起（有堆开销）。 */
#if ASYNC_ENABLE_HEAP
async(void, Async_YieldMigrateImpl, (void))
{
    Async_Yield();
}
async_end

void Async_YieldMigrate(void)
{
    Async_YieldMigrateImpl();
}
#else
void Async_YieldMigrate(void)
{
    Async_Yield();
}
#endif
