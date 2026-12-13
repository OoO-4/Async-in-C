/**
 * @file main.c
 * @brief STM32H750 内部 Flash 简单可运行测试（代码在 Flash，栈/结果在 AXI SRAM）。
 */
#include <stddef.h>
#include <stdint.h>

#include "stm32h750xx.h"
#include "async/async.h"

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t yields;
    volatile uint32_t waiter_done;
    volatile uint32_t notify_done;
    volatile uint32_t ticks;
    volatile uint32_t ldr_at_start;
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x464C4153u /* "FLAS" */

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
static volatile uint32_t g_tick_n;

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
        ++g_tick_n;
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

static volatile uint32_t g_yields;
static volatile uint32_t g_waiter_done;
static volatile uint32_t g_notify_done;
static AsyncSubject g_subject;
static AsyncWaitable g_wait;
static AsyncSubject *const g_subjects[1] = {&g_subject};

static bool cond_positive(size_t index, size_t user)
{
    (void)user;
    return index == 1u;
}

async(void, counter_task, (void))
{
    for (uint32_t i = 0; i < 10u; ++i) {
        ++g_yields;
        Async_Yield();
    }
    for (;;) {
        Async_Yield();
    }
}
async_end

async(void, waiter_task, (void))
{
    (void)Async_WaitInstall(&g_wait, cond_positive, 0, g_subjects, 1);
    Async_Wait(&g_wait);
    g_waiter_done = 1u;
}
async_end

async(void, notifier_task, (void))
{
    Async_Notify(&g_subject);
    g_notify_done = 1u;
}
async_end

async(void, control, (void))
{
    AsyncSubject_Init(&g_subject, NULL);

    (void)Async_TaskCreate(counter_task);
    (void)Async_TaskCreate(waiter_task);
    (void)Async_TaskCreate(notifier_task);

    for (uint32_t i = 0; i < 100u; ++i) {
        Async_Yield();
    }

    g_result.yields = g_yields;
    g_result.waiter_done = g_waiter_done;
    g_result.notify_done = g_notify_done;
    g_result.ticks = g_tick_n;
    g_result.magic = MAGIC_DONE;
    bench_done();
}
async_end

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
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
