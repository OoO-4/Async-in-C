# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-task programs using **plain C synchronous syntax**: a
> **stackful coroutine + cooperative scheduler kernel** for single-core Cortex-M (Thumb),
> with no fixed per-task stack requirement.

**Project status: experimental prototype (v0.2.0-dev, branch `refactor/v2`) — NOT production ready.**
This version is a layered rewrite: public API separated from kernel and port layer, zero CMSIS
dependency, Thumb-1 / Thumb-2 support, and functional comments on every external interface.
The `main` branch keeps the v1 implementation; `legacy/` keeps the v1 sources for reference.

| Area | Status |
| --- | --- |
| Cooperative scheduler / context switch | ✅ usable (switch saves/restores FP and PC only) |
| `asyncFast` stack-frame coroutine (no heap, no copy) | ✅ usable (strict LIFO exit) |
| `async` heap-frame migration coroutine (suspend across plain functions) | ⚠️ experimental (depends on compiler frame-pointer addressing, see §7) |
| Wait / notify (Subject + Waitable) | ✅ usable; integer condition callback enables O(1) jump tables |
| Software timers (unordered list + merge sort) | ✅ usable; covered by host tests |
| System clock (16.16 fixed point, 1 ms tick, 16-bit hardware counter) | ✅ usable |
| Port layer | ✅ Cortex-M and host implementations; no CMSIS/HAL dependency |
| Thumb core support | ✅ M0 / M0+ / M3 / M4 / M7 compile matrix passes |
| Build system / automated tests / CI | ⚠️ scripts provided (host tests, compile matrix, QEMU harness); CI pending |

---

## 1. Design goals

An RTOS trades real-time behaviour for preemption and a **fixed stack per task**. This project takes a
different path:

- **Cooperative scheduling**: switch only at explicit suspension points (`Async_Yield` / `Async_Wait*`),
  never from an interrupt;
- **No fixed per-task stack**: `asyncFast` uses frames on the shared stack; `async` migrates the active
  stack segment to the heap when suspension across ordinary functions is needed;
- **Synchronous style**: `Async_WaitFor(&w, Async_Ms(500))` reads like a blocking call but suspends a
  coroutine underneath;
- **Unified waiting**: any number of task timeouts share the software timer without extra hardware timers;
- **Portable**: all CPU/compiler-specific code lives in `port/`; the kernel depends on neither CMSIS,
  HAL nor a specific MCU.

## 2. Cost model

| Operation | Heap | Stack copy | Notes |
| --- | --- | --- | --- |
| Task switch (`Async_Yield`) | none | none | saves/restores FP and PC only; O(1), independent of task count |
| Wait suspend / event wakeup | none | none | list unlink/insert O(1); timed wait inserts into the unordered list O(1) |
| `asyncFast` entry/exit | none | none | only records a stack boundary; LIFO exit required |
| `async` entry/exit | maybe `malloc` | copies the not-yet-migrated stack segment | for suspending across ordinary functions; cost scales with stack depth |
| Timeout expiry | none | none | unordered + ordered lists, merged on demand |

> `asyncFast` is the main path for long-lived task flows; `async` is only for the rare cases that must
> suspend across ordinary function calls.

## 3. Repository layout

```
include/async/   public API (entry: async.h; every external interface is documented)
src/             kernel: scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M port (PRIMASK, DMB/ISB, WFI, SP/FP, DWT; Thumb-1/2 compatible)
port/host/       host simulation port (for unit tests)
tests/host/      host unit tests (26 checks)
tests/compile/   Thumb compile matrix script (5 cores × all sources)
tests/qemu/      QEMU mps2-an385 bare-metal harness (startup/linker/semihosting)
tools/           portable toolchain installer and hardware debug script
examples/        STM32H750 example (still v1 API, see §7)
legacy/          v1 implementation (reference only, to be removed later)
```

## 4. Quick start

### 4.1 Requirements

- Production / hardware: **arm-none-eabi-gcc**, `-fno-omit-frame-pointer` is mandatory;
- Compile checks: Zig/clang (used by `tests/compile/matrix.ps1`); a small stdlib shim is needed for
  freestanding builds;
- Target: Cortex-M (Thumb). Cortex-M0/M0+/M3/M4/M7 compile; runtime validation needs the compiler
  condition described in §7.

Tool installation and network constraints: [docs/TOOLS.md](docs/TOOLS.md).

### 4.2 Minimal wiring

```c
#include "async/async.h"

// 1) Board timer: the kernel only needs "a config callback + a 16-bit hardware counter"
static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;
    /* start a 1 ms tick interrupt and call g_tick_irq() from it */
}

// 2) Integer condition callback: index=0 initial check, 1..N = which subject fired
static bool btn_cond(size_t index, size_t user)
{
    (void)index;
    return *(bool *)(uintptr_t)user;    /* user can hold a pointer */
}

static AsyncSubject btn_event;
static AsyncWaitable btn_wait;
static bool btn_pressed;

asyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&btn_event};
    AsyncSubject_Init(&btn_event, &btn_pressed);
    Async_WaitInstall(&btn_wait, btn_cond, (size_t)(uintptr_t)&btn_pressed, subjects, 1);
    while (true) {
        Async_Wait(&btn_wait);          /* suspend until the condition holds */
        LED_Toggle();
    }
}
async_end

static void entry(void) { (void)Async_TaskCreate(app); }

int main(void) {
    /* clock / GPIO / timer init */
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);                 /* normally never returns */
}
```

For pure timed waits use `Async_WaitFor(&waitable, Async_Ms(500))` (with an always-false condition).

## 5. API surface

All public interfaces live in `include/async/`; the header comments are authoritative.

| Group | Interfaces |
| --- | --- |
| Start / scheduling | `Async_Start`, `Async_TaskCreate`, `Async_TaskCreateStatic`, `Async_LoopHook`, `Async_IdleHook`, `Async_Panic` |
| Coroutines | `async` / `asyncFast` / `async_end`, `Async_Yield`, `Async_YieldMigrate` |
| Wait / notify | `AsyncSubject_Init`, `Async_Notify`, `Async_WaitInstall`, `Async_Wait`, `Async_WaitAt`, `Async_WaitFor`, `Async_WaitUninstall` |
| Time | `Async_SetTimebase`, `Async_Now`, `Async_NowBase`, `Async_Decode`, `Async_Ms`, `Async_Us` |
| Port layer | `AsyncPort_*` (`port/cortex-m` provides Cortex-M; porting an MCU means touching this layer only) |

## 6. Verified results

| Verification | Command | Result |
| --- | --- | --- |
| Host unit tests | `tests\run-tests.ps1` | 26 checks, 0 failed (timer sort/remove/expiry, timestamp decode, next deadline) |
| Thumb compile matrix | `powershell -File tests\compile\matrix.ps1` | 30/30: Cortex-M0/M0+/M3/M4/M7 × 6 sources with `-Os -fno-omit-frame-pointer -Wall -Wextra` |
| QEMU bare-metal harness | `.\tests\qemu\an385\run.ps1` | PASS: mps2-an385 build/run, semihosting `QEMU-HARNESS-OK`, exit code 0 |
| Hardware debug chain | `.\tools\debug-h750.ps1` | ST-LINK/V2 + STM32H750: reset halt, hardware breakpoint, step, register/memory access, run after detach (see [docs/TOOLS.md](docs/TOOLS.md) §8) |

## 7. Known limitations (important)

1. **Runtime simulation is limited by the compiler's local-variable addressing**: the suspend / frame
   migration path requires coroutine locals to be frame-pointer addressed. On this machine clang/Zig use
   SP-relative addressing for some functions at `-Os/-O0`, so locals break after frame migration
   (observed as a HardFault in QEMU). Therefore v2 runtime behaviour must be validated with
   arm-none-eabi-gcc (same as CubeIDE), or the design must move to "per-coroutine stack + save/restore SP"
   (a v2.1 direction).
2. `async` (heap frame migration) is experimental; `asyncFast` requires strict LIFO exit.
3. `examples/STM32H750VBTX` still uses the v1 API and has not been migrated to v2.
4. Cortex-M0/M0+ pass the compile matrix only; no runtime validation yet.
5. No priorities, tickless low power, semaphores/event groups yet; `malloc` failure goes to panic.
6. No CI and no static analysis integration yet; `legacy/` is pending removal.

## 8. Development and testing

```powershell
# Toolchain (portable install, see docs/TOOLS.md)
node tools/install-tools.mjs
. .\.tools\env.ps1

# v2 tests
tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1
.\tests\qemu\an385\run.ps1

# Hardware debug (ST-LINK + STM32H750)
.\tools\debug-h750.ps1
```

Branching: `refactor/v2` is the v2 development branch (tag `v0.2.0-dev`); `main` is the v1 line.

## 9. License

Apache License 2.0 — see [LICENSE](LICENSE).
