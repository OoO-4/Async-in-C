/**
 * @file main.c
 * @brief 实测内存快照：同一个 outer→inner→普通 helper 函数体，分别用 Async / AsyncFast 运行。
 *
 * 采集点（S0..S12）：
 *  S0 main 启动前      S1 调度器 system 首次 LoopHook   S2 控制任务入口
 *  S3 创建 outer 前    S4 创建 outer 后（尚未运行）    S5 outer 入口（挂起帧已就绪）
 *  S6 调用 inner 前    S7 inner 入口                    S8 普通 helper 内部
 *  S9 helper 返回后    S10 inner 挂起前（wait）         S11 inner 恢复后
 *  S12 outer 退出后（控制任务）
 *
 * 每个快照记录 SP/FP、stack_base、heap current/peak、当前 TCB、phase。
 * 编译：-DFLOW_FAST=0 为 Async；-DFLOW_FAST=1 为 AsyncFast。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"
#include "async_internal.h"

#ifndef FLOW_FAST
#define FLOW_FAST 0
#endif

#define SNAP_COUNT 13
#define MAGIC_DONE 0x4D454D46u /* MEMF */

typedef struct {
    volatile uint32_t sp;
    volatile uint32_t fp;
    volatile uint32_t stack_base;
    volatile uint32_t heap_current;
    volatile uint32_t heap_peak;
    volatile uint32_t tcb;
    volatile uint32_t phase;
} Snap;

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t fast;
    volatile uint32_t local_ok;
    volatile uint32_t mismatch;
    volatile uint32_t baseline;
    volatile uint32_t current;
    volatile uint32_t sb_before;
    volatile uint32_t sb_after;
    volatile uint32_t reserved;
    Snap snaps[SNAP_COUNT];
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));

/* ---------------- 最小 heap（带 current/peak 统计） ---------------- */
typedef struct HeapBlock {
    size_t size;
    struct HeapBlock *next;
} HeapBlock;

static uint8_t g_heap[64u * 1024u] __attribute__((aligned(8)));
static HeapBlock *g_free_list;
static uint32_t g_heap_current;
static uint32_t g_heap_peak;

static void heap_init(void)
{
    g_free_list = (HeapBlock *)g_heap;
    g_free_list->size = sizeof(g_heap);
    g_free_list->next = NULL;
    g_heap_current = g_heap_peak = 0u;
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

/* ---------------- 时间基准 / Tick ---------------- */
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

/* ---------------- 快照 ---------------- */
static volatile uint32_t g_phase;
static volatile uint32_t g_done;
static volatile uint32_t g_local_ok;
static volatile uint32_t g_hook_seen;

static void __attribute__((noinline)) snapshot_record(uint32_t idx, uint32_t sp, uint32_t fp)
{
    if (idx >= SNAP_COUNT) return;
    Snap *s = &g_result.snaps[idx];
    s->sp = sp;
    s->fp = fp;
    s->stack_base = (uint32_t)async_kernel.stack_base;
    s->heap_current = g_heap_current;
    s->heap_peak = g_heap_peak;
    s->tcb = (uint32_t)(uintptr_t)async_kernel.running;
    s->phase = g_phase;
}

#define SNAP(idx)                                                               \
    do {                                                                        \
        uint32_t sp_, fp_;                                                      \
        __asm__ volatile("mov %0, sp" : "=r"(sp_));                             \
        __asm__ volatile("mov %0, r7" : "=r"(fp_));                             \
        snapshot_record((idx), sp_, fp_);                                       \
    } while (0)

void Async_LoopHook(void)
{
    if (!g_hook_seen) {
        g_hook_seen = 1u;
        SNAP(1);
    }
}

/* ---------------- 普通函数（不迁移，帧在共享栈） ---------------- */
static volatile uint32_t g_sink;
static uint32_t __attribute__((noinline)) normal_helper(uint32_t tag)
{
    volatile uint8_t buf[32];
    for (uint32_t i = 0; i < sizeof(buf); ++i) buf[i] = (uint8_t)(tag + i);
    SNAP(8);
    g_sink = buf[(tag & 31u)];
    return (uint32_t)buf[(tag & 31u)];
}

/* ---------------- inner / outer（同一函数体，Async 或 AsyncFast） ---------------- */
#if FLOW_FAST
AsyncFast(void, inner, (void))
#else
Async(void, inner, (void))
#endif
{
    volatile uint8_t body[64];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0x20u + i);
    volatile uint32_t guard = 0x12340000u;
    SNAP(7);
    uint32_t v = normal_helper(0x55u);
    SNAP(9);
    g_phase = 1u;
    SNAP(10);
    Async_Yield();
    g_phase = 2u;
    SNAP(11);
    if (guard == 0x12340000u && body[3] == 0x23u && v == 0x6Au) {
        ++g_local_ok;
    }
    g_sink ^= v;
}
AsyncEnd

#if FLOW_FAST
AsyncFast(void, outer, (void))
#else
Async(void, outer, (void))
#endif
{
    volatile uint8_t body[64];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0x40u + i);
    volatile uint32_t guard = 0xA5A50000u;
    SNAP(5);
    SNAP(6);
    inner();
    if (guard == 0xA5A50000u && body[7] == 0x47u) {
        ++g_local_ok;
    }
    g_done = 1u;
}
AsyncEnd

/* ---------------- 控制任务 ---------------- */
#if FLOW_FAST
#define FLOW_CREATE(fn) Async_TaskCreateFast(fn)
#else
#define FLOW_CREATE(fn) Async_TaskCreate(fn)
#endif

Async(void, control, (void))
{
    SNAP(2);
    SNAP(3);
    if (FLOW_CREATE(outer) != ASYNC_OK) {
        g_result.mismatch = 1u;
    }
    SNAP(4);
    while (g_done == 0u) {
        Async_Yield();
    }
    SNAP(12);

    g_result.fast = FLOW_FAST;
    g_result.local_ok = g_local_ok;
    g_result.baseline = g_result.snaps[3].heap_current;
    g_result.current = g_result.snaps[12].heap_current;
    g_result.sb_before = g_result.snaps[3].stack_base;
    g_result.sb_after = g_result.snaps[12].stack_base;
    if (g_result.baseline != g_result.current) ++g_result.mismatch;
    if (g_result.sb_before != g_result.sb_after) ++g_result.mismatch;
    if (g_local_ok != 2u) ++g_result.mismatch;
    g_result.magic = MAGIC_DONE;
    bench_done();
}
AsyncEnd

int main(void)
{
    g_result.cfsr = 0u;
    g_result.fast = FLOW_FAST;
    g_result.local_ok = 0u;
    g_result.mismatch = 0u;
    heap_init();
    SNAP(0);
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
