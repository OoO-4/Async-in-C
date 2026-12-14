/**
 * @file main.c
 * @brief Async vs AsyncFast 相同功能链式任务 A/B：唯一差别是任务函数帧在 heap 还是 stack。
 *
 * 两边负载完全相同：
 *  - N 个任务按链式创建：task(id) 创建 task(id+1) 后等待；
 *  - 每个任务有相同 TASK_SIZE 本地数组 + TASK_DEPTH 递归 + 局部 guard；
 *  - 全部 N 个任务同时挂起，再按 LIFO 顺序唤醒退出；
 *  - 仅编译宏 CHAIN_FAST 区分 AsyncFast / Async。
 *
 * 预期：
 *  - Async：heap = 基线 + N×(TCB + 帧)；共享栈水位约 1 个入口帧，不随 N 增长；
 *  - AsyncFast：heap = 基线 + N×TCB；共享栈水位随 N 个嵌套帧增长。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"
#include "async_internal.h"

#ifndef TASK_COUNT
#define TASK_COUNT 4
#endif
#ifndef TASK_DEPTH
#define TASK_DEPTH 1
#endif
#ifndef TASK_SIZE
#define TASK_SIZE 64
#endif
#ifndef CHAIN_FAST
#define CHAIN_FAST 0
#endif

#if CHAIN_FAST
#define CHAIN_CREATE(fn) Async_TaskCreateFast(fn)
#else
#define CHAIN_CREATE(fn) Async_TaskCreate(fn)
#endif
#ifndef STACK_PAINT_BYTES
#define STACK_PAINT_BYTES (16u * 1024u)
#endif

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t tcb_size;
    volatile uint32_t task_count;
    volatile uint32_t task_depth;
    volatile uint32_t task_size;
    volatile uint32_t fast_mode;
    volatile uint32_t started;
    volatile uint32_t heap_current;
    volatile uint32_t heap_peak;
    volatile uint32_t heap_allocs;
    volatile uint32_t heap_max_alloc;
    volatile uint32_t stack_used;
    volatile uint32_t stack_limit;
    volatile uint32_t stack_paint;
    volatile uint32_t ldr_at_start;
    volatile uint32_t expected_peak;
    volatile uint32_t stack_base_before;
    volatile uint32_t stack_base_after;
    volatile uint32_t mismatch;
    volatile uint32_t local_ok;
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x43484149u /* CHAI */

typedef struct HeapBlock {
    size_t size;
    struct HeapBlock *next;
} HeapBlock;

static uint8_t g_heap[64u * 1024u] __attribute__((aligned(8)));
static HeapBlock *g_free_list;
static uint32_t g_heap_current;
static uint32_t g_heap_peak;
static uint32_t g_heap_allocs;
static uint32_t g_heap_max_alloc;

static void heap_init(void)
{
    g_free_list = (HeapBlock *)g_heap;
    g_free_list->size = sizeof(g_heap);
    g_free_list->next = NULL;
    g_heap_current = g_heap_peak = g_heap_allocs = g_heap_max_alloc = 0u;
}

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    if (!size) return NULL;
    size_t need = size + sizeof(HeapBlock);
    HeapBlock **prev = &g_free_list;
    for (HeapBlock *b = g_free_list; b; prev = &b->next, b = b->next) {
        if (b->size >= need) {
            if (b->size >= need + sizeof(HeapBlock) + 8u) {
                HeapBlock *rest = (HeapBlock *)((uint8_t *)b + need);
                rest->size = b->size - need;
                rest->next = b->next;
                *prev = rest;
            } else {
                *prev = b->next;
            }
            b->size = need;
            g_heap_current += (uint32_t)need;
            if (g_heap_current > g_heap_peak) g_heap_peak = g_heap_current;
            ++g_heap_allocs;
            if ((uint32_t)size > g_heap_max_alloc) g_heap_max_alloc = (uint32_t)size;
            return (void *)(b + 1);
        }
    }
    return NULL;
}

void free(void *ptr)
{
    if (!ptr) return;
    HeapBlock *b = (HeapBlock *)ptr - 1;
    if (g_heap_current >= b->size) g_heap_current -= b->size;
    b->next = g_free_list;
    g_free_list = b;
}

#define STACK_PATTERN 0xA5A5A5A5u
static uint32_t g_stack_low, g_stack_high;
static void paint_stack(void)
{
    uint32_t sp;
    __asm__ volatile("mov %0, sp" : "=r"(sp));
    uint32_t high = (sp - 64u) & ~(uint32_t)7u;
    uint32_t low = high - STACK_PAINT_BYTES;
    for (uint32_t a = low; a < high; a += 4u) *(volatile uint32_t *)a = STACK_PATTERN;
    g_stack_low = low;
    g_stack_high = high;
    g_result.stack_limit = low;
    g_result.stack_paint = STACK_PAINT_BYTES;
}
static uint32_t stack_used(void)
{
    for (uint32_t a = g_stack_low; a < g_stack_high; a += 4u) {
        if (*(volatile uint32_t *)a != STACK_PATTERN) return g_stack_high - a;
    }
    return 0u;
}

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
        if (g_tick_irq) g_tick_irq();
    }
}
void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static AsyncSubject g_subj[TASK_COUNT];
static AsyncWaitable g_wait[TASK_COUNT];
static AsyncWaitable g_control_wait;
static volatile uint32_t g_next, g_started;
static volatile uint32_t g_done[TASK_COUNT];
static volatile uint32_t g_local_ok;
static volatile uint8_t g_sink;

static bool cond_go(size_t index, size_t user)
{
    (void)user;
    return index == 1u;
}

static uint32_t __attribute__((noinline)) depth_probe(uint32_t depth)
{
    volatile uint8_t buf[64];
    for (uint32_t i = 0; i < sizeof(buf); ++i) buf[i] = (uint8_t)(depth + i);
    uint32_t v = buf[(depth & 31u)];
    if (depth > 1u) v += depth_probe(depth - 1u);
    g_sink = (uint8_t)v;
    return v;
}

#if CHAIN_FAST
AsyncFast(void, chain_task, (void))
#else
Async(void, chain_task, (void))
#endif
{
    uint32_t id = g_next++;
    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) body[i] = (uint8_t)(id + i);
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];
    volatile uint32_t guard = 0x5A5A0000u ^ id;
    ++g_started;
    if (id + 1u < TASK_COUNT) {
        (void)CHAIN_CREATE(chain_task);
    }
    Async_Wait(&g_wait[id]);
    if (guard == (0x5A5A0000u ^ id)) ++g_local_ok;
    ++g_done[id];
}
AsyncEnd

Async(void, control, (void))
{
    for (uint32_t i = 0; i < TASK_COUNT; ++i) {
        AsyncSubject_Init(&g_subj[i], NULL);
        AsyncSubject *s[1] = {&g_subj[i]};
        (void)Async_WaitInstall(&g_wait[i], cond_go, 0, s, 1);
    }
    (void)Async_WaitInstall(&g_control_wait, cond_go, 0, NULL, 0);
    uint32_t baseline = g_heap_current;
    uint32_t base_before = (uint32_t)async_kernel.stack_base;
    g_heap_peak = g_heap_current;
    uint32_t expected = baseline + (CHAIN_FAST ? 40u : TASK_COUNT * (144u + (uint32_t)TASK_SIZE));
    uint32_t mismatch = 0;

    (void)CHAIN_CREATE(chain_task);
    while (g_started < TASK_COUNT) {
        Async_WaitFor(&g_control_wait, Async_Ms(1));
    }
    Async_WaitFor(&g_control_wait, Async_Ms(2));

    /* 全部 N 个任务已同时挂起；按 LIFO 顺序唤醒退出。 */
    for (uint32_t i = TASK_COUNT; i > 0u; --i) {
        uint32_t idx = i - 1u;
        Async_Notify(&g_subj[idx]);
        while (g_done[idx] == 0u) {
            Async_WaitFor(&g_control_wait, Async_Ms(1));
        }
    }
    Async_WaitFor(&g_control_wait, Async_Ms(2));

    uint32_t cur = g_heap_current;
    uint32_t peak = g_heap_peak;
    uint32_t base_after = (uint32_t)async_kernel.stack_base;
    if (cur != baseline) ++mismatch;
    if (peak != expected) ++mismatch;
    if (base_after != base_before) ++mismatch;
    if (g_local_ok != TASK_COUNT) ++mismatch;

    g_result.tcb_size = (uint32_t)sizeof(AsyncTcb);
    g_result.task_count = TASK_COUNT;
    g_result.task_depth = TASK_DEPTH;
    g_result.task_size = TASK_SIZE;
    g_result.fast_mode = CHAIN_FAST;
    g_result.started = g_started;
    g_result.heap_current = cur;
    g_result.heap_peak = peak;
    g_result.heap_allocs = g_heap_allocs;
    g_result.heap_max_alloc = g_heap_max_alloc;
    g_result.stack_used = stack_used();
    g_result.expected_peak = expected;
    g_result.stack_base_before = base_before;
    g_result.stack_base_after = base_after;
    g_result.mismatch = mismatch;
    g_result.local_ok = g_local_ok;
    g_result.magic = MAGIC_DONE;
    bench_done();
}
AsyncEnd

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
    heap_init();
    paint_stack();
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
