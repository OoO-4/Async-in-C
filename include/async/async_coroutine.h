/**
 * @file async_coroutine.h
 * @brief 任务定义宏与协程控制。
 *
 * v2.2 采用**每任务私有栈** + 挂起宏保存/恢复 SP/FP/PC：
 * 挂起点不需要迁移栈帧，`async` / `asyncFast` 语法保留，但两者实现相同
 * （`asyncFast` 仍建议只用于不会长时间挂起的简单任务，以减少栈占用）。
 *
 * 用法：
 * @code
 *   asyncFast(void, blinker, (void)) {
 *       while (true) {
 *           Async_WaitFor(&timer_wait, Async_Ms(500));
 *           LED_Toggle();
 *       }
 *   }
 *   async_end
 * @endcode
 *
 * 编译要求：必须 `-fno-omit-frame-pointer`（挂起宏保存 r7）。
 */
#ifndef ASYNC_COROUTINE_H
#define ASYNC_COROUTINE_H

#include "async_config.h"
#include "async_types.h"

/** 旧版协程作用域类型（保留定义以免破坏源码兼容；v2.2 不再使用）。 */
typedef struct {
    AsyncReg sp;
    AsyncReg hp;
    size_t size;
    unsigned flags;
} AsyncCoroutineScope;

#define ASYNC_SCOPE_RUN 0x04u
#define ASYNC_SCOPE_FREE 0x02u

/** @brief 让出 CPU（等价于迁移版；私有栈下无差别）。 */
void Async_YieldMigrate(void);

/* ---------------- 任务定义宏 ---------------- */

#define async(Ret, Name, Params) Ret Name Params
#define asyncFast(Ret, Name, Params) Ret Name Params
/* async_end 保留以兼容旧写法，现在函数体已有自己的花括号 */
#define async_end

#endif /* ASYNC_COROUTINE_H */
