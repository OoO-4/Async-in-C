/**
 * @file lib_main.c
 * @brief v2 库运行级测试（QEMU MPS2-AN385，arm-none-eabi-gcc）。
 *
 * 覆盖：
 *  1. 调度器启动、堆/静态 TCB 创建、任务自然退出
 *  2. async 堆帧协程内的 Async_Yield（挂起/恢复）
 *  3. 条件等待 + Notify（条件回调整型 index）
 *  4. 纯超时等待（条件恒假）
 *  5. 组合等待（条件 + 超时）
 *  6. asyncFast 栈帧协程
 *  7. 多次等待后的帧迁移任务
 *  8. Async_GetDebugInfo / 时间戳诊断
 *
 * 说明：挂起点通过 async_inline.h 强制内联，保存的是协程函数自身的 FP/PC；
 * 本测试使用 SysTick 1ms tick 驱动延迟等待。
 */
#include <stddef.h>
#include <stdint.h>

#include "async/async.h"
#include "../an385/semihosting.h"

/* ---------------- 最小运行时 ---------------- */

#define HEAP_SIZE (32u * 1024u)
static uint8_t g_heap[HEAP_SIZE] __attribute__((aligned(8)));
static size_t g_heap_used;
static size_t g_last_alloc;
static size_t g_failed_alloc;

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    g_last_alloc = size;
    if (size == 0u || g_heap_used + size > HEAP_SIZE) {
        g_failed_alloc = size;
        return NULL;
    }
    void *p = &g_heap[g_heap_used];
    g_heap_used += size;
    return p;
}
void free(void *ptr) { (void)ptr; }

void *memset(void *dst, int c, size_t n)
{
    uint8_t *d = (uint8_t *)dst;
    while (n--) {
        *d++ = (uint8_t)c;
    }
    return dst;
}

/* ---------------- 硬件 ---------------- */

typedef struct {
    volatile uint32_t CTRL, LOAD, VAL, CALIB;
} SysTick_Type;
#define SYSTICK ((SysTick_Type *)0xE000E010u)
#define SCB_CFSR (*(volatile uint32_t *)0xE000ED28u)
#define SCB_HFSR (*(volatile uint32_t *)0xE000ED2Cu)

static void (*g_tick_irq)(void);
static volatile uint32_t g_tick_count;

void SysTick_Handler(void)
{
    ++g_tick_count;
    if (g_tick_irq) {
        g_tick_irq();
    }
}

static char g_line[112];
static char *put_str(char *p, const char *s);
static char *put_u32(char *p, uint32_t v);
static void print_line(void);
void HardFault_Dump(uint32_t *frame) __attribute__((noreturn));
void HardFault_Dump(uint32_t *frame)
{
    char *p = g_line;
    p = put_str(p, "V2-SIM-FAULT CFSR=");
    p = put_u32(p, SCB_CFSR);
    p = put_str(p, " pc=");
    p = put_u32(p, frame[6]);
    p = put_str(p, " lr=");
    p = put_u32(p, frame[5]);
    p = put_str(p, " psr=");
    p = put_u32(p, frame[7]);
    print_line();
    p = g_line;
    p = put_str(p, "  r0=");
    p = put_u32(p, frame[0]);
    p = put_str(p, " r1=");
    p = put_u32(p, frame[1]);
    p = put_str(p, " r2=");
    p = put_u32(p, frame[2]);
    p = put_str(p, " r3=");
    p = put_u32(p, frame[3]);
    p = put_str(p, " r12=");
    p = put_u32(p, frame[4]);
    print_line();
    sh_exit(2);
}

__attribute__((naked, noreturn)) void HardFault_Handler(void)
{
    __asm__ volatile("mrs r0, msp\n\tb HardFault_Dump\n\t");
}

static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    SYSTICK->LOAD = (uint32_t)reload;
    SYSTICK->VAL = 0;
    SYSTICK->CTRL = 7u;
}

/* ---------------- 输出/断言 ---------------- */

static int g_failures;

static char *put_str(char *p, const char *s)
{
    while (*s) {
        *p++ = *s++;
    }
    *p = '\0';
    return p;
}

static char *put_u32(char *p, uint32_t v)
{
    char tmp[12];
    int n = 0;
    if (v == 0u) {
        *p++ = '0';
    } else {
        while (v) {
            tmp[n++] = (char)('0' + (v % 10u));
            v /= 10u;
        }
        while (n) {
            *p++ = tmp[--n];
        }
    }
    *p = '\0';
    return p;
}

static void print_line(void)
{
    char *p = g_line;
    while (*p) {
        ++p;
    }
    p[0] = '\n';
    p[1] = '\0';
    sh_puts(g_line);
}

static void check(int cond, const char *name, uint32_t detail)
{
    char *p = g_line;
    p = put_str(p, cond ? "V2-SIM-OK   " : "V2-SIM-FAIL ");
    p = put_str(p, name);
    p = put_str(p, " = ");
    p = put_u32(p, detail);
    print_line();
    if (!cond) {
        ++g_failures;
    }
}

static volatile uint32_t g_loop_dbg;

void Async_PanicHook(AsyncStatus reason)
{
    char *p = g_line;
    p = put_str(p, "V2-SIM-PANIC reason=");
    p = put_u32(p, (uint32_t)reason);
    p = put_str(p, " used=");
    p = put_u32(p, (uint32_t)g_heap_used);
    p = put_str(p, " req=");
    p = put_u32(p, (uint32_t)g_failed_alloc);
    p = put_str(p, " last=");
    p = put_u32(p, (uint32_t)g_last_alloc);
    print_line();
    sh_exit(4);
}
static void dbg_print(const char *tag, uint32_t a, uint32_t b, uint32_t c);
static volatile uint32_t g_dbg_n;
void Async_DebugHook(uint32_t event, uint32_t a, uint32_t b)
{
    if (g_dbg_n < 12u) {
        ++g_dbg_n;
        dbg_print("DBG", event, a, b);
    }
}
void Async_LoopHook(void)
{
    if (g_loop_dbg < 8u) {
        AsyncDebugInfo info;
        Async_GetDebugInfo(&info);
        char *p = g_line;
        p = put_str(p, "V2-DBG loop tick=");
        p = put_u32(p, info.tick_ms);
        p = put_str(p, " timers=");
        p = put_u32(p, info.timer_count);
        p = put_str(p, " run=");
        p = put_u32(p, info.run_count);
        p = put_str(p, " wake=");
        p = put_u32(p, info.ready_count);
        print_line();
        ++g_loop_dbg;
    }
}
/* ---------------- 测试任务 ---------------- */

static volatile uint32_t g_a_loops;
static volatile uint32_t g_b_loops;
static volatile uint32_t g_fast_runs;
static volatile uint32_t g_static_runs;
static volatile uint32_t g_mig_steps;
static volatile uint32_t g_notify_hits;
static volatile uint32_t g_notifier_started;

static inline uint32_t dbg_sp(void) { uint32_t v; __asm__ volatile("mov %0, sp" : "=r"(v)); return v; }
static inline uint32_t dbg_fp(void) { uint32_t v; __asm__ volatile("mov %0, r7" : "=r"(v)); return v; }
static void dbg_print(const char *tag, uint32_t a, uint32_t b, uint32_t c)
{
    char *p = g_line;
    p = put_str(p, tag);
    p = put_str(p, " sp="); p = put_u32(p, a);
    p = put_str(p, " fp="); p = put_u32(p, b);
    p = put_str(p, " n="); p = put_u32(p, c);
    print_line();
}
static AsyncSubject g_subject;
static AsyncWaitable g_wait_notify;
static AsyncWaitable g_wait_timeout;
static AsyncWaitable g_wait_migrate;
static int32_t g_last_index;

static bool cond_integer(size_t index, size_t user)
{
    (void)user;
    g_last_index = (int32_t)index;
    return index == 1u;
}

static bool cond_never(size_t index, size_t user)
{
    (void)user;
    g_last_index = (int32_t)index;
    return false;
}

async(void, task_a, (void))
{
    if (g_a_loops == 0u) dbg_print("A-START", dbg_sp(), dbg_fp(), 0);
    for (uint32_t i = 0; i < 30u; ++i) {
        ++g_a_loops;
        if (g_a_loops <= 4u) dbg_print("A-LOOP", dbg_sp(), dbg_fp(), i);
        Async_Yield();
        if (i == 0u && g_a_loops == 1u) dbg_print("A-RESUME", dbg_sp(), dbg_fp(), i);
    }
    sh_puts("A-DONE\n");
}
async_end

async(void, task_b, (void))
{
    for (uint32_t i = 0; i < 30u; ++i) {
        ++g_b_loops;
        Async_Yield();
    }
    sh_puts("B-DONE\n");
}
async_end

asyncFast(void, task_fast, (void))
{
    ++g_fast_runs;
}
async_end

async(void, task_notifier, (void))
{
    g_notifier_started = 1u;
    for (uint32_t i = 0; i < 5u; ++i) {
        Async_Yield();
    }
    ++g_notify_hits;
    Async_Notify(&g_subject);
    for (;;) {
        Async_Yield();
    }
}
async_end

async(void, task_migrate, (void))
{
    for (uint32_t i = 0; i < 3u; ++i) {
        Async_WaitFor(&g_wait_migrate, Async_Ms(1));
        ++g_mig_steps;
    }
}
async_end

static void task_static(void)
{
    ++g_static_runs;
}

static AsyncSubject *const g_subject_list[1] = {&g_subject};
static AsyncTcbStorage g_static_storage;

async(void, runner, (void))
{
    AsyncTime t0;
    AsyncTime dt;
    AsyncStatus st;

    /* 1) 两个堆帧协程并发 Yield */
    check(Async_TaskCreate(task_a) == ASYNC_OK, "create task_a", 1);
    check(Async_TaskCreate(task_b) == ASYNC_OK, "create task_b", 1);
    st = Async_WaitInstall(&g_wait_timeout, cond_never, 0, NULL, 0);
    check(st == ASYNC_OK, "install timeout wait", (uint32_t)st);
    t0 = Async_Now();
    Async_WaitFor(&g_wait_timeout, Async_Ms(3));
    dt = Async_Now() - t0;
    check(dt >= Async_Ms(3), "waitfor elapsed(ms)", (uint32_t)(dt >> 16));
    check(g_a_loops > 0 && g_b_loops > 0, "yield concurrency", g_a_loops + g_b_loops);

    /* 2) Subject/Notify + 整型 index 条件语义 */
    AsyncSubject_Init(&g_subject, 0);
    st = Async_WaitInstall(&g_wait_notify, cond_integer, 0x1234u, g_subject_list, 1);
    check(st == ASYNC_OK, "install notify wait", (uint32_t)st);
    check(Async_TaskCreate(task_notifier) == ASYNC_OK, "create notifier", 1);
    g_last_index = -1;
    Async_WaitAt(&g_wait_notify, Async_Now() + Async_Ms(50));
    check(g_notify_hits == 1, "notify executed", g_notify_hits);
    check(g_last_index == 1, "condition index==1", (uint32_t)g_last_index);

    /* 3) 纯超时路径 */
    Async_WaitUninstall(&g_wait_timeout);
    st = Async_WaitInstall(&g_wait_timeout, cond_never, 0, NULL, 0);
    check(st == ASYNC_OK, "reinstall timeout wait", (uint32_t)st);
    g_last_index = -1;
    t0 = Async_Now();
    Async_WaitFor(&g_wait_timeout, Async_Ms(2));
    dt = Async_Now() - t0;
    check(dt >= Async_Ms(2), "timeout elapsed(ms)", (uint32_t)(dt >> 16));
    check(g_last_index == 0, "timeout only pre-check", (uint32_t)g_last_index);

    /* 4) A/B 任务应已结束 */
    Async_WaitFor(&g_wait_timeout, Async_Ms(5));
    check(g_a_loops == 30 && g_b_loops == 30, "tasks finished", g_a_loops + g_b_loops);

    /* 5) 栈帧协程 */
    check(Async_TaskCreate(task_fast) == ASYNC_OK, "create fast task", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_fast_runs == 1, "asyncFast ran", g_fast_runs);

    /* 6) 静态 TCB 任务 */
    check(Async_TaskCreateStatic(&g_static_storage, task_static) == ASYNC_OK, "create static", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_static_runs == 1, "static TCB ran", g_static_runs);

    /* 7) 多次超时等待（帧迁移） */
    check(Async_TaskCreate(task_migrate) == ASYNC_OK, "create migrate task", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(10));
    check(g_mig_steps == 3, "migration task steps", g_mig_steps);

    AsyncDebugInfo info;
    Async_GetDebugInfo(&info);
    check(info.started && info.running, "debug info", info.run_count);

    char *p = g_line;
    p = put_str(p, g_failures ? "V2-SIM-FAILURES " : "V2-SIM-PASS failures=");
    p = put_u32(p, (uint32_t)g_failures);
    p = put_str(p, " loops=");
    p = put_u32(p, g_a_loops + g_b_loops);
    print_line();
    sh_exit(g_failures ? 1 : 0);
}
async_end

static void entry(void)
{
    (void)Async_TaskCreate(runner);
}

int main(void)
{
    sh_puts("V2-SIM-START\n");
    if (Async_SetTimebase(25000u, (volatile uint16_t *)&g_tick_count, timer_config, NULL) != ASYNC_OK) {
        sh_puts("V2-SIM-FAIL timebase\n");
        sh_exit(3);
    }
    Async_Start(entry);
    sh_puts("V2-SIM-FAIL returned from Async_Start\n");
    sh_exit(3);
}
