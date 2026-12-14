/**
 * @file async_scheduler.c
 * @brief 协作式调度器：运行队列、等待链表、中断唤醒环、睡眠决策、任务生命周期。
 *
 * 并发协议（不使用关中断/LDREX/STREX）：
 * - 中断上下文只调用 AsyncScheduler_PushWakeFromIsr()：写唤醒环槽 + 递增 tail；
 * - 任务上下文负责消费唤醒环、操作等待链表/定时器/运行队列；
 * - 跨上下文共享字段均为 volatile，顺序由编译器屏障保证（单核 Cortex-M）。
 */
#include "async/async.h"
#include "async_internal.h"
#include "async_timer.h"

#if ASYNC_ENABLE_HEAP
#include <stdlib.h>
#endif

AsyncKernel async_kernel;
static AsyncTimerQueue async_timers;
static void AsyncScheduler_TaskExit(void) __attribute__((noreturn));
static void AsyncScheduler_RunLoop(void) __attribute__((noreturn));

_Static_assert(sizeof(AsyncTcb) <= sizeof(AsyncTcbStorage), "AsyncTcbStorage is too small");

/* ---------------- 弱符号钩子 ---------------- */

__attribute__((weak)) void Async_LoopHook(void) { }
__attribute__((weak)) void Async_IdleHook(void) { }

__attribute__((weak)) void Async_DebugHook(uint32_t event, uint32_t a, uint32_t b)
{
    (void)event;
    (void)a;
    (void)b;
}

__attribute__((weak)) void Async_PanicHook(AsyncStatus reason)
{
    (void)reason;
    for (;;) {
    }
}

void Async_Panic(AsyncStatus reason)
{
    Async_PanicHook(reason);
    __builtin_unreachable();
}

AsyncTcb *AsyncScheduler_Current(void)
{
    return async_kernel.running;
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

    uint32_t ring = async_kernel.wake.tail - async_kernel.wake.head;
    info->ready_count = ring;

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

/* ---------------- 运行队列 ---------------- */

static void AsyncScheduler_ReadyTask(AsyncTcb *tcb)
{
    AsyncList_InsertBefore(&async_kernel.system, tcb);
}

static AsyncTcb *AsyncScheduler_NextRunnable(void)
{
    AsyncTcb *sentinel = &async_kernel.system;
    AsyncTcb *t = sentinel->next;
    return (t != sentinel) ? t : NULL;
}

/* 切换前准备目标任务的 SP：
 * - 所有任务都从当前共享栈边界开始运行；
 * - async 的局部帧在 heap，FP 指向 heap；
 * - asyncFast 的局部帧在共享栈，FP 指向自己的帧；即使它不是栈顶，
 *   也把 SP 放到当前边界（内层栈帧之上），因此不会覆盖内层帧；
 * - 退出时由 ____Async_CoroutineExitFast 检查进入/退出顺序。
 * - 系统任务使用自己的 sp 快照。 */
static void AsyncScheduler_PrepareSwitch(AsyncTcb *next)
{
    if (!next) {
        return;
    }
    if (next == &async_kernel.system) {
        /* 系统任务也必须在当前共享栈边界以下运行，否则会覆盖挂起的 fast 帧。 */
        next->sp = async_kernel.stack_base;
        return;
    }
    if (!next->fast || next->fast != async_kernel.fast_top) {
        /* Async 任务从边界运行；非栈顶 fast 也必须放到当前边界，避免覆盖内层帧。 */
        next->sp = async_kernel.stack_base;
    }
    /* 栈顶 fast 恢复其上次挂起时保存的 SP（可能位于当前边界以下，
     * 例如外层 fast 曾在内层存活期间运行过）；不要强行抬高。 */
}

static AsyncTcb *AsyncScheduler_PickNext(void)
{
    AsyncTcb *next = AsyncScheduler_NextRunnable();
    return next ? next : &async_kernel.system;
}

/* ---------------- 中断唤醒环 ---------------- */

bool AsyncScheduler_PushWakeFromIsr(AsyncWaitable *waitable, uint32_t epoch)
{
    AsyncWakeQueue *q = &async_kernel.wake;
    uint32_t tail = q->tail;
    if ((uint32_t)(tail - q->head) >= ASYNC_WAKE_RING_SIZE) {
        q->overflow = 1u;
        return false;
    }
    AsyncWakeEntry *slot = (AsyncWakeEntry *)&q->entries[tail % ASYNC_WAKE_RING_SIZE];
    slot->waitable = waitable;
    slot->epoch = epoch;
    AsyncPort_CompilerBarrier();
    q->tail = tail + 1u;
    return true;
}

/* 取消等待：摘除超时节点/等待链表，任务送回运行队列（任务上下文）。 */
void AsyncScheduler_WakeWaitable(AsyncWaitable *waitable, uint32_t epoch)
{
    if (!waitable || waitable->state != ASYNC_WAIT_WAITING || !waitable->task) {
        return;
    }
    if (waitable->epoch != epoch) {
        return;
    }
    if (waitable->timer) {
        if (waitable->timer->list) {
            AsyncTimerQueue_Remove(waitable->timer);
        }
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

    AsyncTcb *task = waitable->task;
    waitable->task = NULL;
    waitable->state = ASYNC_WAIT_IDLE;
    waitable->pending = 0u;
    AsyncScheduler_ReadyTask(task);
}

static void AsyncScheduler_ScanWaiting(void)
{
    for (AsyncWaitable *w = async_kernel.wait_head; w;) {
        AsyncWaitable *next = w->wait_next;
        if (w->pending && w->state == ASYNC_WAIT_WAITING) {
            AsyncScheduler_WakeWaitable(w, w->epoch);
        }
        w = next;
    }
}

static void AsyncScheduler_DrainWakeQueue(void)
{
    AsyncWakeQueue *q = &async_kernel.wake;
    while (q->head != q->tail) {
        uint32_t head = q->head;
        AsyncWakeEntry entry = q->entries[head % ASYNC_WAKE_RING_SIZE];
        AsyncPort_CompilerBarrier();
        q->head = head + 1u;
        AsyncScheduler_WakeWaitable(entry.waitable, entry.epoch);
    }
    if (q->overflow) {
        q->overflow = 0u;
        AsyncScheduler_ScanWaiting();
    }
}

/* ---------------- 任务创建/结束 ---------------- */

static void AsyncTaskStartup(void) __attribute__((noreturn));
static void AsyncFastTaskStartup(void) __attribute__((noreturn));
static void AsyncTaskStartup(void)
{
    AsyncTaskFn fn = async_kernel.running->fn;
    fn();
    AsyncScheduler_TaskExit();
}

static AsyncStatus AsyncTaskAdmit(AsyncTcb *tcb)
{
    if (AsyncPort_InInterruptInline()) {
        return ASYNC_ERR_CONTEXT;
    }
    AsyncScheduler_ReadyTask(tcb);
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
    tcb->stack = 0;
    tcb->frame = 0;
    tcb->fast = NULL;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncTaskStartup | 1u);
    tcb->sp = async_kernel.stack_base;
    return AsyncTaskAdmit(tcb);
#else
    (void)fn;
    return ASYNC_ERR_STATE;
#endif
}

AsyncStatus Async_TaskCreateStatic(AsyncTcbStorage *storage, AsyncTaskFn fn)
{
    if (!storage || !fn) {
        return ASYNC_ERR_PARAM;
    }
    AsyncTcb *tcb = (AsyncTcb *)storage;
    tcb->next = tcb->prev = tcb;
    tcb->fn = fn;
    tcb->heap = 0;
    tcb->stack = 0;
    tcb->frame = 0;
    tcb->fast = NULL;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncTaskStartup | 1u);
    tcb->sp = async_kernel.stack_base;
    return AsyncTaskAdmit(tcb);
}

AsyncStatus Async_TaskCreateFastStatic(AsyncTcbStorage *bootstrap, AsyncTaskFn fn)
{
    if (!bootstrap || !fn) {
        return ASYNC_ERR_PARAM;
    }
    AsyncTcb *tcb = (AsyncTcb *)bootstrap;
    tcb->next = tcb->prev = tcb;
    tcb->fn = fn;
    tcb->heap = 0;
    tcb->stack = 0;
    tcb->frame = 0;
    tcb->fast = NULL;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncFastTaskStartup | 1u);
    tcb->sp = async_kernel.stack_base;
    return AsyncTaskAdmit(tcb);
}

AsyncStatus Async_TaskCreateFast(AsyncTaskFn fn)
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
    tcb->stack = 0;
    tcb->frame = 0;
    tcb->fast = NULL;
    tcb->pc = (void *)((uintptr_t)(void (*)(void))&AsyncFastTaskStartup | 1u);
    tcb->sp = async_kernel.stack_base;
    return AsyncTaskAdmit(tcb);
#else
    (void)fn;
    return ASYNC_ERR_STATE;
#endif
}

static void AsyncScheduler_TaskExit(void)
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
    AsyncScheduler_PrepareSwitch(next);
    Async_DebugHook(2, (uint32_t)(uintptr_t)next, 0);
    AsyncContext_SwitchTo(next);
}
void AsyncScheduler_ExitCurrentFastTask(void)
{
    AsyncScheduler_TaskExit();
}

_Static_assert(sizeof(AsyncTcb) <= sizeof(AsyncFastTcbStorage),
               "AsyncFastTcbStorage is too small");

/* 快速任务入口 wrapper：TCB 定义在本函数栈帧（每任务一次），所有嵌套协程层共享；
 * 协程宏只定义每层作用域/帧。首次调度时把创建阶段的临时堆 TCB 迁移到栈帧并释放。 */
static AsyncTcb *AsyncScheduler_MigrateCurrentTcb(AsyncFastTcbStorage *storage)
{
    AsyncTcb *old = async_kernel.running;
    AsyncTcb *nw = (AsyncTcb *)(void *)storage;
    *nw = *old;
    nw->heap = 0;
    nw->stack = 1;
    if (old->next == old) {
        nw->next = nw;
        nw->prev = nw;
    } else {
        AsyncTcb *nx = old->next;
        AsyncTcb *pv = old->prev;
        nw->next = nx;
        nw->prev = pv;
        nx->prev = nw;
        pv->next = nw;
    }
    async_kernel.running = nw;
#if ASYNC_ENABLE_HEAP
    if (old->heap) {
        free(old);
    }
#endif
    return nw;
}

static void AsyncFastTaskStartup(void) __attribute__((noreturn));
static void AsyncFastTaskStartup(void)
{
    AsyncFastTcbStorage tcb_storage __attribute__((aligned(8)));
    (void)AsyncScheduler_MigrateCurrentTcb(&tcb_storage);
    AsyncTaskFn fn = async_kernel.running->fn;
    fn();
    AsyncScheduler_ExitCurrentFastTask();
}

void AsyncScheduler_YieldCurrent(void)
{
    AsyncTcb *self = async_kernel.running;
    AsyncTcb *sentinel = &async_kernel.system;
    AsyncTcb *next = self->next;

    /* 只有一个可运行任务：不必改动链表，直接回系统任务处理定时器/唤醒。 */
    if (next == sentinel) {
        AsyncScheduler_PrepareSwitch(sentinel);
        AsyncContext_SwitchTo(sentinel);
        return;
    }

    if (self != sentinel->next || self->fast) {
        /* 非队头 / fast 作用域：保留通用路径（fast 过滤会改变队头选择）。 */
        AsyncList_Remove(self);
        AsyncList_InsertBefore(sentinel, self);
        AsyncTcb *n = AsyncScheduler_PickNext();
        if (n == self) {
            n = sentinel;
        }
        AsyncScheduler_PrepareSwitch(n);
        AsyncContext_SwitchTo(n);
        return;
    }

    /* 常见路径：当前任务就是队头。把队头挪到队尾（等价的 FIFO 旋转），
     * 再切到新队头。避免通用 remove/insert 的哨兵分支与 PickNext 重新扫描。 */
    AsyncTcb *tail = sentinel->prev;
    sentinel->next = next;
    next->prev = sentinel;
    self->prev = tail;
    tail->next = self;
    self->next = sentinel;
    sentinel->prev = self;

    AsyncScheduler_PrepareSwitch(next);
    AsyncContext_SwitchTo(next);
}

void AsyncScheduler_BlockCurrent(void)
{
    AsyncTcb *self = async_kernel.running;
    AsyncList_Remove(self);
    AsyncTcb *next = AsyncScheduler_PickNext();
    AsyncScheduler_PrepareSwitch(next);
    AsyncContext_SwitchTo(next);
}

/* ---------------- 睡眠/超时 ---------------- */

static void AsyncScheduler_HandleExpired(void)
{
    AsyncTime now = Async_Now();
    if (async_timers.un_head) {
        AsyncTimerQueue_Sort(&async_timers);
    }
    AsyncTimer *expired = AsyncTimerQueue_TakeExpired(&async_timers, now);
    while (expired) {
        AsyncTimer *next = expired->next;
        AsyncWaitable *w = expired->waitable;
        expired->waitable = NULL;
        expired->next = NULL;
        if (w && w->timer == expired) {
            w->timer = NULL;
            AsyncScheduler_WakeWaitable(w, w->epoch);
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
    async_kernel.stack_base = AsyncPort_ReadSPInline();
    async_kernel.fast_top = NULL;
    async_kernel.current_time = 0;
    async_kernel.next_time = 0;
    async_kernel.max_loop_cost = 0;
    async_kernel.exit = 0;
    async_kernel.flags = ASYNC_FLAG_ALLOC | ASYNC_FLAG_FREE | ASYNC_FLAG_RUN;
    async_kernel.timers = &async_timers;
    async_kernel.wait_head = NULL;
    async_kernel.wake.head = 0;
    async_kernel.wake.tail = 0;
    async_kernel.wake.overflow = 0;
    AsyncTimerQueue_Init(&async_timers);
    AsyncList_Init(&async_kernel.system);
    async_kernel.running = &async_kernel.system;

#if ASYNC_ENABLE_HEAP
    AsyncStatus status = Async_TaskCreate(entry);
#else
    /* 无堆启动：入口 TCB 先借用静态 bootstrap；入口 wrapper 开始执行时迁到入口栈帧。 */
    static AsyncTcbStorage entry_bootstrap;
    AsyncStatus status = Async_TaskCreateFastStatic(&entry_bootstrap, entry);
#endif
    if (status != ASYNC_OK) {
        Async_Panic(status);
    }
    AsyncScheduler_RunLoop();
}

static void AsyncScheduler_RunLoop(void)
{
    AsyncTcb *sentinel = &async_kernel.system;
    async_kernel.stack_base = AsyncPort_ReadSPInline();
    sentinel->sp = async_kernel.stack_base;
    sentinel->frame = AsyncPort_ReadFPInline();
    sentinel->pc = (void *)((uintptr_t)&&resume_entry | 1u);
    goto *(void *)((uintptr_t)&&resume_entry | 1u);

    for (;;) {
    resume_entry:
        sentinel->sp = AsyncPort_ReadSPInline();
        AsyncPort_ClobberRegisters();
        if (async_kernel.exit) {
            for (;;) {
                AsyncPort_WaitForInterrupt();
            }
        }
        Async_LoopHook();
        AsyncScheduler_DrainWakeQueue();
        AsyncScheduler_HandleExpired();

        AsyncTcb *next = AsyncScheduler_NextRunnable();
        if (next) {
            AsyncScheduler_PrepareSwitch(next);
            AsyncContext_SwitchTo(next);
        }

        /* 无运行任务：处理唤醒环后空闲等待；tick 保证最多 1ms 重查 */
        Async_IdleHook();
        AsyncScheduler_DrainWakeQueue();
        AsyncTime wake;
        bool has_wake = AsyncTimerQueue_NextDeadline(&async_timers, &wake);
        if (has_wake && wake <= Async_Now()) {
            continue;
        }
        if (has_wake && wake < async_kernel.next_time) {
            /* 参考 v1：下一个 deadline 早于下一 tick 时忙等，
             * 避免为了 1ms 软件定时器额外睡到 tick 边界。 */
            while (Async_Now() < wake) {
                if (async_kernel.wake.head != async_kernel.wake.tail) {
                    break;
                }
                AsyncPort_CompilerBarrier();
            }
            continue;
        }
        AsyncPort_WaitForInterrupt();
    }
}
