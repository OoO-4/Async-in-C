# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-tasking code in **plain C synchronous style**:
> **cooperative scheduling + automatic on-demand Async heap frames + AsyncFast shared-stack LIFO
> + force-inlined suspension points**, targeting single-core Cortex-M (Thumb-1/2), with
> **no interrupt masking and no hardware atomics** in the switch/sync paths.

**Status: relatively stable release v0.2.7 (branch `v0.2`; the development branch `refactor/v2.3` points to the same commit).
It is still an experimental project — review §7/§8 limitations before production use.**
`main` keeps v1; `refactor/v2`/`v2.2` are historical; `legacy/` keeps v1 sources.

| Area | Status |
| --- | --- |
| `Async` automatic on-demand frames | ✅ entry mallocs the exact current frame size, copies it to the heap; exit copies back and frees; no fixed per-task stack size |
| `AsyncFast` shared stack | ✅ no allocation/migration; internal suspend/run/block may interleave; entry/exit order checked on exit |
| Suspension points | ✅ forced-inline header macros save the coroutine's own FP/PC/SP |
| Wait/notify | ✅ integer-index condition callbacks; ISR only pushes a lock-free wake ring |
| Software timers | ✅ host tests + QEMU timeout/combined-wait runtime tests |
| System clock | ✅ lock-free 3-domain multi-read, no rollback; ~44M reads on QEMU with 0 rollbacks (host-load dependent) |
| Compilers | ✅ GCC fully runtime-verified; Zig/clang compile-only — the `Async` frame-migration runtime path is unsupported |
| Hardware tests | ✅ STM32H750 Async vs FreeRTOS same logic, cache on/off, RAM/ROM |
| CI/static analysis | ⬜ not yet |

## 1. Design goals

- **Cooperative**: switch only at explicit suspension points; no ISR context switches.
- **`Async` = automatic on-demand heap frame**: at function entry, measure the actual current
  stack frame (including the call chain), `malloc` exactly that size, copy it to the heap and
  restore SP to the shared-stack boundary. Suspension saves only FP/PC/SP; the heap frame stays
  valid. Exit copies the frame back, frees it and restores FP/SP. Multiple suspended `Async`
  functions each own their heap frame — no fixed per-task stack, avoiding over/under-allocation.
- **`AsyncFast` = shared stack, no transfer**: entry records the shared-stack position and lowers
  the boundary; suspended frames stay on the shared stack. Entry/exit order is inner-first;
  internal suspend/run/block may interleave. Non-top fast tasks are no longer deferred: the
  exit path checks `fast_top` and rejects an outer task returning before its inner frames.
- **No IRQ masking / hardware atomics**: ISR side only sets software flags/pushes a lock-free
  wake ring; lists/timers/run queue are manipulated in task context.
- **Unified waiting** for condition/timeout/combined waits; **portable** CPU layer.

## 2. Cost model

| Operation | Heap | Frame copy | Notes |
| --- | --- | --- | --- |
| Heap task creation | small TCB | no | no fixed task stack allocation |
| `Async` entry | malloc actual frame size | one exact copy | nested async functions migrate their own frames |
| `Async` exit | free | one exact copy back | restore original stack position |
| `AsyncFast` entry/exit | no | no | shared stack, LIFO |
| Task switch / Yield | no | no | save/restore FP/PC/SP, O(1) |
| Wait suspend / notify wake | no | no | O(1) list ops; ISR wake ring |
| Timed / combined wait | no | no | O(1) unordered insert + on-demand merge sort |
| `Async_Now()` | no | no | 4 reads + decode; <1 ms boundary degradation, never backwards |

## 3. Repository layout

```
include/async/   public API (async.h; suspension macros in async_inline.h; task macros in async_coroutine.h)
src/             scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M port (Thumb-1/2; SP/FP/PC, barriers)
port/host/       host port for unit tests
tests/host/      219 host checks
tests/compile/   GCC matrix 35/35; Zig/clang matrix 30/30 (compile-only)
tests/qemu/      board harness / scheduler+waits runtime test (GCC) / timestamp race
examples/bench/  STM32H750 DWT benchmarks: Async v2.3 vs FreeRTOS same logic
third_party/     vendored FreeRTOS-Kernel subset (MIT) for comparison
legacy/          v1 sources for reference
```

## 4. Quick start

Requirements: arm-none-eabi-gcc with `-fno-omit-frame-pointer`.
**Zig/clang can compile but cannot run the `Async` frame-migration path** (see §8): migration
requires locals to be addressed via the r7 frame pointer, which clang/Zig do not guarantee.
Heap tasks need `malloc/free`; static tasks now only need an `AsyncTcbStorage` (no private stack):

```c
static AsyncTcbStorage tcb;
Async_TaskCreateStatic(&tcb, task_fn);
```

```c
#include "async/async.h"
static bool cond(size_t index, size_t user) { return *(bool *)(uintptr_t)user; }

static AsyncSubject evt;
static AsyncWaitable wait;
static bool flag;

AsyncFast(void, app, (void)) {
    static AsyncSubject *const subjects[1] = {&evt};
    AsyncSubject_Init(&evt, &flag);
    Async_WaitInstall(&wait, cond, (size_t)(uintptr_t)&flag, subjects, 1);
    while (true) {
        Async_Wait(&wait);
        LED_Toggle();
    }
}
AsyncEnd

static void entry(void) { (void)Async_TaskCreate(app); }
int main(void) { Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL); Async_Start(entry); }
```

**Suspension macros must be directly inside `Async`/`AsyncFast` function bodies** (or another
`Async` function in the call chain). In an ordinary function, its frame will not be migrated and
will be overwritten while suspended.

### 4.1 Two task modes

| | `Async` | `AsyncFast` |
| --- | --- | --- |
| Frame | exact heap frame, allocated automatically at entry | shared stack, no transfer |
| Suspended frame | persistent heap frame per task | remains on shared stack |
| Multiple simultaneous suspensions | supported, each own heap frame | supported; entry/exit order checked, internals may interleave |
| Allocation count | one malloc/free per function call | none |
| Suitable for | arbitrary waits, long-lived tasks | short fast helpers with strict nesting |
| Compiler | GCC only (runtime) | theoretically portable, not runtime-verified with clang/Zig |

## 5. Verified results

| Verification | Command | Result |
| --- | --- | --- |
| Host unit tests | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC compile matrix | `tests\compile\matrix-gcc.ps1` | 35/35 |
| Zig/clang compile matrix | `tests\compile\matrix.ps1` | 30/30 (compile-only) |
| QEMU scheduler+waits (GCC) | `tests\qemu\an385_lib\run.ps1` | **PASS**: concurrent Yield, Notify, timeout, combined wait, static TCB, async frame migration, nested `AsyncFast` LIFO, debug info |
| QEMU timestamp race | `tests\qemu\an385_time\run.ps1` | PASS: ~44M reads, 0 rollbacks |
| QEMU board harness | `tests\qemu\an385\run.ps1` | PASS |
| HW Async (STM32H750) | `examples\bench\h750\run.ps1` | PASS: cache on/off, four wait classes, timestamp |
| HW FreeRTOS same logic | `examples\bench\freertos_h750\run.ps1` | PASS: same four wait classes |
| HW debug | `tools\debug-h750.ps1` | PASS |

### 5.1 RAM/ROM footprint (RAM-loaded ELFs, 16 KiB heap, Cortex-M7)

| Item | Async v2.3 | FreeRTOS same logic |
| --- | --- | --- |
| `.text` | 6572 B | 6388 B |
| `.data` | 4 B | 12 B |
| `.bss` (incl. 16 KiB heap) | 18568 B | 16840 B |
| Total | 25144 B | 23240 B |

### 5.2 Hardware DWT (STM32H750, 64 MHz HSI, DWT CYCCNT)

Async v0.2: `Async_Now` 159/162 cycles cache-off and 63/66 cache-on; Yield 194/58 cycles;
Notify wake 1816/740; WaitFor(2 ms) 129240/128498; combined wait 67700/65477.
100000 timestamp reads, 0 rollbacks.

FreeRTOS (same-priority taskYIELD): 350/91 cycles; binary semaphore 3670/1849;
`vTaskDelay(2 ms)` 127933/127960; combined wait 63176/63607. Notes: Async's timeout uses a 16.16 timestamp plus a 1 ms tick check,
deadline earlier than the next tick triggers a busy-wait, so a 2 ms request measures ~2.02 ms; FreeRTOS `vTaskDelay` uses integer tick counts. This is a timing-semantics difference, not CPU overhead.
### 5.3 2..10 tasks yielding concurrently (v0.2.2 data; cycles per switch)

| n | Async off/on | FreeRTOS off/on |
| --- | --- | --- |
| 2 | 201 / 61 | 349 / 188 |
| 3 | 195 / 60 | 350 / 188 |
| 4 | 192 / 58 | 352 / 189 |
| 5 | 182 / 57 | 353 / 190 |
| 6 | 178 / 57 | 352 / 190 |
| 7 | 175 / 56 | 352 / 190 |
| 8 | 174 / 56 | 355 / 190 |
| 9 | 177 / 56 | 354 / 190 |
| 10 | 172 / 56 | 354 / 190 |

FreeRTOS peer/workers use the same priority as the bench task; otherwise `taskYIELD` does not
switch to lower-priority tasks. DTCM shared-stack and nested trampoline tests are documented in
`examples/bench/h750_stack/RESULT.md`.

Most hardware benchmarks are RAM-loaded; `examples/bench/h750_flash` programs internal flash and leaves its test image in place (option bytes untouched).

## 6. Timestamp: lock-free 3-domain multi-read

Long-term bits[63:32], software-fast bits[31:16], hardware bits[15:0]. No interrupt masking:
fixed read order `low_first → counter → low_second → high`; equal low words give precise
fractional time; otherwise fall back to the newest tick start (<1 ms, never backwards).
`Async_Now()` retries at most 4 times; `Async_TimeRecord()` is branchless/loopless.

## 7. Known limitations

1. **`Async` frame migration requires r7-relative locals/frames**: GCC verified; Zig/clang
   compile only, runtime unsupported. `AsyncFast` is not runtime-verified with clang/Zig;
2. `Async` performs one malloc/free + frame copy per function entry/exit; avoid high-frequency
   nested async calls where the overhead matters;
3. `AsyncFast` requires inner-first exit order; an outer fast task may run/suspend while
   inner is alive, but must not return before it. Waiting on an event that only an outer
   fast task can produce may deadlock (inherent to the shared-stack model);
4. No frame overflow/watermark detection; `Async` frame size is measured from actual entry stack
   usage;
5. Static task API changed to `Async_TaskCreateStatic(storage, fn)` (no private stack);
6. No priorities/tickless/semaphores, no CI/static analysis; `legacy/` pending cleanup;
7. The old `examples/STM32H750VBTX` example still uses the v1 API.

## 8. Development and testing

```powershell
node tools/install-tools.mjs
. .\.tools\env.ps1
tests\run-tests.ps1
powershell -File tests\compile\matrix-gcc.ps1
powershell -File tests\compile\matrix.ps1          # Zig/clang compile-only
.\tests\qemu\an385\run.ps1
.\tests\qemu\an385_lib\run.ps1
.\tests\qemu\an385_time\run.ps1
.\examples\bench\h750\run.ps1
.\examples\bench\freertos_h750\run.ps1
.\tools\debug-h750.ps1
```

Branches: `v0.2` (relatively stable, v0.2.2); `v0.1`/`main` (v1 principle experiment);
`refactor/v2.3` points to the same commit as v0.2 (development line); `refactor/v2.2`/`refactor/v2` (historical experiments).

## 9. License

Apache License 2.0, see [LICENSE](LICENSE).
