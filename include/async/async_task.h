/**
 * @file async_task.h
 * @brief 任务与调度器生命周期。
 *
 * 协作式调度：任务只在显式调用等待 / Yield 接口时切换；任务函数返回即任务结束。
 * 推荐使用 ASYNC_TASK / ASYNC_TASK_FAST 宏（见 async_coroutine.h）定义任务。
 */
#ifndef ASYNC_TASK_H
#define ASYNC_TASK_H

#include "async_types.h"

/**
 * @brief 启动调度器（不返回）。
 * @param entry 入口任务：由它创建其余任务后返回即可。
 * @note 调用前需已完成 Async_SetTimebase()；本函数会初始化内核并进入调度循环。
 */
void Async_Start(AsyncTaskFn entry) __attribute__((noreturn));

/**
 * @brief 创建一个堆上 TCB 的任务（无固定栈，可跨任意函数挂起，见 async 宏）。
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_NOMEM / ASYNC_ERR_STATE
 * @note 仅任务上下文调用；需要 ASYNC_ENABLE_HEAP。
 */
AsyncStatus Async_TaskCreate(AsyncTaskFn fn);

/**
 * @brief 创建一个栈上 TCB 的任务（零堆分配，但必须 LIFO 结束）。
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_PARAM
 * @note 仅任务上下文调用，且创建者必须等待其结束（严格 LIFO）。
 */
AsyncStatus Async_TaskCreateFast(AsyncTaskFn fn);

/**
 * @brief 用调用者提供的存储创建任务（无堆分配）。
 * @param storage 由调用者提供的 TCB 存储（必须覆盖任务整个生命周期）
 * @param fn 任务函数
 * @retval ASYNC_OK / ASYNC_ERR_PARAM / ASYNC_ERR_CONTEXT
 */
AsyncStatus Async_TaskCreateStatic(AsyncTcb *storage, AsyncTaskFn fn);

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

/** @brief 触发致命错误（参数/上下文非法等）。 */
void Async_Panic(AsyncStatus reason) __attribute__((noreturn));

#endif /* ASYNC_TASK_H */
