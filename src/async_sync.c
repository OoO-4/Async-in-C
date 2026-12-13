/**
 * @file async_sync.c
 * @brief 等待与通知实现：Subject/Observer + Waitable 状态机（中断安全）。
 *
 * 状态机：IDLE(0) -安装-> IDLE -等待-> WAITING(1) -通知/超时-> READY(2) -恢复-> IDLE
 * 所有状态转换与队列操作都在短临界区内完成，条件回调在通知者上下文执行。
 */
#include "async/async.h"
#include "async_internal.h"
#include "async_timer.h"

#define ASYNC_WAIT_IDLE 0u
#define ASYNC_WAIT_WAITING 1u
#define ASYNC_WAIT_READY 2u

/* 调度器内部：唤醒一个等待对象（在临界区内调用）。 */
void Async_SchedulerWake(AsyncWaitable *waitable);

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

void Async_Notify(AsyncSubject *subject)
{
    if (!subject) {
        return;
    }
    for (AsyncObserver *obs = subject->head; obs;) {
        AsyncObserver *next = obs->next; /* 回调可能改变链表，先取后继 */
        AsyncWaitable *waitable = AsyncWaitable_FromObserver(obs);
        if (waitable && waitable->condition) {
            /* index = 该观察者在 waitable 中的绑定序号（1 起） */
            size_t index = (size_t)(obs - waitable->observers) + 1u;
            if (waitable->condition(index, waitable->user)) {
                Async_SchedulerWake(waitable);
            }
        }
        obs = next;
    }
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
    if (AsyncPort_InInterrupt()) {
        return ASYNC_ERR_CONTEXT;
    }
    Async_WaitUninstall(waitable);
    waitable->condition = condition;
    waitable->user = user;
    waitable->task = NULL;
    waitable->timer = NULL;
    waitable->state = ASYNC_WAIT_IDLE;
    waitable->count = (uint8_t)count;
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
    AsyncIrqState irq = AsyncPort_IrqSave();
    for (size_t i = 0; i < waitable->count; ++i) {
        AsyncObserver_Unlink(&waitable->observers[i]);
    }
    waitable->count = 0;
    AsyncPort_IrqRestore(irq);
}

/* 等待核心：挂起直到被通知或超时。deadline 为 NULL 表示只等事件。 */
static void AsyncWait_Block(AsyncWaitable *waitable, const AsyncTime *deadline)
{
    AsyncTcb *self = async_kernel.running;
    AsyncTimer timer;
    for (;;) {
        AsyncIrqState irq = AsyncPort_IrqSave();
        if (waitable->condition(0, waitable->user)) {
            AsyncPort_IrqRestore(irq);
            return;
        }
        waitable->task = self;
        waitable->state = ASYNC_WAIT_WAITING;
        if (deadline) {
            timer.deadline = *deadline;
            timer.waitable = waitable;
            timer.next = timer.prev = NULL;
            timer.owner = NULL;
            timer.list = 0;
            AsyncTimerQueue_Insert(async_kernel.timers, &timer);
            waitable->timer = &timer;
        }
        AsyncPort_IrqRestore(irq);

        ASYNC_SUSPEND();

        AsyncIrqState irq2 = AsyncPort_IrqSave();
        if (waitable->timer) {
            AsyncTimerQueue_Remove(waitable->timer);
            waitable->timer = NULL;
        }
        waitable->task = NULL;
        waitable->state = ASYNC_WAIT_IDLE;
        AsyncPort_IrqRestore(irq2);
        return; /* 事件或超时都会回到用户代码，由用户条件/时间自行判断 */
    }
}

void Async_Wait(AsyncWaitable *waitable)
{
    if (!waitable || !waitable->condition) {
        Async_Panic(ASYNC_ERR_PARAM);
    }
    if (AsyncPort_InInterrupt()) {
        Async_Panic(ASYNC_ERR_CONTEXT);
    }
    AsyncWait_Block(waitable, NULL);
}

void Async_WaitAt(AsyncWaitable *waitable, AsyncTime deadline)
{
    if (!waitable || !waitable->condition) {
        Async_Panic(ASYNC_ERR_PARAM);
    }
    if (AsyncPort_InInterrupt()) {
        Async_Panic(ASYNC_ERR_CONTEXT);
    }
    AsyncWait_Block(waitable, &deadline);
}

void Async_WaitFor(AsyncWaitable *waitable, AsyncTime duration)
{
    Async_WaitAt(waitable, Async_Now() + duration);
}
