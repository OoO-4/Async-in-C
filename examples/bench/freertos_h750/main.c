/**
 * @file main.c
 * @brief STM32H750 FreeRTOS 同逻辑 DWT 基准（RAM 加载，不写 Flash）。
 *
 * 任务切换 / 条件等待（二值信号量）/ 延时等待（vTaskDelay）/ 组合等待（信号量+超时），
 * Cache 关/开各跑一遍；结果块写入 0x24040000，GDB 在 bench_done 断点读取。
 */
#include <stddef.h>
#include <stdint.h>

#include "stm32h750xx.h"
#include "FreeRTOS.h"
#include "task.h"
#include "semphr.h"

/* ---------------- 结果块 ---------------- */

typedef struct {
    volatile uint32_t magic;
    volatile uint32_t cfsr;
    volatile uint32_t cpu_khz;
    volatile uint32_t isr_min;
    volatile uint32_t isr_max;
    volatile uint32_t yield_cycles[2];
    volatile uint32_t notify_cycles[2];
    volatile uint32_t timeout_cycles[2];
    volatile uint32_t combined_cycles[2];
    volatile uint32_t cache_ctrl[2];
    volatile uint32_t ticks;
    volatile uint32_t ldr_at_start;
    volatile uint32_t yield_n[9][2]; /* [n-2][cache off/on]，n=2..10 */
} BenchResult;

volatile BenchResult g_result __attribute__((section(".result"), used, aligned(4)));

#define MAGIC_DONE 0x44575442u

/* ---------------- FreeRTOS heap ---------------- */

uint8_t ucHeap[configTOTAL_HEAP_SIZE] __attribute__((aligned(8)));

/* ---------------- DWT / tick ---------------- */

/* freestanding libc bits used by FreeRTOS */
void *memset(void *dst, int c, size_t n) { uint8_t *d = (uint8_t *)dst; while (n--) *d++ = (uint8_t)c; return dst; }
void *memcpy(void *dst, const void *src, size_t n) { uint8_t *d = (uint8_t *)dst; const uint8_t *s = (const uint8_t *)src; while (n--) *d++ = *s++; return dst; }

#if defined(ASYNC_BENCH_480MHZ)
static void clock_config_480(void)
{
    FLASH->ACR = (FLASH->ACR & ~FLASH_ACR_LATENCY) | FLASH_ACR_LATENCY_4WS;
    RCC->APB4ENR |= RCC_APB4ENR_SYSCFGEN;
    (void)RCC->APB4ENR;
    PWR->CR3 |= PWR_CR3_LDOEN;
    PWR->D3CR = (PWR->D3CR & ~PWR_D3CR_VOS) | PWR_D3CR_VOS;
    while (!(PWR->D3CR & PWR_D3CR_VOSRDY)) { }
    RCC->PLLCKSELR = (RCC->PLLCKSELR & ~(RCC_PLLCKSELR_DIVM1_Msk | RCC_PLLCKSELR_PLLSRC_Msk)) |
                     (8u << RCC_PLLCKSELR_DIVM1_Pos) | RCC_PLLCKSELR_PLLSRC_HSI;
    RCC->PLLCFGR = (RCC->PLLCFGR & ~(RCC_PLLCFGR_PLL1FRACEN | RCC_PLLCFGR_PLL1VCOSEL |
                                     RCC_PLLCFGR_PLL1RGE)) | RCC_PLLCFGR_PLL1RGE_3;
    RCC->PLL1DIVR = (120u - 1u) | ((2u - 1u) << RCC_PLL1DIVR_P1_Pos) |
                    ((2u - 1u) << RCC_PLL1DIVR_Q1_Pos) | ((2u - 1u) << RCC_PLL1DIVR_R1_Pos);
    RCC->PLL1FRACR = 0;
    RCC->CR |= RCC_CR_PLL1ON;
    while (!(RCC->CR & RCC_CR_PLL1RDY)) { }
    RCC->D1CFGR = (0u << RCC_D1CFGR_D1CPRE_Pos) | (0x8u << RCC_D1CFGR_HPRE_Pos) |
                  (0x4u << RCC_D1CFGR_D1PPRE_Pos);
    RCC->D2CFGR = (0x4u << RCC_D2CFGR_D2PPRE1_Pos) | (0x4u << RCC_D2CFGR_D2PPRE2_Pos);
    RCC->D3CFGR = (0x4u << RCC_D3CFGR_D3PPRE_Pos);
    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_PLL1;
    while ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL1) { }
}
#endif

#define DWT_LAR (*(volatile uint32_t *)0xE0001FB0u)
static inline uint32_t dwt_now(void) { return DWT->CYCCNT; }

static volatile uint32_t g_tick_ts[4];
static volatile uint32_t g_tick_n;
static volatile uint32_t g_isr_min = 0xFFFFFFFFu;
static volatile uint32_t g_isr_max;
static volatile uint32_t g_tick_entry;

extern void xPortSysTickHandler(void);

/* 包一层以测量 ISR 全周期；port 内部会调用 vApplicationTickHook */
void SysTick_Handler(void)
{
    g_tick_entry = dwt_now();
    xPortSysTickHandler();
}

void HardFault_Handler(void);
void bench_done(void) __attribute__((noreturn, used, noinline));

void vApplicationTickHook(void)
{
    uint32_t entry = g_tick_entry;
    if (g_tick_n < 4u) {
        g_tick_ts[g_tick_n] = entry;
    }
    ++g_tick_n;
    uint32_t cost = dwt_now() - entry;
    if (cost < g_isr_min) g_isr_min = cost;
    if (cost > g_isr_max) g_isr_max = cost;
}

void vApplicationStackOverflowHook(TaskHandle_t xTask, char *pcTaskName)
{
    (void)xTask;
    (void)pcTaskName;
    for (;;) {
    }
}

void vApplicationMallocFailedHook(void)
{
    for (;;) {
    }
}

void HardFault_Handler(void)
{
    g_result.magic = 0x000FA017u;
    g_result.cfsr = SCB->CFSR;
    for (;;) {
    }
}

static int dwt_init(void)
{
    CoreDebug->DEMCR |= CoreDebug_DEMCR_TRCENA_Msk;
    DWT_LAR = 0xC5ACCE55u;
    DWT->CYCCNT = 0;
    DWT->CTRL |= DWT_CTRL_CYCCNTENA_Msk;
    return (DWT->CTRL & DWT_CTRL_CYCCNTENA_Msk) != 0u;
}

/* ---------------- 测试任务 ---------------- */

#define YIELD_N 2000u

static volatile uint32_t g_peer_stop;
static volatile uint32_t g_yield_stop;
static SemaphoreHandle_t g_sem;

static void peer_task(void *arg)
{
    (void)arg;
    while (!g_peer_stop) {
        taskYIELD();
    }
    vTaskDelete(NULL);
}

static void yield_worker_task(void *arg)
{
    (void)arg;
    while (!g_yield_stop) {
        taskYIELD();
    }
    vTaskDelete(NULL);
}

static void notifier_task(void *arg)
{
    (void)arg;
    (void)xSemaphoreGive(g_sem);
    vTaskDelete(NULL);
}

static void notifier_delayed_task(void *arg)
{
    (void)arg;
    vTaskDelay(pdMS_TO_TICKS(1));
    (void)xSemaphoreGive(g_sem);
    vTaskDelete(NULL);
}

static void measure_yield_n(volatile uint32_t *out, uint32_t n)
{
    g_yield_stop = 0u;
    for (uint32_t i = 1u; i < n; ++i) {
        (void)xTaskCreate(yield_worker_task, "yw", configMINIMAL_STACK_SIZE / 2u, NULL, 2, NULL);
    }
    const uint32_t rounds = 200u;
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < rounds; ++i) {
        taskYIELD();
    }
    uint32_t total = dwt_now() - c0;
    g_yield_stop = 1u;
    vTaskDelay(pdMS_TO_TICKS(1));
    *out = total / (rounds * n);
}

static void measure_pass(uint32_t pass)
{
    /* 任务切换：bench 与 peer ping-pong，总周期 / (2*N) */
    g_peer_stop = 0;
    g_result.yield_cycles[pass] = 0;
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < YIELD_N; ++i) {
        taskYIELD();
    }
    uint32_t total = dwt_now() - c0;
    g_peer_stop = 1;
    vTaskDelay(pdMS_TO_TICKS(1));
    g_result.yield_cycles[pass] = total / (2u * YIELD_N);

    for (uint32_t n = 2u; n <= 10u; ++n) {
        measure_yield_n(&g_result.yield_n[n - 2u][pass], n);
    }

    /* 条件等待：二值信号量 */
    (void)xTaskCreate(notifier_task, "notify", configMINIMAL_STACK_SIZE, NULL, 1, NULL);
    c0 = dwt_now();
    (void)xSemaphoreTake(g_sem, portMAX_DELAY);
    g_result.notify_cycles[pass] = dwt_now() - c0;
    vTaskDelay(pdMS_TO_TICKS(1));

    /* 延时等待 2ms */
    c0 = dwt_now();
    vTaskDelay(pdMS_TO_TICKS(2));
    g_result.timeout_cycles[pass] = dwt_now() - c0;

    /* 组合等待：通知方延时 1ms，等待方 10ms 超时 */
    (void)xTaskCreate(notifier_delayed_task, "notifyd", configMINIMAL_STACK_SIZE, NULL, 1, NULL);
    c0 = dwt_now();
    (void)xSemaphoreTake(g_sem, pdMS_TO_TICKS(10));
    g_result.combined_cycles[pass] = dwt_now() - c0;
    vTaskDelay(pdMS_TO_TICKS(1));

    g_result.cache_ctrl[pass] = SCB->CCR;
}

static void bench_task(void *arg)
{
    (void)arg;
    while (g_tick_n < 3u) {
        vTaskDelay(1);
    }
    g_result.cpu_khz = g_tick_ts[2] - g_tick_ts[1];
    (void)xTaskCreate(peer_task, "peer", configMINIMAL_STACK_SIZE, NULL, 2, NULL);
    g_sem = xSemaphoreCreateBinary();

    measure_pass(0);

    SCB_EnableICache();
    SCB_EnableDCache();
    __DSB();
    __ISB();
    measure_pass(1);

    g_result.ticks = g_tick_n;
    g_result.isr_min = g_isr_min;
    g_result.isr_max = g_isr_max;
    SCB_CleanDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
    g_result.magic = MAGIC_DONE;
    SCB_CleanDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
    bench_done();
}

void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}

int main(void)
{
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
    g_result.cfsr = 0;
#if defined(ASYNC_BENCH_480MHZ)
    clock_config_480();
#endif
    if (!dwt_init()) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }
    SCB->CPACR |= (0xFu << 20); /* enable CP10/CP11 for the CM7 port FPU context code */
    __DSB();
    __ISB();
    g_tick_entry = dwt_now();
    (void)xTaskCreate(bench_task, "bench", configMINIMAL_STACK_SIZE, NULL, 2, NULL);
    vTaskStartScheduler();
    g_result.magic = 0x0BAD0002u;
    for (;;) {
    }
}
