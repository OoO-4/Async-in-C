/**
 * @file async_time.c
 * @brief 系统时钟：64 位 16.16 定点毫秒 + 16 位硬件计数器解码。
 */
#include "async/async_time.h"
#include "async/async_port.h"
#include "async_internal.h"

#define ASYNC_FRAC_MASK ((uint32_t)((1u << ASYNC_TIME_FRAC_BITS) - 1u))

/* 纯解码：便于 host 单测（不依赖硬件）。
 * before/after 为软件时间戳低 32 位的双读；high 为高 32 位；
 * counter 为 tick 内硬件计数；cycle 为 (1<<31)/freq_khz。 */
AsyncTime AsyncTime_DecodeRaw(uint32_t before, uint32_t after, uint32_t high,
                              uint16_t counter, size_t cycle)
{
    AsyncTime value = ((AsyncTime)high << 32) | before;
    if (before != after) {
        /* tick 在两次读之间更新：丢弃不可信的计数器部分 */
        counter = 0;
    }
    value &= ~(AsyncTime)0xFFFFu;
    value |= ((AsyncTime)((value & 0x3u) + counter) * cycle) >> 15;
    return value;
}

bool Async_TimebaseRegistered(void)
{
    return async_kernel.timer_freq_khz != 0;
}

AsyncStatus Async_SetTimebase(size_t counter_khz, volatile uint16_t *counter,
                              AsyncTimebaseConfigFn config, void (*cleanup)(void))
{
    if (!counter || !config || counter_khz < 1 || counter_khz > 65536) {
        return ASYNC_ERR_PARAM;
    }
    if (async_kernel.timer_cleanup) {
        async_kernel.timer_cleanup();
    }
    async_kernel.timer_freq_khz = counter_khz;
    async_kernel.timer_cycle = (size_t)((uint32_t)(1u << 31) / counter_khz);
    async_kernel.timer_cnt = counter;
    async_kernel.timer_cleanup = cleanup;
    config(counter_khz - 1, AsyncTime_TickHandler);
    return ASYNC_OK;
}

void Async_NowBase(AsyncTimeBase *sample)
{
    const volatile uint32_t *stamp = (const volatile uint32_t *)&async_kernel.current_time;
    sample->before = stamp[0];
    AsyncPort_Barrier();
    sample->counter = *async_kernel.timer_cnt;
    AsyncPort_Barrier();
    sample->after = stamp[0];
    AsyncPort_Barrier();
    sample->high = stamp[1];
}

AsyncTime Async_Decode(AsyncTimeBase *sample)
{
    return AsyncTime_DecodeRaw(sample->before, sample->after, sample->high, sample->counter,
                               async_kernel.timer_cycle);
}

AsyncTime Async_Now(void)
{
    AsyncTimeBase sample;
    Async_NowBase(&sample);
    return Async_Decode(&sample);
}

/* tick 中断：推进软件时钟（每 tick 固定 1 ms）。 */
void AsyncTime_TickHandler(void)
{
    volatile uint32_t *curr = (volatile uint32_t *)&async_kernel.current_time;
    volatile uint32_t *next = (volatile uint32_t *)&async_kernel.next_tick;
    /* 与读取顺序相反的写入顺序，保证撕裂时只会读到偏旧的高位 */
    curr[1] = next[1];
    AsyncPort_Barrier();
    curr[0] = next[0];
    async_kernel.next_tick += 1u << ASYNC_TIME_FRAC_BITS;
    next[0] &= ~0xFFFFu;
    next[0] |= next[1] & 0x3u;
}
