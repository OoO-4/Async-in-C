/**
 * @file lib_main.c
 * @brief v2.3 库运行级测试（QEMU MPS2-AN385，arm-none-eabi-gcc；async 帧迁移需 GCC）。
 *
 * 覆盖：
 *  1. 调度器启动、堆/静态 TCB 创建、任务自然退出
 *  2. async 堆帧协程内的 Async_Yield（挂起/恢复）
 *  3. 条件等待 + Notify（条件回调整型 index）
 *  4. 纯超时等待（条件恒假）
 *  5. 组合等待（条件 + 超时）
 *  6. asyncFast 栈帧协程
 *  7. asyncFast 嵌套：inner 存活时 outer 可运行/挂起，但不得提前退出
 *  8. 多次等待后的自动堆帧迁移任务
 *  9. Async_GetDebugInfo / 时间戳诊断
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

void Async_PanicHook(AsyncStatus reason)
{
    char *p = g_line;
    p = put_str(p, "V2-SIM-PANIC reason=");
    p = put_u32(p, (uint32_t)reason);
    print_line();
    sh_exit(4);
}

/* ---------------- 测试任务 ---------------- */

static volatile uint32_t g_a_loops;
static volatile uint32_t g_b_loops;
static volatile uint32_t g_fast_runs;
static volatile uint32_t g_static_runs;
static volatile uint32_t g_fast_static_runs;
static volatile uint32_t g_fast_heap_runs;
static volatile uint32_t g_fast_direct_inner_done;
static volatile uint32_t g_fast_direct_outer_done;
static volatile uint32_t g_fast_direct_guard;
static volatile uint32_t g_mig_steps;
static volatile uint32_t g_notify_hits;
static volatile uint32_t g_notifier_started;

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

Async(void, task_a, (void))
{
    for (uint32_t i = 0; i < 30u; ++i) {
        ++g_a_loops;
        Async_Yield();
    }
}
AsyncEnd

Async(void, task_b, (void))
{
    for (uint32_t i = 0; i < 30u; ++i) {
        ++g_b_loops;
        Async_Yield();
    }
}
AsyncEnd

AsyncFast(void, task_fast, (void))
{
    ++g_fast_runs;
}
AsyncEnd

AsyncFast(void, task_fast_static, (void))
{
    ++g_fast_static_runs;
}
AsyncEnd

AsyncFast(void, task_fast_heap, (void))
{
    ++g_fast_heap_runs;
}
AsyncEnd

/* 同一任务内的嵌套 AsyncFast 直接调用：内层 yield/退出后必须回到外层，不能结束任务。 */
AsyncFast(void, fast_direct_inner, (void))
{
    for (uint32_t i = 0; i < 2u; ++i) {
        Async_Yield();
    }
    g_fast_direct_inner_done = 1u;
}
AsyncEnd

AsyncFast(void, fast_direct_outer, (void))
{
    volatile uint32_t guard = 0xD1EC7000u;
    fast_direct_inner();
    if (guard == 0xD1EC7000u) {
        ++g_fast_direct_guard;
    }
    g_fast_direct_outer_done = 1u;
}
AsyncEnd

Async(void, task_notifier, (void))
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
AsyncEnd

Async(void, task_migrate, (void))
{
    for (uint32_t i = 0; i < 3u; ++i) {
        Async_WaitFor(&g_wait_migrate, Async_Ms(1));
        ++g_mig_steps;
    }
}
AsyncEnd

static void task_static(void)
{
    ++g_static_runs;
}

/* asyncFast 嵌套：inner 存活期间 outer 可以运行/挂起（FP/SP 分离保护栈帧），
 * 但 outer 不得提前返回；inner 退出后 outer 才能退出。 */
static volatile uint32_t g_fast_outer_started;
static volatile uint32_t g_fast_outer_done;
static volatile uint32_t g_fast_outer_after;
static volatile uint32_t g_fast_outer_early;
static volatile uint32_t g_fast_outer_local_ok;
static volatile uint32_t g_fast_inner_started;
static volatile uint32_t g_fast_inner_done;
static volatile uint32_t g_fast_inner_yields;

AsyncFast(void, task_fast_inner, (void))
{
    g_fast_inner_started = 1;
    for (uint32_t i = 0; i < 3u; ++i) {
        ++g_fast_inner_yields;
        Async_Yield();
    }
    g_fast_inner_done = 1;
}
AsyncEnd

AsyncFast(void, task_fast_outer, (void))
{
    g_fast_outer_started = 1;
    volatile uint32_t guard = 0xC0DEC0DEu;
    (void)Async_TaskCreateFast(task_fast_inner);
    /* 内层挂起期间外层可以运行，但必须等内层退出后才能返回。 */
    while (!g_fast_inner_done) {
        ++g_fast_outer_early;
        Async_Yield();
    }
    if (guard == 0xC0DEC0DEu) {
        ++g_fast_outer_local_ok;
    }
    g_fast_outer_after = g_fast_inner_done;
    g_fast_outer_done = 1;
}
AsyncEnd

static AsyncWaitable g_oo_wait_a;
static AsyncWaitable g_oo_wait_b;
static volatile uint32_t g_oo_a_done;
static volatile uint32_t g_oo_b_done;
static volatile uint32_t g_oo_local_ok;

/* 乱序退出：A 先创建/先挂起，B 后创建但超时更短，B 先恢复并退出，
 * 随后 A 恢复；两者局部变量必须保持。 */
Async(void, oo_a, (void))
{
    volatile uint32_t guard = 0xA5A5A5A5u;
    Async_WaitFor(&g_oo_wait_a, Async_Ms(4));
    if (guard == 0xA5A5A5A5u) {
        ++g_oo_local_ok;
    }
    g_oo_a_done = 1;
}
AsyncEnd

Async(void, oo_b, (void))
{
    volatile uint32_t guard = 0x5A5A5A5Au;
    Async_WaitFor(&g_oo_wait_b, Async_Ms(1));
    if (guard == 0x5A5A5A5Au) {
        ++g_oo_local_ok;
    }
    g_oo_b_done = 1;
}
AsyncEnd

static AsyncSubject *const g_subject_list[1] = {&g_subject};
static AsyncTcbStorage g_static_storage;
static AsyncTcbStorage g_fast_static_storage;


Async(void, runner, (void))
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
    check(Async_TaskCreateFast(task_fast) == ASYNC_OK, "create fast task", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_fast_runs == 1, "asyncFast ran", g_fast_runs);

    /* 6) 静态 TCB 任务 */
    check(Async_TaskCreateStatic(&g_static_storage, task_static) == ASYNC_OK, "create static", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_static_runs == 1, "static TCB ran", g_static_runs);

    /* 6.5) 静态 TCB + AsyncFast：首次进入迁移到栈 TCB，旧静态 TCB 不 free */
    check(Async_TaskCreateStatic(&g_fast_static_storage, task_fast_static) == ASYNC_OK,
          "create fast static", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_fast_static_runs == 1, "fast static TCB ran", g_fast_static_runs);

    /* 6.6) 普通 Async_TaskCreate 创建 AsyncFast：兼容堆 TCB 路径 */
    check(Async_TaskCreate(task_fast_heap) == ASYNC_OK, "create fast heap", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    check(g_fast_heap_runs == 1, "fast heap TCB ran", g_fast_heap_runs);

    /* 6.7) 同一任务内直接嵌套 AsyncFast：内层退出不得结束任务 */
    check(Async_TaskCreateFast(fast_direct_outer) == ASYNC_OK, "create fast direct", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(10));
    check(g_fast_direct_inner_done == 1 && g_fast_direct_outer_done == 1,
          "nested fast direct exit", g_fast_direct_inner_done + g_fast_direct_outer_done);
    check(g_fast_direct_guard == 1, "nested fast direct guard", g_fast_direct_guard);

    /* 7) asyncFast 嵌套：inner 存活时 outer 可运行但不能退出 */
    check(Async_TaskCreateFast(task_fast_outer) == ASYNC_OK, "create fast outer", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(10));
    check(g_fast_outer_started == 1, "fast outer started", g_fast_outer_started);
    check(g_fast_inner_started == 1 && g_fast_inner_yields == 3 && g_fast_inner_done == 1,
          "fast inner completed", g_fast_inner_yields);
    check(g_fast_outer_done == 1 && g_fast_outer_after == 1,
          "fast exit order after inner", g_fast_outer_after);
    check(g_fast_outer_early > 0, "fast outer ran while inner suspended", g_fast_outer_early);
    check(g_fast_outer_local_ok == 1, "fast outer locals preserved", g_fast_outer_local_ok);

    /* 7.5) Async 乱序退出 */
    st = Async_WaitInstall(&g_oo_wait_a, cond_never, 0, NULL, 0);
    check(st == ASYNC_OK, "install oo a", (uint32_t)st);
    st = Async_WaitInstall(&g_oo_wait_b, cond_never, 0, NULL, 0);
    check(st == ASYNC_OK, "install oo b", (uint32_t)st);
    check(Async_TaskCreate(oo_a) == ASYNC_OK, "create oo a", 1);
    check(Async_TaskCreate(oo_b) == ASYNC_OK, "create oo b", 1);
    Async_WaitFor(&g_wait_timeout, Async_Ms(10));
    check(g_oo_b_done == 1 && g_oo_a_done == 1, "out-of-order exits", g_oo_a_done + g_oo_b_done);
    check(g_oo_local_ok == 2, "out-of-order locals", g_oo_local_ok);

    /* 8) 多次超时等待（帧迁移） */
    st = Async_WaitInstall(&g_wait_migrate, cond_never, 0, NULL, 0);
    check(st == ASYNC_OK, "install migrate wait", (uint32_t)st);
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
AsyncEnd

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
