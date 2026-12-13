/**
 * @file async_internal_types.h
 * @brief 内核对象布局（公开但属于内部实现，应用不要依赖字段顺序）。
 *
 * 挂起点需要强制内联到协程函数体内，直接保存"当前协程帧"的 FP/PC，
 * 因此 TCB 与软件定时器节点必须对头文件可见（v1 同样做法）。
 * 用户接口仍以 async.h 的函数/宏为准。
 */
#ifndef ASYNC_INTERNAL_TYPES_H
#define ASYNC_INTERNAL_TYPES_H

#include "async_config.h"
#include "async_types.h"

/** 任务控制块（字段顺序被汇编切换代码按 offsetof 依赖，勿随意调整）。 */
struct AsyncTcb {
    AsyncTcb *next;      /**< 运行/等待链表后继 */
    AsyncTcb *prev;      /**< 运行/等待链表前驱 */
    AsyncReg frame;      /**< 帧指针（r7），挂起时保存 */
    void *pc;            /**< 恢复地址（带 Thumb 位） */
    AsyncReg sp;         /**< 恢复时的栈指针（0=新任务，沿用当前 SP） */
    AsyncTaskFn fn;      /**< 任务函数 */
    AsyncReg stack_base; /**< 栈帧协程进入时的栈基准 */
    size_t frame_size;   /**< 栈帧协程迁移段大小 */
    uint8_t heap;        /**< 1=堆 TCB（结束需释放） */
    void *stack_mem;     /**< 私有栈基址（堆任务退出时释放；静态任务为 NULL） */
    size_t stack_size;   /**< 私有栈大小（字节） */
};

/** 软件定时器节点（内嵌在 Waitable 中，随等待对象持久化）。 */
struct __attribute__((aligned(8))) AsyncTimer {
    struct AsyncTimer *next;
    struct AsyncTimer *prev;
    AsyncTime deadline;
    AsyncWaitable *waitable;
    struct AsyncTimerQueue *owner;
    uint8_t list; /**< 0=不在队列 1=无序 2=有序 */
};

#endif /* ASYNC_INTERNAL_TYPES_H */
