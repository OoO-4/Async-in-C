/**
 * @file async_time.h
 * @brief 系统时钟：64 位 16.16 定点毫秒，基于一个 16 位硬件计数器。
 *
 * 使用步骤：
 * 1. 应用提供定时器配置回调（设置自动重装值并注册 tick 中断处理函数）；
 * 2. 调度启动前调用 Async_SetTimebase() 注册计数器与配置回调；
 * 3. 任务/中断通过 Async_Now() 读取当前时间。
 *
 * 时间单位宏：Async_Ms()、Async_Us() 用于把毫秒/微秒写成内核时间戳。
 */
#ifndef ASYNC_TIME_H
#define ASYNC_TIME_H

#include "async_config.h"
#include "async_types.h"

/** 定时器配置回调：reload 为自动重装值，irq 为需要挂到定时器中断里的处理函数。 */
typedef void (*AsyncTimebaseConfigFn)(size_t reload, void (*irq)(void));

/**
 * @brief 注册/更新硬件时间基准。
 * @param counter_khz 计数器时钟频率（kHz），必须 1~65536。
 * @param counter     指向 16 位硬件计数器（递减或递增均可，内部按计数差处理）。
 * @param config      定时器配置回调；内核会以 reload=counter_khz-1 调用它（tick=1ms）。
 * @param cleanup     更新配置前调用，可为 NULL。
 * @retval ASYNC_OK / ASYNC_ERR_PARAM
 */
AsyncStatus Async_SetTimebase(size_t counter_khz, volatile uint16_t *counter,
                              AsyncTimebaseConfigFn config, void (*cleanup)(void));

/** @brief 读取当前绝对时间（任务/中断均可）。 */
AsyncTime Async_Now(void);

/** @brief 采样时间基准（读两次防撕裂 + 延后解码；任务/中断均可）。 */
void Async_NowBase(AsyncTimeBase *sample);

/** @brief 解码 Async_NowBase 采样；同一次采样可反复解码。 */
AsyncTime Async_Decode(AsyncTimeBase *sample);

/** @brief 毫秒转时间戳：Async_Ms(500) 表示 500 ms。 */
#define Async_Ms(ms) ((AsyncTime)((uint64_t)(ms) << ASYNC_TIME_FRAC_BITS))

/** @brief 微秒转时间戳：Async_Us(250) 表示 250 us。 */
#define Async_Us(us) ((AsyncTime)(((uint64_t)(us) * (1ULL << ASYNC_TIME_FRAC_BITS)) / 1000ULL))

#endif /* ASYNC_TIME_H */
