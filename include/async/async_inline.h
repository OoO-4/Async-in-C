/**
 * @file async_inline.h
 * @brief 挂起点宏实现（v1 风格：FP/PC 必须保存到协程自身的持久帧）。
 *
 * 为什么必须是宏：`Async_Wait*`/`Async_Yield` 展开到 `async`/`asyncFast` 函数体后，
 * 被保存的 r7 就是协程函数自身的帧指针（async 已迁移到私有堆栈），不存在
 * "挂起点函数自己的栈帧未被持久化"的问题；宏内的标签地址由调用点决定，
 * 避免内联函数标签被编译器合并/旋转。
 *
 * 每个挂起点的宏用 __COUNTER__ 生成唯一标签与局部变量名。
 *
 * 要求：`-fno-omit-frame-pointer`，且挂起宏必须位于 async/asyncFast 函数体内。
 */
#ifndef ASYNC_INLINE_H
#define ASYNC_INLINE_H

#include "async_config.h"
#include "async_internal_types.h"
#include "async_port.h"
#include "async_sync.h"
#include "async_task.h"
#include "async_time.h"

/** @brief 当前任务 TCB（内部接口，挂起宏用）。 */
AsyncTcb *AsyncScheduler_Current(void);
AsyncReg AsyncScheduler_StackBase(void);

/** @brief 阻塞当前任务并切换到下一个上下文（不返回）。 */
void AsyncScheduler_BlockCurrent(void);

/** @brief 让出当前任务（不返回；恢复后从宏内标签继续）。 */
void AsyncScheduler_YieldCurrent(void);

/** @brief 等待前准备：链接等待链表、登记超时节点（任务上下文）。 */
void AsyncWait_Prepare(AsyncWaitable *waitable, bool timed, AsyncTime deadline);

/** @brief 等待结束清理：摘除超时节点/等待链表、清状态（任务上下文）。 */
void AsyncWait_Finish(AsyncWaitable *waitable);

#define ASYNC_MACRO_CAT2(a, b) a##b
#define ASYNC_MACRO_CAT(a, b) ASYNC_MACRO_CAT2(a, b)

/** 内部：Yield 宏体（id 由 __COUNTER__ 保证唯一）。 */
#define ASYNC_YIELD_BODY(id)                                                     \
    do {                                                                         \
        AsyncTcb *ASYNC_MACRO_CAT(async_self_, id) = AsyncScheduler_Current();    \
        ASYNC_MACRO_CAT(async_self_, id)->sp = AsyncPort_ReadSPInline();          \
        ASYNC_MACRO_CAT(async_self_, id)->frame = AsyncPort_ReadFPInline();       \
        if (!ASYNC_MACRO_CAT(async_self_, id)->frame) {                           \
            goto ASYNC_MACRO_CAT(async_yield_resume_, id);                        \
        }                                                                         \
        ASYNC_MACRO_CAT(async_self_, id)->pc =                                    \
            (void *)(1 + (uintptr_t) && ASYNC_MACRO_CAT(async_yield_resume_, id));\
        AsyncScheduler_YieldCurrent();                                            \
        ASYNC_MACRO_CAT(async_yield_resume_, id):                                 \
        AsyncPort_ClobberRegisters();                                             \
    } while (0)

/** @brief 主动让出 CPU（只保存 FP/PC/SP；必须位于协程函数体内）。 */
#define Async_Yield() ASYNC_YIELD_BODY(__COUNTER__)

/** 内部：Wait/WaitAt 宏体（timed 为空/非空区分是否登记超时）。 */
#define ASYNC_WAIT_BODY(id, waitable_expr, timed, deadline_expr)                    \
    do {                                                                             \
        AsyncWaitable *ASYNC_MACRO_CAT(async_w_, id) = (waitable_expr);               \
        if (!ASYNC_MACRO_CAT(async_w_, id) ||                                        \
            !ASYNC_MACRO_CAT(async_w_, id)->condition) {                             \
            Async_Panic(ASYNC_ERR_PARAM);                                            \
        }                                                                            \
        AsyncTcb *ASYNC_MACRO_CAT(async_self_, id) = AsyncScheduler_Current();        \
        ASYNC_MACRO_CAT(async_w_, id)->task = ASYNC_MACRO_CAT(async_self_, id);      \
        ++ASYNC_MACRO_CAT(async_w_, id)->epoch;                                      \
        ASYNC_MACRO_CAT(async_w_, id)->state = ASYNC_WAIT_WAITING;                   \
        ASYNC_MACRO_CAT(async_w_, id)->pending = 0u;                                 \
        AsyncPort_CompilerBarrier();                                                 \
        if (ASYNC_MACRO_CAT(async_w_, id)->condition(0,                              \
                                                     ASYNC_MACRO_CAT(async_w_, id)->user)) { \
            AsyncWait_Finish(ASYNC_MACRO_CAT(async_w_, id));                         \
        } else {                                                                     \
            AsyncWait_Prepare(ASYNC_MACRO_CAT(async_w_, id), (timed),                \
                              (deadline_expr));                                      \
            ASYNC_MACRO_CAT(async_self_, id)->sp = AsyncPort_ReadSPInline();         \
            ASYNC_MACRO_CAT(async_self_, id)->frame = AsyncPort_ReadFPInline();      \
            if (!ASYNC_MACRO_CAT(async_self_, id)->frame) {                          \
                goto ASYNC_MACRO_CAT(async_wait_resume_, id);                       \
            }                                                                        \
            ASYNC_MACRO_CAT(async_self_, id)->pc =                                   \
                (void *)(1 + (uintptr_t) && ASYNC_MACRO_CAT(async_wait_resume_, id));\
            AsyncScheduler_BlockCurrent();                                           \
            ASYNC_MACRO_CAT(async_wait_resume_, id):                                 \
            /* 必须在读取任何局部变量前让编译器重新加载寄存器 */                     \
            AsyncPort_ClobberRegisters();                                            \
            AsyncWait_Finish(ASYNC_MACRO_CAT(async_w_, id));                         \
        }                                                                            \
    } while (0)

/** @brief 挂起当前任务直到条件成立（任务上下文，必须在协程函数体内）。 */
#define Async_Wait(waitable) ASYNC_WAIT_BODY(__COUNTER__, (waitable), false, 0)

/** @brief 挂起当前任务直到条件成立或绝对时刻到达。 */
#define Async_WaitAt(waitable, deadline) \
    ASYNC_WAIT_BODY(__COUNTER__, (waitable), true, (deadline))

/** @brief 挂起当前任务指定时长。 */
#define Async_WaitFor(waitable, duration) \
    ASYNC_WAIT_BODY(__COUNTER__, (waitable), true, Async_Now() + (duration))

#endif /* ASYNC_INLINE_H */
