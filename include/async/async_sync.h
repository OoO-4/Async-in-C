/**
 * @file async_sync.h
 * @brief 等待与通知：Subject/Observer 事件源 + Waitable 等待对象。
 *
 * 语义：
 * - Subject 是事件源，可被任务或中断 Notify；
 * - 任务先 Async_WaitInstall() 把等待对象绑定到若干 Subject 与条件回调，
 *   之后 Async_Wait[At/For]() 挂起直到条件成立或超时；
 * - 条件回调在 Notify 的调用上下文执行（**可能在中段上下文**，必须短小、无阻塞）；
 * - 同一个等待对象可重复使用：每次 Wait 返回后自动重新装填，直到 Async_WaitUninstall()。
 */
#ifndef ASYNC_SYNC_H
#define ASYNC_SYNC_H

#include "async_config.h"
#include "async_types.h"

/** 观察者节点（等待对象的内部字段，用户不要直接操作）。 */
typedef struct AsyncObserver {
    struct AsyncObserver *next;         /**< 内部 */
    struct AsyncObserver *prev;         /**< 内部 */
    struct AsyncWaitable *owner;        /**< 内部：所属等待对象 */
} AsyncObserver;

/** 事件源：可为空实现，也可携带用户数据指针（Condition 里读取）。 */
typedef struct AsyncSubject {
    AsyncObserver *head; /**< 内部：观察者链头 */
    AsyncObserver *tail; /**< 内部：观察者链尾 */
    void *user;          /**< 用户数据，Async_Notify 不修改它 */
} AsyncSubject;

/** 等待对象：用户直接声明变量即可（无需宏）。 */
typedef struct AsyncWaitable {
    AsyncConditionFn condition; /**< 条件回调：参数为（事件序号, 用户上下文） */
    size_t user;                /**< 传给 condition 的用户上下文（整型，可存指针） */
    AsyncTcb *volatile task;    /**< 内部：挂起中的任务 */
    struct AsyncTimer *timer;   /**< 内部：当前超时节点（无则 NULL） */
    volatile uint8_t state;     /**< 内部：等待状态机 */
    uint8_t count;              /**< 内部：已绑定的 Subject 数量 */
    AsyncObserver observers[ASYNC_WAIT_MAX_SUBJECTS]; /**< 内部：观察者节点存储 */
} AsyncWaitable;

/** @brief 初始化 Subject（可携带用户数据指针 user，可为 NULL）。 */
void AsyncSubject_Init(AsyncSubject *subject, void *user);

/**
 * @brief 通知事件源：对每个观察者执行条件回调，成立则把等待任务放回就绪队列。
 * @note 可在任务或中断上下文调用；条件回调在调用者上下文同步执行。
 */
void Async_Notify(AsyncSubject *subject);

/**
 * @brief 绑定等待对象：条件回调 + 用户上下文 + 若干事件源。
 * @param waitable 等待对象（任务内静态/局部变量均可）
 * @param condition 条件回调：bool (*)(size_t index, size_t user)。
 *                  index=0 为挂起前初始检查，1..count 为对应 Subject 触发；
 *                  多条件等待对 index 用 switch-case 可生成 O(1) 跳转表。
 * @param user 传给条件回调的用户上下文（整型；可放指针）
 * @param subjects 事件源数组（可为 NULL 表示只等超时）
 * @param count 事件源个数（0 ~ ASYNC_WAIT_MAX_SUBJECTS）
 * @retval ASYNC_OK / ASYNC_ERR_PARAM / ASYNC_ERR_CONTEXT
 */
AsyncStatus Async_WaitInstall(AsyncWaitable *waitable, AsyncConditionFn condition, size_t user,
                              AsyncSubject *const *subjects, size_t count);

/** @brief 解绑等待对象（任务上下文；未挂起时调用）。 */
void Async_WaitUninstall(AsyncWaitable *waitable);

/** @brief 挂起当前任务，直到条件成立（任务上下文）。 */
void Async_Wait(AsyncWaitable *waitable);

/** @brief 挂起当前任务，直到条件成立或到达绝对时刻（任务上下文）。 */
void Async_WaitAt(AsyncWaitable *waitable, AsyncTime deadline);

/** @brief 挂起当前任务，直到条件成立或经过指定时长（任务上下文）。 */
void Async_WaitFor(AsyncWaitable *waitable, AsyncTime duration);

#endif /* ASYNC_SYNC_H */
