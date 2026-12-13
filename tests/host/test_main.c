/**
 * @file test_main.c
 * @brief 主机单元测试：软件定时器队列、时间戳解码、睡眠决策。
 *
 * 运行：tests/run-tests.ps1
 */
#include <stdio.h>
#include <string.h>

#include "async/async_types.h"
#include "../src/async_timer.h"

/* 由 async_time.c 提供（内部纯函数） */
AsyncTime AsyncTime_DecodeRaw(uint32_t before, uint32_t after, uint32_t high,
                              uint16_t counter, size_t cycle);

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

/* ---------------- 时间戳解码 ---------------- */

static void test_time_decode(void)
{
    TEST("time: fixed-point decode basics");
    const size_t cycle = (size_t)((uint32_t)(1u << 31) / 60000u);
    CHECK(AsyncTime_DecodeRaw(0, 0, 0, 0, cycle) == 0);
    /* 60000 个硬件计数（60kHz 时基）= 1ms ≈ 0x10000 */
    AsyncTime one_ms = AsyncTime_DecodeRaw(0, 0, 0, 60000, cycle);
    CHECK(one_ms > 0x8000 && one_ms < 0x18000);
    /* 高位推进后低 16 位被保留编码 */
    AsyncTime base = AsyncTime_DecodeRaw(0, 0, 1, 0, cycle);
    CHECK(base == ((AsyncTime)1 << 32));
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
    test_time_decode();
    test_sleep_decision();
    printf("\n%d checks, %d failed\n", g_checks, g_failed);
    return g_failed ? 1 : 0;
}
