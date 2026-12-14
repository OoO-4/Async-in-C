/**
 * @file main.c
 * @brief 无堆（ASYNC_ENABLE_HEAP=0）共享栈多活跃帧实测：wrapper → entry → outer → inner → helper。
 *
 * 场景：Async_Start(entry)（内部静态 entry_bootstrap）→ wrapper 栈 TCB → entry（AsyncFast）
 * → 直接调用 outer（AsyncFast）→ inner（AsyncFast）→ normal_helper（普通 C 函数）。
 * 全程无 malloc/free、无堆 TCB；所有活跃帧都在共享栈上。
 *
 * 快照：
 *  S0 main 启动前       S1 system 首次 LoopHook（entry_bootstrap 静态 TCB）
 *  S2 entry 入口        S3 outer 入口        S4 inner 入口
 *  S5 helper 内部（5 个活跃帧）              S6 helper 返回 (inner)
 *  S7 inner 挂起前      S8 inner 恢复         S9 outer（inner 已返回）
 *  S10 entry（outer 已返回）                 S11 任务退出后 system LoopHook
 *
 * 每个快照记录 SP/FP、stack_base、当前 TCB、phase；无堆。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"
#include "async_internal.h"

#define SNAP_COUNT 12
#define MAGIC_DONE 0x53484E48u /* SHNH */
#define MAGIC_MALLOC 0x0BAD0002u

typedef struct {
    volatile uint32_t sp;
    volatile uint32_t fp;
    volatile uint32_t stack_base;
    volatile uint32_t tcb;
    volatile uint32_t phase;
} Snap;

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t local_ok;
    volatile uint32_t mismatch;
    volatile uint32_t reserved;
    Snap snaps[SNAP_COUNT];
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));

static void bench_done(void) __attribute__((noreturn, used, noinline));

/* 无堆：任何 malloc/free 调用都应视为失败。 */
void *malloc(size_t size)
{
    (void)size;
    g_result.magic = MAGIC_MALLOC;
    for (;;) {
    }
}
void free(void *ptr)
{
    (void)ptr;
    g_result.magic = MAGIC_MALLOC;
    for (;;) {
    }
}

/* ---------------- 时间基准 / Tick ---------------- */
static void (*g_tick_irq)(void);
void TIM2_IRQHandler(void);
void HardFault_Handler(void);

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
static volatile uint32_t g_hook_seen;
static volatile uint32_t g_stopped;
static volatile uint32_t g_local_ok;

static void __attribute__((noinline)) snapshot_record(uint32_t idx, uint32_t sp, uint32_t fp)
{
    if (idx >= SNAP_COUNT) return;
    Snap *s = &g_result.snaps[idx];
    s->sp = sp;
    s->fp = fp;
    s->stack_base = (uint32_t)async_kernel.stack_base;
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
    if (g_done && !g_stopped) {
        g_stopped = 1u;
        SNAP(11);
        g_result.local_ok = g_local_ok;
        g_result.mismatch = 0u;
        if (g_result.snaps[1].stack_base != g_result.snaps[11].stack_base) ++g_result.mismatch;
        if (g_local_ok != 3u) ++g_result.mismatch;
        g_result.magic = MAGIC_DONE;
        bench_done();
    }
}

/* ---------------- 普通函数（不迁移，栈帧仍由共享栈承载） ---------------- */
static volatile uint32_t g_sink;
static uint32_t __attribute__((noinline)) normal_helper(uint32_t tag)
{
    volatile uint8_t buf[32];
    for (uint32_t i = 0; i < sizeof(buf); ++i) buf[i] = (uint8_t)(tag + i);
    SNAP(5);
    g_sink = buf[(tag & 31u)];
    return (uint32_t)buf[(tag & 31u)];
}

/* ---------------- 嵌套 AsyncFast：entry → outer → inner ---------------- */
AsyncFast(void, inner, (void))
{
    volatile uint8_t body[64];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0x20u + i);
    volatile uint32_t guard = 0x12340000u;
    SNAP(4);
    uint32_t v = normal_helper(0x55u);
    SNAP(6);
    g_phase = 1u;
    SNAP(7);
    Async_Yield();
    g_phase = 2u;
    SNAP(8);
    if (guard == 0x12340000u && body[3] == 0x23u && v == 0x6Au) {
        ++g_local_ok;
    }
    g_sink ^= v;
}
AsyncEnd

AsyncFast(void, outer, (void))
{
    volatile uint8_t body[64];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0x40u + i);
    volatile uint32_t guard = 0xA5A50000u;
    SNAP(3);
    inner();
    SNAP(9);
    if (guard == 0xA5A50000u && body[7] == 0x47u) {
        ++g_local_ok;
    }
}
AsyncEnd

AsyncFast(void, entry, (void))
{
    volatile uint32_t guard = 0xE1710000u;
    SNAP(2);
    outer();
    SNAP(10);
    if (guard == 0xE1710000u) {
        ++g_local_ok;
    }
    g_done = 1u;
}
AsyncEnd

int main(void)
{
    g_result.cfsr = 0u;
    g_result.local_ok = 0u;
    g_result.mismatch = 0u;
    SNAP(0);
    if (Async_SetTimebase(64000u, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }
    Async_Start(entry);
    bench_done();
}

static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
