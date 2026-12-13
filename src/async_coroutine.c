/**
 * @file async_coroutine.c
 * @brief 协程帧管理：把 async 协程的活动栈段迁移到私有堆栈。
 *
 * 迁移后 SP/FP 都指向堆栈中的等价位置：
 * - 挂起时保存/恢复 SP 不会与其他任务互相覆盖；
 * - 编译器用 r7 或 sp 访问局部变量都能工作；
 * - 退出时把堆栈内容复制回原栈段并释放堆，恢复调用者现场。
 *
 * 挂起点（Async_Wait / Async_Yield）在 async_inline.h 中强制内联。
 */
#include "async/async.h"
#include "async_internal.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

/* 由 async_context.c 的汇编入口调用（堆帧迁移版本）。
 * sp 是入口压入 r4/r5/lr 后的栈指针；返回 HP - SP 作为 FP 修正量。 */
AsyncReg AsyncCoroutine_EnterHelper(AsyncCoroutineScope *scope, AsyncReg sp)
{
    scope->sp = sp;
    scope->size = async_kernel.stack_base - sp;
    scope->flags = async_kernel.flags;

#if ASYNC_ENABLE_HEAP
    size_t total = scope->size + ASYNC_ASYNC_STACK_MARGIN;
    uint8_t *base = (uint8_t *)malloc(total);
    if (!base) {
        Async_Panic(ASYNC_ERR_NOMEM);
    }
    scope->hp = (AsyncReg)base + ASYNC_ASYNC_STACK_MARGIN;

    /* 复制原活动栈段到私有堆栈（含入口保存的 r4/r5/lr） */
    for (size_t i = 0; i < scope->size; i += sizeof(uint32_t)) {
        *(uint32_t *)(scope->hp + i) = *(uint32_t *)(scope->sp + i);
    }
    return scope->hp - scope->sp;
#else
    (void)scope;
    Async_Panic(ASYNC_ERR_STATE);
#endif
}

/* 由汇编出口调用：复制回原栈段并释放私有堆栈。 */
void AsyncCoroutine_ExitHelper(AsyncCoroutineScope *scope)
{
    for (size_t i = 0; i < scope->size; i += sizeof(uint32_t)) {
        *(uint32_t *)(scope->sp + i) = *(uint32_t *)(scope->hp + i);
    }
#if ASYNC_ENABLE_HEAP
    free((void *)(scope->hp - ASYNC_ASYNC_STACK_MARGIN));
#endif
    async_kernel.callee_frame = 0;
    async_kernel.callee_frame_size = 0;
}

/* 栈帧协程退出：只需要恢复栈基准（正常 C 返回已恢复 SP）。 */
void Async_CoroutineExitFast(AsyncCoroutineScope *scope)
{
    async_kernel.stack_base = scope->sp;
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
