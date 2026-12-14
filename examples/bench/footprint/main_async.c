/**
 * @file main_async.c
 * @brief 最小同逻辑负载：2 个 Async worker + 控制任务，各 20 次 Yield + 1ms 等待。
 *        与 main_rtos.c 对比纯内核/同负载占用，不包含 Timer/N/jitter 基准数组。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t done;
} Result;
volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x46504153u /* "FPAS" */

static uint8_t g_heap[16u * 1024u] __attribute__((aligned(8)));
static size_t g_heap_used;

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    if (!size || g_heap_used + size > sizeof(g_heap)) {
        return NULL;
    }
    void *p = &g_heap[g_heap_used];
    g_heap_used += size;
    return p;
}
void free(void *ptr) { (void)ptr; }

static void (*g_tick_irq)(void);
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
    if (TIM2->SR & TIM_SR_UIF) {
        TIM2->SR = ~TIM_SR_UIF;
        if (g_tick_irq) {
            g_tick_irq();
        }
    }
}

void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static bool cond_never(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return false;
}

static AsyncWaitable g_worker_wait[2];
static AsyncWaitable g_control_wait;
static volatile uint32_t g_next;
static volatile uint32_t g_done;

Async(void, worker, (void))
{
    uint32_t id = g_next++;
    for (uint32_t i = 0; i < 20u; ++i) {
        Async_Yield();
        Async_WaitFor(&g_worker_wait[id], Async_Ms(1));
    }
    ++g_done;
}
AsyncEnd

Async(void, control, (void))
{
    for (uint32_t i = 0; i < 2u; ++i) {
        (void)Async_WaitInstall(&g_worker_wait[i], cond_never, 0, NULL, 0);
    }
    (void)Async_WaitInstall(&g_control_wait, cond_never, 0, NULL, 0);
    (void)Async_TaskCreate(worker);
    (void)Async_TaskCreate(worker);
    while (g_done < 2u) {
        Async_WaitFor(&g_control_wait, Async_Ms(2));
    }
    g_result.done = g_done;
    g_result.magic = MAGIC_DONE;
    bench_done();
}
AsyncEnd

int main(void)
{
    g_result.cfsr = 0;
    if (Async_SetTimebase(64000u, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }
    Async_Start(control);
    bench_done();
}

static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
