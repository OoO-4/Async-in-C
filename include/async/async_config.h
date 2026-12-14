/**
 * @file async_config.h
 * @brief 编译期配置。所有可调项集中于此，避免散落在实现里。
 */
#ifndef ASYNC_CONFIG_H
#define ASYNC_CONFIG_H

/** 调试断言开关：1 打开（参数/上下文错误会触发 Async_Panic），0 关闭。 */
#ifndef ASYNC_ASSERT_ENABLE
#define ASYNC_ASSERT_ENABLE 1
#endif

/** 每个等待对象最多关联的 Subject 数量。 */
#ifndef ASYNC_WAIT_MAX_SUBJECTS
#define ASYNC_WAIT_MAX_SUBJECTS 4
#endif

/** 系统 tick 固定为 1 ms（协议的一部分，修改需同步修改时间换算）。 */
#define ASYNC_TICK_MS 1u

/** TimeStamp 小数位数：16 位（1 LSB = 1/65536 ms ≈ 15.26 ns）。 */
#define ASYNC_TIME_FRAC_BITS 16

/** 是否启用堆分配（async 入口自动堆帧与 Async_TaskCreate）。关闭后仅能用 asyncFast + 静态 TCB。 */
#ifndef ASYNC_ENABLE_HEAP
#define ASYNC_ENABLE_HEAP 1
#endif

/** 目标平台选择：由构建系统定义，port 层据此选择实现。 */
#ifndef ASYNC_PORT_CORTEX_M
#define ASYNC_PORT_CORTEX_M 1
#endif

/** AsyncFast 的 TCB 是否随任务帧放在共享栈（1）还是继续由堆分配（0）。
 *  开启后：任务首次进入 AsyncFast 时把堆 TCB 迁移到该任务栈帧内的 TCB 存储，并释放旧堆 TCB；
 *  退出时由 cleanup 完成调度器退出，TCB 随栈帧回收。仅支持以任务函数方式运行 AsyncFast。 */
#ifndef ASYNC_FAST_TCB_IN_STACK
#define ASYNC_FAST_TCB_IN_STACK 1
#endif

/* v2.3：async 任务按入口实际栈帧大小自动分配堆帧；asyncFast 使用共享栈。
 * 不再有每任务固定栈大小配置。 */

#endif /* ASYNC_CONFIG_H */
