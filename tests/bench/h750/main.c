/**
 * @file main.c
 * @brief STM32H750 (Cortex-M7) DWT 插桩基准：时间戳读取开销、三域竞争回退、tick 周期。
 *
 * 运行方式：通过 ST-LINK/GDB 把本 ELF **加载到 AXI SRAM**（不写 Flash），
 * 设置 SP/PC 后运行约 3~4 秒，结果写入固定地址 0x24040000，由 GDB 读回。
 *
 * 时基：TIM2 递增计数（低 16 位作为硬件域），update 中断 1ms tick；
 * DWT CYCCNT 作为周期计数器（需 M7 的 DWT->LAR 解锁）。
 */
#include <stdint.h>

#include "stm32h750xx.h"
#include "async/async_time.h"

/* ---------------- 结果块（GDB 读取） ---------------- */

typedef struct {
    volatile uint32_t magic;       /* 'DWTB' 表示完成，0xFA017 表示 HardFault */
    volatile uint32_t cfsr;
    volatile uint32_t cpu_khz_est; /* 一个 tick 内 DWT 周期数（TIM2 时钟≈CPU 时即 kHz） */
    volatile uint32_t now_min;     /* Async_Now 最少周期 */
    volatile uint32_t now_avg;     /* Async_Now 平均周期 */
    volatile uint32_t isr_min;     /* TIM2 中断最少周期 */
    volatile uint32_t isr_max;     /* TIM2 中断最多周期 */
    volatile uint32_t reads;       /* 单调性测试读数 */
    volatile uint32_t rollbacks;   /* 回退次数 */
    volatile uint32_t max_back;    /* 最大回退量（16.16ms LSB） */
    volatile uint32_t retries;     /* seqlock 重试 */
    volatile uint32_t fallbacks;   /* 兜底次数 */
    volatile uint32_t ticks;       /* tick 数 */
    volatile uint32_t ldr_at_start;/* Flash 原始固件 Reset_Handler（用于恢复提示） */
} BenchResult;

volatile BenchResult g_result __attribute__((section(".result"), used, aligned(4)));

#define MAGIC_DONE 0x44575442u /* "DWTB" */

/* 链接安全性：库中未使用的堆接口仅需符号存在 */
void *malloc(size_t size);
void free(void *ptr);
void *malloc(size_t size) { (void)size; return 0; }
void free(void *ptr) { (void)ptr; }

/* ---------------- DWT & TIM2 ---------------- */

static inline uint32_t dwt_now(void)
{
    return DWT->CYCCNT;
}

void TIM2_IRQHandler(void);
void HardFault_Handler(void);

static void (*g_tick_irq)(void);
static volatile uint32_t g_tick_ts[4];
static volatile uint32_t g_tick_n;
static volatile uint32_t g_isr_min = 0xFFFFFFFFu;
static volatile uint32_t g_isr_max;

static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;

    RCC->APB1LENR |= RCC_APB1LENR_TIM2EN;
    (void)RCC->APB1LENR;

    TIM2->CR1 = 0;
    TIM2->PSC = 0;
    TIM2->ARR = (uint32_t)reload;
    TIM2->CNT = 0;
    TIM2->EGR = TIM_EGR_UG; /* 立即装载 PSC/ARR */
    TIM2->SR = 0;
    TIM2->DIER = TIM_DIER_UIE;
    TIM2->CR1 = TIM_CR1_CEN; /* 递增计数 */

    NVIC_ClearPendingIRQ(TIM2_IRQn);
    NVIC_EnableIRQ(TIM2_IRQn);
}

void TIM2_IRQHandler(void)
{
    uint32_t entry = dwt_now();
    if (TIM2->SR & TIM_SR_UIF) {
        TIM2->SR = ~TIM_SR_UIF;
        if (g_tick_n < 4u) {
            g_tick_ts[g_tick_n] = entry;
        }
        ++g_tick_n;
        if (g_tick_irq) {
            g_tick_irq();
        }
        uint32_t cost = dwt_now() - entry;
        if (cost < g_isr_min) {
            g_isr_min = cost;
        }
        if (cost > g_isr_max) {
            g_isr_max = cost;
        }
    }
}

void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
        __asm__ volatile("nop");
    }
}

static int dwt_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT->LAR = 0xC5ACCE55u; /* M7：解锁 DWT */
    DWT->CYCCNT = 0;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
    return (DWT->CTRL & DWT_CTRL_CYCCNTENA_Msk) != 0u;
}

static void bench_done(void) __attribute__((used, noinline, noreturn));
static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}

static void wait_ticks(uint32_t n)
{
    uint32_t start = g_tick_n;
    while ((uint32_t)(g_tick_n - start) < n) {
    }
}

/* ---------------- 主流程 ---------------- */

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u; /* 原始固件 Reset 向量 */
    g_result.cfsr = 0;

    if (!dwt_init()) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }

    /* 第一遍：假设 HSI 64MHz 配置 TIM2（1ms/tick），实测每 tick DWT 周期 */
    if (Async_SetTimebase(64000u, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0002u;
        for (;;) {
        }
    }
    wait_ticks(4u);
    uint32_t cycles_per_tick = g_tick_ts[2] - g_tick_ts[1];
    if (cycles_per_tick == 0u) {
        cycles_per_tick = 64000u;
    }

    /* 第二遍：用实测值修正计数频率（若 TIM2 时钟与 CPU 不同，tick 实际周期不同，
     * 这里仅用于时间戳小数域换算；DWT 周期数如实上报）。 */
    if (Async_SetTimebase((size_t)cycles_per_tick, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0003u;
        for (;;) {
        }
    }

    /* 1) Async_Now 周期开销 */
    uint32_t min = 0xFFFFFFFFu;
    uint32_t sum = 0;
    uint32_t n = 0;
    uint32_t start_ticks = g_tick_n;
    while ((uint32_t)(g_tick_n - start_ticks) < 50u) { /* ~50ms 采样 */
        uint32_t c0 = dwt_now();
        AsyncTime t = Async_Now();
        uint32_t c1 = dwt_now();
        uint32_t d = c1 - c0;
        if (d < min) {
            min = d;
        }
        sum += d;
        ++n;
        if ((uint32_t)t == 0xFFFFFFFFu) { /* 防止优化掉 */
            g_result.magic = 0x0BAD0004u;
        }
    }
    g_result.now_min = min;
    g_result.now_avg = n ? (sum / n) : 0u;
    g_result.isr_min = g_isr_min;
    g_result.isr_max = g_isr_max;
    g_result.cpu_khz_est = cycles_per_tick;

    /* 2) 三域竞争：持续读取 ~2s，统计回退 */
    Async_TimeResetStats();
    AsyncTime last = Async_Now();
    uint32_t reads = 0;
    uint32_t rollbacks = 0;
    uint32_t max_back = 0;
    start_ticks = g_tick_n;
    while ((uint32_t)(g_tick_n - start_ticks) < 2000u) {
        AsyncTime now = Async_Now();
        if (now < last) {
            ++rollbacks;
            uint32_t back = (uint32_t)(last - now);
            if (back > max_back) {
                max_back = back;
            }
        }
        last = now;
        ++reads;
    }
    /* 高频补测（~0.5s） */
    start_ticks = g_tick_n;
    while ((uint32_t)(g_tick_n - start_ticks) < 500u) {
        AsyncTime now = Async_Now();
        if (now < last) {
            ++rollbacks;
            uint32_t back = (uint32_t)(last - now);
            if (back > max_back) {
                max_back = back;
            }
        }
        last = now;
        ++reads;
    }

    AsyncTimeStats stats;
    Async_TimeGetStats(&stats);
    g_result.reads = reads;
    g_result.rollbacks = rollbacks;
    g_result.max_back = max_back;
    g_result.retries = stats.retries;
    g_result.fallbacks = stats.fallbacks;
    g_result.ticks = g_tick_n;
    g_result.magic = MAGIC_DONE;

    /* GDB 在此处下断点读取结果 */
    bench_done();
}
