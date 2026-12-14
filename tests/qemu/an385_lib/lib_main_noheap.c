/**
 * @file lib_main_noheap.c
 * @brief 完全无堆（ASYNC_ENABLE_HEAP=0）运行测试：入口 wrapper TCB + 静态 bootstrap。
 *
 * 覆盖：
 *  - Async_Start 在无堆下用静态入口 bootstrap 启动 AsyncFast 入口；
 *  - 入口 wrapper 把 bootstrap TCB 迁移到入口栈帧（不调用 malloc/free）；
 *  - Async_TaskCreateFastStatic 创建快速任务（静态 bootstrap -> 入口栈帧 TCB）；
 *  - Async_TaskCreateStatic 创建静态 TCB 快速任务；
 *  - Async_TaskCreate / Async_TaskCreateFast 在无堆下应返回错误（不分配）；
 *  - malloc/free 若被调用立即失败。
 *
 * 注意：AsyncFast 仍要求进入/退出 LIFO，因此这里逐个创建/等待 worker，
 * 不让多个同级 fast 任务同时嵌套挂起。
 */
#include <stddef.h>
#include <stdint.h>
#include "async/async.h"
#include "../an385/semihosting.h"

typedef struct {
    volatile uint32_t CTRL, LOAD, VAL, CALIB;
} SysTick_Type;
#define SYSTICK ((SysTick_Type *)0xE000E010u)

void *malloc(size_t size)
{
    (void)size;
    sh_puts("NOHEAP-FAIL malloc called\n");
    sh_exit(9);
}
void free(void *ptr)
{
    (void)ptr;
    sh_puts("NOHEAP-FAIL free called\n");
    sh_exit(9);
}
void *memset(void *d, int c, size_t n)
{
    uint8_t *p = (uint8_t *)d;
    while (n--) {
        *p++ = (uint8_t)c;
    }
    return d;
}

static void (*g_tick_irq)(void);
void SysTick_Handler(void)
{
    if (g_tick_irq) {
        g_tick_irq();
    }
}
static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    SYSTICK->LOAD = (uint32_t)reload;
    SYSTICK->VAL = 0;
    SYSTICK->CTRL = 7u;
}
void HardFault_Handler(void)
{
    sh_puts("NOHEAP-FAIL HardFault\n");
    sh_exit(8);
}

static AsyncTcbStorage g_boot[4];
volatile uint32_t g_naked_runs;
static volatile uint32_t g_done;
static volatile uint32_t g_yields;

/* 裸汇编任务入口：无 C 帧/无堆；wrapper 调用后返回即退出任务。 */
void naked_task(void) __attribute__((naked));
void naked_task(void)
{
    __asm__ volatile("ldr r0, =g_naked_runs\n\t"
                     "ldr r1, [r0]\n\t"
                     "adds r1, r1, #1\n\t"
                     "str r1, [r0]\n\t"
                     "bx lr\n\t");
}

AsyncFast(void, worker, (void))
{
    for (uint32_t i = 0; i < 5u; ++i) {
        ++g_yields;
        Async_Yield();
    }
    ++g_done;
}
AsyncEnd

AsyncFast(void, entry, (void))
{
    /* 无堆下堆创建接口必须返回错误且不调用 malloc。 */
    if (Async_TaskCreate(worker) == ASYNC_OK) {
        sh_puts("NOHEAP-FAIL Async_TaskCreate succeeded\n");
        sh_exit(7);
    }
    if (Async_TaskCreateFast(worker) == ASYNC_OK) {
        sh_puts("NOHEAP-FAIL Async_TaskCreateFast succeeded\n");
        sh_exit(7);
    }

    if (Async_TaskCreateFastStatic(&g_boot[0], worker) != ASYNC_OK) {
        sh_puts("NOHEAP-FAIL create fast static 0\n");
        sh_exit(6);
    }
    while (g_done < 1u) {
        Async_Yield();
    }
    if (Async_TaskCreateFastStatic(&g_boot[1], worker) != ASYNC_OK) {
        sh_puts("NOHEAP-FAIL create fast static 1\n");
        sh_exit(6);
    }
    while (g_done < 2u) {
        Async_Yield();
    }
    if (Async_TaskCreateStatic(&g_boot[2], worker) != ASYNC_OK) {
        sh_puts("NOHEAP-FAIL create static TCB\n");
        sh_exit(6);
    }
    while (g_done < 3u) {
        Async_Yield();
    }
    if (Async_TaskCreateFastStatic(&g_boot[3], naked_task) != ASYNC_OK) {
        sh_puts("NOHEAP-FAIL create naked entry\n");
        sh_exit(6);
    }
    while (g_naked_runs == 0u) {
        Async_Yield();
    }

    sh_puts("NOHEAP-PASS done=4 yields=");
    {
        char buf[12];
        uint32_t v = g_yields, n = 0;
        char out[16];
        if (v == 0u) {
            buf[n++] = '0';
        } else {
            while (v) {
                buf[n++] = (char)('0' + (v % 10u));
                v /= 10u;
            }
        }
        uint32_t k = 0;
        while (n) {
            out[k++] = buf[--n];
        }
        out[k] = '\0';
        sh_puts(out);
    }
    sh_puts("\n");
    sh_exit(0);
}
AsyncEnd

int main(void)
{
    sh_puts("NOHEAP-START\n");
    if (Async_SetTimebase(25000u, (volatile uint16_t *)&g_done, timer_config, NULL) != ASYNC_OK) {
        sh_puts("NOHEAP-FAIL timebase\n");
        sh_exit(3);
    }
    Async_Start(entry);
    sh_puts("NOHEAP-FAIL returned from Async_Start\n");
    sh_exit(3);
}
