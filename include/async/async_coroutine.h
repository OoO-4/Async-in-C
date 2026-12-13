/**
 * @file async_coroutine.h
 * @brief 任务定义宏与协程控制。
 *
 * 用法（两种任务）：
 * @code
 *   // 栈式协程：无堆分配/无栈拷贝，必须 LIFO 结束（常用）
 *   asyncFast(void, blinker, (void)) {
 *       while (true) {
 *           Async_WaitFor(&timer_wait, Async_Ms(500));
 *           LED_Toggle();
 *       }
 *   }
 *   async_end
 *
 *   // 堆帧协程：进入/退出时迁移栈帧，可在普通函数中挂起（有堆与拷贝开销）
 *   async(int, worker, (int arg)) {
 *       Async_Wait(&evt_wait);
 *       return arg;
 *   }
 *   async_end
 * @endcode
 *
 * 说明：宏末尾的 `{` 由宏提供；函数体结束时用 `async_end`。
 * 编译要求：GCC/Clang 的 `typeof`、语句表达式与 `__attribute__((cleanup))`；
 * 必须 `-fno-omit-frame-pointer`。
 */
#ifndef ASYNC_COROUTINE_H
#define ASYNC_COROUTINE_H

#include "async_config.h"
#include "async_types.h"

/** 协程作用域内部状态（用户不需要直接访问）。 */
typedef struct {
    AsyncReg sp;        /**< 进入时的栈指针 */
    AsyncReg hp;        /**< 迁移后的堆帧指针 */
    size_t size;        /**< 迁移帧大小 */
    unsigned flags;     /**< 内部标志 */
} AsyncCoroutineScope;

/** 标志：本次进入需要执行函数体（否则是恢复路径）。与内核 flags 位序一致。 */
#define ASYNC_SCOPE_RUN 0x04u
/** 标志：退出时释放堆帧。 */
#define ASYNC_SCOPE_FREE 0x02u

/** 内部：堆帧协程进入/退出（由 async 宏调用）。 */
void Async_CoroutineEnter(AsyncCoroutineScope *scope);
void Async_CoroutineExit(AsyncCoroutineScope *scope);

/** 内部：栈帧协程进入/退出（由 asyncFast 宏调用）。 */
void Async_CoroutineEnterFast(AsyncCoroutineScope *scope);
void Async_CoroutineExitFast(AsyncCoroutineScope *scope);

/** @brief 主动让出 CPU：只保存/恢复 FP、PC（O(1)，不分配、不拷贝）。 */
void Async_Yield(void);

/** @brief 带帧迁移的让出：可在普通函数中调用，但会生成堆帧（有开销）。 */
void Async_YieldMigrate(void);

/* ---------------- 任务定义宏 ---------------- */

#define async(Ret, Name, Params)                                                        \
    Ret Name Params                                                                     \
    {                                                                                   \
        AsyncCoroutineScope __async_scope __attribute__((cleanup(Async_CoroutineExit))); \
        Async_CoroutineEnter(&__async_scope);                                            \
        if (!(__async_scope.flags & ASYNC_SCOPE_RUN)) {                                  \
            __builtin_choose_expr(__builtin_types_compatible_p(Ret, void),               \
                                  ({ return; }), ({ return (Ret)0; }));                  \
        }

#define asyncFast(Ret, Name, Params)                                                        \
    Ret Name Params                                                                         \
    {                                                                                       \
        AsyncCoroutineScope __async_fast_scope __attribute__((cleanup(Async_CoroutineExitFast))); \
        Async_CoroutineEnterFast(&__async_fast_scope);                                        \
        if (!(__async_fast_scope.flags & ASYNC_SCOPE_RUN)) {                                  \
            __builtin_choose_expr(__builtin_types_compatible_p(Ret, void),                     \
                                  ({ return; }), ({ return (Ret)0; }));                        \
        }

#define async_end }

#endif /* ASYNC_COROUTINE_H */
