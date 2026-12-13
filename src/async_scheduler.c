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

_Static_assert(sizeof(AsyncTcb) <= sizeof(AsyncTcbStorage), "AsyncTcbStorage is too small");

/* ---------------- 弱符号钩子 ---------------- */

__attribute__((weak)) void Async_LoopHook(void) { }
__attribute__((weak)) void Async_IdleHook(void) { }

/* 内部调试跟踪钩子（弱符号，默认空；测试固件可覆盖以打印调度事件）。 */
__attribute__((weak)) void Async_DebugHook(uint32_t event, uint32_t a, uint32_t b)
{
    (void)event;
    (void)a;
    (void)b;
}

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

void Async_GetDebugInfo(AsyncDebugInfo *info)
{
    if (!info) {
        return;
    }
    info->running = async_kernel.running;
    info->tick_ms = (uint32_t)(async_kernel.current_time >> 16);
    info->time_retries = async_kernel.time_retries;
    info->time_fallbacks = async_kernel.time_fallbacks;
    info->started = async_kernel.state.started != 0u;
    info->ready_count = 0;
    for (AsyncTcb *t = async_kernel.ready_head; t; t = t->next) {
        ++info->ready_count;
    }
    info->run_count = 0;
    for (AsyncTcb *t = async_kernel.system.next; t != &async_kernel.system; t = t->next) {
        ++info->run_count;
    }
    info->timer_count = 0;
    if (async_kernel.timers) {
        for (AsyncTimer *t = async_kernel.timers->ord_head; t; t = t->next) {
            ++info->timer_count;
        }
        for (AsyncTimer *t = async_kernel.timers->un_head; t; t = t->next) {
            ++info->timer_count;
        }
    }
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

/* 静态存储版：storage 必须覆盖任务全生命周期（无堆环境）。 */
AsyncStatus Async_TaskCreateStatic(AsyncTcbStorage *storage, AsyncTaskFn fn)
{
    if (!storage || !fn) {
        return ASYNC_ERR_PARAM;
    }
    AsyncTcb *tcb = (AsyncTcb *)storage;
    tcb->next = tcb->prev = tcb;
    tcb->fn = fn;
    tcb->heap = 0;
    tcb->frame = 0;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncTaskStartup | 1u);
    tcb->stack_base = 0;
    tcb->frame_size = 0;
    return AsyncTaskAdmit(tcb);
}

void AsyncScheduler_TaskExit(void)
{
    AsyncTcb *self = async_kernel.running;
    Async_DebugHook(1, (uint32_t)(uintptr_t)self, 0);
    AsyncList_Remove(self);
    AsyncTcb *next = AsyncScheduler_PickNext();
    if (next == self) {
        next = &async_kernel.system;
    }
    if (self->heap) {
        free(self);
    }
    Async_DebugHook(2, (uint32_t)(uintptr_t)next, 0);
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
    async_kernel.max_loop_cost = 0;
    async_kernel.exit = 0;
    async_kernel.flags = ASYNC_FLAG_ALLOC | ASYNC_FLAG_FREE | ASYNC_FLAG_RUN;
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
    /* 栈帧迁移基准：堆帧协程迁移到该基准之上的活动栈段 */
    async_kernel.stack_base = AsyncPort_ReadSP();
    sentinel->frame = AsyncPort_ReadFP();
    sentinel->pc = (void *)((uintptr_t)&&resume_entry | 1u);
    goto *(void *)((uintptr_t)&&resume_entry | 1u);

    /* 恢复标签放在循环体内部：系统任务被重新调度时必须精确回到这里继续服务。
     * 放在 for 之前会被编译器循环旋转合并到 WFI 块，导致恢复后直接睡眠。 */
    for (;;) {
    resume_entry:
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
