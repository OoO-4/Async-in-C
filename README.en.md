# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-tasking code in **plain C synchronous style**:
> **cooperative scheduling + on-demand private per-task stacks + force-inlined suspension points**,
> targeting single-core Cortex-M (Thumb), with **no interrupt masking and no hardware atomics**
> in the context-switch/synchronization paths.

**Status: experimental prototype (v0.2.0-dev, branch `refactor/v2.2`) — not production ready.**
`main` keeps v1, `refactor/v2` keeps the previous v2, `legacy/` keeps v1 sources.

| Area | Status |
| --- | --- |
| Cooperative scheduling / context switch | ✅ saves/restores SP, FP, PC; runtime-verified on QEMU M3 |
| Private per-task stacks | ✅ heap tasks allocate on demand; static tasks provide their own stack |
| Suspension points (Yield/Wait/WaitAt/WaitFor) | ✅ header macros force-inlined; save the coroutine's own FP/PC/SP |
| Wait/notify (Subject + Waitable) | ✅ ISR only pushes to a lock-free wake ring; lists handled in task context |
| Software timers | ✅ host tests + QEMU timeout/combined-wait runtime tests |
| System clock | ✅ lock-free 3-domain multi-read, branchless record, no rollback (49M reads on QEMU) |
| Compilers | ✅ arm-none-eabi-gcc and Zig/clang both pass the QEMU runtime test |
| HW performance / footprint / FreeRTOS comparison | ⏳ benchmark firmware updated; ST-LINK USB currently unavailable, retest pending |
| Build/test | ✅ host, GCC/Zig matrices, four QEMU test suites; CI pending |

## 1. Design goals

- **Cooperative scheduling**: switch only at explicit suspension points; no ISR context switches;
- **On-demand private stacks**: heap tasks get a private stack (default 512 B, configurable);
  static tasks provide one. No static per-task reservation, no cross-task stack sharing/migration;
- **Synchronous syntax**: `Async_WaitFor(&w, Async_Ms(500))` looks blocking but saves SP/FP/PC and suspends;
- **No interrupt masking / no hardware atomics**: ISR side only sets software flags/pushes to a lock-free
  wake ring; run queue, wait list and timer queue are manipulated in task context only;
- **Unified waiting**: condition/timeout/combined waits share waitables and software timers;
- **Portable**: CPU/compiler specifics live in `port/`; no CMSIS/HAL dependency.

## 2. Cost model

| Operation | Heap | Stack copy | Notes |
| --- | --- | --- | --- |
| Heap task creation | TCB + private stack | no | `ASYNC_TASK_STACK_SIZE`, default 512 B |
| Context switch / Yield | no | no | SP/FP/PC save+restore, O(1) |
| Wait suspend / notify wake | no | no | O(1) list ops; ISR pushes wake-ring entry |
| Timed / combined wait | no | no | O(1) unordered insert + on-demand merge sort |
| `Async_Now()` | no | no | 4 reads + decode; <1 ms boundary degradation, never backwards |

## 3. Repository layout

```
include/async/   public API (async.h entry; suspension macros in async_inline.h)
src/             scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M port (Thumb-1/2; SP/FP/PC, barriers)
port/host/       host port for unit tests
tests/host/      219 host checks
tests/compile/   GCC matrix 35/35 and Zig/clang matrix 30/30
tests/qemu/      board harness / scheduler+waits runtime (GCC + Zig) / timestamp race
examples/bench/     STM32H750 DWT benchmark (switch/waits/cache on-off)
tools/           toolchain installer, ST-LINK debug script
examples/        STM32H750 example (still v1, migration in progress)
legacy/          v1 sources for reference
```

## 4. Quick start

Requirements: arm-none-eabi-gcc or Zig/clang with `-fno-omit-frame-pointer`; suspension macros must be
used inside `async`/`asyncFast` task bodies; heap tasks need `malloc/free`; configure
`-DASYNC_TASK_STACK_SIZE=...` for private stacks.

```c
#include "async/async.h"

static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;               /* call g_tick_irq() in the 1 ms tick ISR */
}

static bool btn_cond(size_t index, size_t user) { return *(bool *)(uintptr_t)user; }

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

asyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);
        LED_Toggle();
    }
}
async_end

static void entry(void) { (void)Async_TaskCreate(app); }
int main(void) { Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL); Async_Start(entry); }
```

Static tasks need a caller-provided stack:

```c
static AsyncTcbStorage tcb;
static uintptr_t stack[ASYNC_TASK_STACK_SIZE / sizeof(uintptr_t)];
Async_TaskCreateStatic(&tcb, stack, sizeof(stack), task_fn);
```

## 5. Verified results

| Verification | Command | Result |
| --- | --- | --- |
| Host unit tests | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC compile matrix | `tests\compile\matrix-gcc.ps1` | 35/35 (M0/M0+/M3/M4/M7 × 7 sources) |
| Zig/clang compile matrix | `tests\compile\matrix.ps1` | 30/30 |
| QEMU scheduler+waits (GCC) | `tests\qemu\an385_lib\run.ps1` | **PASS**: concurrent Yield, Notify condition wait, timeout, combined wait, asyncFast, static TCB, migration task, debug info |
| QEMU scheduler+waits (Zig/clang) | `tests\qemu\an385_lib\run-zig.ps1` | **PASS** (clang code generation) |
| QEMU timestamp race | `tests\qemu\an385_time\run.ps1` | PASS: ~49M reads, 0 rollbacks |
| QEMU board harness | `tests\qemu\an385\run.ps1` | PASS |
| HW DWT/footprint/FreeRTOS | retest pending ST-LINK recovery | benchmark firmware updated (cache on/off, four cost classes) |


### 6.1 RAM/ROM footprint (same 16 KiB heap, 1 KiB task stacks, Cortex-M7)

| Item | Async v2.2 | FreeRTOS same logic |
| --- | --- | --- |
| `.text` | 4696 B | 6160 B |
| `.data` | 4 B | 12 B |
| `.bss` | 17288 B | 16768 B |
| Total | 21988 B | 22940 B |

> Measured with `arm-none-eabi-size` on RAM-loaded ELFs; application logic is close but not identical.
> Hardware timing (cache on/off, four wait classes) pending ST-LINK recovery.
## 6. Timestamp: lock-free 3-domain multi-read

Long-term bits[63:32], software-fast bits[31:16], hardware bits[15:0].
Reads never mask interrupts: fixed order `low_first → counter → low_second → high`.
Equal low words → precise fractional time; different → newest tick start (<1 ms error, **never backwards**).
`Async_Now()` retries at most 4 times; `Async_TimeRecord()` is branchless/loopless for deterministic capture.
Measured: ~49M reads, 0 rollbacks on QEMU.

## 7. Known limitations

1. Private stacks are fixed-size (no overflow detection/watermark yet);
2. `async` / `asyncFast` are semantically identical now (plain functions; macros kept for compatibility);
3. Static task API takes a caller-provided stack (signature changed);
4. HW cache on/off, switch/wait costs, RAM/ROM footprint and FreeRTOS comparison are prepared but pending
   because the local ST-LINK currently reports USB communication errors;
5. `examples/STM32H750VBTX` is still v1 API (migration in progress);
6. No priorities/tickless/semaphores; no CI/static analysis; `legacy/` pending cleanup.

## 8. Development and testing

```powershell
node tools/install-tools.mjs
. .\.tools\env.ps1
tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1
powershell -File tests\compile\matrix-gcc.ps1
.\tests\qemu\an385\run.ps1
.\tests\qemu\an385_lib\run.ps1        # GCC
.\tests\qemu\an385_lib\run-zig.ps1    # Zig/clang
.\tests\qemu\an385_time\run.ps1
.\examples\bench\h750\run.ps1            # hardware (after ST-LINK recovery)
```

Branching: `refactor/v2.2` (current), `refactor/v2` (previous), `main` (v1).

## 9. License

Apache License 2.0, see [LICENSE](LICENSE).
