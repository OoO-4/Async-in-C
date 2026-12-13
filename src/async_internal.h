/**
 * @file async_internal.h
 * @brief 内核内部定义与接口（不随应用公开；测试代码可包含以单测纯逻辑）。
 *
 * 同步协议（无关中断、无硬件原子指令，只用软件标志 + 编译器屏障）：
 * - 中断上下文只做：置 Waitable->pending、把 (waitable, epoch) 推入唤醒环；
 * - 调度器在任务上下文消费唤醒环、等待链表、定时器队列；
 * - 就绪/运行队列只在任务上下文修改。
 */
#ifndef ASYNC_INTERNAL_H
#define ASYNC_INTERNAL_H

#include "async/async.h"

#define ASYNC_WAKE_RING_SIZE 16u

/** 中断唤醒环槽：waitable + epoch 用于过滤陈旧唤醒。 */
typedef struct {
    AsyncWaitable *waitable;
    uint32_t epoch;
} AsyncWakeEntry;

typedef struct {
    volatile AsyncWakeEntry entries[ASYNC_WAKE_RING_SIZE];
    volatile uint32_t head; /* 消费者（任务上下文） */
    volatile uint32_t tail; /* 生产者（中断/任务） */
    volatile uint32_t overflow;
} AsyncWakeQueue;

/* ---------------- 任务控制块链表辅助 ---------------- */

static inline void AsyncList_Init(AsyncTcb *head)
{
    head->next = head;
    head->prev = head;
}

static inline void AsyncList_InsertBefore(AsyncTcb *pos, AsyncTcb *node)
{
    node->prev = pos->prev;
    node->next = pos;
    pos->prev->next = node;
    pos->prev = node;
}

static inline void AsyncList_Remove(AsyncTcb *node)
{
    node->prev->next = node->next;
    node->next->prev = node->prev;
    node->next = node->prev = node;
}

/* ---------------- 内核对象 ---------------- */

#define ASYNC_FLAG_ALLOC 0x1u /* 入口需要分配堆帧 */
#define ASYNC_FLAG_FREE 0x2u  /* 退出需要释放堆帧 */
#define ASYNC_FLAG_RUN 0x4u   /* 本次进入需要运行函数体 */

typedef struct AsyncTimer AsyncTimer;
typedef struct AsyncTimerQueue AsyncTimerQueue;

typedef struct {
    /* 只读时间（与私有区前两项保持一致） */
    volatile AsyncTime current_time;
    volatile AsyncTime max_loop_cost;

    /* 以下字段被 Thumb-1 汇编按 offsetof 访问，需保持在 124 字节以内。 */
    AsyncTcb *running;
    AsyncReg stack_base; /* 共享栈边界：asyncFast 入口会下移，退出恢复 */
    AsyncCoroutineScope *fast_top; /* 当前最内层 asyncFast 作用域（LIFO） */
    unsigned flags;      /* 协程入口/退出标志（ASYNC_FLAG_*） */

    volatile AsyncTime next_time;     /* 下一 tick 软件时钟（低字携带高字标记） */
    volatile uint32_t time_retries;   /* 时间戳边界重读计数（调试） */
    volatile uint32_t time_fallbacks; /* 时间戳退化到 tick 起点次数（调试） */

    size_t timer_freq_khz;
    size_t timer_cycle;
    volatile uint16_t *timer_cnt;
    void (*timer_cleanup)(void);

    AsyncTcb system; /* 系统任务伪 TCB（运行队列哨兵） */

    AsyncTimerQueue *timers;
    AsyncWakeQueue wake; /* 中断唤醒环 */
    AsyncWaitable *wait_head; /* 挂起中的等待对象链表（任务上下文维护） */

    AsyncReg callee_frame;
    size_t callee_frame_size;

    volatile int exit;

    struct {
        unsigned started : 1;
        unsigned irq_nesting : 8;
    } state;
} AsyncKernel;

extern AsyncKernel async_kernel;

/* ---------------- 调试跟踪（弱符号，默认空实现） ---------------- */

void Async_DebugHook(uint32_t event, uint32_t a, uint32_t b);

/* ---------------- 调度器内部接口 ---------------- */

/** 当前任务 TCB（挂起内联函数使用）。 */
AsyncTcb *AsyncScheduler_Current(void);

void AsyncScheduler_RunLoop(void) __attribute__((noreturn));
void AsyncScheduler_YieldCurrent(void);
void AsyncScheduler_BlockCurrent(void);
void AsyncScheduler_TaskExit(void) __attribute__((noreturn));
AsyncTcb *AsyncScheduler_NextRunnable(void);
AsyncTcb *AsyncScheduler_PickNext(void);
void AsyncContext_SwitchTo(AsyncTcb *next) __attribute__((noreturn));

/** 把任务插回运行队列（任务上下文；唤醒/超时使用）。 */
void AsyncScheduler_ReadyTask(AsyncTcb *tcb);

/** 中断安全：把唤醒事件推入唤醒环；返回 false 表示环满（已置 overflow）。 */
bool AsyncScheduler_PushWakeFromIsr(AsyncWaitable *waitable, uint32_t epoch);

/** 任务上下文：处理一个唤醒事件（校验 epoch/状态并送回运行队列）。 */
void AsyncScheduler_WakeWaitable(AsyncWaitable *waitable, uint32_t epoch);

/** 任务上下文：消费中断唤醒环，必要时扫描等待链表兜底。 */
void AsyncScheduler_DrainWakeQueue(void);

/** 处理已到期软件定时器。 */
void AsyncScheduler_HandleExpired(void);

/** 时间：tick 中断处理 / 时间基准状态。 */
void AsyncTime_TickHandler(void);
bool Async_TimebaseRegistered(void);

/* ---------------- 协程帧管理 ---------------- */

AsyncReg AsyncCoroutine_EnterHelper(AsyncCoroutineScope *scope, AsyncReg sp);
void AsyncCoroutine_ExitHelper(AsyncCoroutineScope *scope);

#endif /* ASYNC_INTERNAL_H */
