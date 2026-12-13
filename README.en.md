# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-task programs using **plain C synchronous syntax**:
> a **stackful coroutine + cooperative scheduler kernel** for single-core Cortex-M targets,
> where reserving a fixed stack per task is too expensive.

**Project status: experimental prototype (v0.1-dev) — NOT production ready.**
The core mechanism runs on STM32H750, but defects remain, APIs may change, and there is no automated
test suite yet. Current focus: hardening the **`asyncFast` (no heap, no copy) main path** and portability.
See §3 and §8.

| Area | Status |
| --- | --- |
| Coroutine / context switch | ✅ usable (`asyncFast` is the main path; `async` is the heap-migration convenience path) |
| Cooperative scheduler | ⚠️ usable; concurrency protocol needs hardening |
| Wait / notify (Subject/Observer) | ⚠️ usable; interrupt-concurrency paths unverified |
| Software timers | ⚠️ usable; empty-list edge case is buggy |
| System clock | ⚠️ usable; memory ordering / monotonicity unverified |
| System-call interface | ➖ removed (see §6.4; implement your own in `Async_LoopHook` if needed) |
| Software atomics | ➖ removed (`Async_Atomic.h` / `AsyncAtomic.c` are no longer provided) |
| Build system / tests / CI | ❌ missing (toolchain ready, see [docs/TOOLS.md](docs/TOOLS.md)) |

---

## 1. What problem does it solve?

An RTOS trades real-time behaviour for preemption and a **fixed stack per task**: each task stack is
reserved for the worst case, every context switch goes through an exception, and memory blows up as the
task count grows.

This project takes a different path:

- **Cooperative scheduling**: switch only at explicit suspension points (`Yield` / `AsyncWait*`), never
  from an interrupt, which keeps switching close to lock-free;
- **No fixed per-task stack**: task frames are allocated / migrated on demand, so you no longer size
  stacks by hand;
- **Synchronous style**: `AsyncWaitAtFast(Timer, t)` reads like a blocking call but suspends the
  coroutine underneath, so you do not hand-write a state machine;
- **Unified waiting**: any number of task timeouts can be queued together without extra hardware timers.

## 2. A key clarification: this is *not* a stackless state machine

Many "coroutine" libraries (protothread-style) are **stackless state machines**: `yield` is just a
`switch` jump, and local variables do not survive across suspension points.

This project implements **stackful coroutines with movable frames** (similar to Emscripten Asyncify or
stack-copying coroutines):

- local variables **remain valid** across suspension points;
- a coroutine frame can be moved from the hardware stack to the heap and back at run time (`async`),
  or simply stay on the task stack (`asyncFast`);
- the cost is not in "switching": it is in **frame migration on entry / exit**, see the next section.

## 3. Cost model (important: do not conflate these)

| Operation | Heap | Stack copy | Notes |
| --- | --- | --- | --- |
| **Task switch** (`YieldFast`) | none | none | saves / restores only FP and PC; O(1), independent of task count |
| Wait suspend / event wakeup | none | none | list unlink / insert O(1); timed waits insert into the unordered list O(1) |
| `asyncFast` entry / exit | none | none | only records a boundary on the task stack; LIFO required |
| `async` entry / exit | maybe `malloc` | copies "not-yet-migrated stack" | designed for suspending across ordinary functions; cost scales with stack depth |
| `Yield()` | maybe `malloc` | yes | equivalent to one `async` migration; use `YieldFast()` on hot paths |
| Timeout expiry | none | none | unordered + ordered lists, merged on demand |

**Bottom line**: for the dominant embedded use case — many long-lived task flows — **`asyncFast` is the
important path**. `async` / `Yield` are convenience paths for "suspend across ordinary functions"; do not
count their entry / exit cost as switching cost.

## 4. Quick start

### 4.1 Requirements

- Compiler: **GCC (arm-none-eabi)** with `typeof`, statement expressions, `__VA_OPT__` (C2x),
  `__attribute__((cleanup))`, and nested functions. clang / IAR / Keil / armclang are not supported yet
  (nested functions in the example are the hard blocker, see §8).
- Compile flag: **`-fno-omit-frame-pointer` is mandatory** (the header also forces it via
  `#pragma GCC optimize`, but add it explicitly).
- Target: single-core **Cortex-M** (`__thumb__`). Cortex-M3 / M4F / M7 are verified with Zig/clang
  cross-compilation; **Cortex-M0 support is in progress** (the switch path now uses Thumb-1 encodable
  instructions, but a few Thumb-2-only instructions remain in the kernel).
- You must provide: a hardware timer and `malloc/free` (only the `async` path needs the latter).

### 4.2 Get the test toolchain (Windows, optional but recommended)

```powershell
# Portable install into .tools/ (no admin rights): QEMU / CMake / Ninja / Zig (arm-none-eabi-gcc subject to network)
node tools/install-tools.mjs
. .\.tools\env.ps1
```

Full tool list, QEMU machine choices and smoke-test records: [docs/TOOLS.md](docs/TOOLS.md).

### 4.3 Minimal wiring

```c
#include "Async.h"

// 1) Board timer setup: the kernel only needs "a callback + a readable 16-bit counter"
void TimerConfig(size_t Reload, void (*OS_Irq)(void))
{
    htim7.Instance->ARR = Reload;
    OS_Timer_Irq = OS_Irq;
    HAL_TIM_Base_Start_IT(&htim7);
}

// 2) Non-core board behaviour plugs in through the scheduler loop hook (watchdog, sampling, idle stats...)
void Async_LoopHook(void)
{
    HAL_WWDG_Refresh(&hwwdg1);
}

// 3) Tasks: prefer asyncFast (no heap, no copy)
asyncFast(void, blink_task, (void)) {
    AsyncWaitable_NewVal(Timer, 0);
    SetWaitObj(Timer, AlwaysTrue, );
    TimeStamp next = GetTimeStamp();
    while (true) {
        next += 500 << 16;                  // 500 ms (16.16 fixed point, see §6.3)
        AsyncWaitAtFast(Timer, next);
        HAL_GPIO_TogglePin(LED_GPIO_Port, LED_Pin);
    }
}
async_end

void Entry(void) {
    Async_RunTaskFast(blink_task);
}

int main(void) {
    HAL_Init();
    // 4) System clock: TimerFreq_kHz = counter clock in kHz; tick is fixed at 1 ms; range 1..65536
    Async_SetOSTimer(60000, (uint16_t*)&(htim7.Instance->CNT), TimerConfig, NULL);
    Async_Run(Entry);   // normally never returns
}
```

A complete runnable example lives in [examples/STM32H750VBTX](examples/STM32H750VBTX)
(CubeIDE project: button state machine + event consumer).

### 4.4 Usage constraints (read this)

- Inside `async` / `asyncFast` bodies the opening `{` is provided by the macro; close the function with
  `async_end`. IDE indentation may look odd; that is expected.
- **Never pass a pointer to a local variable of an ordinary function across a coroutine suspension
  point** (ordinary frames are not guaranteed to survive).
- **An `always_inline` failure changes runtime behaviour**: treat inline warnings as errors
  (`-Winline` / `-Werror=attributes`).
- `asyncFast` must exit strictly LIFO; the `async` path does not check `malloc` failures (known defect).
- When using nested functions inside a coroutine, call `asyncNestedFunction(fn)` to fix up the
  trampoline. That mechanism relies on GCC nested functions and writable code, and is fragile.
- Interrupt context may only call the ISR-safe subset (currently just `SubjectNotify`); task creation /
  wait APIs must not be called from interrupts.
- Calling `SubjectNotify` from an interrupt runs user `Condition` callbacks synchronously in interrupt
  context; keep them extremely short.

## 5. Current API surface (headers are authoritative)

Public interfaces live in [Inc/Async_Staticinline.h](Inc/Async_Staticinline.h) (macros / inlines) and
[Inc/Async_Function.h](Inc/Async_Function.h) (functions):

| Group | Interfaces |
| --- | --- |
| Start / scheduling | `Async_Run`, `Async_RunTask`, `Async_RunTaskFast`, `Async_SetOSTimer`, `Async_LoopHook` |
| Coroutine definition | `async`, `asyncFast`, `async_end`, `asyncNestedFunction` |
| Switching | `Yield`, `YieldFast` |
| Waiting | `AsyncWaitable_NewVal`, `SetWaitObj`, `AsyncWaitFast`, `AsyncWaitAtFast`, `AsyncWaitForFast` |
| Notification | `Subject(_Ty)`, `SubjectNotify` |
| Time | `GetTimeStamp`, `GetTimeStampBase`, `DecodeTimeStampBase` |
| Internal (visible in headers, do not call) | `__ResetWaitObj`, `__SetWaitObj`, `__RunTask`, `__TestAndReady` |

## 6. Design notes

### 6.1 Context switching

Switching is two steps: save the current FP into its TCB, then restore FP from the next TCB and jump to
its PC (see `__RunTask` in [Src/AsyncScheduler.c](Src/AsyncScheduler.c)). Registers are forced to spill at
suspension points through the `InvalidateRegisters()` clobber list, so no per-register save is needed.

For Thumb-1 (Cortex-M0) compatibility, the jump does not use `ldr pc, [Rn, #imm]`; it uses
`ldr r0, [r0, #imm]` followed by `mov pc, r0` (Thumb-1 cannot encode the former with PC as destination).

### 6.2 Waiting and notification

- A `Subject` is an observer list; a task registers on one or more Subjects via `SetWaitObj`;
- the notifier (task or ISR) calls `SubjectNotify`; the kernel evaluates each observer's user `Condition`
  and puts the task back on the ready queue when it is true;
- timed waits go to an "unordered" list and are merged with the "ordered" list on expiry;
- an observer entry overlays the low byte(s) of its pointer with the `Claimed` / `Contested` flags. For
  this reason **`__ResumeContext_Typedef` is declared `aligned(4)`**: a valid TCB pointer can never have
  its lowest byte equal `0xFF` (-1), so `-1` safely means "already claimed", distinguishing pointer from
  flags without hardware atomic instructions.

### 6.3 System clock

- `TimeStamp` is a 64-bit **16.16 fixed-point** millisecond counter (1 LSB = 1/65536 ms ≈ 15.26 ns);
- software maintains 64-bit `CurrentTime + NextTick`, while a 16-bit hardware counter adds sub-tick
  resolution;
- `GetTimeStampBase` + `DecodeTimeStampBase` provide a "read twice to avoid tearing, decode later" API;
- known issue: memory ordering relies on compiler barriers only; monotonicity and worst-case error are
  unverified.

### 6.4 Non-core extension point: `Async_LoopHook`

The kernel no longer contains any system-call / deferred-call queue (the old `SVC`, `SystemCalls` and
`SyscallQueue` were removed). If you need such behaviour (registering an action in an ISR and running it
in scheduler context, or periodic board work), implement it on the application side:

```c
void Async_LoopHook(void)
{
    // Called in "system task" context on every scheduler poll (not in interrupt context)
    HAL_WWDG_Refresh(&hwwdg1);
    MyDeferredCall_Drain();   // custom: drain actions registered from ISRs
}
```

Constraints: must be very short, must not block / suspend, must not call task APIs. The default
implementation is empty (weak symbol).

## 7. Implemented / not yet

**Implemented**
- Cooperative scheduler + ready queue + idle wait (`__WFI`, entry condition has a defect)
- `asyncFast` on-stack coroutines (no heap, no copy)
- `async` frame-migration coroutines (heap, copy on entry / exit)
- Subject/Observer notifications + timed waits + timeout merge sort
- 16.16 fixed-point system clock and hardware-counter decoding
- Scheduler loop hook `Async_LoopHook` (entry point for watchdog, deferred calls, board level work)

**Not yet**
- Safe (non-Fast) wait APIs (`AsyncWait` etc.)
- Failure returns from `Async_RunTask`, `malloc` failure handling
- Priorities, tickless low power, no-heap static frame pool, event groups / semaphores / other primitives
- Build system, unit tests, CI, host simulation, benchmarks

## 8. Known issues (summary)

1. `TimeoutInMS()` dereferences timer lists that may be empty; on H7 the read lands in ITCM and returns 0,
   which masks the bug at the cost of never entering `__WFI` while idle.
2. The ready queue's cross-ISR producer / consumer uses an unbounded spin and a race window; list
   corruption is possible under interrupt pressure.
3. The `Claimed/Contested` protocol lacks an atomic state machine and formal description (it relies on the
   alignment rule in §6.2).
4. `malloc` return values are not checked.
5. Timestamp / queue cross-context synchronisation uses compiler barriers only.
6. The example project contains a **copy** of the library (currently kept in sync with the root;
   ideally it should reference the library directly).
7. **Cortex-M0 support in progress**: the switch path now uses Thumb-1 encodable instructions, but a few
   Thumb-2-only instructions / literal-pool range issues remain.

## 9. Repository layout

```
Inc/                 public headers (Async.h is the entry point)
Src/                 kernel implementation (AsyncScheduler.c)
examples/
  STM32H750VBTX/     CubeIDE example (contains a copy of the library, see §8.6)
docs/
  TOOLS.md           test toolchain list and usage
tools/
  install-tools.mjs  portable installer for the test toolchain into .tools/
```

## 10. Contributing and license

What this project needs most right now is **making the mechanism verifiable** (host simulation + QEMU +
unit tests) and **fixing implicit assumptions in concurrency / real-time behaviour**, rather than adding
more features. Issues and PRs are welcome; see [docs/TOOLS.md](docs/TOOLS.md) for the test toolchain.

Apache License 2.0 — see [LICENSE](LICENSE).
