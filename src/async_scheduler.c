/**
 * @file async_scheduler.c
 * @brief 协作式调度器：运行队列、就绪队列、睡眠决策、任务生命周期。
 */
#include "async/async.h"
#include "async_internal.h"
#include "async_timer.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

AsyncKernel async_kernel;
static AsyncTimerQueue async_timers;

/* ---------------- 弱符号钩子 ---------------- */

__attribute__((weak)) void Async_LoopHook(void) { }
__attribute__((weak)) void Async_IdleHook(void) { }

__attribute__((weak)) void Async_PanicHook(AsyncStatus reason)
{
    (void)reason;
    AsyncPort_IrqSave();
    for (;;) {
    }
}

void Async_Panic(AsyncStatus reason)
{
    Async_PanicHook(reason);
    __builtin_unreachable();
}

/* ---------------- 队列辅助 ---------------- */

static void AsyncScheduler_ReadyPush(AsyncTcb *tcb)
{
    tcb->next = NULL;
    if (async_kernel.ready_tail) {
        async_kernel.ready_tail->next = tcb;
    } else {
        async_kernel.ready_head = tcb;
    }
    async_kernel.ready_tail = tcb;
}

void AsyncScheduler_ReadyFromIsr(AsyncTcb *tcb)
{
    AsyncIrqState irq = AsyncPort_IrqSave();
    AsyncScheduler_ReadyPush(tcb);
    AsyncPort_IrqRestore(irq);
}

void AsyncScheduler_MergeReady(void)
{
    AsyncIrqState irq = AsyncPort_IrqSave();
    AsyncTcb *head = async_kernel.ready_head;
    if (head) {
        AsyncTcb *tail = async_kernel.ready_tail;
        AsyncTcb *sentinel = &async_kernel.system;
        AsyncTcb *last = sentinel->prev;
        last->next = head;
        head->prev = last;
        tail->next = sentinel;
        sentinel->prev = tail;
        async_kernel.ready_head = async_kernel.ready_tail = NULL;
    }
    AsyncPort_IrqRestore(irq);
}

AsyncTcb *AsyncScheduler_NextRunnable(void)
{
    AsyncTcb *sentinel = &async_kernel.system;
    AsyncTcb *next = sentinel->next;
    return (next == sentinel) ? NULL : next;
}

AsyncTcb *AsyncScheduler_PickNext(void)
{
    AsyncTcb *next = AsyncScheduler_NextRunnable();
    return next ? next : &async_kernel.system;
}

/* ---------------- 任务创建/结束 ---------------- */

static void AsyncTaskStartup(void) __attribute__((noreturn));
static void AsyncTaskStartup(void)
{
    AsyncTaskFn fn = async_kernel.running->fn;
    fn();
    AsyncScheduler_TaskExit();
}

static AsyncStatus AsyncTaskAdmit(AsyncTcb *tcb)
{
    if (AsyncPort_InInterrupt()) {
        return ASYNC_ERR_CONTEXT;
    }
    AsyncIrqState irq = AsyncPort_IrqSave();
    AsyncList_InsertBefore(&async_kernel.system, tcb);
    AsyncPort_IrqRestore(irq);
    return ASYNC_OK;
}

AsyncStatus Async_TaskCreate(AsyncTaskFn fn)
{
#if ASYNC_ENABLE_HEAP
    if (!fn) {
        return ASYNC_ERR_PARAM;
    }
    AsyncTcb *tcb = (AsyncTcb *)malloc(sizeof(*tcb));
    if (!tcb) {
        return ASYNC_ERR_NOMEM;
    }
    tcb->next = tcb->prev = tcb;
    tcb->fn = fn;
    tcb->heap = 1;
    tcb->frame = 0;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncTaskStartup | 1u);
    tcb->stack_base = 0;
    tcb->frame_size = 0;
    return AsyncTaskAdmit(tcb);
#else
    (void)fn;
    return ASYNC_ERR_STATE;
#endif
}

AsyncStatus Async_TaskCreateFast(AsyncTaskFn fn)
{
    /* 调用者在协程帧内提供 TCB 存储：这里直接复用其栈上地址。 */
    (void)fn;
    return ASYNC_ERR_STATE; /* v2.0：栈上 TCB 需要调用者提供存储，见 Async_TaskCreateStatic */
}

/* 栈上 TCB 版本：调用者提供存储，生命周期必须覆盖任务存续期（LIFO）。 */
AsyncStatus Async_TaskCreateStatic(AsyncTcb *storage, AsyncTaskFn fn)
{
    if (!storage || !fn) {
        return ASYNC_ERR_PARAM;
    }
    storage->next = storage->prev = storage;
    storage->fn = fn;
    storage->heap = 0;
    storage->frame = 0;
    storage->pc = (void *)((uintptr_t)(void (*)(void))&AsyncTaskStartup | 1u);
    storage->stack_base = 0;
    storage->frame_size = 0;
    return AsyncTaskAdmit(storage);
}

void AsyncScheduler_TaskExit(void)
{
    AsyncTcb *self = async_kernel.running;
    AsyncList_Remove(self);
    AsyncTcb *next = AsyncScheduler_PickNext();
    if (next == self) {
        next = &async_kernel.system;
    }
    if (self->heap) {
        free(self);
    }
    AsyncContext_SwitchTo(next);
}

void AsyncScheduler_YieldCurrent(void)
{
    AsyncTcb *self = async_kernel.running;
    AsyncList_Remove(self);
    AsyncList_InsertBefore(&async_kernel.system, self);
    AsyncContext_SwitchTo(AsyncScheduler_PickNext());
}

void AsyncScheduler_BlockCurrent(void)
{
    AsyncTcb *self = async_kernel.running;
    AsyncList_Remove(self);
    AsyncContext_SwitchTo(AsyncScheduler_NextRunnable() ? AsyncScheduler_NextRunnable()
                                                       : &async_kernel.system);
}

/* ---------------- 唤醒与超时 ---------------- */

static void AsyncScheduler_WakeWaitable(AsyncWaitable *waitable)
{
    AsyncTcb *task = waitable->task;
    if (!task || waitable->state != 1u) {
        return;
    }
    waitable->state = 2u; /* READY */
    if (waitable->timer) {
        AsyncTimerQueue_Remove(waitable->timer);
        waitable->timer = NULL;
    }
    AsyncScheduler_ReadyFromIsr(task);
}

void Async_SchedulerWake(AsyncWaitable *waitable) { AsyncScheduler_WakeWaitable(waitable); }

static void AsyncScheduler_HandleExpired(void)
{
    AsyncTime now = Async_Now();
    if (async_timers.un_head) {
        AsyncTimerQueue_Sort(&async_timers);
    }
    AsyncTimer *expired = AsyncTimerQueue_TakeExpired(&async_timers, now);
    while (expired) {
        AsyncTimer *next = expired->next;
        if (expired->waitable) {
            AsyncScheduler_WakeWaitable(expired->waitable);
        }
        expired = next;
    }
}

/* ---------------- 调度循环 ---------------- */

void Async_Start(AsyncTaskFn entry)
{
    if (!entry) {
        Async_Panic(ASYNC_ERR_PARAM);
    }
    if (async_kernel.state.started) {
        Async_Panic(ASYNC_ERR_STATE);
    }
    if (!Async_TimebaseRegistered()) {
        Async_Panic(ASYNC_ERR_STATE);
    }
    async_kernel.state.started = 1;
    async_kernel.current_time = 0;
    async_kernel.next_tick = 0;
    async_kernel.max_loop_cost = 0;
    async_kernel.exit = 0;
    async_kernel.flags = (AsyncCoroutineFlags){.alloc = 1, .free = 1, .run = 1};
    async_kernel.timers = &async_timers;
    AsyncTimerQueue_Init(&async_timers);
    AsyncList_Init(&async_kernel.system);
    async_kernel.running = &async_kernel.system;

    AsyncStatus status = Async_TaskCreate(entry);
    if (status != ASYNC_OK) {
        Async_Panic(status);
    }
    AsyncScheduler_RunLoop();
}

void AsyncScheduler_RunLoop(void)
{
    AsyncTcb *sentinel = &async_kernel.system;
    sentinel->frame = AsyncPort_ReadFP();
    sentinel->pc = (void *)((uintptr_t)&&begin | 1u);
    goto *(void *)((uintptr_t)&&begin | 1u);

begin:
    for (;;) {
        if (async_kernel.exit) {
            for (;;) {
                AsyncPort_WaitForInterrupt();
            }
        }
        Async_LoopHook();
        AsyncScheduler_MergeReady();
        AsyncScheduler_HandleExpired();

        AsyncTcb *next = AsyncScheduler_NextRunnable();
        if (next) {
            AsyncContext_SwitchTo(next);
        }

        /* 没有任何可运行任务：空闲处理 */
        Async_IdleHook();
        AsyncTime wake;
        if (AsyncTimerQueue_NextDeadline(&async_timers, &wake) && wake <= Async_Now()) {
            continue;
        }
        AsyncPort_WaitForInterrupt();
    }
}
