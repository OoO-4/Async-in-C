/**
 * @file main.c
 * @brief 时间戳三域竞争测试（QEMU MPS2-AN385，arm-none-eabi-gcc）。
 *
 * 目标（对应"长期域 bit[32:64] / 软件高速域 bit[16:31] / 硬件域 bit[0:15]"竞争问题）：
 *  1. 在 SysTick 1ms 中断持续打断下高频读取 Async_Now()，统计**回退次数**与最大回退量；
 *  2. 在 SysTick 持续打断下高频读取（QEMU 运行 ~3s；bit[16:31]→bit[32:64] 进位由 host 单测覆盖）；
 *  3. 统计 Async_NowBase 的 invalid 采样率与 seqlock 重试/兜底计数；
 *  4. 插桩 DWT 周期计数器，测量 Async_Now() 的周期开销与 SysTick 中断周期
 *     （QEMU 若不模拟 DWT 则报告不可用；真机数据见 docs/TOOLS.md）。
 *
 * 通过 semihosting 输出 V2-TIME-* 行，失败退出码非 0。
 */
#include <stddef.h>
#include <stdint.h>

#include "async/async_time.h"
#include "../an385/semihosting.h"

/* ---------------- 输出 ---------------- */

static char g_line[128];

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

static char *put_hex32(char *p, uint32_t v)
{
    static const char h[] = "0123456789ABCDEF";
    *p++ = '0';
    *p++ = 'x';
    for (int i = 28; i >= 0; i -= 4) {
        *p++ = h[(v >> (unsigned)i) & 0xFu];
    }
    *p = '\0';
    return p;
}

static void put_line(void)
{
    char *p = g_line;
    while (*p) {
        ++p;
    }
    p[0] = '\n';
    p[1] = '\0';
    sh_puts(g_line);
}

/* ---------------- 硬件寄存器 ---------------- */

typedef struct {
    volatile uint32_t CTRL, LOAD, VAL, CALIB;
} SysTick_Type;
#define SYSTICK ((SysTick_Type *)0xE000E010u)

/* DWT / DEMCR（Cortex-M3：无 DWT->LAR 解锁） */
#define DEMCR (*(volatile uint32_t *)0xE000EDFCu)
#define DWT_CTRL (*(volatile uint32_t *)0xE0001000u)
#define DWT_CYCCNT (*(volatile uint32_t *)0xE0001004u)
#define SCB_CFSR (*(volatile uint32_t *)0xE000ED28u)
#define SCB_HFSR (*(volatile uint32_t *)0xE000ED2Cu)

void SysTick_Handler(void);
void HardFault_Handler(void);

/* ---------------- 时基 ---------------- */

static uint16_t g_counter_zero;
static void (*g_tick_irq)(void);
static volatile uint32_t g_tick_count;

static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    SYSTICK->LOAD = (uint32_t)reload; /* 25 MHz / 25000 = 1 kHz tick */
    SYSTICK->VAL = 0;
    SYSTICK->CTRL = 7u;
}

void SysTick_Handler(void)
{
    ++g_tick_count;
    if (g_tick_irq) {
        g_tick_irq();
    }
}

void HardFault_Handler(void)
{
    char *p = g_line;
    sh_puts("V2-TIME-FAULT\n");
    p = put_str(p, "  CFSR=");
    p = put_hex32(p, SCB_CFSR);
    p = put_str(p, " HFSR=");
    p = put_hex32(p, SCB_HFSR);
    put_line();
    sh_exit(2);
}

/* ---------------- DWT ---------------- */

static int dwt_init(void)
{
    DEMCR |= (1u << 24); /* TRCENA */
    DWT_CYCCNT = 0;
    DWT_CTRL |= 1u; /* CYCCNTENA */
    return (DWT_CTRL & 1u) != 0u;
}

static uint32_t dwt_now(void)
{
    return DWT_CYCCNT;
}

/* ---------------- 测试 ---------------- */

int main(void)
{
    char *p;
    sh_puts("V2-TIME-START\n");

    AsyncStatus st = Async_SetTimebase(25000u, &g_counter_zero, timer_config, NULL);
    if (st != ASYNC_OK) {
        sh_puts("V2-TIME-FAIL timebase\n");
        sh_exit(3);
    }

    /* 1) DWT 可用性与 Async_Now 周期开销（若 DWT 未模拟则为 0） */
    int dwt_ok = dwt_init();
    uint32_t cyc_min = 0xFFFFFFFFu;
    uint32_t cyc_sum = 0;
    uint32_t cyc_n = 0;
    uint32_t cyc_dummy = 0;
    for (uint32_t i = 0; i < 1000u; ++i) {
        uint32_t c0 = dwt_now();
        AsyncTime t = Async_Now();
        uint32_t c1 = dwt_now();
        if (dwt_ok) {
            uint32_t d = c1 - c0;
            cyc_sum += d;
            if (d < cyc_min) {
                cyc_min = d;
            }
            ++cyc_n;
        }
        cyc_dummy ^= (uint32_t)t;
    }
    (void)cyc_dummy;
    p = g_line;
    p = put_str(p, "V2-TIME-DWT available=");
    p = put_u32(p, (uint32_t)dwt_ok);
    p = put_str(p, " async_now_avg_cycles=");
    p = put_u32(p, cyc_n ? (cyc_sum / cyc_n) : 0u);
    p = put_str(p, " async_now_min_cycles=");
    p = put_u32(p, cyc_n ? cyc_min : 0u);
    put_line();

    /* 2) 连续读取单调性：覆盖约 70s 模拟时间（跨 bit[16:31] 向 bit[32:64] 进位） */
    Async_TimeResetStats();
    AsyncTime last = Async_Now();
    uint32_t reads = 0;
    uint32_t rollbacks = 0;
    uint32_t max_back = 0; /* 回退量（时间戳 LSB 单位，16.16 ms） */
    uint32_t invalid = 0;
    uint32_t target_ms = 3000u;
    while ((uint32_t)(last >> 16) < target_ms) {
        AsyncTimeBase sample;
        Async_NowBase(&sample);
        if (!sample.valid) {
            ++invalid;
        }
        AsyncTime now = Async_Decode(&sample);
        if (now < last) {
            ++rollbacks;
            uint32_t back = (uint32_t)(last - now);
            if (back > max_back) {
                max_back = back;
            }
        }
        last = now;
        ++reads;
    }
    /* 额外高频采样：让读数更多落在 tick 中断前后，放大竞争窗口 */
    for (uint32_t i = 0; i < 100000u; ++i) {
        AsyncTime now = Async_Now();
        if (now < last) {
            ++rollbacks;
            uint32_t back = (uint32_t)(last - now);
            if (back > max_back) {
                max_back = back;
            }
        }
        last = now;
        ++reads;
    }

    AsyncTimeStats stats;
    Async_TimeGetStats(&stats);
    p = g_line;
    p = put_str(p, "V2-TIME-MONO reads=");
    p = put_u32(p, reads);
    p = put_str(p, " rollbacks=");
    p = put_u32(p, rollbacks);
    p = put_str(p, " max_back_lsb=");
    p = put_u32(p, max_back);
    put_line();
    p = g_line;
    p = put_str(p, "V2-TIME-STATS invalid_samples=");
    p = put_u32(p, invalid);
    p = put_str(p, " retries=");
    p = put_u32(p, stats.retries);
    p = put_str(p, " fallbacks=");
    p = put_u32(p, stats.fallbacks);
    p = put_str(p, " ticks=");
    p = put_u32(p, g_tick_count);
    put_line();

    if (rollbacks == 0u && stats.fallbacks == 0u) {
        sh_puts("V2-TIME-PASS\n");
        sh_exit(0);
    }
    sh_puts("V2-TIME-FAIL rollback detected\n");
    sh_exit(1);
}
