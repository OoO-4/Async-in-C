/**
 * @file main.c
 * @brief STM32H750 (Cortex-M7) DWT 插桩基准：时间戳、任务切换、条件等待、延时等待、组合等待。
 *
 * 运行方式：通过 ST-LINK/GDB 把本 ELF 加载到 AXI SRAM（不写 Flash），
 * 结果写入固定地址 0x24040000，由 GDB 读回。
 *
 * 同一固件跑两遍（Cache 关 / 开），每遍测量：
 *  - Async_Now() 读取开销（min/avg）
 *  - 任务切换（两任务 ping-pong Yield，取每切换平均周期）
 *  - 条件等待唤醒（Subject/Notify）
 *  - 延时等待（Async_WaitFor 2ms）
 *  - 组合等待（条件 Notify + 10ms 超时，通知方延时 1ms）
 */
#include <stddef.h>
#include <stdint.h>

#include "stm32h750xx.h"
#include "async/async.h"
#include "async_timer.h"

static void bench_done(void) __attribute__((noreturn, used, noinline));

/* ---------------- 结果块（GDB 读取 0x24040000） ---------------- */

typedef struct {
    volatile uint32_t magic;        /* 'DWTB' 完成；0xFA017 HardFault */
    volatile uint32_t cfsr;
    volatile uint32_t cpu_khz;      /* 每 1ms tick 的 DWT 周期数 */
    volatile uint32_t isr_min;
    volatile uint32_t isr_max;
    volatile uint32_t now_min[2];   /* [0]=cache off [1]=cache on */
    volatile uint32_t now_avg[2];
    volatile uint32_t yield_cycles[2];
    volatile uint32_t notify_cycles[2];
    volatile uint32_t timeout_cycles[2];
    volatile uint32_t combined_cycles[2];
    volatile uint32_t cache_ctrl[2];
    volatile uint32_t ticks;
    volatile uint32_t reads;
    volatile uint32_t rollbacks;
    volatile uint32_t max_back;
    volatile uint32_t retries;
    volatile uint32_t fallbacks;
    volatile uint32_t ldr_at_start;
    volatile uint32_t yield_n[9][2]; /* [n-2][cache off/on]，n=2..10 任务同时 Yield */
    volatile uint32_t timer_ins[2];  /* 32 个乱序软件定时器插入：每节点平均周期 */
    volatile uint32_t timer_del[2];  /* 乱序提前删除一半：每节点平均周期 */
    volatile uint32_t timer_exp[2];  /* 到期批量摘取：每节点平均周期 */
    volatile uint32_t timer_next[2]; /* NextDeadline 每次平均周期 */
    volatile uint32_t delay_min[2];  /* 2ms 延时抖动：最小值 */
    volatile uint32_t delay_max[2];  /* 2ms 延时抖动：最大值 */
} BenchResult;

volatile BenchResult g_result __attribute__((section(".result"), used, aligned(4)));

#define MAGIC_DONE 0x44575442u /* "DWTB" */

/* ---------------- 堆（每任务私有栈来自堆；first-fit free list） ---------------- */

typedef struct HeapBlock {
    size_t size;
    struct HeapBlock *next;
} HeapBlock;

static uint8_t g_heap[16u * 1024u] __attribute__((aligned(8)));
static HeapBlock *g_free_list;

static void heap_init(void)
{
    g_free_list = (HeapBlock *)g_heap;
    g_free_list->size = sizeof(g_heap);
    g_free_list->next = NULL;
}

void *malloc(size_t size)
{
    size = (size + 7u) & ~(size_t)7u;
    if (size == 0u) {
        return NULL;
    }
    /* b->size 包含 HeapBlock 头（8 字节），payload = b->size - 8 */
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
            return (void *)(b + 1);
        }
    }
    return NULL;
}

void free(void *ptr)
{
    if (!ptr) {
        return;
    }
    HeapBlock *b = (HeapBlock *)ptr - 1;
    b->next = g_free_list;
    g_free_list = b;
}


#if defined(ASYNC_BENCH_480MHZ)
/* HSE 25 MHz → PLL1 480 MHz（与 examples/STM32H750VBTX 的 480 MHz 配置一致）。
 * 仅用于 RAM 加载基准；不写 Flash。 */
static void clock_config_480(void)
{
    FLASH->ACR = (FLASH->ACR & ~FLASH_ACR_LATENCY) | FLASH_ACR_LATENCY_4WS;
    RCC->APB4ENR |= RCC_APB4ENR_SYSCFGEN;
    (void)RCC->APB4ENR;

    PWR->CR3 |= PWR_CR3_LDOEN;
    PWR->D3CR = (PWR->D3CR & ~PWR_D3CR_VOS) | PWR_D3CR_VOS;
    for (volatile uint32_t t = 1000000u; t && !(PWR->D3CR & PWR_D3CR_VOSRDY); --t) {
    }
    if (!(PWR->D3CR & PWR_D3CR_VOSRDY)) {
        g_result.magic = 0x48000001u;
        bench_done();
    }

    /* HSI 64 MHz / 8 = 8 MHz，PLL1 N=120 → 960 MHz VCO，P=2 → 480 MHz。 */
    RCC->PLLCKSELR = (RCC->PLLCKSELR & ~(RCC_PLLCKSELR_DIVM1_Msk | RCC_PLLCKSELR_PLLSRC_Msk)) |
                     (8u << RCC_PLLCKSELR_DIVM1_Pos) | RCC_PLLCKSELR_PLLSRC_HSI;
    RCC->PLLCFGR = (RCC->PLLCFGR & ~(RCC_PLLCFGR_PLL1FRACEN | RCC_PLLCFGR_PLL1VCOSEL |
                                     RCC_PLLCFGR_PLL1RGE)) |
                   RCC_PLLCFGR_PLL1RGE_3;
    RCC->PLL1DIVR = (120u - 1u) | ((2u - 1u) << RCC_PLL1DIVR_P1_Pos) |
                    ((2u - 1u) << RCC_PLL1DIVR_Q1_Pos) | ((2u - 1u) << RCC_PLL1DIVR_R1_Pos);
    RCC->PLL1FRACR = 0;
    RCC->CR |= RCC_CR_PLL1ON;
    for (volatile uint32_t t = 1000000u; t && !(RCC->CR & RCC_CR_PLL1RDY); --t) {
    }
    if (!(RCC->CR & RCC_CR_PLL1RDY)) {
        g_result.magic = 0x48000002u;
        bench_done();
    }

    RCC->D1CFGR = (0u << RCC_D1CFGR_D1CPRE_Pos) | (0x8u << RCC_D1CFGR_HPRE_Pos) |
                  (0x4u << RCC_D1CFGR_D1PPRE_Pos);
    RCC->D2CFGR = (0x4u << RCC_D2CFGR_D2PPRE1_Pos) | (0x4u << RCC_D2CFGR_D2PPRE2_Pos);
    RCC->D3CFGR = (0x4u << RCC_D3CFGR_D3PPRE_Pos);
    RCC->CFGR = (RCC->CFGR & ~RCC_CFGR_SW) | RCC_CFGR_SW_PLL1;
    for (volatile uint32_t t = 1000000u; t && ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL1); --t) {
    }
    if ((RCC->CFGR & RCC_CFGR_SWS) != RCC_CFGR_SWS_PLL1) {
        g_result.magic = 0x48000003u;
        bench_done();
    }
}
#endif

/* ---------------- DWT / TIM2 ---------------- */

#define DWT_LAR (*(volatile uint32_t *)0xE0001FB0u)

static inline uint32_t dwt_now(void) { return DWT->CYCCNT; }

static void (*g_tick_irq)(void);
static volatile uint32_t g_tick_n;
static volatile uint32_t g_isr_min = 0xFFFFFFFFu;
static volatile uint32_t g_isr_max;
static volatile uint32_t g_tick_ts[4];

void TIM2_IRQHandler(void);
void HardFault_Handler(void);

static void timer_config(size_t reload, void (*irq)(void))
{
    g_tick_irq = irq;
    RCC->APB1LENR |= RCC_APB1LENR_TIM2EN;
    (void)RCC->APB1LENR;
    TIM2->CR1 = 0;
#if defined(ASYNC_BENCH_480MHZ)
    TIM2->PSC = 3; /* APB1 timer 240 MHz /4 = 60 MHz, 1 ms = 60000 */
#else
    TIM2->PSC = 0;
#endif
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
    uint32_t entry = dwt_now();
    if (TIM2->SR & TIM_SR_UIF) {
        TIM2->SR = ~TIM_SR_UIF;
        if (g_tick_n < 4u) {
            g_tick_ts[g_tick_n] = entry;
        }
        ++g_tick_n;
        if (g_tick_irq) {
            g_tick_irq();
        }
        uint32_t cost = dwt_now() - entry;
        if (cost < g_isr_min) g_isr_min = cost;
        if (cost > g_isr_max) g_isr_max = cost;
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

static void bench_done(void) __attribute__((used, noinline, noreturn));
static void bench_done(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}

/* ---------------- 测试任务 ---------------- */

#define YIELD_N 2000u

static volatile uint32_t g_peer_stop;
static volatile uint32_t g_yield_stop;
static AsyncSubject g_subject_notify;
static AsyncSubject g_subject_combo;
static AsyncWaitable g_wait_notify;
static AsyncWaitable g_wait_timeout;
static AsyncWaitable g_wait_combo;
static AsyncWaitable g_wait_combo_delay;
static AsyncSubject *const g_subjects_notify[1] = {&g_subject_notify};
static AsyncSubject *const g_subjects_combo[1] = {&g_subject_combo};

static bool cond_notify(size_t index, size_t user)
{
    (void)user;
    return index == 1u;
}

static bool cond_never(size_t index, size_t user)
{
    (void)user;
    (void)index;
    return false;
}

async(void, peer_yield, (void))
{
    while (!g_peer_stop) {
        Async_Yield();
    }
}
async_end

async(void, yield_worker, (void))
{
    while (!g_yield_stop) {
        Async_Yield();
    }
}
async_end

async(void, notifier_once, (void))
{
    Async_Notify(&g_subject_notify);
}
async_end

async(void, notifier_delayed, (void))
{
    Async_WaitFor(&g_wait_combo_delay, Async_Ms(1));
    Async_Notify(&g_subject_combo);
}
async_end

/* ---------------- 测量 ---------------- */

static void measure_now_cycles(volatile uint32_t *out_min, volatile uint32_t *out_avg)
{
    uint32_t min = 0xFFFFFFFFu;
    uint32_t sum = 0;
    uint32_t n = 0;
    for (uint32_t i = 0; i < 2000u; ++i) {
        uint32_t c0 = dwt_now();
        (void)Async_Now();
        uint32_t d = dwt_now() - c0;
        if (d < min) min = d;
        sum += d;
        ++n;
    }
    *out_min = min;
    *out_avg = sum / n;
}

/* 两任务 ping-pong Yield：总周期 / (2*N) = 单次切换平均周期。
 * 含挂起的函数本身也必须是 async：入口会把它的整段调用帧自动迁移到堆，
 * 这样挂起期间其局部变量/返回地址不会留在共享栈上。 */
async(void, measure_yield, (volatile uint32_t *out))
{
    g_peer_stop = 0;
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < YIELD_N; ++i) {
        Async_Yield();
    }
    uint32_t total = dwt_now() - c0;
    g_peer_stop = 1;
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    *out = total / (2u * YIELD_N);
}
async_end

async(void, measure_notify, (volatile uint32_t *out))
{
    if (Async_TaskCreate(notifier_once) != ASYNC_OK) {
        *out = 0;
        return;
    }
    uint32_t c0 = dwt_now();
    Async_Wait(&g_wait_notify);
    *out = dwt_now() - c0;
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
}
async_end

async(void, measure_timeout, (volatile uint32_t *out))
{
    uint32_t c0 = dwt_now();
    Async_WaitFor(&g_wait_timeout, Async_Ms(2));
    *out = dwt_now() - c0;
}
async_end

async(void, measure_combined, (volatile uint32_t *out))
{
    if (Async_TaskCreate(notifier_delayed) != ASYNC_OK) {
        *out = 0;
        return;
    }
    uint32_t c0 = dwt_now();
    Async_WaitAt(&g_wait_combo, Async_Now() + Async_Ms(10));
    *out = dwt_now() - c0;
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
}
async_end

async(void, measure_yield_n, (volatile uint32_t *out, uint32_t n))
{
    g_yield_stop = 0u;
    for (uint32_t i = 1u; i < n; ++i) {
        (void)Async_TaskCreate(yield_worker);
    }
    const uint32_t rounds = 200u;
    uint32_t c0 = dwt_now();
    for (uint32_t i = 0; i < rounds; ++i) {
        Async_Yield();
    }
    uint32_t total = dwt_now() - c0;
    g_yield_stop = 1u;
    Async_WaitFor(&g_wait_timeout, Async_Ms(1));
    *out = total / (rounds * n);
}
async_end

#define TIMER_BENCH_N 32u
static AsyncTimerQueue g_timer_queue;
static AsyncTimer g_timer_nodes[TIMER_BENCH_N];
static uint32_t g_timer_order[TIMER_BENCH_N];

static void measure_timer_ops(uint32_t pass)
{
    const uint32_t reps = 8u;
    uint32_t sum_ins = 0, sum_next = 0, sum_del = 0, sum_exp = 0;
    uint32_t total_removed = 0, total_expired = 0;

    for (uint32_t rep = 0; rep < reps; ++rep) {
        AsyncTimerQueue_Init(&g_timer_queue);
        for (uint32_t i = 0; i < TIMER_BENCH_N; ++i) {
            g_timer_nodes[i].deadline = (AsyncTime)(((i * 37u + 11u + rep) % 97u) << 16);
            g_timer_nodes[i].next = NULL;
            g_timer_nodes[i].prev = NULL;
            g_timer_nodes[i].owner = NULL;
            g_timer_nodes[i].list = 0;
            g_timer_order[i] = (i * 13u + 7u) % TIMER_BENCH_N;
        }

        uint32_t c0 = dwt_now();
        for (uint32_t i = 0; i < TIMER_BENCH_N; ++i) {
            AsyncTimerQueue_Insert(&g_timer_queue, &g_timer_nodes[i]);
        }
        uint32_t c1 = dwt_now();
        sum_ins += c1 - c0;

        uint32_t c2 = dwt_now();
        for (uint32_t i = 0; i < 1000u; ++i) {
            AsyncTime next;
            (void)AsyncTimerQueue_NextDeadline(&g_timer_queue, &next);
        }
        uint32_t c3 = dwt_now();
        sum_next += c3 - c2;

        uint32_t c4 = dwt_now();
        AsyncTimer *min_node = &g_timer_nodes[0];
        for (uint32_t i = 1; i < TIMER_BENCH_N; ++i) {
            if (g_timer_nodes[i].deadline < min_node->deadline) {
                min_node = &g_timer_nodes[i];
            }
        }
        AsyncTimerQueue_Remove(min_node);
        uint32_t removed = 1u;
        for (uint32_t i = 0; i < TIMER_BENCH_N; i += 2) {
            AsyncTimer *node = &g_timer_nodes[g_timer_order[i]];
            if (node != min_node) {
                AsyncTimerQueue_Remove(node);
                ++removed;
            }
        }
        uint32_t c5 = dwt_now();
        sum_del += c5 - c4;
        total_removed += removed;

        uint32_t c6 = dwt_now();
        AsyncTimerQueue_Sort(&g_timer_queue);
        uint32_t expired = 0;
        AsyncTimer *e = AsyncTimerQueue_TakeExpired(&g_timer_queue, (AsyncTime)~(AsyncTime)0);
        while (e) {
            e = e->next;
            ++expired;
        }
        uint32_t c7 = dwt_now();
        sum_exp += c7 - c6;
        total_expired += expired;
    }

    g_result.timer_ins[pass] = sum_ins / (TIMER_BENCH_N * reps);
    g_result.timer_next[pass] = sum_next / (1000u * reps);
    g_result.timer_del[pass] = sum_del / (total_removed ? total_removed : 1u);
    g_result.timer_exp[pass] = sum_exp / (total_expired ? total_expired : 1u);
}

async(void, measure_delay_jitter, (volatile uint32_t *out_min, volatile uint32_t *out_max))
{
    uint32_t lo = 0xFFFFFFFFu;
    uint32_t hi = 0u;
    for (uint32_t i = 0; i < 8u; ++i) {
        uint32_t c0 = dwt_now();
        Async_WaitFor(&g_wait_timeout, Async_Ms(2));
        uint32_t dt = dwt_now() - c0;
        if (dt < lo) lo = dt;
        if (dt > hi) hi = dt;
    }
    *out_min = lo;
    *out_max = hi;
}
async_end

static void measure_pass(uint32_t pass)
{
    (void)Async_TaskCreate(peer_yield);
    g_peer_stop = 0;
    measure_now_cycles(&g_result.now_min[pass], &g_result.now_avg[pass]);

    measure_yield(&g_result.yield_cycles[pass]);
    for (uint32_t n = 2u; n <= 10u; ++n) {
        measure_yield_n(&g_result.yield_n[n - 2u][pass], n);
    }
    measure_timer_ops(pass);
    measure_delay_jitter(&g_result.delay_min[pass], &g_result.delay_max[pass]);
    measure_notify(&g_result.notify_cycles[pass]);
    measure_timeout(&g_result.timeout_cycles[pass]);
    measure_combined(&g_result.combined_cycles[pass]);

    g_result.cache_ctrl[pass] = SCB->CCR;

    /* 时间戳单调性 + 竞争统计（每遍 5 万次） */
    Async_TimeResetStats();
    AsyncTime last = Async_Now();
    for (uint32_t i = 0; i < 50000u; ++i) {
        AsyncTime now = Async_Now();
        if (now < last) {
            ++g_result.rollbacks;
            uint32_t back = (uint32_t)(last - now);
            if (back > g_result.max_back) g_result.max_back = back;
        }
        last = now;
        ++g_result.reads;
    }
    AsyncTimeStats st;
    Async_TimeGetStats(&st);
    g_result.retries += st.retries;
    g_result.fallbacks += st.fallbacks;
}

/* ---------------- 主任务 ---------------- */

async(void, bench_task, (void))
{
    /* 结果区是 NOLOAD：先保留 main 已写的字段，再清零其余 */
    uint32_t saved_cpu = g_result.cpu_khz;
    uint32_t saved_ldr = g_result.ldr_at_start;
    for (volatile uint32_t *p = (volatile uint32_t *)&g_result;
         p < (volatile uint32_t *)((uint8_t *)&g_result + sizeof(g_result)); ++p) {
        *p = 0u;
    }
    g_result.cpu_khz = saved_cpu;
    g_result.ldr_at_start = saved_ldr;
    /* 安装等待对象 */
    AsyncSubject_Init(&g_subject_notify, NULL);
    AsyncSubject_Init(&g_subject_combo, NULL);
    (void)Async_WaitInstall(&g_wait_notify, cond_notify, 0, g_subjects_notify, 1);
    (void)Async_WaitInstall(&g_wait_timeout, cond_never, 0, NULL, 0);
    (void)Async_WaitInstall(&g_wait_combo, cond_notify, 0, g_subjects_combo, 1);
    (void)Async_WaitInstall(&g_wait_combo_delay, cond_never, 0, NULL, 0);

    measure_pass(0); /* Cache off（复位默认） */

    SCB_EnableICache();
    SCB_EnableDCache();
    __DSB();
    __ISB();
    measure_pass(1); /* Cache on */

    /* 关闭 D-Cache 并把结果写回物理内存，确保 GDB 读到最终值 */
    SCB_DisableDCache();
    __DSB();
    __ISB();
    g_result.ticks = g_tick_n;
    g_result.isr_min = g_isr_min;
    g_result.isr_max = g_isr_max;
    SCB_CleanInvalidateDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
    g_result.magic = MAGIC_DONE;
    SCB_CleanInvalidateDCache_by_Addr((uint32_t *)&g_result, (int32_t)sizeof(g_result));
    __DSB();
    bench_done();
}
async_end

static void entry(void)
{
    (void)Async_TaskCreate(bench_task);
}

int main(void)
{
    heap_init();
    g_result.ldr_at_start = *(volatile uint32_t *)0x08000004u;
    g_result.cfsr = 0;
    if (!dwt_init()) {
        g_result.magic = 0x0BAD0001u;
        for (;;) {
        }
    }

    /* 第一遍假设 HSI 64MHz：实测每 tick DWT 周期后再修正 */
#if defined(ASYNC_BENCH_480MHZ)
    clock_config_480();
    const size_t counter_khz = 60000u;
#else
    const size_t counter_khz = 64000u;
#endif
    if (Async_SetTimebase(counter_khz, (volatile uint16_t *)&TIM2->CNT, timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0002u;
        for (;;) {
        }
    }
    while (g_tick_n < 3u) {
    }
    uint32_t cycles_per_tick = g_tick_ts[2] - g_tick_ts[1];
    if (cycles_per_tick == 0u) cycles_per_tick = 64000u;
    if (Async_SetTimebase(counter_khz, (volatile uint16_t *)&TIM2->CNT,
                          timer_config, NULL) != ASYNC_OK) {
        g_result.magic = 0x0BAD0003u;
        for (;;) {
        }
    }
    g_result.cpu_khz = cycles_per_tick;

    Async_Start(entry);
    bench_done();
}
