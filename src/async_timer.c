/**
 * @file async_timer.c
 * @brief 软件定时器队列：
 *  - 无序表维护头节点为最早 deadline，插入 O(1) 头插/尾插；
 *  - 无序头被消费（到期或提前移除）时，用带缓存的归并排序并入有序表；
 *  - 有序表按 deadline 升序，批量摘取到期节点。
 */
#include "async_timer.h"

#define ASYNC_TIMER_MERGE_LEVELS 12u /* 支持最多 2^12 个无序节点 */

static AsyncTimer *AsyncTimer_Merge(AsyncTimer *l1, AsyncTimer *l2)
{
    AsyncTimer dummy;
    AsyncTimer *tail = &dummy;
    while (l1 && l2) {
        if (l1->deadline <= l2->deadline) {
            tail->next = l1;
            l1 = l1->next;
        } else {
            tail->next = l2;
            l2 = l2->next;
        }
        tail = tail->next;
    }
    tail->next = l1 ? l1 : l2;
    return dummy.next;
}

/* 带缓存的归并排序：每个节点只被归并 O(log n) 次，避免递归分割的多次遍历。 */
static AsyncTimer *AsyncTimer_SortList(AsyncTimer *head)
{
    AsyncTimer *cache[ASYNC_TIMER_MERGE_LEVELS];
    for (unsigned i = 0; i < ASYNC_TIMER_MERGE_LEVELS; ++i) {
        cache[i] = NULL;
    }
    AsyncTimer *next;
    cache[0] = head;
    while (cache[0]) {
        next = cache[0]->next;
        cache[0]->next = NULL;
        unsigned level = 0u;
        while (cache[level] && cache[level + 1u] &&
               (level + 1u) < ASYNC_TIMER_MERGE_LEVELS) {
            cache[level + 1u] = AsyncTimer_Merge(cache[level], cache[level + 1u]);
            cache[level] = NULL;
            ++level;
        }
        if ((level + 1u) < ASYNC_TIMER_MERGE_LEVELS) {
            cache[level + 1u] = cache[level];
            cache[level] = NULL;
        } else {
            /* 超出缓存层数：把当前层并入最高层，保持有序。 */
            cache[level] = AsyncTimer_Merge(cache[level], NULL);
        }
        cache[0] = next;
    }
    AsyncTimer *sorted = NULL;
    for (unsigned i = 0; i < ASYNC_TIMER_MERGE_LEVELS; ++i) {
        sorted = AsyncTimer_Merge(sorted, cache[i]);
    }
    return sorted;
}

static void AsyncTimerQueue_RelinkOrdered(AsyncTimerQueue *q, AsyncTimer *head)
{
    AsyncTimer *prev = NULL;
    AsyncTimer *node = head;
    q->ord_head = head;
    q->ord_tail = NULL;
    while (node) {
        node->prev = prev;
        node->owner = q;
        node->list = 2;
        prev = node;
        q->ord_tail = node;
        node = node->next;
    }
}

void AsyncTimerQueue_Init(AsyncTimerQueue *q)
{
    q->un_head = q->un_tail = NULL;
    q->ord_head = q->ord_tail = NULL;
}

void AsyncTimerQueue_Insert(AsyncTimerQueue *q, AsyncTimer *timer)
{
    timer->owner = q;
    timer->list = 1;
    timer->next = NULL;
    if (!q->un_head) {
        timer->prev = NULL;
        q->un_head = q->un_tail = timer;
    } else if (timer->deadline <= q->un_head->deadline) {
        timer->prev = NULL;
        timer->next = q->un_head;
        q->un_head->prev = timer;
        q->un_head = timer;
    } else {
        timer->prev = q->un_tail;
        q->un_tail->next = timer;
        q->un_tail = timer;
    }
}

void AsyncTimerQueue_Sort(AsyncTimerQueue *q)
{
    if (!q->un_head) {
        return;
    }
    AsyncTimer *unsorted = q->un_head;
    q->un_head = q->un_tail = NULL;
    AsyncTimer *sorted = AsyncTimer_SortList(unsorted);
    if (q->ord_head) {
        sorted = AsyncTimer_Merge(sorted, q->ord_head);
    }
    AsyncTimerQueue_RelinkOrdered(q, sorted);
}

void AsyncTimerQueue_Remove(AsyncTimer *timer)
{
    AsyncTimerQueue *q = timer->owner;
    if (!q) {
        return;
    }
    if (timer->list == 2) {
        if (timer->prev) {
            timer->prev->next = timer->next;
        } else {
            q->ord_head = timer->next;
        }
        if (timer->next) {
            timer->next->prev = timer->prev;
        } else {
            q->ord_tail = timer->prev;
        }
        timer->owner = NULL;
        timer->list = 0;
        timer->next = timer->prev = NULL;
        return;
    }

    bool was_un_head = (q->un_head == timer);
    if (timer->prev) {
        timer->prev->next = timer->next;
    } else {
        q->un_head = timer->next;
    }
    if (timer->next) {
        timer->next->prev = timer->prev;
    } else {
        q->un_tail = timer->prev;
    }
    timer->owner = NULL;
    timer->list = 0;
    timer->next = timer->prev = NULL;

    /* 无序头被提前摘除：合并剩余无序节点到有序表，保持头节点最早。 */
    if (was_un_head) {
        AsyncTimerQueue_Sort(q);
    }
}

AsyncTimer *AsyncTimerQueue_TakeExpired(AsyncTimerQueue *q, AsyncTime now)
{
    /* 无序头是当前最早节点；若它已到期，先把无序表并入有序表。 */
    if (q->un_head && q->un_head->deadline <= now) {
        AsyncTimerQueue_Sort(q);
    }
    if (!q->ord_head || q->ord_head->deadline > now) {
        return NULL;
    }
    AsyncTimer *head = q->ord_head;
    AsyncTimer *node = head;
    AsyncTimer *prev = NULL;
    while (node && node->deadline <= now) {
        node->owner = NULL;
        node->list = 0;
        prev = node;
        node = node->next;
    }
    q->ord_head = node;
    if (node) {
        node->prev = NULL;
    } else {
        q->ord_tail = NULL;
    }
    prev->next = NULL;
    return head;
}

bool AsyncTimerQueue_NextDeadline(AsyncTimerQueue *q, AsyncTime *out)
{
    bool found = false;
    AsyncTime best = 0;
    if (q->ord_head) {
        best = q->ord_head->deadline;
        found = true;
    }
    if (q->un_head && (!found || q->un_head->deadline < best)) {
        best = q->un_head->deadline;
        found = true;
    }
    if (found && out) {
        *out = best;
    }
    return found;
}
