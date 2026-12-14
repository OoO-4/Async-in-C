# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-tasking code in **plain C synchronous style**:
> **cooperative scheduling + automatic on-demand Async heap frames + AsyncFast shared-stack LIFO
> + force-inlined suspension points**, targeting single-core Cortex-M (Thumb-1/2), with
> **no interrupt masking and no hardware atomics** in the switch/sync paths.

**Status: relatively stable release v0.2.10 (`v0.2`/`main`; `refactor/v2.3` is a historical development branch).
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
  internal suspend/run/block may interleave. The fast TCB is also migrated into the task frame on
entry wrapper frame (`Async_TaskCreateFast`; once per task, 32 B on target), shared by all nested
coroutine layers; each layer's scope/frame is still defined by the coroutine macro. A temporary
heap TCB still exists at creation and is freed when the task starts. Non-top fast tasks are no longer deferred: the
  exit path checks `fast_top` and rejects an outer task returning before its inner frames.
- **No IRQ masking / hardware atomics**: ISR side only sets software flags/pushes a lock-free
  wake ring; lists/timers/run queue are manipulated in task context.
- **Unified waiting** for condition/timeout/combined waits; **portable** CPU layer.

## 2. Cost model

| Operation | Heap | Frame copy | Notes |
| --- | --- | --- | --- |
| Task creation | Async: small TCB; AsyncFast: `Async_TaskCreateFast` temporary TCB | no | no fixed task stack; fast TCB lives in entry wrapper frame |
| `Async` entry | malloc actual frame size | one exact copy | nested async functions migrate their own frames |
| `Async` exit | free | one exact copy back | restore original stack position |
| `AsyncFast` entry/exit | task start frees temp TCB; none after | no | shared stack, LIFO; TCB in entry wrapper frame (once per task) |
| Task switch / Yield | no | no | save/restore FP/PC/SP, O(1) |
| Wait suspend / notify wake | no | no | O(1) list ops; ISR wake ring |
| Timed / combined wait | no | no | O(1) unordered insert + on-demand merge sort |
| `Async_Now()` | no | no | 4 reads + decode; <1 ms boundary degradation, never backwards |

### 2.1 Diagrams: memory model

![Memory model: Async / AsyncFast / FreeRTOS](docs/images/memory-layout.svg)

| Mode | Heap | Shared stack (MSP) | TCB | Frames |
| --- | --- | --- | --- | --- |
| Async | TCB + per-layer heap frames | current call/ISR only (constant vs N) | heap | heap per layer |
| AsyncFast (FastCreate) | steady 0; transient TCB at creation | entry wrapper frames + per-layer frames | entry wrapper stack (once per task, 32 B) | shared stack |
| FreeRTOS reference | TCBs + worker private stacks (incl. idle/control) | separate MSP for ISR/exceptions | heap | heap private stack |
| Fully heap-less | 0 (malloc/free forbidden) | entry wrapper + per-layer frames | entry wrapper stack or static TCB | shared stack |

Same-function chain A/B (N=4, size64): Async heap 984 B / stack 176 B; AsyncFast heap 192 B /
stack 872 B; FreeRTOS heap 5400 B (including worker stacks) + MSP 88 B. FreeRTOS worker stacks
live in the heap, so MSP 88 B is not the same kind of stack measurement as Async's shared stack.
See [DIAGRAMS.md](docs/DIAGRAMS.md) and [RAM_REPORT.md](docs/RAM_REPORT.md) §4.2.

### 2.2 Diagrams: task lifecycle

![Task lifecycle: Async vs AsyncFast](docs/images/task-lifecycle.svg)

- **Async**: heap TCB at creation; entry mallocs and migrates the frame, resets SP to
  `stack_base`; suspended frames stay in the heap; exit copies back and frees; TaskExit frees
  the TCB. Any suspend/exit order.
- **AsyncFast**: transient heap TCB (or a `FastStatic` static bootstrap) at creation; the entry
  wrapper moves the TCB into its stack frame and frees the old TCB; the macro only defines the
  per-layer scope while frames stay on the shared stack; `ExitFast` checks `fast_top` (LIFO) and
  restores `stack_base`, then `ExitCurrentFastTask` switches before the wrapper frame is reclaimed.
- An outer fast task may run/suspend while the inner one is alive, but must not return early;
  never keep multiple sibling fast tasks suspended at once (use a nested chain or create/wait one
  at a time). See [DIAGRAMS.md](docs/DIAGRAMS.md).

### 2.3 Diagrams: chain A/B and alternate suspend/exit

![Task flow: chain A/B and alternate](docs/images/task-flow.svg)

- Same-function chain A/B: task(i) creates task(i+1) then waits; all N suspend and exit LIFO;
  the only difference is whether frames/TCBs live in the heap (Async) or on the shared stack
  (AsyncFast).
- 2N simultaneous suspend/exit: build Fast chain F0..F3 first, then create Async A0..A3 below;
  F0 runs while inner tasks are suspended, then re-suspends; exit order A0, F3, A1, F2, ...;
  N=4: peak 992 B, stack 904 B, mismatch=0.
- Reproduce: `examples\bench\h750_chain\run.ps1`, `examples\bench\h750_ram\run.ps1 -Alternate`.

### 2.4 Diagrams: how to choose an API

![API selection flow](docs/images/api-decision.svg)

1. Heap allowed? No → `ASYNC_ENABLE_HEAP=0`, AsyncFast + `Async_TaskCreateFastStatic` /
   `Async_TaskCreateStatic`; `Async_Start` uses a static entry bootstrap; entry/tasks may be
   naked assembly.
2. Need multiple tasks suspended concurrently in any order? → `Async_TaskCreate` + `Async`.
3. Short/nested LIFO and TCB should not be in the heap? → `Async_TaskCreateFast` + `AsyncFast`.
4. Static TCB? → `Async_TaskCreateStatic`; with AsyncFast frames still live on the shared stack.
5. Normal `Async_TaskCreate` can also run an AsyncFast function, but its TCB stays in the heap.

## 3. Repository layout

```
include/async/   public API (async.h; suspension macros in async_inline.h; task macros in async_coroutine.h)
src/             scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M port (Thumb-1/2; SP/FP/PC, barriers)
port/host/       host port for unit tests
tests/host/      219 host checks
tests/compile/   GCC matrix 35/35; Zig/clang matrix 30/30 (compile-only)
tests/qemu/      board harness / scheduler+waits runtime test (GCC) / timestamp race
examples/bench/  STM32H750 DWT benchmarks: Async v0.2 vs FreeRTOS same logic
tools/           install / debug / diagram generation (gen_diagrams.py -> docs/images/*.svg)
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

static void entry(void) { (void)Async_TaskCreateFast(app); }
int main(void) { Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL); Async_Start(entry); }
```

**Suspension macros must be directly inside `Async`/`AsyncFast` function bodies** (or another
`Async` function in the call chain). In an ordinary function, its frame will not be migrated and
will be overwritten while suspended.

### 4.1 Two task modes

| | `Async` | `AsyncFast` (FastCreate) |
| --- | --- | --- |
| Creation | `Async_TaskCreate` (heap TCB) | `Async_TaskCreateFast` (transient heap TCB; entry-wrapper stack TCB) |
| Frame | exact heap frame, allocated automatically at entry | shared stack, no transfer |
| TCB | one per task, in the heap | one per task, in the entry wrapper stack frame (32 B) |
| Suspended frame | persistent heap frame per task | remains on shared stack |
| Multiple simultaneous suspensions | supported in any order | nested LIFO only; no sibling fast tasks suspended together |
| Allocation count | one malloc/free per function call | one transient heap TCB at creation (0 with FastStatic) |
| Suitable for | arbitrary waits, long-lived/multi tasks | short nested LIFO helpers with a bounded stack budget |
| Compiler | GCC only (runtime) | theoretically portable; GCC verified |

Async task (arbitrary suspend / exit order):

```c
Async(void, worker, (void)) {
    for (;;) {
        Async_Wait(&btn_wait);   /* each suspended task keeps its own heap frame */
        LED_Toggle();
    }
}
AsyncEnd

static void entry_async(void) { (void)Async_TaskCreate(worker); }
```

### 4.2 Fully heap-less mode (`ASYNC_ENABLE_HEAP=0`)

No `malloc/free` is allowed, but AsyncFast still runs:

![Fully heap-less memory model](docs/images/heap-less-memory.svg)

- `Async_Start(entry)` uses an internal static entry bootstrap; the entry wrapper moves the TCB
  into its stack frame;
- `Async_TaskCreateFastStatic(&bootstrap, fn)`: heap-less fast task; the static bootstrap is only
  used before start, and the TCB lives in the entry wrapper frame afterwards;
- `Async_TaskCreateStatic(&tcb, fn)`: static-TCB task;
- `Async_TaskCreate` / `Async_TaskCreateFast` return errors; `Async` frame migration is unavailable;
- Entry/task functions may be `AsyncFast`, ordinary returning functions, or naked assembly;
  AsyncFast still requires LIFO; do not suspend multiple sibling fast tasks at once.

QEMU heap-less regression:

```powershell
.\tests\qemu\an385_lib\run.ps1 -NoHeap
# NOHEAP-START / NOHEAP-PASS done=4 yields=15
```

The test fails immediately if `malloc/free` is called; it covers the static entry bootstrap,
entry wrapper TCB, `Async_TaskCreateFastStatic`, `Async_TaskCreateStatic`, and a naked-assembly
task entry (`naked_task`).

### 4.3 Usage checklist and common mistakes

- Choose the task model first: heap-less → FastStatic/static; concurrent arbitrary suspend →
  Async; short/nested LIFO with stack TCB → FastCreate.
- Never suspend multiple sibling fast tasks; use a nested chain or create/wait one at a time.
- An outer fast task may run/suspend while inner tasks are alive, but must not return.
- FastCreate TCB is in the entry wrapper stack (32 B); the heap only has a transient TCB
  (N tasks created upfront still show N temporary TCBs in heap peak).
- Do not use `Async_TaskCreate` in heap-less mode; do not call AsyncFast as an ordinary function.
- Large locals/deep recursion in an Async function increase its heap frame; keep suspend logic in
  one layer and use AsyncFast for short helpers.
- FreeRTOS comparison: Async shared stack includes tasks+ISR; FreeRTOS worker stacks are in the
  heap and MSP 88 B is ISR-only; compare totals (`heap + MSP`).
- Full diagrams: [DIAGRAMS.md](docs/DIAGRAMS.md).

## 5. Verified results

| Verification | Command | Result |
| --- | --- | --- |
| Host unit tests | `tests\run-tests.ps1` | 219 checks, 0 failed |
| GCC compile matrix | `tests\compile\matrix-gcc.ps1` | 35/35 |
| Zig/clang compile matrix | `tests\compile\matrix.ps1` | 30/30 (compile-only) |
| QEMU scheduler+waits (GCC) | `tests\qemu\an385_lib\run.ps1` | **PASS**: concurrent Yield, Notify, timeout, combined wait, static TCB, async frame migration, nested `AsyncFast` LIFO, debug info |
| QEMU timestamp race | `tests\qemu\an385_time\run.ps1` | PASS: ~44M reads, 0 rollbacks |
| QEMU board harness | `tests\qemu\an385\run.ps1` | PASS |
| QEMU fully heap-less | `tests\qemu\an385_lib\run.ps1 -NoHeap` | PASS: `NOHEAP-PASS done=4 yields=15`; malloc/free not called |
| HW Async (STM32H750) | `examples\bench\h750\run.ps1` | PASS: cache on/off, four wait classes, timestamp |
| HW FreeRTOS same logic | `examples\bench\freertos_h750\run.ps1` | PASS: same four wait classes |
| HW debug | `tools\debug-h750.ps1` | PASS |
| RAM watermark / alternating | `examples\bench\h750_ram\run.ps1` | PASS: persistent and simultaneous suspend/exit |
| Async/AsyncFast same-function A/B | `examples\bench\h750_chain\run.ps1` | PASS: only frame location differs (heap vs stack) |
| TCM/ITCM/trampoline | `examples\bench\h750_stack\run.ps1` | PASS: AXI/DTCM/StaticTcm/CodeItcm |
| Old/new timer queue | `examples\bench\h750_timer\run.ps1` | PASS: 4 isolated combinations |
| Internal flash run | `examples\bench\h750_flash\run.ps1` | PASS: image left, option bytes untouched |
| Same-workload footprint | `examples\bench\footprint\build.ps1` | PASS: Async text smaller, total static +0.84% |

### 5.1 Same-workload minimal footprint (`examples/bench/footprint`, 16 KiB heap, Cortex-M7)

Same workload: 2 workers + control, 20×(Yield + 1 ms wait); both complete with done=2.

| Item | Async | FreeRTOS | Diff |
| --- | --- | --- | --- |
| `.text` | 3572 B | 3740 B | **−168 B (Async smaller)** |
| `.data` | 0 B | 8 B | −8 B |
| `.bss` (incl. 16 KiB heap) | 17028 B | 16680 B | +348 B |
| Total | 20600 B | 20428 B | +172 B (+0.84%) |
| non-heap `.bss` | 644 B | 296 B | +348 B |

The non-heap difference is mainly the 3 `AsyncWaitable` objects (336 B) required by timeout
waits; Async kernel statics (~280 B) and FreeRTOS kernel statics (~280–296 B) are comparable.
The earlier 25144/23240 B comparison used full benchmark ELFs with different test code
(timer/N/jitter arrays on the Async side), not a kernel footprint comparison. Dynamic task RAM:
for N=4/size64, Async heap 896 B + shared stack 160 B; FreeRTOS heap actual 5400 B (worker private stacks included) + main stack MSP 88 B. Totals: Async 1056, AsyncFast 448, FreeRTOS 5488 B. See `examples/bench/footprint/README.md` and `docs/RAM_REPORT.md` §4.2.

### 5.2 Hardware DWT (STM32H750, 64 MHz HSI, DWT CYCCNT)

Async v0.2: `Async_Now` 156/159 cycles cache-off and 63/66 cache-on; Yield 187/61 cycles;
Notify wake 1861/763; WaitFor(2 ms) 129368/128512; combined wait 67914/65464.
100000 timestamp reads, 0 rollbacks.

FreeRTOS (same-priority taskYIELD): 350/91 cycles; binary semaphore 3670/1849;
`vTaskDelay(2 ms)` 127933/127960; combined wait 63176/63607. Notes: Async's timeout uses a 16.16 timestamp plus a 1 ms tick check,
deadline earlier than the next tick triggers a busy-wait, so a 2 ms request measures ~2.02 ms; FreeRTOS `vTaskDelay` uses integer tick counts. This is a timing-semantics difference, not CPU overhead.
### 5.3 2..10 tasks yielding concurrently (v0.2.9 data; Async path unchanged in v0.2.10)

| n | Async off/on | FreeRTOS off/on |
| --- | --- | --- |
| 2 | 194 / 60 | 354 / 188 |
| 3 | 184 / 59 | 350 / 188 |
| 4 | 183 / 57 | 352 / 189 |
| 5 | 175 / 56 | 353 / 190 |
| 6 | 173 / 55 | 352 / 190 |
| 7 | 169 / 56 | 352 / 190 |
| 8 | 169 / 55 | 355 / 190 |
| 9 | 168 / 55 | 354 / 190 |
| 10 | 168 / 55 | 354 / 190 |

FreeRTOS peer/workers use the same priority as the bench task; otherwise `taskYIELD` does not
switch to lower-priority tasks. DTCM shared-stack and nested trampoline tests are documented in
`examples/bench/h750_stack/RESULT.md`.

Most hardware benchmarks are RAM-loaded; `examples/bench/h750_flash` programs internal flash and leaves its test image in place (option bytes untouched).

### 5.4 TCM / ITCM tests (64 MHz, cycles, cache off/on)

| Configuration | Fast Yield | Async entry+exit | Nested trampoline | Maintain |
| --- | --- | --- | --- | --- |
| AXI code + AXI stack/static | 237 / 69 | 425 / 144 | 1893 / 770 | 0 / 92 |
| ITCM code + AXI stack/static | 149 / 69 | 316 / 131 | 1226 / 747 | 0 / 92 |
| ITCM code + DTCM stack | 113 / 72 | 213 / 127 | 1010 / 745 | 0 / 0 |
| ITCM code + DTCM stack/static | 72 / 72 | 127 / 127 | 741 / 761 | 0 / 0 |

### 5.5 Old vs new timer queue (isolated firmware, 32 nodes, 8 reps)

| Operation | Old off/on | New off/on |
| --- | --- | --- |
| Insert | 36 / 18 | 94 / 29 |
| Remove | 125 / 44 | 647 / 245 |
| Expire | 315 / 125 | 45 / 18 |
| NextDeadline | 741 / 283 | 52 / 19 |

The old integrated anomaly is resolved by the isolated firmware; Cache on is faster for both.
See `examples/bench/h750_timer/README.md`.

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
3. `AsyncFast` requires inner-first exit order; an outer fast task may run/suspend/block while
   inner is alive, but must not return before it. Wait relations must let the inner task exit;
   otherwise it deadlocks. The system task also runs at the current stack_base, so it does not
   overwrite suspended fast frames;
4. No frame overflow/watermark detection; `Async` frame size is measured from actual entry stack
   usage;
5. Static task API changed to `Async_TaskCreateStatic(storage, fn)` (no private stack);
6. No priorities/tickless/semaphores, no CI/static analysis; `legacy/` pending cleanup;
8. TCM/ITCM capacity is limited (DTCM 128 KiB, ITCM 64 KiB); moving statics/heap to DTCM or
   code to ITCM requires stack/data budget checks (~66 KiB .bss and ~5.3 KiB code here);
9. Fast tasks created with `Async_TaskCreateFast` place the TCB in an entry wrapper stack frame
   (once per task; 32 B TCB + wrapper frame); creation still needs a temporary heap TCB (freed when
   the task starts), N fast tasks created upfront still show N temporary TCBs in heap peak; use
   `Async_TaskCreate` for heap TCB or `Async_TaskCreateStatic` for static TCB; AsyncFast must run
   as a task entry, not called directly;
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

Branches: `v0.2`/`main` are the current stable line (v0.2.10); `v0.1` keeps the v1 principle
experiment; `refactor/v2.3` is a development-line branch.

## 9. License

Apache License 2.0, see [LICENSE](LICENSE).
