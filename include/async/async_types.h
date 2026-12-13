/**
 * @file async_types.h
 * @brief 公共基础类型。对外隐藏内核内部结构，只暴露句柄与枚举。
 */
#ifndef ASYNC_TYPES_H
#define ASYNC_TYPES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/** 系统时间戳：16.16 定点毫秒（高位整数毫秒，低 16 位小数毫秒）。 */
typedef uint64_t AsyncTime;

/** 通用寄存器宽度类型（保存 FP/SP 等）。 */
typedef uintptr_t AsyncReg;

/** 状态码。所有可失败接口返回该类型。 */
typedef enum {
    ASYNC_OK = 0,        /**< 成功 */
    ASYNC_ERR_PARAM,     /**< 参数非法 */
    ASYNC_ERR_NOMEM,     /**< 内存不足 */
    ASYNC_ERR_STATE,     /**< 状态非法（重复初始化等） */
    ASYNC_ERR_CONTEXT,   /**< 调用上下文非法（如在中断里调用阻塞接口） */
} AsyncStatus;

/** 任务函数原型：无参数、无返回值。 */
typedef void (*AsyncTaskFn)(void);

/**
 * 条件回调：返回 true 表示等待条件成立。
 *
 * @param index 事件序号：0 表示挂起前的初始检查；1..N 表示第 index 个 Subject 触发。
 *              多条件等待时应对 index 使用 switch-case（整型常量可生成 O(1) 查表跳转）；
 *              不要用指针作为 switch 值，编译器无法生成跳转表。
 * @param user  用户在 Async_WaitInstall 时登记的用户上下文（整型，可存指针）。
 *
 * 注意：可能在中断上下文执行（见 async_sync.h），必须短小、无阻塞。
 */
typedef bool (*AsyncConditionFn)(size_t index, size_t user);

/** 任务控制块静态存储：用于无堆环境下的 Async_TaskCreateStatic。 */
typedef struct {
    uintptr_t words[8]; /**< 内部存储，容量足够容纳一个 TCB */
} AsyncTcbStorage;

/** 硬件时间戳采样：seqlock 保护的三域采样（见 async_time.h 的域划分说明）。 */
typedef struct {
    uint32_t seq_before; /**< 采样前序号（奇数表示 tick 中断正在更新，必须重试） */
    uint32_t low;        /**< 软件时钟低 32 位（bit[16:31] 为软件高速域） */
    uint32_t high;       /**< 软件时钟高 32 位（bit[32:63] 为长期域） */
    uint16_t counter;    /**< 硬件计数器（bit[0:15] 为硬件域，tick 内小数） */
    uint32_t seq_after;  /**< 采样后序号 */
    bool valid;          /**< false 表示采样期间检测到 tick 竞争（已含兜底值） */
} AsyncTimeBase;

/* 内部类型：外部仅作为句柄/存储使用，字段不公开。 */
typedef struct AsyncTcb AsyncTcb;
typedef struct AsyncSubject AsyncSubject;
typedef struct AsyncWaitable AsyncWaitable;

#endif /* ASYNC_TYPES_H */
