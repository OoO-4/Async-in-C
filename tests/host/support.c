/**
 * @file support.c
 * @brief 主机测试支撑：定义内核对象符号（被测纯逻辑模块引用它）。
 */
#include "async_internal.h"

AsyncKernel async_kernel;

/* 主机测试不运行调度器，以下符号仅为链接安全（不会被调用）。 */
__attribute__((weak)) void Async_LoopHook(void) { }
__attribute__((weak)) void Async_IdleHook(void) { }
