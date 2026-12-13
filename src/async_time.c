/**
 * @file async_time.c
 * @brief 系统时钟：seqlock 保护的三域时间戳（长期域 / 软件高速域 / 硬件域）。
 *
 * 时间戳 = 软件 64 位毫秒时钟（bit[16:63]）+ 硬件计数器小数（bit[0:15]）。
 * tick 中断更新软件时钟时递增序号：读者在序号前后一致且为偶数时才认为三域来自
 * 同一 tick 世代，否则重试；重试耗尽则标记 invalid 并退化为仅软件域，绝不混代。
 */
#include "async/async_time.h"
#include "async/async_port.h"
#include "async_internal.h"

#define ASYNC_TIME_MAX_RETRIES 8u
#define ASYNC_FRAC_MASK 0xFFFFu

AsyncTime AsyncTime_DecodeSample(const AsyncTimeBase *sample, size_t cycle, bool *valid)
{
    AsyncTime value = ((AsyncTime)sample->high << 32) | (AsyncTime)sample->low;
    value &= ~(AsyncTime)ASYNC_FRAC_MASK;

    bool ok = sample->valid;
    if (ok) {
        uint32_t frac = (uint32_t)(((uint64_t)sample->counter * (uint64_t)cycle) >> 15);
        if (frac > ASYNC_FRAC_MASK) {
            /* 计数器越界（配置错误/tick 内计数超过量程）：钳位，避免进位污染毫秒域 */
            frac = ASYNC_FRAC_MASK;
        }
        value |= frac;
    }
    if (valid) {
        *valid = ok;
    }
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
    async_kernel.time_seq = 0;
    async_kernel.time_retries = 0;
    async_kernel.time_fallbacks = 0;
    config(counter_khz - 1, AsyncTime_TickHandler);
    return ASYNC_OK;
}

void Async_NowBase(AsyncTimeBase *sample)
{
    const volatile uint32_t *seq = &async_kernel.time_seq;
    const volatile uint32_t *stamp = (const volatile uint32_t *)&async_kernel.current_time;

    for (uint32_t attempt = 0; attempt < ASYNC_TIME_MAX_RETRIES; ++attempt) {
        uint32_t s1 = *seq;
        if (s1 & 1u) {
            ++async_kernel.time_retries;
            continue;
        }
        sample->seq_before = s1;
        sample->low = stamp[0];
        sample->high = stamp[1];
        AsyncPort_Barrier();
        sample->counter = *async_kernel.timer_cnt;
        AsyncPort_Barrier();
        sample->seq_after = *seq;
        if (sample->seq_before == sample->seq_after && (sample->seq_after & 1u) == 0u) {
            sample->valid = true;
            return;
        }
        ++async_kernel.time_retries;
    }

    /* 兜底：重试耗尽。任务上下文中可用短临界区取到一致三域（tick 被屏蔽），
     * 保持单调；中断上下文中无法保证，退化为纯软件域并计数供调试。 */
    if (!AsyncPort_InInterrupt()) {
        AsyncIrqState irq = AsyncPort_IrqSave();
        sample->seq_before = async_kernel.time_seq;
        sample->low = stamp[0];
        sample->high = stamp[1];
        sample->counter = *async_kernel.timer_cnt;
        sample->seq_after = async_kernel.time_seq;
        AsyncPort_IrqRestore(irq);
        if (sample->seq_before == sample->seq_after && (sample->seq_before & 1u) == 0u) {
            sample->valid = true;
            ++async_kernel.time_fallbacks;
            return;
        }
    }
    sample->seq_before = *seq;
    sample->low = stamp[0];
    sample->high = stamp[1];
    sample->counter = 0;
    sample->seq_after = *seq;
    sample->valid = false;
    ++async_kernel.time_fallbacks;
}

AsyncTime Async_Decode(AsyncTimeBase *sample)
{
    return AsyncTime_DecodeSample(sample, async_kernel.timer_cycle, NULL);
}

AsyncTime Async_Now(void)
{
    AsyncTimeBase sample;
    Async_NowBase(&sample);
    return Async_Decode(&sample);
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

/* tick 中断：seqlock 写侧（奇数→更新软件时钟→偶数） */
void AsyncTime_TickHandler(void)
{
    volatile uint32_t *seq = &async_kernel.time_seq;
    uint32_t s = *seq;
    *seq = s + 1u;
    AsyncPort_Barrier();
    async_kernel.current_time += (AsyncTime)1 << ASYNC_TIME_FRAC_BITS;
    AsyncPort_Barrier();
    *seq = s + 2u;
}
