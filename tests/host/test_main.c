/**
 * @file test_main.c
 * @brief 主机单元测试：软件定时器队列、时间戳解码、睡眠决策。
 *
 * 运行：tests/run-tests.ps1
 */
#include <stdio.h>
#include <string.h>

#include "async/async_types.h"
#include "async/async_time.h"
#include "../src/async_internal.h"
#include "../src/async_timer.h"

static int g_failed;
static int g_checks;

#define CHECK(cond)                                                       \
    do {                                                                  \
        ++g_checks;                                                       \
        if (!(cond)) {                                                    \
            ++g_failed;                                                   \
            printf("  [FAIL] %s:%d: %s\n", __FILE__, __LINE__, #cond);    \
        }                                                                 \
    } while (0)

#define TEST(name) printf("- %s\n", name)

/* ---------------- 定时器队列 ---------------- */

static void test_timer_insert_and_sort(void)
{
    TEST("timer: insert 7 unordered timers and sort");
    AsyncTimerQueue q;
    AsyncTimer nodes[7];
    memset(nodes, 0, sizeof(nodes));
    AsyncTimerQueue_Init(&q);
    const AsyncTime deadline[7] = {70, 10, 50, 30, 20, 60, 40};
    for (int i = 0; i < 7; ++i) {
        nodes[i].deadline = deadline[i];
        AsyncTimerQueue_Insert(&q, &nodes[i]);
    }
    AsyncTime next = 0;
    CHECK(AsyncTimerQueue_NextDeadline(&q, &next));
    CHECK(next == 10);
    AsyncTimerQueue_Sort(&q);
    CHECK(q.ord_head->deadline == 10);
    CHECK(q.un_head == NULL);
    AsyncTimer *expired = AsyncTimerQueue_TakeExpired(&q, 100);
    AsyncTime expect = 10;
    int count = 0;
    for (AsyncTimer *n = expired; n; n = n->next) {
        CHECK(n->deadline == expect);
        expect += 10;
        ++count;
    }
    CHECK(count == 7);
}

static void test_timer_remove_arbitrary(void)
{
    TEST("timer: remove arbitrary nodes (unordered + ordered)");
    AsyncTimerQueue q;
    AsyncTimer nodes[5];
    memset(nodes, 0, sizeof(nodes));
    AsyncTimerQueue_Init(&q);
    for (int i = 0; i < 5; ++i) {
        nodes[i].deadline = (AsyncTime)(i * 10);
        AsyncTimerQueue_Insert(&q, &nodes[i]);
    }
    AsyncTimerQueue_Sort(&q);
    AsyncTimerQueue_Remove(&nodes[2]); /* ordered middle */
    AsyncTimerQueue_Remove(&nodes[0]); /* ordered head */
    CHECK(q.ord_head == &nodes[1]);
    AsyncTimer *expired = AsyncTimerQueue_TakeExpired(&q, 100);
    CHECK(expired == &nodes[1]);
    CHECK(nodes[1].next == &nodes[3]);
    CHECK(nodes[3].next == &nodes[4]);
    CHECK(nodes[4].next == NULL);
}

static void test_timer_mixed_expire(void)
{
    TEST("timer: expire respects boundary and leaves future nodes");
    AsyncTimerQueue q;
    AsyncTimer a, b, c;
    memset(&a, 0, sizeof(a));
    memset(&b, 0, sizeof(b));
    memset(&c, 0, sizeof(c));
    AsyncTimerQueue_Init(&q);
    a.deadline = 100;
    b.deadline = 200;
    c.deadline = 300;
    AsyncTimerQueue_Insert(&q, &c);
    AsyncTimerQueue_Insert(&q, &a);
    AsyncTimerQueue_Insert(&q, &b);
    AsyncTimerQueue_Sort(&q);
    CHECK(AsyncTimerQueue_TakeExpired(&q, 99) == NULL);
    AsyncTimer *expired = AsyncTimerQueue_TakeExpired(&q, 200);
    CHECK(expired == &a && a.next == &b && b.next == NULL);
    CHECK(q.ord_head == &c);
}

/* ---------------- 时间戳解码 / 三域多读 ---------------- */

static const size_t g_cycle60 = (size_t)((uint32_t)(1u << 31) / 60000u);

/* 把 16.16 时间值编码成 tick ISR 写出的 64 位软件时钟表示：
 * 低字低 2 位嵌入高字低 2 位（撕裂标记），其余为 0。 */
static void encode_clock(AsyncTime base, uint32_t *low, uint32_t *high)
{
    uint32_t h = (uint32_t)(base >> 32);
    uint32_t l = (uint32_t)base;
    *high = h;
    *low = (l & 0xFFFF0000u) | (h & 0x3u);
}

/* 构造一次采样：low_first 与 low_second 相同=同代（精确），不同=跨 tick（安全下界）。 */
static AsyncTimeBase make_sample(AsyncTime low_base, AsyncTime high_base, uint16_t counter)
{
    AsyncTimeBase s;
    uint32_t low = 0;
    uint32_t high = 0;
    encode_clock(low_base, &low, &high);
    (void)high;
    s.low_first = low;
    s.low_second = low;
    encode_clock(high_base, &s.low_second, &s.high);
    s.counter = counter;
    return s;
}

static AsyncTimeBase make_stable_sample(AsyncTime base, uint16_t counter)
{
    return make_sample(base, base, counter);
}

static void test_time_decode_stable(void)
{
    TEST("time: stable multi-read decode is precise and monotonic");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTime prev = 0;
    for (uint16_t counter = 0; counter < 60000u; counter = (uint16_t)(counter + 1000u)) {
        AsyncTimeBase s = make_stable_sample(base, counter);
        bool stable = false;
        AsyncTime t = AsyncTime_DecodeSample(&s, g_cycle60, &stable);
        AsyncTime expected = base + (AsyncTime)(((uint64_t)counter * g_cycle60) >> 15);
        CHECK(stable);
        CHECK(t == expected);
        CHECK(t >= prev);
        prev = t;
    }
    /* 下一个 tick：软件域 +1ms，硬件域从 0 开始，仍 >= 上一 tick 最大值 */
    AsyncTimeBase next_tick = make_stable_sample(base + ((AsyncTime)1 << 16), 0);
    bool stable = false;
    AsyncTime t_next = AsyncTime_DecodeSample(&next_tick, g_cycle60, &stable);
    CHECK(stable && t_next >= prev);
}

static void test_time_decode_torn_boundary(void)
{
    TEST("time: torn tick sample returns newest tick start (no rollback)");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTimeBase prev_sample = make_stable_sample(base, 59000);
    AsyncTime prev = AsyncTime_DecodeSample(&prev_sample, g_cycle60, NULL);

    /* low_first 是旧世代，low_second 是新世代 => 窗口内发生 tick */
    AsyncTimeBase torn = make_sample(base, base + ((AsyncTime)1 << 16), 30000);
    bool stable = true;
    AsyncTime t = AsyncTime_DecodeSample(&torn, g_cycle60, &stable);
    CHECK(!stable);
    CHECK(t == base + ((AsyncTime)1 << 16)); /* 最新 tick 起点，不叠加小数 */
    CHECK(t >= prev);                        /* 绝不回退 */

    /* 之后同世代的精确读数必须 >= 边界下界 */
    AsyncTimeBase after = make_stable_sample(base + ((AsyncTime)1 << 16), 1000);
    AsyncTime t_after = AsyncTime_DecodeSample(&after, g_cycle60, NULL);
    CHECK(t_after >= t);
}

static void test_time_long_domain_carry(void)
{
    TEST("time: bit[16:31] carry into bit[32:64] stays monotonic");
    AsyncTime old_base = ((AsyncTime)0xFFFF) << ASYNC_TIME_FRAC_BITS; /* 65535 ms */
    AsyncTime new_base = (AsyncTime)1 << 32;                          /* 65536 ms */
    AsyncTimeBase a = make_stable_sample(old_base, 59999);
    AsyncTimeBase b = make_sample(old_base, new_base, 1000); /* 跨 64 位进位 + tick */
    AsyncTime ta = AsyncTime_DecodeSample(&a, g_cycle60, NULL);
    AsyncTime tb = AsyncTime_DecodeSample(&b, g_cycle60, NULL);
    CHECK(tb == new_base);
    CHECK(tb >= ta);
    CHECK((uint32_t)(tb >> 32) == 1u);
}

static void test_time_legacy_rollback(void)
{
    TEST("time: legacy mixed-generation rule rolls back (why new scheme)");
    /* v1 旧规则：两次低字不同时使用旧世代 + 小数清零 => 相比上一读数回退。 */
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTime prev = AsyncTime_DecodeSample(&(AsyncTimeBase){.low_first = (uint32_t)base,
                                                              .low_second = (uint32_t)base,
                                                              .counter = 59000,
                                                              .high = 0},
                                             g_cycle60, NULL);
    AsyncTimeBase torn = make_sample(base, base + ((AsyncTime)1 << 16), 0);
    AsyncTime legacy = (AsyncTime)(torn.low_first & 0xFFFF0000u); /* 旧世代 + 无小数 */
    CHECK(legacy < prev);
    /* 新规则返回新世代起点，>= 旧读数 */
    AsyncTime now = AsyncTime_DecodeSample(&torn, g_cycle60, NULL);
    CHECK(now >= prev);
}

static void test_time_reader_retry_monotonic(void)
{
    TEST("time: retry/fallback samples never roll back");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTimeBase prev_sample = make_stable_sample(base, 59000);
    AsyncTime prev = AsyncTime_DecodeSample(&prev_sample, g_cycle60, NULL);

    /* 第一次读撕裂 -> 安全下界；随后读到新世代精确值 */
    AsyncTimeBase torn_sample = make_sample(base, base + ((AsyncTime)1 << 16), 0);
    AsyncTimeBase after_sample = make_stable_sample(base + ((AsyncTime)1 << 16), 5000);
    AsyncTime t1 = AsyncTime_DecodeSample(&torn_sample, g_cycle60, NULL);
    AsyncTime t2 = AsyncTime_DecodeSample(&after_sample, g_cycle60, NULL);
    CHECK(t1 >= prev);
    CHECK(t2 >= t1);
}

static void test_time_record_branchless_api(void)
{
    TEST("time: branchless record + later decode");
    static uint16_t counter;
    async_kernel.timer_cnt = &counter;
    encode_clock((AsyncTime)2000 << ASYNC_TIME_FRAC_BITS, (uint32_t *)&async_kernel.current_time,
                 (uint32_t *)&async_kernel.current_time + 1);
    counter = 30000;

    AsyncTimeBase sample;
    Async_TimeRecord(&sample);
    AsyncTime t = Async_Decode(&sample);
    CHECK(t >= Async_Ms(2000));
    CHECK(t < Async_Ms(2001));

    /* 诊断计数 API */
    Async_TimeResetStats();
    async_kernel.time_retries = 3;
    async_kernel.time_fallbacks = 1;
    AsyncTimeStats stats;
    Async_TimeGetStats(&stats);
    CHECK(stats.retries == 3u && stats.fallbacks == 1u);
    Async_TimeResetStats();
    Async_TimeGetStats(&stats);
    CHECK(stats.retries == 0u && stats.fallbacks == 0u);
}
/* ---------------- 睡眠决策 ---------------- */

static void test_sleep_decision(void)
{
    TEST("scheduler: next deadline used for sleep decision");
    AsyncTimerQueue q;
    AsyncTimer t;
    memset(&t, 0, sizeof(t));
    AsyncTimerQueue_Init(&q);
    AsyncTime next = 0;
    CHECK(!AsyncTimerQueue_NextDeadline(&q, &next));
    t.deadline = 5000;
    AsyncTimerQueue_Insert(&q, &t);
    CHECK(AsyncTimerQueue_NextDeadline(&q, &next));
    CHECK(next == 5000);
}

int main(void)
{
    printf("== Async-in-C v2 host tests ==\n");
    test_timer_insert_and_sort();
    test_timer_remove_arbitrary();
    test_timer_mixed_expire();
    test_time_decode_stable();
    test_time_decode_torn_boundary();
    test_time_long_domain_carry();
    test_time_legacy_rollback();
    test_time_reader_retry_monotonic();
    test_time_record_branchless_api();
    test_sleep_decision();
    printf("\n%d checks, %d failed\n", g_checks, g_failed);
    return g_failed ? 1 : 0;
}
