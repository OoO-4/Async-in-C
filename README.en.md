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

> **Diagram (HTML-only, two modes)**: [Pure-stack](docs/visualizer/index.html) (AsyncFast, heap=0) | [Heap+stack](docs/visualizer/heap-stack.html) (Async entry/A heap TCB+frames + FastStatic B stack TCB/frames) — same 14-step structure: task creation, A/B alternation, conditional waits, S7 sync call/return, S8/S9, reclamation (see [docs/visualizer/README.md](docs/visualizer/README.md); Markdown entry / embedded preview: [docs/DIAGRAMS.md](docs/DIAGRAMS.md)). Static SVG diagrams, the generator and the drawio reference were removed.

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

### 2.1 Measured memory snapshots (Async vs AsyncFast)

Fixed measured scenario: `control(Async) → outer → inner → normal_helper`, the same function
body compiled as Async and AsyncFast; `inner` calls `Async_Yield()` after the helper; S0–S12
capture SP/FP, `stack_base`, heap current/peak and TCB. N=1, size64; measured `mismatch=0`,
`CFSR=0`.

> Static SVG diagrams were removed; the repository keeps only the HTML interactive diagrams ([pure-stack](docs/visualizer/index.html) / [heap+stack](docs/visualizer/heap-stack.html)). The measured caller/frame relations and data tables below are kept; no static figure is redrawn.

Measured caller relations:
- **Async**: control/outer are called by `AsyncTaskStartup`; its **8 B caller frame** is copied
  into the heap together with the task frame (control 64+8=72 payload; outer 112+8=120 payload).
  **control is a separate task and is not outer's caller**; inner's caller is outer, and helper's
  caller is inner.
- **AsyncFast**: the `AsyncFastTaskStartup` wrapper (40 B = TCB 32 + saved r7/lr 8) is the root
  of the new shared-stack flow; outer's caller is the wrapper, inner→outer, helper→inner.
- Thus Async's caller frame lives in the heap while Fast's caller frame (wrapper) lives on the
  shared stack; red frames and dashed arrows follow the measured FP/saved LR. Heap columns are
  ordered low→high and stack columns high→low; a caller arrow lands on the frame holding the
  saved LR (it may point up or down in the heap, depending on allocation order).

| Item | Async | AsyncFast |
| --- | --- | --- |
| control baseline | TCB block 40 + frame block 80 (control 64 + entry8 + header8) = 120 B | same (control is Async) |
| outer | TCB block 40 + frame block 128 (outer 112 + entry8 + header8) | wrapper 40 (TCB32+saved8) + outer stack frame 112; S4 temp TCB block 40 → released at S5 |
| inner (nested direct call, not a new task) | heap frame 144 (block 152); caller=outer; no new TCB | stack frame 144 B; caller=outer; same TCB at 0x2407FFA0 |
| ordinary helper | shared stack 40 B, no migration/allocation; caller=inner | shared stack 40 B, no migration/allocation; caller=inner |
| heap peak | 440 B (120+168+152) | 120 B (peak 160 only for the S4 temp TCB) |
| stack at S8 | 56 B start + 40 B helper | 56 + wrapper/TCB 40 + outer 112 + inner 144 + helper 40 |
| after exit | heap 120 B; SP=stack_base | heap 120 B; SP=stack_base; frames/TCB reclaimed |

Measured addresses: Async heap 0x24000E28..0x24000FE0, outer TCB 0x24000EA8, inner frame FP
0x24000F50; AsyncFast stack TCB 0x2407FFA0, outer SP 0x2407FF30, inner SP 0x2407FEA0, helper
SP 0x2407FE78; `stack_base` before/after = 0x2407FFC8. Full S0–S12 table:
[examples/bench/h750_memflow/RESULT.md](examples/bench/h750_memflow/RESULT.md).

> Note: the AsyncFast group here is a **heap-mode comparison** (control heap frame + S4 temp TCB).
> For how the shared stack holds multiple active frames, see the no-heap example in §2.2.

### 2.2 Multiple active frames on the shared stack: no-heap scheme

With `ASYNC_ENABLE_HEAP=0`, `Async_Start(entry)` uses the internal static `entry_bootstrap`; the
entry wrapper (`AsyncFastTaskStartup`) moves the TCB onto the shared stack. The same task then
directly nests `entry → outer → inner → helper`, keeping **five active frames** on the shared
stack while heap stays 0 for the whole run.

- **SP/FP**: each prologue points r7 to the bottom of its frame; at the snapshots
  `SP=FP=current frame bottom` (`r7=sp`). S5 FP chain:
  `helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 → wrapper 0x2407FFA0`.
- **Frames**: main/start 56 → wrapper 40 (TCB32+saved8) → entry 48 → outer 112 → inner 144;
  helper 40 lives below `stack_base`. At S5 `stack_base=inner FP 0x2407FE70`, helper
  `SP/FP=0x2407FE48` (40 B below sb), restored on return. `stack_base` follows the innermost
  AsyncFast scope: entry `0x2407FF70` → outer `0x2407FF00` → inner `0x2407FE70`.
- **No heap/static**: S1 static `entry_bootstrap` (0x24000CD4) → S2 wrapper stack TCB
  (0x2407FFA0); S11 entry returns, wrapper exits to system, wrapper/entry frames and stack TCB are
  reclaimed; system TCB 0x24000D58. No heap, no temp TCB, no `free`.
- Reproduce: `./examples/bench/h750_shared_noheap/run.ps1`; data:
  [examples/bench/h750_shared_noheap/RESULT.md](examples/bench/h750_shared_noheap/RESULT.md).
  AsyncFast still requires LIFO entry/exit without a heap (this example is a single nested chain);
  see the `-NoHeap` QEMU regression in §4.1.

### 2.3 Task-model timeline (create / schedule / wait)

- **S0→S2**: main → scheduler system first LoopHook → control entry; S1 heap has only the
  control TCB (40 B); S2 control TCB+frame = 120 B; `stack_base=0x2407FFC8`.
- **S3→S5 create/schedule**: after creating outer at S4 heap=160 (Async +TCB40; Fast +temp TCB40);
  at S5 Async moves the 120 B frame to the heap (288 B); Fast releases the temp TCB and puts the
  TCB in the entry wrapper stack (0x2407FFA0), outer SP=0x2407FF30.
- **S6→S9 nested/ordinary calls**: inner is a direct call, not a new task; Async adds a heap
  frame (440 B), Fast grows the stack (SP 0x2407FEA0); helper briefly adds 40 B
  (Async 0x2407FFA0 / Fast 0x2407FE78) and returns; call chain `outer → inner → helper`.
- **S10→S12 wait/resume/exit**: S10 is the pre-suspend snapshot; frames persist (Async heap 440 /
  Fast stack); S11 resumes; S12 outer exits, control resumes with SP=stack_base and heap 120 B.
- Chain/alternate data (N=4): Async heap 984/stack 176; AsyncFast heap 192/stack 872; 2N alternate
  peak 992/stack 904; see `RAM_REPORT.md` §4.0/§4.3.

### 2.4 Before/after table (S3 → S12)

| Point | Async heap / active chain | AsyncFast heap / active chain |
| --- | --- | --- |
| S3 before create | 120 B; control | 120 B; control |
| S4 after creating outer | 160 B (+TCB40); control | 160 B (+temp TCB40); control |
| S5 outer entry | 288 B; outer (control suspended) | 120 B; outer (temp TCB released) |
| S7 inner entry | 440 B; outer→inner | 120 B; outer→inner (stack frames) |
| S8 inside helper | 440 B; outer→inner→helper (stack 40 B) | 120 B; outer→inner→helper (stack 40 B) |
| S10 before inner suspends | 440 B; frames kept | 120 B; stack frames kept |
| S12 after outer exits | 120 B; control | 120 B; control |

Detailed data: [examples/bench/h750_memflow/RESULT.md](examples/bench/h750_memflow/RESULT.md) and the table above.
The repository now keeps only the pure-stack multi-task HTML diagram: [docs/visualizer/index.html](docs/visualizer/index.html)
(Markdown entry / embedded preview: [docs/DIAGRAMS.md](docs/DIAGRAMS.md)).

### 2.5 How to choose an API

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
tools/           install / debug / validation scripts (validate-pure-stack-*.mjs)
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
- Diagram (HTML-only): [docs/visualizer/index.html](docs/visualizer/index.html) (Markdown entry / embedded preview: [docs/DIAGRAMS.md](docs/DIAGRAMS.md)).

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
| Measured memory snapshots/timeline | `examples\bench\h750_memflow\run.ps1` | PASS: S0–S12 for Async/Fast, mismatch=0 |
| No-heap shared-stack multi-frame | `examples\bench\h750_shared_noheap\run.ps1` | PASS: S0–S11, heap=0, FP chain/stack_base measured, mismatch=0 |
| Pure-stack multi-task create/alternate/wait + sync call | `examples\bench\h750_pingpong_noheap\run.ps1` | PASS: S0–S13 (14 steps), A/B two rounds, S8/S9 sync call/return, heap=0, mismatch=0 |
| Heap+stack multi-task (Async entry/A + FastStatic B) | `examples\bench\h750_pingpong_heap\run.ps1` | PASS: S0–S13 (14 steps), heap peak 304 B/final 0 B, S8 helper saved r7/lr measured, mismatch=0 |
| Pure-stack visualizer data/syntax/views | `node tools/validate-pure-stack-scenario.mjs` + `node tools/validate-pure-stack-visualizer.mjs` + `node --check` | PASS: 14 steps, S7/S8/S9/S11 SP/FP/sb/frame/helper/alert/pointer assertions |
| Heap+stack visualizer data/same structure/views | `node tools/validate-heap-stack-scenario.mjs` + `node tools/validate-heap-stack-visualizer.mjs` | PASS: 14 steps same structure, heap blocks/current/peak, S7–S13, caller/statics/views/alerts |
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
| AXI code + AXI stack/static | 218 / 70 | 415 / 129 | 1980 / 798 | 0 / 92 |
| ITCM code + AXI stack/static | 149 / 71 | 316 / 131 | 1258 / 770 | 0 / 92 |
| ITCM code + DTCM stack | 110 / 74 | 213 / 127 | 1041 / 775 | 0 / 0 |
| ITCM code + DTCM stack/static | 74 / 74 | 127 / 127 | 771 / 771 | 0 / 0 |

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
