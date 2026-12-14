/**
 * @file main.c
 * @brief FreeRTOS 同逻辑 RAM 占用测试（任务数量/深度/体型）。
 *
 * 结果块 @0x24040000；每个任务使用私有栈，由 heap_4 分配。
 */
#include <stddef.h>
#include <stdint.h>
#include "stm32h750xx.h"
#include "FreeRTOS.h"
#include "task.h"

#ifndef TASK_COUNT
#define TASK_COUNT 4
#endif
#ifndef TASK_DEPTH
#define TASK_DEPTH 1
#endif
#ifndef TASK_SIZE
#define TASK_SIZE 64
#endif

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t tcb_est;
    volatile uint32_t task_count;
    volatile uint32_t task_depth;
    volatile uint32_t task_size;
    volatile uint32_t started;
    volatile uint32_t heap_total;
    volatile uint32_t heap_free;
    volatile uint32_t heap_min_free;
    volatile uint32_t stack_alloc_words;
    volatile uint32_t stack_high_words;
    volatile uint32_t ldr_at_start;
    volatile uint32_t msp_used;
    volatile uint32_t msp_paint;
    volatile uint32_t msp_top;
    volatile uint32_t msp_low;
} Result;

volatile Result g_result __attribute__((section(".result"), used, aligned(4)));
#define MAGIC_DONE 0x52544F53u /* "RTOS" */

void *memset(void *d, int c, size_t n) { uint8_t *p=(uint8_t*)d; while(n--) *p++=(uint8_t)c; return d; }
void *memcpy(void *d, const void *s, size_t n) { uint8_t *p=(uint8_t*)d; const uint8_t *q=(const uint8_t*)s; while(n--) *p++=*q++; return d; }

uint8_t ucHeap[configTOTAL_HEAP_SIZE] __attribute__((aligned(8)));

static volatile uint32_t g_started;
static TaskHandle_t g_handles[TASK_COUNT];
static volatile uint8_t g_sink;

#define MSP_PAINT_BYTES (16u * 1024u)
#define MSP_PATTERN 0xA5A5A5A5u
extern uint32_t _estack;
static uint32_t g_msp_low;
static uint32_t g_msp_top;

/* 在任务上下文绘制 MSP（主栈）区域；此时 ISR/系统栈从 _estack 向下使用。 */
static void paint_msp(void)
{
    uint32_t top = (uint32_t)&_estack;
    uint32_t low = top - MSP_PAINT_BYTES;
    __asm__ volatile("cpsid i" ::: "memory");
    for (uint32_t a = low; a < top; a += 4u) {
        *(volatile uint32_t *)a = MSP_PATTERN;
    }
    __asm__ volatile("cpsie i" ::: "memory");
    g_msp_low = low;
    g_msp_top = top;
}

static uint32_t msp_used(void)
{
    for (uint32_t a = g_msp_low; a < g_msp_top; a += 4u) {
        if (*(volatile uint32_t *)a != MSP_PATTERN) {
            return g_msp_top - a;
        }
    }
    return 0u;
}

extern void xPortSysTickHandler(void);
void SysTick_Handler(void) { xPortSysTickHandler(); }
void vApplicationTickHook(void) { }
void vApplicationStackOverflowHook(TaskHandle_t t, char *n) { (void)t; (void)n; for (;;) { } }
void vApplicationMallocFailedHook(void) { for (;;) { } }

static void bench_done(void) __attribute__((noreturn, used, noinline));

void HardFault_Handler(void);
void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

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

static void worker(void *arg)
{
    uint32_t id = (uint32_t)(uintptr_t)arg;
    volatile uint8_t body[TASK_SIZE];
    for (uint32_t i = 0; i < TASK_SIZE; ++i) {
        body[i] = (uint8_t)(id + i);
    }
    (void)depth_probe(TASK_DEPTH);
    g_sink = body[id % TASK_SIZE];
    ++g_started;
    vTaskDelay(portMAX_DELAY);
    for (;;) {
    }
}

static void control_task(void *arg)
{
    (void)arg;
    paint_msp();
    const uint32_t stack_words = (TASK_SIZE + TASK_DEPTH * 128u + 512u) / 4u;
    for (uint32_t i = 0; i < TASK_COUNT; ++i) {
        (void)xTaskCreate(worker, "w", stack_words, (void *)(uintptr_t)i, 1, &g_handles[i]);
    }
    while (g_started < TASK_COUNT) {
        vTaskDelay(1);
    }
    vTaskDelay(5);

    g_result.tcb_est = 0u; /* TCB 大小不公开；由 heap 差值体现 */
    g_result.task_count = TASK_COUNT;
    g_result.task_depth = TASK_DEPTH;
    g_result.task_size = TASK_SIZE;
    g_result.started = g_started;
    g_result.heap_total = configTOTAL_HEAP_SIZE;
    g_result.heap_free = xPortGetFreeHeapSize();
    g_result.heap_min_free = xPortGetMinimumEverFreeHeapSize();
    g_result.stack_alloc_words = stack_words;
    uint32_t high = 0xFFFFFFFFu;
    for (uint32_t i = 0; i < TASK_COUNT; ++i) {
        UBaseType_t h = uxTaskGetStackHighWaterMark(g_handles[i]);
        if (h < high) {
            high = h;
        }
    }
    g_result.stack_high_words = high;
    g_result.msp_used = msp_used();
    g_result.msp_paint = MSP_PAINT_BYTES;
    g_result.msp_top = g_msp_top;
    g_result.msp_low = g_msp_low;
    g_result.magic = MAGIC_DONE;
    bench_done();
}

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
    (void)xTaskCreate(control_task, "boot", configMINIMAL_STACK_SIZE, NULL, 2, NULL);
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
