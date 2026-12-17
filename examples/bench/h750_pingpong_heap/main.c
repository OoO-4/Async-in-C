/**
 * @file main.c
 * @brief 堆+栈版：entry/A 为 Async（堆 TCB + 堆帧），B 为 FastStatic（栈 wrapper/帧）；同结构 A/B ping-pong。
 *
 * 场景：
 *   entry (Async, heap TCB/frame)          —— 等待 g_a_done
 *     ├─ Task A (Async, heap TCB/frame)    —— 等待 g_turn==0 / g_b_done
 *     │    └─ Task B (FastStatic, 栈 TCB/帧) —— 等待 g_turn==1
 *     └─ (A 在 S7 后同步调用普通 C sync_helper；helper 帧在共享栈)
 *
 * S0..S13 快照记录：
 *   SP/FP/stack_base、heap current/peak、running TCB、entry/A/B 的 TCB/frame 地址、
 *   g_turn，以及带序号的所有 malloc/free 事件（用于还原每步 heap 块）。
 *
 * 关键点：
 *   - entry/A 的 TCB 与任务帧在 heap；B 的 TCB 在 wrapper 栈帧、帧在共享栈；
 *   - A 在 B 挂起期间运行（S7）：SP=stack_base=B 栈边界，FP=A heap 帧；B 栈帧保留；
 *   - S8 helper 帧在 B 帧下方（共享栈）；S9 返回；S11 B 退出回收栈帧；S12 A 退出回收 heap 帧/TCB。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "async/async.h"
#include "async_internal.h"

#define SNAP_COUNT 14
#define ALLOC_MAX 32
#define MAGIC_DONE 0x50494E48u /* PINGH */
#define MAGIC_HEAPFAIL 0x0BAD0003u

typedef struct {
    volatile uint32_t sp;
    volatile uint32_t fp;
    volatile uint32_t stack_base;
    volatile uint32_t heap_current;
    volatile uint32_t heap_peak;
    volatile uint32_t tcb;        /* running TCB */
    volatile uint32_t phase;      /* g_turn */
    volatile uint32_t tcb_entry;
    volatile uint32_t tcb_a;
    volatile uint32_t tcb_b;
    volatile uint32_t frame_entry; /* TCB->frame：Async 为 heap FP；Fast 为栈 FP */
    volatile uint32_t frame_a;
    volatile uint32_t frame_b;
} Snap;

typedef struct {
    volatile uint32_t seq;   /* 事件发生时的快照序号（当前已完成的最后一个 SNAP） */
    volatile uint32_t op;    /* 1=alloc, 0=free */
    volatile uint32_t addr;  /* payload 地址 */
    volatile uint32_t blk;   /* 含 8B 头的块总大小 */
    volatile uint32_t req;   /* malloc 请求大小（free 为 0） */
} AllocRec;

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t local_ok;
    volatile uint32_t mismatch;
    volatile uint32_t turn;
    volatile uint32_t b_done;
    volatile uint32_t a_done;
    volatile uint32_t a_rounds;
    volatile uint32_t b_rounds;
    volatile uint32_t heap_peak;
    volatile uint32_t heap_final;
    volatile uint32_t alloc_count;
    Snap snaps[SNAP_COUNT];
    AllocRec allocs[ALLOC_MAX];
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));

static void bench_done(void) __attribute__((noreturn, used, noinline));

/* ---------------- 最小 heap（带 current/peak 与分配日志） ---------------- */
typedef struct HeapBlock {
    size_t size;
    struct HeapBlock *next;
} HeapBlock;

static uint8_t g_heap[64u * 1024u] __attribute__((aligned(8)));
static HeapBlock *g_free_list;
static uint32_t g_heap_current;
static uint32_t g_heap_peak;
static volatile uint32_t g_snap_seq;

static void heap_init(void)
{
    g_free_list = (HeapBlock *)g_heap;
    g_free_list->size = sizeof(g_heap);
    g_free_list->next = NULL;
    g_heap_current = g_heap_peak = 0u;
    g_snap_seq = 0u;
    for (uint32_t i = 0; i < ALLOC_MAX; ++i) {
        g_result.allocs[i].seq = 0u;
        g_result.allocs[i].op = 0u;
        g_result.allocs[i].addr = 0u;
        g_result.allocs[i].blk = 0u;
        g_result.allocs[i].req = 0u;
    }
}

static void log_alloc(uint32_t op, void *ptr, size_t blk, size_t req)
{
    uint32_t i = g_result.alloc_count;
    if (i < ALLOC_MAX) {
        g_result.allocs[i].seq = g_snap_seq;
        g_result.allocs[i].op = op;
        g_result.allocs[i].addr = (uint32_t)(uintptr_t)ptr;
        g_result.allocs[i].blk = (uint32_t)blk;
        g_result.allocs[i].req = (uint32_t)req;
        g_result.alloc_count = i + 1u;
    } else {
        g_result.magic = MAGIC_HEAPFAIL;
    }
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
            void *payload = (void *)(b + 1);
            log_alloc(1u, payload, need, size);
            return payload;
        }
    }
    g_result.magic = MAGIC_HEAPFAIL;
    return NULL;
}

void free(void *ptr)
{
    if (!ptr) return;
    HeapBlock *b = (HeapBlock *)ptr - 1;
    log_alloc(0u, ptr, b->size, 0u);
    if (g_heap_current >= b->size) g_heap_current -= (uint32_t)b->size;
    b->next = g_free_list;
    g_free_list = b;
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
static AsyncTcbStorage g_boot_b;

void entry(void);
void task_a(void);
void task_b(void);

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

static void capture_tcb(Snap *s, AsyncTcb *t, AsyncTcb *run, uint32_t fp)
{
    uint32_t tf = (uint32_t)t->frame;
    if (tf == 0u && t == run) tf = fp; /* 运行中且 TCB->frame 尚未写入时退回当前 FP */
    if (t->fn == entry) {
        s->tcb_entry = (uint32_t)(uintptr_t)t;
        s->frame_entry = tf;
    } else if (t->fn == task_a) {
        s->tcb_a = (uint32_t)(uintptr_t)t;
        s->frame_a = tf;
    } else if (t->fn == task_b) {
        s->tcb_b = (uint32_t)(uintptr_t)t;
        s->frame_b = tf;
    }
}

static void __attribute__((noinline)) snapshot_record(uint32_t idx, uint32_t sp, uint32_t fp)
{
    if (idx >= SNAP_COUNT) return;
    g_snap_seq = idx;
    Snap *s = &g_result.snaps[idx];
    s->sp = sp;
    s->fp = fp;
    s->stack_base = (uint32_t)async_kernel.stack_base;
    s->heap_current = g_heap_current;
    s->heap_peak = g_heap_peak;
    AsyncTcb *run = async_kernel.running;
    s->tcb = (uint32_t)(uintptr_t)run;
    s->phase = g_turn;
    s->tcb_entry = 0u;
    s->tcb_a = 0u;
    s->tcb_b = 0u;
    s->frame_entry = 0u;
    s->frame_a = 0u;
    s->frame_b = 0u;
    if (!async_kernel.state.started) return; /* S0：调度器/任务链表尚未初始化 */
    /* 运行/就绪任务在 system 运行队列；挂起任务在 wait_head 等待链表，各取一次 TCB/FP。 */
    for (AsyncTcb *t = async_kernel.system.next; t != &async_kernel.system; t = t->next) {
        capture_tcb(s, t, run, fp);
    }
    for (AsyncWaitable *w = async_kernel.wait_head; w; w = w->wait_next) {
        AsyncTcb *t = w->task;
        if (t) capture_tcb(s, t, run, fp);
    }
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
        g_result.heap_peak = g_result.snaps[13].heap_peak;
        g_result.heap_final = g_result.snaps[13].heap_current;
        if (g_result.heap_peak == 0u) ++g_result.mismatch;
        if (g_result.heap_final != 0u) ++g_result.mismatch;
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

/* ---------------- 任务 B：AsyncFast + FastStatic（栈 TCB/帧） ---------------- */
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

/* ---------------- 任务 A：Async（heap TCB + heap 帧） ---------------- */
Async(void, task_a, (void))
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
    SNAP(7);               /* A 在 B 挂起期间运行：SP=stack_base=B 边界，FP=A heap 帧 */
    uint32_t hv = sync_helper(0xA7u); /* 同步调用：helper 帧在 B 栈帧下方 */
    SNAP(9);               /* helper 返回：SP 回 stack_base，FP 仍为 A heap 帧，B 栈帧保留 */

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

/* ---------------- entry：Async（heap TCB + heap 帧） ---------------- */
Async(void, entry, (void))
{
    volatile uint32_t guard = 0xE1710000u;
    if (Async_WaitInstall(&g_wait_entry, cond_entry, 0, g_subjects, 1) != ASYNC_OK) g_result.mismatch = 1;
    SNAP(2);
    if (Async_TaskCreate(task_a) != ASYNC_OK) g_result.mismatch = 1;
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
    g_result.alloc_count = 0u;
    g_result.heap_peak = 0u;
    g_result.heap_final = 0u;
    heap_init();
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
