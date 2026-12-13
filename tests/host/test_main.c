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

/* ---------------- 时间戳解码 / 三域竞争 ---------------- */

static const size_t g_cycle60 = (size_t)((uint32_t)(1u << 31) / 60000u);

static AsyncTimeBase make_sample(uint32_t seq, AsyncTime base, uint16_t counter, bool valid)
{
    AsyncTimeBase s;
    memset(&s, 0, sizeof(s));
    s.seq_before = seq;
    s.seq_after = seq;
    s.low = (uint32_t)(base & 0xFFFFFFFFu);
    s.high = (uint32_t)(base >> 32);
    s.counter = counter;
    s.valid = valid;
    return s;
}

/* 模拟读者：与 Async_NowBase 相同的重试策略，用于验证"跨 tick 竞争不产生回退" */
static AsyncTime simulate_reader(const AsyncTimeBase *script, size_t script_len, size_t *cursor,
                                 size_t cycle, int *invalid_seen)
{
    for (unsigned attempt = 0; attempt < 8u; ++attempt) {
        if (*cursor >= script_len) {
            break;
        }
        AsyncTimeBase s = script[(*cursor)++];
        bool valid = false;
        AsyncTime t = AsyncTime_DecodeSample(&s, cycle, &valid);
        if (valid) {
            return t;
        }
        ++*invalid_seen;
    }
    return 0;
}

static void test_time_decode_stable(void)
{
    TEST("time: stable three-domain decode is monotonic");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTime prev = 0;
    for (uint16_t counter = 0; counter < 60000u; counter = (uint16_t)(counter + 1000u)) {
        AsyncTimeBase s = make_sample(2, base, counter, true);
        bool valid = false;
        AsyncTime t = AsyncTime_DecodeSample(&s, g_cycle60, &valid);
        CHECK(valid);
        CHECK(t >= prev);
        prev = t;
    }
    /* 下一个 tick：软件域 +1ms，硬件域从 0 重新开始，仍必须 >= 上一 tick 的最大值 */
    AsyncTimeBase next_tick = make_sample(4, base + ((AsyncTime)1 << 16), 0, true);
    bool valid = false;
    AsyncTime t_next = AsyncTime_DecodeSample(&next_tick, g_cycle60, &valid);
    CHECK(valid && t_next >= prev);
    /* 长期域（bit[32:64]）单独推进 */
    AsyncTimeBase hi = make_sample(2, (AsyncTime)1 << 32, 0, true);
    CHECK(AsyncTime_DecodeSample(&hi, g_cycle60, NULL) == ((AsyncTime)1 << 32));
}

static void test_time_decode_invalid(void)
{
    TEST("time: invalid sample never mixes generations");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTimeBase s = make_sample(3, base, 59000, false); /* seq 为奇数：tick 中 */
    bool valid = true;
    AsyncTime t = AsyncTime_DecodeSample(&s, g_cycle60, &valid);
    CHECK(!valid);
    CHECK(t == base); /* 只使用软件域，不叠加硬件小数 */
}

static void test_time_reader_retry_monotonic(void)
{
    TEST("time: reader retry skips racing tick samples (no rollback)");
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTimeBase script[3];
    script[0] = make_sample(2, base, 59000, true);                 /* t0 接近 1000.9ms */
    script[1] = make_sample(3, base, 0, false);                    /* 读到 tick 中途，无效 */
    script[2] = make_sample(4, base + ((AsyncTime)1 << 16), 1000, true); /* tick 后有效 */
    size_t cursor = 0;
    int invalid_seen = 0;
    AsyncTime t0 = simulate_reader(script, 1, &cursor, g_cycle60, &invalid_seen);
    AsyncTime t1 = simulate_reader(script, 3, &cursor, g_cycle60, &invalid_seen);
    CHECK(t0 > base);
    CHECK(t1 >= t0);
    CHECK(invalid_seen == 1);
}

static void test_time_fallback_and_stats(void)
{
    TEST("time: fallback path and diagnostics counters");
    static uint16_t counter;
    Async_TimeResetStats();
    async_kernel.timer_cnt = &counter;
    async_kernel.current_time = (AsyncTime)7 << ASYNC_TIME_FRAC_BITS;
    async_kernel.time_seq = 1; /* 模拟持续 tick 更新：重试耗尽 */
    AsyncTimeBase s;
    Async_NowBase(&s);
    AsyncTimeStats stats;
    Async_TimeGetStats(&stats);
    CHECK(!s.valid);
    CHECK(stats.retries >= 8u);
    CHECK(stats.fallbacks >= 1u);

    /* 正常状态：序号偶数、计数稳定 -> 有效采样 */
    Async_TimeResetStats();
    async_kernel.time_seq = 2;
    async_kernel.timer_cnt = &counter;
    counter = 30000;
    Async_NowBase(&s);
    Async_TimeGetStats(&stats);
    CHECK(s.valid);
    CHECK(stats.fallbacks == 0u);
}

static void test_time_legacy_scheme_rollback(void)
{
    TEST("time: legacy mixed-generation decode exhibits rollback (why seqlock)");
    /* 旧实现：软件低 32 位双读 + 硬件小数拼接；若 tick 落在两次读之间，
     * 旧实现把小数清零并使用旧软件域 => 相比上一次含高小数域的读数回退约 1ms。 */
    AsyncTime base = (AsyncTime)1000 << ASYNC_TIME_FRAC_BITS;
    AsyncTimeBase prev_sample = make_sample(2, base, 59000, true);
    AsyncTime t_prev = AsyncTime_DecodeSample(&prev_sample, g_cycle60, NULL);
    AsyncTimeBase race_sample = make_sample(3, base, 0, false); /* tick 中的旧软件域 */
    AsyncTime t_legacy = AsyncTime_DecodeSample(&race_sample, g_cycle60, NULL); /* 旧实现退化为纯软件域 */
    CHECK(t_legacy < t_prev); /* 旧实现会回退：这正是三域竞争问题 */
    /* 新实现：无效采样被标记，读者重试到有效样本，结果 >= 上一次 */
    AsyncTimeBase valid_after = make_sample(4, base + ((AsyncTime)1 << 16), 500, true);
    AsyncTime t_new = AsyncTime_DecodeSample(&valid_after, g_cycle60, NULL);
    CHECK(t_new > t_prev);
}

static void test_time_long_domain_carry(void)
{
    TEST("time: bit[16:31] carry into bit[32:64] stays monotonic");
    AsyncTime base = ((AsyncTime)0xFFFF) << ASYNC_TIME_FRAC_BITS; /* 65535 ms */
    AsyncTimeBase a = make_sample(2, base, 59999, true);
    AsyncTimeBase b = make_sample(4, (AsyncTime)1 << 32, 1, true); /* 65536 ms -> 长期域进位 */
    AsyncTime ta = AsyncTime_DecodeSample(&a, g_cycle60, NULL);
    AsyncTime tb = AsyncTime_DecodeSample(&b, g_cycle60, NULL);
    CHECK(tb > ta);
    CHECK((uint32_t)(tb >> 32) == 1u); /* 长期域 bit[32:64] 推进 */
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
    test_time_decode_invalid();
    test_time_reader_retry_monotonic();
    test_time_fallback_and_stats();
    test_time_legacy_scheme_rollback();
    test_time_long_domain_carry();
    test_sleep_decision();
    printf("\n%d checks, %d failed\n", g_checks, g_failed);
    return g_failed ? 1 : 0;
}
