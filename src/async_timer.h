/**
 * @file async_timer.h
 * @brief 软件定时器队列（内部模块，可独立单测）。
 *
 * 结构：无序表（O(1) 插入）+ 有序表（按需归并排序），到期批量摘取。
 */
#ifndef ASYNC_TIMER_H
#define ASYNC_TIMER_H

#include "async/async_types.h"

typedef struct AsyncTimer AsyncTimer;
typedef struct AsyncTimerQueue AsyncTimerQueue;

struct AsyncTimer {
    struct AsyncTimer *next;
    struct AsyncTimer *prev;
    AsyncTime deadline;
    AsyncWaitable *waitable;
    struct AsyncTimerQueue *owner;
    uint8_t list; /* 0=不在队列 1=无序 2=有序 */
};

struct AsyncTimerQueue {
    AsyncTimer *un_head, *un_tail;
    AsyncTimer *ord_head, *ord_tail;
};

void AsyncTimerQueue_Init(AsyncTimerQueue *q);

/** 插入无序表（O(1)）。 */
void AsyncTimerQueue_Insert(AsyncTimerQueue *q, AsyncTimer *timer);

/** 把无序表归并进有序表。 */
void AsyncTimerQueue_Sort(AsyncTimerQueue *q);

/** 从队列摘除（任意位置）。 */
void AsyncTimerQueue_Remove(AsyncTimer *timer);

/** 取出所有 deadline <= now 的节点；返回单链表头（next 有效）。 */
AsyncTimer *AsyncTimerQueue_TakeExpired(AsyncTimerQueue *q, AsyncTime now);

/** 查询最近到期时刻；无定时器返回 false。 */
bool AsyncTimerQueue_NextDeadline(AsyncTimerQueue *q, AsyncTime *out);

#endif /* ASYNC_TIMER_H */
