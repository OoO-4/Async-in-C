/**
 * @file async_time.c
 * @brief 系统时钟：三域多读、无锁、无回退（不使用关中断/硬件原子指令）。
 *
 * tick 写侧（中断）按"先高后低"更新软件时钟，低字低 2 位嵌入高字低 2 位作撕裂标记：
 *   current[1] = next[1];  compiler_barrier();  current[0] = next[0];
 *   next += 1ms; next[0] = (next[0] & ~0xFFFF) | (next[1] & 3);
 *
 * 读侧（任务/中断）固定顺序：
 *   low_first; counter; low_second; high
 * 两次低字相同 => 窗口内无 tick，用硬件计数得到精确小数；
 * 不同 => 读到 tick 边界，退化为最新 tick 起点（误差 <1ms，但不会回退）。
 */
#include "async/async_time.h"
#include "async/async_port.h"
#include "async_internal.h"

#define ASYNC_TIME_MAX_RETRIES 4u
#define ASYNC_TIME_LOW_MASK 0xFFFF0000u
#define ASYNC_TIME_FRAC_MAX 0xFFFFu

/* 无分支记录：固定 4 次读，顺序即协议的一部分。 */
void Async_NowBase(AsyncTimeBase *sample)
{
    const volatile uint32_t *stamp = (const volatile uint32_t *)&async_kernel.current_time;

    sample->low_first = stamp[0];
    AsyncPort_CompilerBarrier();
    sample->counter = *async_kernel.timer_cnt;
    AsyncPort_CompilerBarrier();
    sample->low_second = stamp[0];
    AsyncPort_CompilerBarrier();
    sample->high = stamp[1];
}

AsyncTime AsyncTime_DecodeSample(const AsyncTimeBase *sample, size_t cycle, bool *stable)
{
    /* 高字可能已跨 64 位进位：用低字内嵌的高字低 2 位回退到同一代 */
    uint32_t high = sample->high - ((sample->high - sample->low_second) & 0x3u);
    AsyncTime base = ((AsyncTime)high << 32)
                   | (AsyncTime)(sample->low_second & ASYNC_TIME_LOW_MASK);

    bool same_generation = (sample->low_first == sample->low_second);
    AsyncTime value;
    if (same_generation) {
        uint32_t frac = (uint32_t)(((uint64_t)sample->counter * (uint64_t)cycle) >> 15);
        if (frac > ASYNC_TIME_FRAC_MAX) {
            /* 计数器越界（配置错误）时钳位，禁止进位污染毫秒域 */
            frac = ASYNC_TIME_FRAC_MAX;
        }
        value = base | (AsyncTime)frac;
    } else {
        /* 跨 tick：返回最新 tick 起点。它 >= 本次读取之前的任何时间戳，
         * 且 <= 当前真实时间，因此单调且只会产生 <1ms 的下界误差。 */
        value = base;
    }
    if (stable) {
        *stable = same_generation;
    }
    return value;
}

AsyncTime Async_Decode(AsyncTimeBase *sample)
{
    return AsyncTime_DecodeSample(sample, async_kernel.timer_cycle, NULL);
}

AsyncTime Async_Now(void)
{
    AsyncTimeBase sample;
    AsyncTime value = 0;

    for (uint32_t attempt = 0; attempt < ASYNC_TIME_MAX_RETRIES; ++attempt) {
        Async_NowBase(&sample);
        bool stable = false;
        value = AsyncTime_DecodeSample(&sample, async_kernel.timer_cycle, &stable);
        if (stable) {
            return value;
        }
        ++async_kernel.time_retries;
    }

    /* 重试仍跨 tick：返回最后一次采样的安全下界（最新 tick 起点，不含小数） */
    ++async_kernel.time_fallbacks;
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
    async_kernel.current_time = 0;
    async_kernel.next_time = 0;
    async_kernel.time_retries = 0;
    async_kernel.time_fallbacks = 0;
    config(counter_khz - 1, AsyncTime_TickHandler);
    return ASYNC_OK;
}

void Async_TimeGetStats(AsyncTimeStats *stats)
{
    if (!stats) {
        return;
    }
    stats->retries = async_kernel.time_retries;
    stats->fallbacks = async_kernel.time_fallbacks;
}

void Async_TimeResetStats(void)
{
    async_kernel.time_retries = 0;
    async_kernel.time_fallbacks = 0;
}

/* tick 中断：无锁写侧（先高后低，低字低 2 位携带高字标记） */
void AsyncTime_TickHandler(void)
{
    volatile uint32_t *curr = (volatile uint32_t *)&async_kernel.current_time;
    volatile uint32_t *next = (volatile uint32_t *)&async_kernel.next_time;

    curr[1] = next[1];
    AsyncPort_CompilerBarrier();
    curr[0] = next[0];

    async_kernel.next_time += (AsyncTime)1 << ASYNC_TIME_FRAC_BITS;
    next[0] = (next[0] & ~(uint32_t)0xFFFFu) | (next[1] & 0x3u);
}
