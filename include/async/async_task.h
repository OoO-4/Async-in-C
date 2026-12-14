/**
 * @file async_task.h
 * @brief 任务与调度器生命周期。
 *
 * 协作式调度：任务只在显式调用等待 / Yield 接口时切换；任务函数返回即任务结束。
 * 任务函数使用 Async / AsyncFast 宏（见 async_coroutine.h）定义。
 */
#ifndef ASYNC_TASK_H
#define ASYNC_TASK_H

#include "async_types.h"

/**
 * @brief 启动调度器（不返回）。
 * @param entry 入口任务：由它创建其余任务后返回即可。
 * @note 调用前需已完成 Async_SetTimebase()；本函数会初始化内核并进入调度循环。
 * @note `ASYNC_ENABLE_HEAP=0` 时用内部静态 bootstrap + 入口 wrapper 启动 entry；
 *       entry 应为 AsyncFast 或普通返回函数（Async 帧迁移不可用）。
 */
void Async_Start(AsyncTaskFn entry) __attribute__((noreturn));

/**
 * @brief 创建一个堆上 TCB 的任务（无固定任务栈；async 入口自动分配堆帧）。
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_NOMEM / ASYNC_ERR_STATE
 * @note 仅任务上下文调用；需要 ASYNC_ENABLE_HEAP。
 */
AsyncStatus Async_TaskCreate(AsyncTaskFn fn);

/**
 * @brief 创建 AsyncFast 快速任务：TCB 在该任务的入口 wrapper 栈帧中定义（每任务一次）。
 *
 * 对应 v1 的 `Async_RunTaskFast`：入口 wrapper 帧持有 TCB，所有嵌套协程层共享；
 * 每层协程作用域/帧仍由协程宏独立定义。创建时需要一个临时堆 TCB，任务开始执行时
 * 迁移到入口 wrapper 帧并释放旧堆 TCB。`fn` 应为 AsyncFast 任务函数（或普通返回函数）；
 * 不要用于 Async 任务（Async 入口会把入口 wrapper 帧迁移到堆）。
 *
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_NOMEM / ASYNC_ERR_STATE
 * @note 仅任务上下文调用；需要 ASYNC_ENABLE_HEAP。
 */
AsyncStatus Async_TaskCreateFast(AsyncTaskFn fn);

/**
 * @brief 无堆创建快速任务：用调用者提供的静态 TCB 作为入口迁移前的 bootstrap。
 *
 * 任务开始执行时，入口 wrapper 把 bootstrap TCB 迁移到自己的栈帧；任务运行/挂起期间
 * 使用栈上 TCB，bootstrap 静态存储不再被内核引用（不 free，可在任务开始后复用）。
 * 全程不调用 malloc/free，适用于 `ASYNC_ENABLE_HEAP=0` 的完全无堆场景。
 *
 * @param bootstrap 调用者提供的 bootstrap TCB 存储（生命周期覆盖到任务开始执行）
 * @param fn 任务函数（AsyncFast、普通返回函数或裸汇编入口；不能是 Async 任务）
 * @retval ASYNC_OK / ASYNC_ERR_PARAM / ASYNC_ERR_CONTEXT
 */
AsyncStatus Async_TaskCreateFastStatic(AsyncTcbStorage *bootstrap, AsyncTaskFn fn);

/**
 * @brief 用调用者提供的静态 TCB 存储创建任务（无堆 TCB；async 帧仍按需堆分配）。
 * @param storage 由调用者提供的 TCB 存储（生命周期必须覆盖任务存续期）
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_PARAM / ASYNC_ERR_CONTEXT
 */
AsyncStatus Async_TaskCreateStatic(AsyncTcbStorage *storage, AsyncTaskFn fn);

/**
 * @brief 调度循环钩子（弱符号，应用可覆盖）。
 *
 * 每次调度器轮询时在系统任务上下文调用，用于看门狗、板级轮询、
 * 以及实现“中断登记动作、调度上下文执行”的延迟调用等非核心功能。
 * 必须极短、不可阻塞/挂起。
 */
void Async_LoopHook(void);

/**
 * @brief 空闲钩子（弱符号，应用可覆盖）。仅在没有可运行任务、即将睡眠时调用。
 */
void Async_IdleHook(void);

/**
 * @brief 致命错误处理（弱符号，应用可覆盖）。默认关闭中断并死循环。
 * @param reason 错误码（作为诊断值保存）
 */
void Async_PanicHook(AsyncStatus reason) __attribute__((noreturn));

/**
 * @brief 调试信息快照（只读；便于 GDB/串口打印当前内核状态）。
 *
 * 用法：任务中 `AsyncDebugInfo info; Async_GetDebugInfo(&info);`
 * 或 GDB 里直接看全局 `async_kernel` 的对应字段（内部头文件 define 后可见）。
 */
typedef struct {
    AsyncTcb *running;      /**< 当前运行任务（系统任务为内部哨兵） */
    uint32_t ready_count;   /**< ISR 就绪队列长度 */
    uint32_t run_count;     /**< 运行队列中的任务数（不含系统哨兵） */
    uint32_t timer_count;   /**< 挂起的软件定时器数量 */
    uint32_t tick_ms;       /**< 系统运行毫秒数（Async_Now 整数部分） */
    uint32_t time_retries;  /**< 时间戳 seqlock 重试次数 */
    uint32_t time_fallbacks;/**< 时间戳兜底次数（应接近 0） */
    bool started;           /**< 调度器是否已启动 */
} AsyncDebugInfo;

/** @brief 获取调试信息快照（任务/中断上下文均可，开销极小）。 */
void Async_GetDebugInfo(AsyncDebugInfo *info);

/** @brief 触发致命错误（参数/上下文非法等）。 */
void Async_Panic(AsyncStatus reason) __attribute__((noreturn));

#endif /* ASYNC_TASK_H */
