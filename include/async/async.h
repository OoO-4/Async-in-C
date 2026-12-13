/**
 * @file async.h
 * @brief Async-in-C v2 统一入口：包含本文件即可使用全部公开接口。
 *
 * 快速上手：
 * @code
 *   #include "async/async.h"
 *
 *   static AsyncSubject btn;
 *   static AsyncWaitable btn_wait;
 *
 *   // 条件回调参数为整型：index=0 初始检查，1..N 表示第几个 Subject 触发。
 *   // 多条件等待时对 index 使用 switch-case，编译器可生成 O(1) 查表跳转。
 *   static bool btn_pressed(size_t index, size_t user)
 *   {
 *       (void)index;
 *       return *(bool *)(uintptr_t)user;
 *   }
 *
 *   asyncFast(void, app, (void)) {
 *       bool pressed = false;
 *       AsyncSubject_Init(&btn, &pressed);
 *       static AsyncSubject *const subjects[1] = {&btn};
 *       Async_WaitInstall(&btn_wait, btn_pressed, (size_t)(uintptr_t)&pressed, subjects, 1);
 *       while (true) {
 *           Async_Wait(&btn_wait);
 *           LED_Toggle();
 *       }
 *   }
 *   async_end
 * @endcode
 */
#ifndef ASYNC_ASYNC_H
#define ASYNC_ASYNC_H

#include "async_config.h"
#include "async_types.h"
#include "async_port.h"
#include "async_time.h"
#include "async_task.h"
#include "async_coroutine.h"
#include "async_sync.h"
#include "async_inline.h"

#endif /* ASYNC_ASYNC_H */
