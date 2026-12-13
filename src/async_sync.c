/**
 * @file async_sync.c
 * @brief 等待与通知：Subject/Observer + Waitable；中断侧只置软件标志/推唤醒环。
 *
 * 不使用关中断或硬件原子指令：
 * - Notify 在中断上下文：对条件成立的等待对象置 pending 并 PushWakeFromIsr；
 *   若唤醒环满，scheduler 之后扫描等待链表兜底；
 * - Notify 在任务上下文：直接校验收唤醒（任务上下文可安全操作链表/定时器）；
 * - 等待链表、超时节点、状态清理全部在任务上下文完成。
 */
#include "async/async.h"
#include "async_internal.h"
#include "async_timer.h"

static AsyncWaitable *AsyncWaitable_FromObserver(AsyncObserver *observer)
{
    return observer->owner;
}

void AsyncSubject_Init(AsyncSubject *subject, void *user)
{
    if (!subject) {
        Async_Panic(ASYNC_ERR_PARAM);
    }
    subject->head = NULL;
    subject->tail = NULL;
    subject->user = user;
}

static void AsyncObserver_Link(AsyncWaitable *waitable, AsyncObserver *observer,
                               AsyncSubject *subject)
{
    observer->owner = waitable;
    observer->next = NULL;
    observer->prev = subject->tail;
    if (subject->tail) {
        subject->tail->next = observer;
    } else {
        subject->head = observer;
    }
    subject->tail = observer;
}

static void AsyncObserver_Unlink(AsyncObserver *observer)
{
    if (observer->prev) {
        observer->prev->next = observer->next;
    }
    if (observer->next) {
        observer->next->prev = observer->prev;
    }
    observer->next = observer->prev = NULL;
    observer->owner = NULL;
}

static void AsyncWaitable_NotifyOne(AsyncWaitable *waitable, size_t index, bool in_isr,
                                    size_t *matched)
{
    if (waitable->condition(index, waitable->user)) {
        ++*matched;
        if (in_isr) {
            if (waitable->state == ASYNC_WAIT_WAITING && waitable->task) {
                waitable->pending = 1u;
                AsyncPort_CompilerBarrier();
                (void)AsyncScheduler_PushWakeFromIsr(waitable, waitable->epoch);
            }
        } else {
            AsyncScheduler_WakeWaitable(waitable, waitable->epoch);
        }
    }
}

void Async_Notify(AsyncSubject *subject)
{
    if (!subject) {
        return;
    }
    bool in_isr = AsyncPort_InInterruptInline();
    size_t matched = 0;
    for (AsyncObserver *obs = subject->head; obs;) {
        AsyncObserver *next = obs->next; /* 条件回调可能改变链表，先取后继 */
        AsyncWaitable *waitable = AsyncWaitable_FromObserver(obs);
        if (waitable && waitable->condition) {
            size_t index = (size_t)(obs - waitable->observers) + 1u;
            AsyncWaitable_NotifyOne(waitable, index, in_isr, &matched);
        }
        obs = next;
    }
    (void)matched;
}

AsyncStatus Async_WaitInstall(AsyncWaitable *waitable, AsyncConditionFn condition, size_t user,
                              AsyncSubject *const *subjects, size_t count)
{
    if (!waitable || !condition || count > ASYNC_WAIT_MAX_SUBJECTS) {
        return ASYNC_ERR_PARAM;
    }
    if (count && !subjects) {
        return ASYNC_ERR_PARAM;
    }
    if (AsyncPort_InInterruptInline()) {
        return ASYNC_ERR_CONTEXT;
    }
    Async_WaitUninstall(waitable);
    waitable->condition = condition;
    waitable->user = user;
    waitable->task = NULL;
    waitable->timer = NULL;
    waitable->state = ASYNC_WAIT_IDLE;
    waitable->count = (uint8_t)count;
    waitable->pending = 0u;
    waitable->wait_next = waitable->wait_prev = NULL;
    waitable->timer_node.next = waitable->timer_node.prev = NULL;
    waitable->timer_node.waitable = NULL;
    waitable->timer_node.owner = NULL;
    waitable->timer_node.list = 0;
    for (size_t i = 0; i < count; ++i) {
        AsyncObserver_Link(waitable, &waitable->observers[i], subjects[i]);
    }
    return ASYNC_OK;
}

void Async_WaitUninstall(AsyncWaitable *waitable)
{
    if (!waitable) {
        return;
    }
    for (size_t i = 0; i < waitable->count; ++i) {
        AsyncObserver_Unlink(&waitable->observers[i]);
    }
    waitable->count = 0;
    waitable->task = NULL;
    waitable->state = ASYNC_WAIT_IDLE;
    waitable->pending = 0u;
}

/* ---------------- 内联挂起点的任务上下文辅助 ---------------- */

void AsyncWait_Prepare(AsyncWaitable *waitable, bool timed, AsyncTime deadline)
{
    waitable->timer = NULL;
    if (timed) {
        AsyncTimer *timer = &waitable->timer_node;
        timer->next = timer->prev = NULL;
        timer->deadline = deadline;
        timer->waitable = waitable;
        timer->owner = async_kernel.timers;
        timer->list = 0;
        AsyncTimerQueue_Insert(async_kernel.timers, timer);
        waitable->timer = timer;
    }

    /* 任务上下文：挂在全局等待链表上，供唤醒环溢出时兜底扫描 */
    if (!waitable->wait_prev && async_kernel.wait_head != waitable) {
        waitable->wait_prev = NULL;
        waitable->wait_next = async_kernel.wait_head;
        if (async_kernel.wait_head) {
            async_kernel.wait_head->wait_prev = waitable;
        }
        async_kernel.wait_head = waitable;
    }
}

void AsyncWait_Finish(AsyncWaitable *waitable)
{
    if (!waitable) {
        return;
    }
    if (waitable->timer) {
        if (waitable->timer->list) {
            AsyncTimerQueue_Remove(waitable->timer);
        }
        waitable->timer->waitable = NULL;
        waitable->timer = NULL;
    }
    if (waitable->wait_prev) {
        waitable->wait_prev->wait_next = waitable->wait_next;
    } else if (async_kernel.wait_head == waitable) {
        async_kernel.wait_head = waitable->wait_next;
    }
    if (waitable->wait_next) {
        waitable->wait_next->wait_prev = waitable->wait_prev;
    }
    waitable->wait_next = waitable->wait_prev = NULL;
    waitable->task = NULL;
    waitable->state = ASYNC_WAIT_IDLE;
    waitable->pending = 0u;
}
