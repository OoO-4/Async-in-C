/**
 * @file lib_main.c
 * @brief v2 调度器基础运行测试（QEMU MPS2-AN385，arm-none-eabi-gcc）。
 *
 * 覆盖（不依赖协程挂起/帧迁移，验证调度器基本机制）：
 *  1. Async_Start + 堆 TCB 任务创建
 *  2. 就绪队列 / 运行队列：多个任务依次被调度执行
 *  3. 任务自然返回 -> AsyncScheduler_TaskExit -> 从运行队列摘除
 *  4. 静态 TCB（Async_TaskCreateStatic）
 *  5. Async_GetDebugInfo 调试快照
 *
 * 说明：协程挂起/等待路径依赖"每任务独立栈"（见 README 已知限制），
 * 本测试只验证调度器启动/派发/退出等基本运行行为。
 */
#include <stddef.h>
#include <stdint.h>

#include "async/async.h"
#include "../an385/semihosting.h"

/* ---------------- 最小运行时 ---------------- */

#define HEAP_SIZE (8u * 1024u)
static uint8_t g_heap[HEAP_SIZE] __attribute__((aligned(8)));
static size_t g_heap_used;

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    if (size == 0u || g_heap_used + size > HEAP_SIZE) {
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

/* ---------------- 输出 ---------------- */

static char g_line[96];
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

/* ---------------- 硬件 ---------------- */

#define SCB_CFSR (*(volatile uint32_t *)0xE000ED28u)
#define SCB_HFSR (*(volatile uint32_t *)0xE000ED2Cu)

/* SysTick 1ms：调度器空闲时 WFI 由 tick 唤醒，系统任务才能回到循环 */
typedef struct {
    volatile uint32_t CTRL, LOAD, VAL, CALIB;
} SysTick_Type;
#define SYSTICK ((SysTick_Type *)0xE000E010u)

static void (*g_tick_irq)(void);

void SysTick_Handler(void)
{
    if (g_tick_irq) {
        g_tick_irq();
    }
}


void HardFault_Handler(void)
{
    char *p = g_line;
    sh_puts("V2-SIM-FAULT\n");
    p = put_str(p, "  CFSR=");
    p = put_u32(p, SCB_CFSR);
    p = put_str(p, " HFSR=");
    p = put_u32(p, SCB_HFSR);
    print_line();
    sh_exit(2);
}

/* SysTick 1ms：调度器空闲时 WFI 由 tick 唤醒，系统任务才能回到循环 */
static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    SYSTICK->LOAD = (uint32_t)reload;
    SYSTICK->VAL = 0;
    SYSTICK->CTRL = 7u;
}

/* ---------------- 测试任务 ---------------- */

static volatile uint32_t g_task_a_done;
static volatile uint32_t g_task_b_done;
static volatile uint32_t g_static_done;
static volatile uint32_t g_loop_passes;
static uint16_t g_dummy_counter;

static void task_a(void)
{
    ++g_task_a_done;
    sh_puts("V2-SIM-OK   task_a ran\n");
}

static void task_b(void)
{
    ++g_task_b_done;
    sh_puts("V2-SIM-OK   task_b ran\n");
}

static void task_static(void)
{
    ++g_static_done;
    sh_puts("V2-SIM-OK   task_static ran\n");
}

static AsyncTcbStorage g_static_storage;

static void entry(void)
{
    check(Async_TaskCreate(task_a) == ASYNC_OK, "create task_a", 1);
    check(Async_TaskCreate(task_b) == ASYNC_OK, "create task_b", 1);
    check(Async_TaskCreateStatic(&g_static_storage, task_static) == ASYNC_OK, "create static", 1);
}

/* 调度循环钩子：所有任务结束后打印结果并退出 */
void Async_LoopHook(void)
{
    ++g_loop_passes;
    AsyncDebugInfo info;
    Async_GetDebugInfo(&info);

    if (g_task_a_done && g_task_b_done && g_static_done) {
        check(info.started, "scheduler started", info.started);
        check(info.running != NULL, "running set", 1);
        check(info.run_count == 0, "all tasks exited", info.run_count);
        check(info.ready_count == 0, "ready empty", info.ready_count);
        check(info.timer_count == 0, "no timers", info.timer_count);

        char *p = g_line;
        p = put_str(p, g_failures ? "V2-SIM-FAILURES " : "V2-SIM-PASS failures=");
        p = put_u32(p, (uint32_t)g_failures);
        p = put_str(p, " loops=");
        p = put_u32(p, g_loop_passes);
        print_line();
        sh_exit(g_failures ? 1 : 0);
    }

    if (g_loop_passes > 100000u) {
        check(0, "tasks did not run", g_loop_passes);
        sh_exit(1);
    }
}

int main(void)
{
    sh_puts("V2-SIM-START\n");
    if (Async_SetTimebase(25000u, &g_dummy_counter, timer_config, NULL) != ASYNC_OK) {
        sh_puts("V2-SIM-FAIL timebase\n");
        sh_exit(3);
    }
    Async_Start(entry);
    sh_puts("V2-SIM-FAIL returned from Async_Start\n");
    sh_exit(3);
}
