/**
 * @file main.c
 * @brief 纯栈（无堆）多任务创建 / 交替执行 / 条件等待实测。
 *
 * 场景：
 *   entry (AsyncFast，Async_Start 静态 entry_bootstrap)
 *     ├─ Task A (FastStatic g_boot_a) —— 等待 g_turn==0 / g_b_done
 *     │    └─ Task B (FastStatic g_boot_b) —— 等待 g_turn==1
 *     └─ 等待 g_a_done
 *
 * A/B 通过条件等待 + Async_Notify 交替执行（2 轮 ping-pong）；
 * 所有任务帧、wrapper TCB 都在共享栈上；heap=0；无 malloc/free。
 * 关键点：A 在 B 挂起期间运行（S7）时，SP=stack_base=B FP，FP=A FP，二者不同。
 *
 * 快照：
 *  S0 main   S1 system   S2 entry 入口   S3 entry 创建 A 后
 *  S4 A 入口  S5 A 创建 B 后（等待前）  S6 B 入口
 *  S7 A 恢复（B 挂起）  S8 A 同步调用 sync_helper  S9 sync_helper 返回
 *  S10 B 恢复（A 挂起）  S11 A（B 已退出）  S12 entry（A 已退出）
 *  S13 退出后 system
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"
#include "async_internal.h"

#define SNAP_COUNT 14
#define MAGIC_DONE 0x50494E47u /* PING */
#define MAGIC_MALLOC 0x0BAD0002u

typedef struct {
    volatile uint32_t sp;
    volatile uint32_t fp;
    volatile uint32_t stack_base;
    volatile uint32_t tcb;
    volatile uint32_t phase; /* 该点 g_turn 值（0=A 回合, 1=B 回合） */
} Snap;

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t local_ok;
    volatile uint32_t mismatch;
    volatile uint32_t reserved;
    volatile uint32_t turn;
    volatile uint32_t b_done;
    volatile uint32_t a_done;
    volatile uint32_t a_rounds;
    volatile uint32_t b_rounds;
    Snap snaps[SNAP_COUNT];
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));

static void bench_done(void) __attribute__((noreturn, used, noinline));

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

/* ---------------- 时间基准 ---------------- */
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

/* ---------------- 任务/等待状态 ---------------- */
static AsyncSubject g_subject;
static AsyncWaitable g_wait_entry;
static AsyncWaitable g_wait_a;
static AsyncWaitable g_wait_b;
static AsyncSubject *const g_subjects[1] = {&g_subject};

static volatile uint32_t g_turn;    /* 0=A, 1=B */
static volatile uint32_t g_b_done;
static volatile uint32_t g_a_done;
static volatile uint32_t g_a_rounds;
static volatile uint32_t g_b_rounds;
static volatile uint32_t g_done;
static volatile uint32_t g_hook_seen;
static volatile uint32_t g_stopped;
static volatile uint32_t g_local_ok;
static volatile uint32_t g_sink;
static AsyncTcbStorage g_boot_a;
static AsyncTcbStorage g_boot_b;

static bool cond_entry(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return g_a_done != 0u;
}
static bool cond_a(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return g_b_done != 0u || g_turn == 0u;
}
static bool cond_b(size_t index, size_t user)
{
    (void)index;
    (void)user;
    return g_turn == 1u;
}

static void __attribute__((noinline)) snapshot_record(uint32_t idx, uint32_t sp, uint32_t fp)
{
    if (idx >= SNAP_COUNT) return;
    Snap *s = &g_result.snaps[idx];
    s->sp = sp;
    s->fp = fp;
    s->stack_base = (uint32_t)async_kernel.stack_base;
    s->tcb = (uint32_t)(uintptr_t)async_kernel.running;
    s->phase = g_turn;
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
        SNAP(13);
        g_result.turn = g_turn;
        g_result.b_done = g_b_done;
        g_result.a_done = g_a_done;
        g_result.a_rounds = g_a_rounds;
        g_result.b_rounds = g_b_rounds;
        g_result.local_ok = g_local_ok;
        g_result.mismatch = 0u;
        if (g_result.local_ok != 3u) ++g_result.mismatch;
        if (g_a_rounds != 1u || g_b_rounds != 2u) ++g_result.mismatch;
        if (g_turn != 0u || g_b_done != 1u || g_a_done != 1u) ++g_result.mismatch;
        if (g_result.snaps[1].stack_base != g_result.snaps[13].stack_base) ++g_result.mismatch;
        g_result.magic = MAGIC_DONE;
        bench_done();
    }
}

/* 普通 C 函数：同步调用/返回；帧在共享栈上向下增长，不迁移、不分配。 */
static uint32_t __attribute__((noinline)) sync_helper(uint32_t tag)
{
    volatile uint8_t buf[32];
    for (uint32_t i = 0; i < sizeof(buf); ++i) buf[i] = (uint8_t)(tag + i);
    SNAP(8);
    g_sink = buf[(tag & 31u)];
    return (uint32_t)buf[(tag & 31u)];
}

/* ---------------- 任务 B：内层 FastStatic ---------------- */
AsyncFast(void, task_b, (void))
{
    volatile uint8_t body[32];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0xB0u + i);
    volatile uint32_t guard = 0xB0B00000u;

    SNAP(6);
    if (Async_WaitInstall(&g_wait_b, cond_b, 0, g_subjects, 1) != ASYNC_OK) g_result.mismatch = 1;
    Async_Wait(&g_wait_b); /* turn==1 初始成立：直接通过，不阻塞 */

    ++g_b_rounds;
    g_turn = 0u;
    Async_Notify(&g_subject); /* 唤醒 A（turn==0） */
    Async_Wait(&g_wait_b);    /* 等 A 把 turn 设回 1 */

    SNAP(10);
    ++g_b_rounds;
    if (guard == 0xB0B00000u && body[3] == 0xB3u) ++g_local_ok;
    g_b_done = 1u;
    g_turn = 0u;
    Async_Notify(&g_subject); /* 唤醒 A（g_b_done） */
    Async_WaitUninstall(&g_wait_b);
}
AsyncEnd

/* ---------------- 任务 A：外层 FastStatic ---------------- */
AsyncFast(void, task_a, (void))
{
    volatile uint8_t body[32];
    for (uint32_t i = 0; i < sizeof(body); ++i) body[i] = (uint8_t)(0xA0u + i);
    volatile uint32_t guard = 0xA5A50000u;

    SNAP(4);
    if (Async_WaitInstall(&g_wait_a, cond_a, 0, g_subjects, 1) != ASYNC_OK) g_result.mismatch = 1;
    if (Async_TaskCreateFastStatic(&g_boot_b, task_b) != ASYNC_OK) g_result.mismatch = 1;

    g_turn = 1u;
    Async_Notify(&g_subject); /* 让 B 的条件初始成立 */
    SNAP(5);
    Async_Wait(&g_wait_a); /* 等 B 交回 turn==0 */
    SNAP(7);               /* A 在 B 挂起期间运行：SP=stack_base=B 边界，FP=A FP */
    uint32_t hv = sync_helper(0xA7u); /* 同步调用：helper 帧在 B 帧下方 */
    SNAP(9);               /* helper 返回：SP/FP 回 A，B 帧仍保留 */

    ++g_a_rounds;
    if (guard == 0xA5A50000u && body[3] == 0xA3u && hv == 0xAEu) ++g_local_ok;
    g_turn = 1u;
    Async_Notify(&g_subject);
    Async_Wait(&g_wait_a); /* 等 B 完成（g_b_done） */
    SNAP(11);

    g_a_done = 1u;
    Async_Notify(&g_subject); /* 唤醒 entry */
    Async_WaitUninstall(&g_wait_a);
}
AsyncEnd

/* ---------------- entry：Async_Start 入口 ---------------- */
AsyncFast(void, entry, (void))
{
    volatile uint32_t guard = 0xE1710000u;
    if (Async_WaitInstall(&g_wait_entry, cond_entry, 0, g_subjects, 1) != ASYNC_OK) g_result.mismatch = 1;
    SNAP(2);
    if (Async_TaskCreateFastStatic(&g_boot_a, task_a) != ASYNC_OK) g_result.mismatch = 1;
    SNAP(3);
    Async_Wait(&g_wait_entry); /* 等 A 完成 */
    SNAP(12);
    if (guard == 0xE1710000u) ++g_local_ok;
    Async_WaitUninstall(&g_wait_entry);
    g_done = 1u;
}
AsyncEnd

int main(void)
{
    g_result.cfsr = 0u;
    g_result.local_ok = 0u;
    g_result.mismatch = 0u;
    AsyncSubject_Init(&g_subject, NULL);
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
