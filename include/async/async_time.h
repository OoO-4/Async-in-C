/**
 * @file async_time.h
 * @brief 系统时钟：64 位 16.16 定点毫秒，三域多读、无锁、无回退。
 *
 * 时间戳由三段拼接，更新频率不同：
 * - **长期域 bit[32:64]**：软件 64 位时钟高 32 位，约 65.5 s 进位一次；
 * - **软件高速域 bit[16:31]**：低 16 位整数毫秒，每 1 ms tick +1；
 * - **硬件域 bit[0:15]**：tick 内硬件计数器给出小数毫秒。
 *
 * 读取**不使用关中断、不使用 LDREX/STREX**：tick 中断按"先高后低"写软件时钟，
 * 低 32 位低 2 位嵌入高字低 2 位作为撕裂标记；读侧固定顺序多读（低、计数、低、高），
 * 只用编译器屏障。解码保证**单调不减**：
 * - 两次低字相同：用硬件小数得到精确时间；
 * - 不同（读到 tick 边界）：退化为最新 tick 起点，误差 < 1 ms，绝不回退。
 *
 * 高确定性应用可分离使用：
 * 1. `Async_TimeRecord(&sample)`：**无分支、无循环**的记录函数（固定 4 次读）；
 * 2. 稍后再调用 `Async_TimeDecodeSample()` 解码（可含分支，开销不影响记录时刻）。
 *
 * 正常时间获取用 `Async_Now()`（内部边界重读以提高精度，重试耗尽时返回安全下界）。
 */
#ifndef ASYNC_TIME_H
#define ASYNC_TIME_H

#include "async_config.h"
#include "async_types.h"

/** 定时器配置回调：reload 为自动重装值，irq 为需要挂到定时器中断里的处理函数。 */
typedef void (*AsyncTimebaseConfigFn)(size_t reload, void (*irq)(void));

/** 时间戳读取诊断计数（调试友好：可判断是否出现边界重读/退化）。 */
typedef struct {
    uint32_t retries;   /**< 边界重读次数（正常远小于读取次数） */
    uint32_t fallbacks; /**< 重试耗尽后返回"最新 tick 起点"的次数（误差 <1ms，不回退） */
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

/** @brief 读取当前绝对时间（任务/中断均可；单调不减，边界误差 <1ms）。 */
AsyncTime Async_Now(void);

/**
 * @brief 无分支记录时间基准原始采样（固定 4 次读，无循环/条件）。
 *
 * 只记录，不解码；记录顺序保证 `Async_TimeDecodeSample` 可在之后任意时刻解码。
 */
void Async_NowBase(AsyncTimeBase *sample);

/** @brief `Async_NowBase` 的语义别名（无分支记录函数）。 */
static inline void Async_TimeRecord(AsyncTimeBase *sample)
{
    Async_NowBase(sample);
}

/** @brief 解码 `Async_NowBase`/`Async_TimeRecord` 的采样；同一次采样可反复解码。 */
AsyncTime Async_Decode(AsyncTimeBase *sample);

/**
 * @brief 低层解码（供诊断/单元测试/应用高确定性路径）。
 * @param sample 采样
 * @param cycle  (1<<31)/counter_khz
 * @param stable 输出：false 表示采样跨 tick，结果退化为最新 tick 起点（不含小数）
 */
AsyncTime AsyncTime_DecodeSample(const AsyncTimeBase *sample, size_t cycle, bool *stable);

/** @brief 读取/清零时间戳读取诊断计数（调试用）。 */
void Async_TimeGetStats(AsyncTimeStats *stats);
void Async_TimeResetStats(void);

/** @brief 毫秒转时间戳：Async_Ms(500) 表示 500 ms。 */
#define Async_Ms(ms) ((AsyncTime)((uint64_t)(ms) << ASYNC_TIME_FRAC_BITS))

/** @brief 微秒转时间戳：Async_Us(250) 表示 250 us。 */
#define Async_Us(us) ((AsyncTime)(((uint64_t)(us) * (1ULL << ASYNC_TIME_FRAC_BITS)) / 1000ULL))

#endif /* ASYNC_TIME_H */
