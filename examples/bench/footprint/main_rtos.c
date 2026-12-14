/**
 * @file main_rtos.c
 * @brief 最小同逻辑负载：2 个 FreeRTOS worker + 控制任务，各 20 次 taskYIELD + 1ms 延时。
 *        与 main_async.c 对比纯内核/同负载占用。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "FreeRTOS.h"
#include "task.h"

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t done;
} Result;
volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x46505254u /* "FPRT" */

uint8_t ucHeap[configTOTAL_HEAP_SIZE] __attribute__((aligned(8)));

void *memset(void *d, int c, size_t n) { uint8_t *p = (uint8_t *)d; while (n--) *p++ = (uint8_t)c; return d; }
void *memcpy(void *d, const void *s, size_t n) { uint8_t *p = (uint8_t *)d; const uint8_t *q = (const uint8_t *)s; while (n--) *p++ = *q++; return d; }

extern void xPortSysTickHandler(void);
void SysTick_Handler(void) { xPortSysTickHandler(); }
void vApplicationTickHook(void) { }
void HardFault_Handler(void);
void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static void bench_done(void) __attribute__((noreturn, used, noinline));
static volatile uint32_t g_done;

static void worker(void *arg)
{
    (void)arg;
    for (uint32_t i = 0; i < 20u; ++i) {
        taskYIELD();
        vTaskDelay(1);
    }
    ++g_done;
}

static void control_task(void *arg)
{
    (void)arg;
    (void)xTaskCreate(worker, "w", configMINIMAL_STACK_SIZE, NULL, 1, NULL);
    (void)xTaskCreate(worker, "w", configMINIMAL_STACK_SIZE, NULL, 1, NULL);
    while (g_done < 2u) {
        vTaskDelay(2);
    }
    g_result.done = g_done;
    g_result.magic = MAGIC_DONE;
    bench_done();
}

int main(void)
{
    g_result.cfsr = 0;
    (void)xTaskCreate(control_task, "c", configMINIMAL_STACK_SIZE, NULL, 2, NULL);
    vTaskStartScheduler();
    g_result.magic = 0x0BAD0001u;
    for (;;) {
    }
}

static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
