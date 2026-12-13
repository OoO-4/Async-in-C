/**
 * @file async_coroutine.c
 * @brief 协程帧管理：v1 风格把活动栈段迁移到堆（SP 仍回到 stack_base）。
 */
#include "async/async.h"
#include "async_internal.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

AsyncReg AsyncCoroutine_EnterHelper(AsyncCoroutineScope *scope, AsyncReg sp)
{
    unsigned flags = async_kernel.flags;
    scope->flags = flags;
    scope->sp = sp;
    scope->size = async_kernel.stack_base - sp;

    if (flags & ASYNC_SCOPE_FREE) {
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

    for (size_t i = 0; i < scope->size; i += sizeof(uint32_t)) {
        *(uint32_t *)(scope->hp + i) = *(uint32_t *)(scope->sp + i);
    }
    return scope->hp - scope->sp;
}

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

void Async_CoroutineExitFast(AsyncCoroutineScope *scope)
{
    async_kernel.stack_base = scope->sp;
}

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
