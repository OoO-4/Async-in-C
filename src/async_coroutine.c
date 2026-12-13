/**
 * @file async_coroutine.c
 * @brief v2.2：每任务私有栈，挂起点由宏保存/恢复 SP/FP/PC；这里只保留迁移别名。
 */
#include "async/async.h"
#include "async_internal.h"

void Async_YieldMigrate(void)
{
    Async_Yield();
}
