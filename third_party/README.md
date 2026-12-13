# Third-party components

## FreeRTOS-Kernel

- Source: https://github.com/FreeRTOS/FreeRTOS-Kernel (obtained via `gh api` tarball, commit `f388a5c`)
- License: MIT (see `FreeRTOS-Kernel/LICENSE.md`)
- Vendored subset:
  - `tasks.c`, `list.c`, `queue.c`, `timers.c`, `event_groups.c`, `stream_buffer.c`
  - `include/*.h`
  - `portable/GCC/ARM_CM7/r0p1/` (STM32H750 benchmark)
  - `portable/GCC/ARM_CM3/` (optional QEMU functional check)
  - `portable/MemMang/heap_4.c`
- Used only by `examples/bench/freertos_h750` for same-logic performance/footprint comparison.
