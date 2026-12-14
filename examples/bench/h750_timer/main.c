/**
 * @file main.c
 * @brief 旧/新软件定时器队列独立微基准（H750，DWT，Cache 状态由编译参数固定）。
 *
 * 独立固件：只跑定时器队列操作，不启动 Async 调度器、不开 TIM2 中断，
 * 避免 Cache/系统任务/其他基准对旧队列数据的干扰。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async_types.h"
#include "async/async_internal_types.h"
#include "async_timer.h"

#ifndef TIMER_NODES
#define TIMER_NODES 32u
#endif
#ifndef TIMER_REPS
#define TIMER_REPS 8u
#endif
#ifndef CACHE_ON
#define CACHE_ON 0
#endif

#define MAGIC_DONE 0x54494D52u /* TIMR */
#define DWT_LAR (*(volatile uint32_t *)0xE0001FB0u)

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t nodes;
    volatile uint32_t reps;
    volatile uint32_t cache_on;
    volatile uint32_t ins;
    volatile uint32_t del;
    volatile uint32_t exp;
    volatile uint32_t next;
    volatile uint32_t expired;
    volatile uint32_t elapsed;
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));

static AsyncTimerQueue g_q;
static AsyncTimer g_nodes[TIMER_NODES];
static uint32_t g_order[TIMER_NODES];

static void bench_done(void) __attribute__((noreturn, used, noinline));
void HardFault_Handler(void);
void TIM2_IRQHandler(void);

static inline uint32_t dwt_now(void) { return DWT->CYCCNT; }

static int dwt_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT_LAR = 0xC5ACCE55u;
    DWT->CYCCNT = 0;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
    return (DWT->CTRL & DWT_CTRL_CYCCNTENA_Msk) != 0u;
}

void TIM2_IRQHandler(void) { }

void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static void measure(void)
{
    uint32_t sum_ins = 0, sum_next = 0, sum_del = 0, sum_exp = 0;
    uint32_t total_removed = 0, total_expired = 0;

    for (uint32_t rep = 0; rep < TIMER_REPS; ++rep) {
        AsyncTimerQueue_Init(&g_q);
        for (uint32_t i = 0; i < TIMER_NODES; ++i) {
            g_nodes[i].deadline = (AsyncTime)(((i * 37u + 11u + rep) % 97u) << 16);
            g_nodes[i].next = NULL;
            g_nodes[i].prev = NULL;
            g_nodes[i].owner = NULL;
            g_nodes[i].list = 0;
            g_order[i] = (i * 13u + 7u) % TIMER_NODES;
        }

        uint32_t c0 = dwt_now();
        for (uint32_t i = 0; i < TIMER_NODES; ++i) {
            AsyncTimerQueue_Insert(&g_q, &g_nodes[i]);
        }
        uint32_t c1 = dwt_now();
        sum_ins += c1 - c0;

        uint32_t c2 = dwt_now();
        for (uint32_t i = 0; i < 1000u; ++i) {
            AsyncTime next;
            (void)AsyncTimerQueue_NextDeadline(&g_q, &next);
        }
        uint32_t c3 = dwt_now();
        sum_next += c3 - c2;

        uint32_t c4 = dwt_now();
        AsyncTimer *min_node = &g_nodes[0];
        for (uint32_t i = 1; i < TIMER_NODES; ++i) {
            if (g_nodes[i].deadline < min_node->deadline) {
                min_node = &g_nodes[i];
            }
        }
        AsyncTimerQueue_Remove(min_node);
        uint32_t removed = 1u;
        for (uint32_t i = 0; i < TIMER_NODES; i += 2u) {
            AsyncTimer *node = &g_nodes[g_order[i]];
            if (node != min_node) {
                AsyncTimerQueue_Remove(node);
                ++removed;
            }
        }
        uint32_t c5 = dwt_now();
        sum_del += c5 - c4;
        total_removed += removed;

        uint32_t c6 = dwt_now();
        AsyncTimerQueue_Sort(&g_q);
        uint32_t expired = 0;
        AsyncTimer *e = AsyncTimerQueue_TakeExpired(&g_q, (AsyncTime)~(AsyncTime)0);
        while (e) {
            e = e->next;
            ++expired;
        }
        uint32_t c7 = dwt_now();
        sum_exp += c7 - c6;
        total_expired += expired;
    }

    g_result.nodes = TIMER_NODES;
    g_result.reps = TIMER_REPS;
    g_result.ins = sum_ins / (TIMER_NODES * TIMER_REPS);
    g_result.next = sum_next / (1000u * TIMER_REPS);
    g_result.del = sum_del / (total_removed ? total_removed : 1u);
    g_result.exp = sum_exp / (total_expired ? total_expired : 1u);
    g_result.expired = total_expired;
}

int main(void)
{
    g_result.cfsr = 0;
    g_result.cache_on = CACHE_ON;
    if (!dwt_init()) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }
#if CACHE_ON
    SCB_EnableICache();
    SCB_EnableDCache();
    SCB_InvalidateDCache();
    __DSB();
    __ISB();
#endif
    uint32_t t0 = dwt_now();
    measure();
    g_result.elapsed = dwt_now() - t0;
#if CACHE_ON
    SCB_CleanDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
#endif
    g_result.magic = MAGIC_DONE;
#if CACHE_ON
    SCB_CleanDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
#endif
    bench_done();
}

static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
