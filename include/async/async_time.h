/**
 * @file async_time.h
 * @brief 系统时钟：64 位 16.16 定点毫秒，基于一个 16 位硬件计数器。
 *
 * 时间戳由三段拼接，更新频率不同，容易被并发打断：
 * - **长期域 bit[32:64]**：软件 64 位时钟的高 32 位，约每 65.5 s 变化一次；
 * - **软件高速域 bit[16:31]**：软件时钟的低 16 位整数毫秒，每 1 ms tick 变化；
 * - **硬件域 bit[0:15]**：tick 内硬件计数器给出的小数毫秒（分辨率取决于硬件频率）。
 *
 * 三个域由不同时刻的写/读更新，混用会产生"竞争回退"（时间倒退最多约 1 ms）。
 * 实现用 seqlock 保证：读到的时间戳一定来自同一 tick 世代，正常路径严格单调不减；
 * 重试耗尽时标记 `valid=false` 并退化为仅软件域（不会给出混代值）。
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

/** 时间戳读取诊断计数（调试友好：可判断是否出现竞争重试/兜底）。 */
typedef struct {
    uint32_t retries;   /**< seqlock 重试次数（正常应远小于读取次数） */
    uint32_t fallbacks; /**< 重试耗尽、退化为无硬件小数的次数（应接近 0） */
} AsyncTimeStats;

/**
 * @brief 注册/更新硬件时间基准。
 * @param counter_khz 计数器时钟频率（kHz），必须 1~65536。
 * @param counter     指向 16 位硬件计数器（tick 内单调递增，tick 时重装）。
 * @param config      定时器配置回调；内核会以 reload=counter_khz-1 调用它（tick=1ms）。
 * @param cleanup     更新配置前调用，可为 NULL。
 * @retval ASYNC_OK / ASYNC_ERR_PARAM
 */
AsyncStatus Async_SetTimebase(size_t counter_khz, volatile uint16_t *counter,
                              AsyncTimebaseConfigFn config, void (*cleanup)(void));

/** @brief 读取当前绝对时间（任务/中断均可；正常路径严格单调不减）。 */
AsyncTime Async_Now(void);

/** @brief 采样时间基准（seqlock 重试；任务/中断均可）。 */
void Async_NowBase(AsyncTimeBase *sample);

/** @brief 解码 Async_NowBase 采样；同一次采样可反复解码。 */
AsyncTime Async_Decode(AsyncTimeBase *sample);

/**
 * @brief 低层解码（供诊断/单元测试）：由采样与计数器分频系数合成时间戳。
 * @param sample 采样（valid=false 时仅返回软件域）
 * @param cycle  (1<<31)/counter_khz
 * @param valid  输出本次解码是否为有效三域合成（可为 NULL）
 */
AsyncTime AsyncTime_DecodeSample(const AsyncTimeBase *sample, size_t cycle, bool *valid);

/** @brief 读取/清零时间戳竞争诊断计数（调试用）。 */
void Async_TimeGetStats(AsyncTimeStats *stats);
void Async_TimeResetStats(void);

/** @brief 毫秒转时间戳：Async_Ms(500) 表示 500 ms。 */
#define Async_Ms(ms) ((AsyncTime)((uint64_t)(ms) << ASYNC_TIME_FRAC_BITS))

/** @brief 微秒转时间戳：Async_Us(250) 表示 250 us。 */
#define Async_Us(us) ((AsyncTime)(((uint64_t)(us) * (1ULL << ASYNC_TIME_FRAC_BITS)) / 1000ULL))

#endif /* ASYNC_TIME_H */
