/**
 * @file main.c
 * @brief STM32H750 RAM 分配/水位线测试（任务数量、深度、体型差异）。
 *
 * 编译参数：TASK_COUNT / TASK_DEPTH / TASK_SIZE。
 * 结果块 @0x24040000，由 run.ps1 在 bench_done 断点读回。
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
#ifndef FAST_MODE
#define FAST_MODE 0
#endif
#ifndef ALT_MODE
#define ALT_MODE 0
#endif
#define ALT_ROUNDS 3u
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
    volatile uint32_t ready;
    volatile uint32_t heap_current;
    volatile uint32_t heap_peak;
    volatile uint32_t heap_allocs;
    volatile uint32_t heap_max_alloc;
    volatile uint32_t stack_used;
    volatile uint32_t stack_limit;
    volatile uint32_t stack_paint;
    volatile uint32_t ldr_at_start;
    volatile uint32_t fast_mode;
    volatile uint32_t alt_mode;
    volatile uint32_t alt_baseline;
    volatile uint32_t alt_async_current;
    volatile uint32_t alt_async_peak;
    volatile uint32_t alt_fast_current;
    volatile uint32_t alt_fast_peak;
    volatile uint32_t alt_expected_async;
    volatile uint32_t alt_expected_fast;
    volatile uint32_t alt_stack_used;
    volatile uint32_t alt_rounds;
    volatile uint32_t alt_mismatch;
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x52414D31u /* RAM1 */

/* ---------------- 跟踪用堆（first-fit + 统计） ---------------- */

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
    if (!size) {
        return NULL;
    }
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
            if (g_heap_current > g_heap_peak) {
                g_heap_peak = g_heap_current;
            }
            ++g_heap_allocs;
            if ((uint32_t)size > g_heap_max_alloc) {
                g_heap_max_alloc = (uint32_t)size;
            }
            return (void *)(b + 1);
        }
    }
    return NULL;
}

void free(void *ptr)
{
    if (!ptr) {
        return;
    }
    HeapBlock *b = (HeapBlock *)ptr - 1;
    if (g_heap_current >= b->size) {
        g_heap_current -= b->size;
    }
    b->next = g_free_list;
    g_free_list = b;
}

/* ---------------- 堆栈水位线 ---------------- */

#define STACK_PATTERN 0xA5A5A5A5u
static uint32_t g_stack_low;
static uint32_t g_stack_high;

static void paint_stack(void)
{
    uint32_t sp;
    __asm__ volatile("mov %0, sp" : "=r"(sp));
    uint32_t high = (sp - 64u) & ~(uint32_t)7u;
    uint32_t low = high - STACK_PAINT_BYTES;
    for (uint32_t a = low; a < high; a += 4u) {
        *(volatile uint32_t *)a = STACK_PATTERN;
    }
    g_stack_low = low;
    g_stack_high = high;
    g_result.stack_limit = low;
    g_result.stack_paint = STACK_PAINT_BYTES;
}

static uint32_t stack_used(void)
{
    for (uint32_t a = g_stack_low; a < g_stack_high; a += 4u) {
        if (*(volatile uint32_t *)a != STACK_PATTERN) {
            return g_stack_high - a;
        }
    }
    return 0;
}

/* ---------------- 时基 / 故障 ---------------- */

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

/* ---------------- 任务/负载 ---------------- */

static AsyncWaitable g_worker_wait[TASK_COUNT];
static AsyncWaitable g_control_wait;
static volatile uint32_t g_ready;
static volatile uint32_t g_done;

static bool cond_never(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return false;
}

static volatile uint8_t g_sink;

static uint32_t __attribute__((noinline)) depth_probe(uint32_t depth)
{
    volatile uint8_t buf[64];
    for (uint32_t i = 0; i < sizeof(buf); ++i) {
        buf[i] = (uint8_t)(depth + i);
    }
    uint32_t v = buf[(depth & 31u)];
    if (depth > 1u) {
        v += depth_probe(depth - 1u);
    }
    g_sink = (uint8_t)v;
    return v;
}

#if ALT_MODE
Async(void, alt_async_worker, (void))
{
    uint32_t id = g_ready++;
    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) {
        body[i] = (uint8_t)(id + i);
    }
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];
    ++g_done;
}
AsyncEnd

AsyncFast(void, alt_fast_worker, (void))
{
    uint32_t id = g_ready++;
    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) {
        body[i] = (uint8_t)(id + i);
    }
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];
    ++g_done;
}
AsyncEnd
#elif FAST_MODE
AsyncFast(void, worker, (void))
{
    uint32_t id = g_ready;
    ++g_ready;

    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) {
        body[i] = (uint8_t)(id + i);
    }
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];
    ++g_done;
}
AsyncEnd
#else
Async(void, worker, (void))
{
    uint32_t id = g_ready;
    ++g_ready;

    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) {
        body[i] = (uint8_t)(id + i);
    }
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];

    Async_WaitFor(&g_worker_wait[id], Async_Ms(60000));
    for (;;) {
        Async_Yield();
    }
}
AsyncEnd
#endif

Async(void, control, (void))
{
    for (uint32_t i = 0; i < TASK_COUNT; ++i) {
        (void)Async_WaitInstall(&g_worker_wait[i], cond_never, 0, NULL, 0);
    }
    (void)Async_WaitInstall(&g_control_wait, cond_never, 0, NULL, 0);
#if ALT_MODE
    /* 交替完成：Async 一批完成后释放，再 AsyncFast 一批，重复 ALT_ROUNDS 次。
     * 每批结束后 heap current 必须回到基线；peak 与理论值比较。 */
    const uint32_t baseline = g_heap_current;
    const uint32_t expected_async = baseline + TASK_COUNT * 40u + (56u + (uint32_t)TASK_SIZE);
    const uint32_t expected_fast = baseline + TASK_COUNT * 40u;
    uint32_t mismatch = 0;
    uint32_t async_cur = 0, async_peak = 0, fast_cur = 0, fast_peak = 0, overall_peak = 0;
    for (uint32_t round = 0; round < ALT_ROUNDS; ++round) {
        g_done = 0;
        g_heap_peak = g_heap_current;
        for (uint32_t i = 0; i < TASK_COUNT; ++i) {
            (void)Async_TaskCreate(alt_async_worker);
        }
        while (g_done < TASK_COUNT) {
            Async_WaitFor(&g_control_wait, Async_Ms(1));
        }
        Async_WaitFor(&g_control_wait, Async_Ms(2));
        async_cur = g_heap_current;
        async_peak = g_heap_peak;

        g_done = 0;
        g_heap_peak = g_heap_current;
        for (uint32_t i = 0; i < TASK_COUNT; ++i) {
            (void)Async_TaskCreate(alt_fast_worker);
        }
        while (g_done < TASK_COUNT) {
            Async_WaitFor(&g_control_wait, Async_Ms(1));
        }
        Async_WaitFor(&g_control_wait, Async_Ms(2));
        fast_cur = g_heap_current;
        fast_peak = g_heap_peak;
        if (async_cur != baseline || fast_cur != baseline) {
            ++mismatch;
        }
        if (async_peak != expected_async || fast_peak != expected_fast) {
            ++mismatch;
        }
        if (async_peak > overall_peak) overall_peak = async_peak;
        if (fast_peak > overall_peak) overall_peak = fast_peak;
    }
    g_result.alt_mode = 1u;
    g_result.alt_baseline = baseline;
    g_result.alt_async_current = async_cur;
    g_result.alt_async_peak = async_peak;
    g_result.alt_fast_current = fast_cur;
    g_result.alt_fast_peak = fast_peak;
    g_result.alt_expected_async = expected_async;
    g_result.alt_expected_fast = expected_fast;
    g_result.alt_stack_used = stack_used();
    g_result.alt_rounds = ALT_ROUNDS;
    g_result.alt_mismatch = mismatch;
    g_result.heap_current = g_heap_current;
    g_result.heap_peak = overall_peak;
    g_result.heap_allocs = g_heap_allocs;
    g_result.heap_max_alloc = g_heap_max_alloc;
    g_result.stack_used = g_result.alt_stack_used;
    g_result.tcb_size = (uint32_t)sizeof(AsyncTcb);
    g_result.task_count = TASK_COUNT;
    g_result.task_depth = TASK_DEPTH;
    g_result.task_size = TASK_SIZE;
    g_result.ready = g_done;
    g_result.fast_mode = 0u;
    g_result.magic = MAGIC_DONE;
    bench_done();
#else
    for (uint32_t i = 0; i < TASK_COUNT; ++i) {
        (void)Async_TaskCreate(worker);
    }

    /* async：等所有 worker 进入等待；asyncFast：等所有 worker 顺序执行完。 */
#if FAST_MODE
    while (g_done < TASK_COUNT) {
        Async_WaitFor(&g_control_wait, Async_Ms(1));
    }
    Async_WaitFor(&g_control_wait, Async_Ms(1));
#else
    while (g_ready < TASK_COUNT) {
        Async_WaitFor(&g_control_wait, Async_Ms(1));
    }
    Async_WaitFor(&g_control_wait, Async_Ms(5));
#endif

    g_result.tcb_size = (uint32_t)sizeof(AsyncTcb);
    g_result.task_count = TASK_COUNT;
    g_result.task_depth = TASK_DEPTH;
    g_result.task_size = TASK_SIZE;
    g_result.ready = g_ready;
    g_result.heap_current = g_heap_current;
    g_result.heap_peak = g_heap_peak;
    g_result.heap_allocs = g_heap_allocs;
    g_result.heap_max_alloc = g_heap_max_alloc;
    g_result.stack_used = stack_used();
    g_result.fast_mode = FAST_MODE;
    g_result.magic = MAGIC_DONE;
    bench_done();
#endif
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
