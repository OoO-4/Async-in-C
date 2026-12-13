/**
 * @file async_internal.h
 * @brief 内核内部定义（不对应用公开）。测试代码可包含本文件以便单测纯逻辑。
 */
#ifndef ASYNC_INTERNAL_H
#define ASYNC_INTERNAL_H

#include "async/async.h"

/* ---------------- 寄存器/屏障辅助 ---------------- */

#if defined(__arm__) || defined(__thumb__) || defined(__ARM_ARCH)

#if defined(__ARM_FP) && (__ARM_FP > 0)
#define ASYNC_CLOBBER_FPU , "d0", "d1", "d2", "d3", "d4", "d5", "d6", "d7", \
                          "d8", "d9", "d10", "d11", "d12", "d13", "d14", "d15"
#else
#define ASYNC_CLOBBER_FPU
#endif

/* 强制编译器把所有可失联寄存器落栈（只保留帧指针 r7）。 */
#define ASYNC_CLOBBER_ALL                                                   \
    "r0", "r1", "r2", "r3", "r4", "r5", "r6", "r8", "r9", "r10", "r11",      \
        "r12", "r14" ASYNC_CLOBBER_FPU, "memory"

static inline void Async_ClobberRegisters(void)
{
    __asm__ volatile("" ::: ASYNC_CLOBBER_ALL);
}

#else /* 主机仿真：无寄存器约束 */

#define ASYNC_CLOBBER_ALL "memory"

static inline void Async_ClobberRegisters(void)
{
    __asm__ volatile("" ::: "memory");
}

#endif

/* 获取/设置帧指针与栈指针由 port 提供；上下文切换见 async_context.c。 */

/* 挂起当前执行流：保存 FP 与恢复地址，交回调度器。 */
#define ASYNC_CAT2(a, b) a##b
#define ASYNC_CAT(a, b) ASYNC_CAT2(a, b)
#define ASYNC_RESUME_LABEL ASYNC_CAT(async_resume_, __LINE__)

#define ASYNC_SUSPEND()                                         \
    do {                                                        \
        AsyncTcb *async_self__ = async_kernel.running;          \
        async_self__->frame = AsyncPort_ReadFP();               \
        if (!async_self__->frame) {                             \
            goto ASYNC_RESUME_LABEL;                            \
        }                                                       \
        async_self__->pc = (void *)(1 + (uintptr_t) && ASYNC_RESUME_LABEL); \
        AsyncScheduler_BlockCurrent();                          \
    ASYNC_RESUME_LABEL:                                         \
        Async_ClobberRegisters();                               \
    } while (0)

/* ---------------- 任务控制块 ---------------- */

/* 注意：前四个字段顺序是汇编切换代码的偏移依赖，勿调整。 */
struct AsyncTcb {
    AsyncTcb *next;        /* +0 */
    AsyncTcb *prev;        /* +4 */
    AsyncReg frame;        /* +8  帧指针 */
    void *pc;              /* +12 恢复地址 */
    AsyncTaskFn fn;        /* 任务函数 */
    AsyncReg stack_base;   /* 栈帧协程：进入时栈指针 */
    size_t frame_size;     /* 栈帧协程：栈段大小 */
    uint8_t heap;          /* 1=堆 TCB（结束要 free） */
};

/* 循环双向链表（哨兵由 system TCB 充当；这里用 head 指针形式）。 */
static inline void AsyncList_Init(AsyncTcb *head)
{
    head->next = head;
    head->prev = head;
}

static inline int AsyncList_Empty(const AsyncTcb *head) { return head->next == head; }

static inline void AsyncList_InsertBefore(AsyncTcb *pos, AsyncTcb *node)
{
    node->prev = pos->prev;
    node->next = pos;
    pos->prev->next = node;
    pos->prev = node;
}

static inline void AsyncList_InsertAfter(AsyncTcb *pos, AsyncTcb *node)
{
    node->next = pos->next;
    node->prev = pos;
    pos->next->prev = node;
    pos->next = node;
}

static inline void AsyncList_Remove(AsyncTcb *node)
{
    node->prev->next = node->next;
    node->next->prev = node->prev;
    node->next = node->prev = node;
}

/* ---------------- 内核对象 ---------------- */

/* 协程入口/退出标志（与 public async_coroutine.h 的 ASYNC_SCOPE_* 位定义一致） */
#define ASYNC_FLAG_ALLOC 0x1u /* 入口需要分配堆帧 */
#define ASYNC_FLAG_FREE 0x2u  /* 退出需要释放堆帧 */
#define ASYNC_FLAG_RUN 0x4u   /* 本次进入需要运行函数体 */

typedef struct AsyncTimer AsyncTimer;
typedef struct AsyncTimerQueue AsyncTimerQueue;

typedef struct {
    /* 只读时间（与私有区前两项保持一致） */
    volatile AsyncTime current_time;
    volatile AsyncTime max_loop_cost;

    /* 以下三项被 Thumb-1 汇编按固定偏移访问，必须保持在 124 字节以内。 */
    AsyncTcb *running;
    AsyncReg stack_base; /* 异步帧迁移基准 */
    unsigned flags;      /* 协程入口/退出标志（ASYNC_FLAG_*） */

    volatile uint32_t time_seq;       /* 时间戳 seqlock 序号（奇数=正在更新） */
    volatile uint32_t time_retries;   /* 时间戳读取重试计数（调试） */
    volatile uint32_t time_fallbacks; /* 时间戳兜底计数（调试） */

    size_t timer_freq_khz;
    size_t timer_cycle;
    volatile uint16_t *timer_cnt;
    void (*timer_cleanup)(void);

    AsyncTcb system;      /* 系统任务伪 TCB（常驻运行队列哨兵） */
    AsyncTcb run_head;    /* 运行队列哨兵（独立于 system，便于统一操作） */

    AsyncTcb *ready_head; /* ISR 就绪队列（单链表） */
    AsyncTcb *ready_tail;

    AsyncTimerQueue *timers;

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

/**
 * @brief 内部调试跟踪钩子：在任务切换/退出等关键点被调用，默认空实现。
 *
 * 调试固件可定义同名强符号覆盖它（例如打印 event + a/b 参数），用于定位
 * 调度异常；不参与公开 API。开销：每事件一次空函数调用（可被链接器内联删除）。
 */
void Async_DebugHook(uint32_t event, uint32_t a, uint32_t b);

/* ---------------- 调度器内部接口 ---------------- */

/** 启动第一个任务后的调度循环；进入前需已设置 system.frame/pc。 */
void AsyncScheduler_RunLoop(void) __attribute__((noreturn));

/** 把任务放回运行队列尾部（Yield 使用）。 */
void AsyncScheduler_YieldCurrent(void);

/** 阻塞当前任务（先从运行队列摘除），切换到下一可运行上下文。不返回。 */
void AsyncScheduler_BlockCurrent(void);

/** 任务函数返回时调用：摘除、按需释放，切换到下一任务。不返回。 */
void AsyncScheduler_TaskExit(void) __attribute__((noreturn));

/** 中断/任务上下文唤醒：把任务加入 ISR 就绪队列（内部加临界区）。 */
void AsyncScheduler_ReadyFromIsr(AsyncTcb *tcb);

/** 从就绪队列取出全部节点并并入运行队列（调度器上下文）。 */
void AsyncScheduler_MergeReady(void);

/** 取运行队列中下一个可运行任务（system 自身表示仅剩系统任务）。 */
AsyncTcb *AsyncScheduler_NextRunnable(void);

/** 选择下一个要切换到的上下文：优先运行队列下一个，否则 system。 */
AsyncTcb *AsyncScheduler_PickNext(void);

/** 上下文切换（汇编实现）。不返回。 */
void AsyncContext_SwitchTo(AsyncTcb *next) __attribute__((noreturn));

/** 唤醒等待对象（sync 内部使用；在中断/任务上下文均可）。 */
void Async_SchedulerWake(AsyncWaitable *waitable);

/** 时间：tick 中断处理（内部注册给硬件定时器）。 */
void AsyncTime_TickHandler(void);

/** 时间基准是否已注册。 */
bool Async_TimebaseRegistered(void);


/* ---------------- 协程帧管理（async_coroutine.c） ---------------- */

AsyncReg AsyncCoroutine_EnterHelper(AsyncCoroutineScope *scope, AsyncReg sp);
void AsyncCoroutine_ExitHelper(AsyncCoroutineScope *scope);

void AsyncCoroutine_EnterScope(AsyncCoroutineScope *scope);
void AsyncCoroutine_ExitScope(AsyncCoroutineScope *scope);
void AsyncCoroutine_EnterScopeFast(AsyncCoroutineScope *scope);
void AsyncCoroutine_ExitScopeFast(AsyncCoroutineScope *scope);

#endif /* ASYNC_INTERNAL_H */
