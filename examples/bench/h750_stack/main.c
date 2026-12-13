/**
 * @file main.c
 * @brief STM32H750 共享栈基准：AXI SRAM（可缓存）vs DTCM（不可缓存）+ 内嵌函数跳板。
 *
 * 运行方式：GDB 加载到 AXI SRAM，SP 由 run.ps1 选择：
 *   - AXI 模式：0x24080000（D-Cache 可缓存）
 *   - DTCM 模式：0x20020000（DTCM 128 KiB，不计入 D-Cache）
 * 同一固件内部跑 Cache 关/开两遍。
 *
 * 测量：
 *  - 快速栈任务切换（asyncFast peer + async bench ping-pong）
 *  - async 自动堆帧入口/出口（从共享栈拷贝）
 *  - GCC 内嵌函数（nested function）跳板：回调在共享栈上生成/执行
 *  - 时间戳单调性、Cache 状态
 */
#include <stddef.h>
#include <stdint.h>

#include "stm32h750xx.h"
#include "async/async.h"

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t cpu_khz;
    volatile uint32_t isr_min;
    volatile uint32_t isr_max;
    volatile uint32_t stack_top;
    volatile uint32_t cache_ctrl[2];
    volatile uint32_t fast_yield[2];
    volatile uint32_t frame_cycles[2];
    volatile uint32_t tramp_cycles[2];
    volatile uint32_t tramp_hits[2];
    volatile uint32_t tramp_status[2];
    volatile uint32_t ticks;
    volatile uint32_t ldr_at_start;
    volatile uint32_t tramp_maint[2]; /* AXI D-Cache 下跳板维护周期；DTCM 为 0 */
} BenchResult;

volatile BenchResult g_result __attribute__((section(".result"), used, aligned(4)));

#define MAGIC_DONE 0x44575442u

/* ---------------- heap（仅任务 TCB/堆帧；bump + free no-op，任务数很少） ---------------- */

static uint8_t g_heap[64u * 1024u] __attribute__((aligned(8)));
static size_t g_heap_used;

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    if (size == 0u || g_heap_used + size > sizeof(g_heap)) {
        return NULL;
    }
    void *p = &g_heap[g_heap_used];
    g_heap_used += size;
    return p;
}
void free(void *ptr) { (void)ptr; }

/* ---------------- DWT / TIM2 ---------------- */

#define DWT_LAR (*(volatile uint32_t *)0xE0001FB0u)
static inline uint32_t dwt_now(void) { return DWT->CYCCNT; }

static void (*g_tick_irq)(void);
static volatile uint32_t g_tick_n;
static volatile uint32_t g_isr_min = 0xFFFFFFFFu;
static volatile uint32_t g_isr_max;
static volatile uint32_t g_tick_ts[4];

void TIM2_IRQHandler(void);
void HardFault_Handler(void);
static void bench_done(void) __attribute__((noreturn, used, noinline));

static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    RCC->APB1LENR |= RCC_APB1LENR_TIM2EN;
    (void)RCC->APB1LENR;
    TIM2->CR1 = 0;
    TIM2->PSC = 0;
    TIM2->ARR = (uint32_t)reload;
    TIM2->CNT = 0;
    TIM2->EGR = TIM_EGR_UG;
    TIM2->SR = 0;
    TIM2->DIER = TIM_DIER_UIE;
    TIM2->CR1 = TIM_CR1_CEN;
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
        if (cost < g_isr_min) g_isr_min = cost;
        if (cost > g_isr_max) g_isr_max = cost;
    }
}

void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static int dwt_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT_LAR = 0xC5ACCE55u;
    DWT->CYCCNT = 0;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
    return (DWT->CTRL & DWT_CTRL_CYCCNTENA_Msk) != 0u;
}

/* ---------------- 测试共享状态 ---------------- */

#define YIELD_N 2000u
#define FRAME_N 200u

static volatile uint32_t g_fast_stop;
static volatile uint32_t g_frame_sink;
static volatile uint32_t g_tramp_done;
static volatile uint32_t g_tramp_hits;
static volatile uint32_t g_tramp_elapsed;
static volatile uint32_t g_tramp_maint;

static AsyncSubject g_tramp_subject;
static AsyncWaitable g_tramp_wait;
static AsyncSubject *const g_tramp_subjects[1] = {&g_tramp_subject};
static AsyncWaitable g_wait_timeout;

static bool cond_never(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return false;
}

/* async 共享栈任务：负责按阶段测量 */
asyncFast(void, fast_peer, (void))
{
    while (!g_fast_stop) {
        Async_Yield();
    }
}
async_end

async(void, frame_probe, (void))
{
    ++g_frame_sink; /* 只用于防止被优化掉 */
}
async_end

async(void, measure_frame, (uint32_t *out))
{
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < FRAME_N; ++i) {
        frame_probe();
    }
    *out = (dwt_now() - c0) / FRAME_N;
}
async_end

/* GCC nested function：函数跳板会生成在 fast_tramp 的共享栈帧上 */
asyncFast(void, fast_tramp, (void))
{
    volatile uint32_t canary = 0x5A5A0001u;

    bool nested_cond(size_t index, size_t user)
    {
        (void)user;
        if (index == 1u) {
            if (canary != 0x5A5A0001u) {
                return false;
            }
            ++g_tramp_hits;
            return true;
        }
        return false;
    }

    /* AXI 栈 + D-Cache 时，栈上生成的跳板必须先 clean D-Cache / invalidate I-Cache；
     * DTCM 不属于 D-Cache，跳过维护直接执行。 */
    uintptr_t canary_addr = (uintptr_t)&canary;
    bool on_dtcm = canary_addr >= 0x20000000u && canary_addr < 0x20020000u;
    if (!on_dtcm && (SCB->CCR & SCB_CCR_DC_Msk)) {
        uint32_t m0 = dwt_now();
        uintptr_t tp = ((uintptr_t)(void *)nested_cond) & ~(uintptr_t)1u;
        uintptr_t base = tp & ~(uintptr_t)31u;
        SCB_CleanDCache_by_Addr((uint32_t *)base, 64);
        SCB_InvalidateICache_by_Addr((uint32_t *)base, 64);
        __DSB();
        __ISB();
        g_tramp_maint = dwt_now() - m0;
    } else {
        g_tramp_maint = 0u;
    }

    (void)Async_WaitInstall(&g_tramp_wait, nested_cond, 0, g_tramp_subjects, 1);
    uint32_t c0 = dwt_now();
    Async_Wait(&g_tramp_wait);
    g_tramp_elapsed = dwt_now() - c0;
    g_tramp_done = 1u;
}
async_end

async(void, notifier_tramp, (void))
{
    Async_Notify(&g_tramp_subject);
}
async_end

/* ---------------- 测量 ---------------- */

async(void, measure_fast_yield, (uint32_t *out))
{
    g_fast_stop = 0u;
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < YIELD_N; ++i) {
        Async_Yield();
    }
    uint32_t total = dwt_now() - c0;
    g_fast_stop = 1u;
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    *out = total / (2u * YIELD_N);
}
async_end

async(void, measure_tramp, (uint32_t pass))
{
    g_tramp_done = 0u;
    g_tramp_hits = 0u;
    g_tramp_elapsed = 0u;
    g_tramp_maint = 0u;
    AsyncSubject_Init(&g_tramp_subject, NULL);

    (void)Async_TaskCreate(fast_tramp);
    (void)Async_TaskCreate(notifier_tramp);
    Async_WaitFor(&g_wait_timeout, Async_Ms(20));

    g_result.tramp_cycles[pass] = g_tramp_elapsed;
    g_result.tramp_hits[pass] = g_tramp_hits;
    g_result.tramp_status[pass] = g_tramp_done;
    g_result.tramp_maint[pass] = g_tramp_maint;
}
async_end

static void measure_pass(uint32_t pass)
{
    (void)Async_TaskCreate(fast_peer);
    g_fast_stop = 0u;
    g_result.tramp_status[pass] = 1u;
    measure_fast_yield(&g_result.fast_yield[pass]);
    g_result.tramp_status[pass] = 2u;
    measure_frame(&g_result.frame_cycles[pass]);
    g_result.tramp_status[pass] = 3u;
    measure_tramp(pass);
    g_result.tramp_status[pass] = 9u;
    g_result.cache_ctrl[pass] = SCB->CCR;
}

/* ---------------- 主任务 ---------------- */

async(void, bench_task, (void))
{
    uint32_t saved_cpu = g_result.cpu_khz;
    uint32_t saved_ldr = g_result.ldr_at_start;
    for (volatile uint32_t *p = (volatile uint32_t *)&g_result;
         p < (volatile uint32_t *)((uint8_t *)&g_result + sizeof(g_result)); ++p) {
        *p = 0u;
    }
    g_result.cpu_khz = saved_cpu;
    g_result.ldr_at_start = saved_ldr;
    g_result.stack_top = (uint32_t)AsyncPort_ReadSPInline();
    (void)Async_WaitInstall(&g_wait_timeout, cond_never, 0, NULL, 0);

    measure_pass(0); /* Cache off */
    SCB_EnableICache();
    SCB_EnableDCache();
    __DSB();
    __ISB();
    measure_pass(1); /* Cache on */

    SCB_DisableDCache();
    __DSB();
    __ISB();
    g_result.ticks = g_tick_n;
    g_result.isr_min = g_isr_min;
    g_result.isr_max = g_isr_max;
    g_result.magic = MAGIC_DONE;
    bench_done();
}
async_end

static void entry(void)
{
    (void)Async_TaskCreate(bench_task);
}

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
    if (!dwt_init()) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }
    if (Async_SetTimebase(64000u, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0002u;
        for (;;) {
        }
    }
    while (g_tick_n < 3u) {
    }
    uint32_t cycles_per_tick = g_tick_ts[2] - g_tick_ts[1];
    if (cycles_per_tick == 0u) cycles_per_tick = 64000u;
    if (Async_SetTimebase((size_t)cycles_per_tick, (volatile uint16_t *)&TIM2->CNT,
                          timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0003u;
        for (;;) {
        }
    }
    g_result.cpu_khz = cycles_per_tick;
    Async_Start(entry);
    bench_done();
}

static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
