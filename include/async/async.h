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
 *   static bool btn_pressed(void *ctx) { return *(bool *)ctx; }
 *
 *   asyncFast(void, app, (void)) {
 *       bool pressed = false;
 *       AsyncSubject_Init(&btn, &pressed);
 *       Async_WaitInstall(&btn_wait, btn_pressed, &pressed, (AsyncSubject *const[]){&btn}, 1);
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

#endif /* ASYNC_ASYNC_H */
