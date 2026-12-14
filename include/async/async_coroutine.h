/**
 * @file async_coroutine.h
 * @brief 任务定义宏与协程入口/出口。
 *
 * v2.3 恢复 v1 的两种任务模型：
 * - `async`：入口按**实际栈帧大小**自动 malloc 精确堆帧并拷贝，退出时拷回/释放；
 *   挂起后堆帧持续存活，多个挂起任务不共享栈帧，适合任意等待。
 * - `asyncFast`：不分配/不迁移栈帧，直接使用共享栈；允许内部挂起/执行/阻塞，
 *   但进入/退出顺序必须满足栈帧 LIFO（后进入先退出），退出时检查。
 *   `Async_TaskCreateFast` 创建的任务在入口 wrapper 栈帧中定义 TCB（每任务一次），
 *   协程宏只定义每层作用域/帧；`Async_TaskCreate` 仍使用堆 TCB。
 *
 * 语法保持：
 * @code
 *   AsyncFast(void, app, (void)) {
 *       Async_WaitFor(&w, Async_Ms(10));
 *   }
 *   AsyncEnd
 * @endcode
 *
 * 编译要求：`-fno-omit-frame-pointer`（帧迁移路径依赖 r7 帧指针）。
 */
#ifndef ASYNC_COROUTINE_H
#define ASYNC_COROUTINE_H

#include "async_config.h"
#include "async_types.h"

/** 协程作用域：async 保存堆帧；asyncFast 保存共享栈边界（挂起宏内部使用）。 */
typedef struct AsyncCoroutineScope {
    AsyncReg sp;        /**< 入口栈指针 */
    AsyncReg hp;        /**< async：堆帧地址；asyncFast：等于 sp */
    size_t size;        /**< async：帧字节数；asyncFast：旧栈边界 - sp */
    unsigned flags;     /**< 预留标志 */
    struct AsyncCoroutineScope *prev_fast; /**< asyncFast LIFO 链 */
    AsyncTcb *task;     /**< 所属任务 */
} AsyncCoroutineScope;

#define ASYNC_SCOPE_RUN 0x04u
#define ASYNC_SCOPE_FREE 0x02u

/** @brief 内部：async 入口/出口（由 async 宏调用）。 */
void __Async_CoroutineEnter(AsyncCoroutineScope *scope);
void __Async_CoroutineExit(AsyncCoroutineScope *scope);

/** @brief 内部：asyncFast 入口/出口（由 asyncFast 宏调用）。 */
void ____Async_CoroutineEnterFast(AsyncCoroutineScope *scope);
void ____Async_CoroutineExitFast(AsyncCoroutineScope *scope);

/** @brief 兼容旧接口：迁移让出等价于普通 Async_Yield（只能用于任务函数体内）。 */
#define Async_YieldMigrate() Async_Yield()

/* ---------------- 任务定义宏 ---------------- */

#define Async(Ret, Name, Params)                                                        \
    Ret Name Params                                                                     \
    {                                                                                   \
        AsyncCoroutineScope __async_scope __attribute__((cleanup(__Async_CoroutineExit), unused)); \
        __Async_CoroutineEnter(&__async_scope);

#define AsyncFast(Ret, Name, Params)                                                    \
    Ret Name Params                                                                     \
    {                                                                                   \
        AsyncCoroutineScope __async_fast_scope __attribute__((cleanup(____Async_CoroutineExitFast), unused)); \
        ____Async_CoroutineEnterFast(&__async_fast_scope);

#define AsyncEnd }

#endif /* ASYNC_COROUTINE_H */
