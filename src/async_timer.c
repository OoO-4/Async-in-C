/**
 * @file async_timer.c
 * @brief 软件定时器队列：无序表 O(1) 插入 + 归并排序有序表。
 */
#include "async_timer.h"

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

static AsyncTimer *AsyncTimer_SortList(AsyncTimer *head)
{
    if (!head || !head->next) {
        return head;
    }
    AsyncTimer *slow = head;
    AsyncTimer *fast = head->next;
    while (fast && fast->next) {
        slow = slow->next;
        fast = fast->next->next;
    }
    AsyncTimer *right = slow->next;
    slow->next = NULL;
    return AsyncTimer_Merge(AsyncTimer_SortList(head), AsyncTimer_SortList(right));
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
    timer->prev = q->un_tail;
    if (q->un_tail) {
        q->un_tail->next = timer;
    } else {
        q->un_head = timer;
    }
    q->un_tail = timer;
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
    } else if (timer->list == 1) {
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
    }
    timer->owner = NULL;
    timer->list = 0;
    timer->next = timer->prev = NULL;
}

AsyncTimer *AsyncTimerQueue_TakeExpired(AsyncTimerQueue *q, AsyncTime now)
{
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
    for (AsyncTimer *node = q->un_head; node; node = node->next) {
        if (!found || node->deadline < best) {
            best = node->deadline;
            found = true;
        }
    }
    if (found && out) {
        *out = best;
    }
    return found;
}
