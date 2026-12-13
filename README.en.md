# Async-in-C

English | [简体中文](README.md)

> Write embedded async / multi-tasking code in **plain C synchronous style**:
> **stackful coroutines + a cooperative scheduler**, targeting single-core Cortex-M (Thumb)
> without reserving a fixed stack per task.

**Project status: experimental prototype (v0.2.0-dev, branch `refactor/v2`) — not production ready.**
v2 is a layered rewrite: public API separated from kernel/port, no CMSIS/HAL dependency,
Thumb-1/Thumb-2 support, every public interface documented. `main` still holds v1;
`legacy/` keeps v1 sources for reference.

| Area | Status |
| --- | --- |
| Cooperative scheduling / context switch | ✅ Basic mechanism works (QEMU M3: create/dispatch/exit/system resume) |
| `asyncFast` stack-frame coroutine | ⚠️ Experimental; runtime validated only for non-suspending task bodies (see §8) |
| `async` heap frame migration | ⚠️ Experimental; depends on compiler addressing locals via frame pointer (see §8) |
| Wait/notify (Subject + Waitable) | ⚠️ API complete; suspend path not runtime-validated yet (see §8) |
| Software timers | ✅ Covered by host unit tests |
| System clock (16.16 fixed point, 1 ms tick, 16-bit HW counter) | ✅ Seqlock-protected 3 domains; 0 rollbacks on QEMU + STM32H750 |
| Port layer | ✅ Cortex-M and host ports, no CMSIS/HAL |
| Thumb cores | ✅ GCC matrix 35/35 for M0/M0+/M3/M4/M7; runtime on M3 (QEMU) and M7 (HW DWT) |
| Build/test/CI | ✅ host, two compile matrices, three QEMU tests, hardware DWT benchmark; CI pending |

---

## 1. Design goals

An RTOS trades preemption and a **fixed per-task stack** for real-time guarantees — stacks are
sized for the worst case and switches go through interrupts. This project takes another path:

- **Cooperative scheduling**: switch only at explicit suspension points (`Async_Yield` / `Async_Wait*`), no ISR switches;
- **No fixed per-task stack**: `asyncFast` runs on the shared stack; `async` migrates frames to the heap when suspension crosses ordinary function calls;
- **Synchronous syntax**: `Async_WaitFor(&w, Async_Ms(500))` looks like a blocking call but suspends a coroutine;
- **Unified waiting**: any number of timeouts share the software timer queue, no extra hardware timers;
- **Portable**: CPU/compiler specifics live in `port/`; the kernel needs no CMSIS, HAL, or specific MCU.

## 2. Cost model

| Operation | Heap | Stack copy | Notes |
| --- | --- | --- | --- |
| Task switch (`Async_Yield`) | no | no | saves/restores FP & PC only, O(1), independent of task count |
| Wait suspend / event wake | no | no | O(1) list unlink/link; timeout insertion is O(1) unordered list |
| `asyncFast` enter/exit | no | no | records stack boundary; strict LIFO required |
| `async` enter/exit | maybe `malloc` | copies unmigrated stack segment | for suspension across ordinary calls; cost proportional to stack depth |
| Timeout expiry | no | no | unordered + ordered lists, merge sort on demand |
| `Async_Now()` read | no | no | 64-bit software clock + HW counter (see §7) |

### 2.1 Measured DWT cost (STM32H750, Cortex-M7, HSI 64 MHz)

Method: RAM-loaded firmware (**Flash untouched**) + DWT CYCCNT instrumentation + TIM2 1 ms up-counter.
Full workflow and pitfalls: [docs/TOOLS.md](docs/TOOLS.md) §9.

| Item | Measured (cycles) | @64 MHz |
| --- | --- | --- |
| DWT cycles per 1 ms tick | 64000 | 1.000 ms (confirms HSI 64 MHz) |
| `Async_Now()` (seqlock included) | min 242 / avg 248 | ≈ 3.8 µs / 3.9 µs |
| TIM2 1 ms ISR (tick callback included) | min 177 / max 223 | ≈ 2.8–3.5 µs |
| Monotonicity stress (596397 reads) | 0 rollback / 0 fallback / 2101 retries | see §7 |

> Conditions: default HSI 64 MHz, default I/D cache state, no timing-specific optimization.
> Values are for comparison, not best-case claims.

## 3. Repository layout

```
include/async/   public API (async.h entry; every external interface documented)
src/             kernel: scheduler / context / coroutine / sync / timer / time
port/cortex-m/   Cortex-M port (PRIMASK, DMB/ISB, WFI, SP/FP, DWT; Thumb-1/2)
port/host/       host port for unit tests
tests/host/      159 host checks
tests/compile/   Thumb matrices: matrix.ps1 (Zig/clang 30/30) + matrix-gcc.ps1 (GCC 35/35)
tests/qemu/      QEMU mps2-an385: harness / scheduler runtime / timestamp race
tests/bench/     STM32H750 hardware DWT benchmark (RAM-loaded, Flash untouched)
tools/           portable toolchain installer, hardware debug script
examples/        STM32H750 example (still v1 API, see §8)
legacy/          v1 sources for reference (to be removed)
```

## 4. Quick start

### 4.1 Requirements

- Production/hardware: **arm-none-eabi-gcc**, mandatory `-fno-omit-frame-pointer` (the kernel reads r7 as FP);
- Compile checks: Zig/clang (`tests/compile/matrix.ps1`) or the CubeIDE GCC (`tests/compile/matrix-gcc.ps1 -GccPath ...`);
- For freestanding builds without libc use a shim such as `tests/qemu/shim/stdlib.h`;
- Targets: Cortex-M (Thumb). M0/M0+/M3/M4/M7 pass the compile matrices; M3 (QEMU) and M7 (HW DWT benchmark) have runtime validation.

Installation and network notes: [docs/TOOLS.md](docs/TOOLS.md).

### 4.2 Minimal wiring

```c
#include "async/async.h"

static void timer_config(size_t reload, void (*irq)(void))
{
    TIM7->ARR = (uint32_t)reload;
    g_tick_irq = irq;               /* start 1 ms tick, call g_tick_irq() from the ISR */
}

static bool btn_cond(size_t index, size_t user)  /* index=0 initial, 1..N event source */
{
    (void)index;
    return *(bool *)(uintptr_t)user;
}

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

int main(void) {
    Async_SetTimebase(60000, &TIM7->CNT, timer_config, NULL);
    Async_Start(entry);             /* returns only on panic/exit */
}
```

`Async_TaskCreate` allocates the TCB from the heap; `Async_TaskCreateStatic(&storage, fn)` uses caller-provided storage.

## 5. API surface

All public headers live under `include/async/`; their comments are authoritative.

| Group | API |
| --- | --- |
| Start/scheduling | `Async_Start`, `Async_TaskCreate`, `Async_TaskCreateStatic`, `Async_LoopHook`, `Async_IdleHook`, `Async_Panic`, `Async_GetDebugInfo` |
| Coroutines | `async` / `asyncFast` / `async_end`, `Async_Yield`, `Async_YieldMigrate` |
| Wait/notify | `AsyncSubject_Init`, `Async_Notify`, `Async_WaitInstall`, `Async_Wait`, `Async_WaitAt`, `Async_WaitFor`, `Async_WaitUninstall` |
| Time | `Async_SetTimebase`, `Async_Now`, `Async_NowBase`, `Async_Decode`, `Async_Ms`, `Async_Us`, `Async_TimeGetStats`, `Async_TimeResetStats` |
| Port layer | `AsyncPort_*` (`port/cortex-m` for Cortex-M; porting to another MCU only touches this layer) |

## 6. Verified results

| Verification | Command | Result |
| --- | --- | --- |
| Host unit tests | `tests\run-tests.ps1` | 159 checks, 0 failed (timers, 3-domain timestamp races, legacy rollback comparison, long-domain carry, deadline) |
| GCC compile matrix | `powershell -File tests\compile\matrix-gcc.ps1` | **35/35**: M0/M0+/M3/M4/M7 × 7 sources, `-Os -fno-omit-frame-pointer -Wall -Wextra` |
| Zig/clang compile matrix | `powershell -File tests\compile\matrix.ps1` | 30/30: M0/M0+/M3/M4/M7 × 6 sources |
| QEMU harness | `.\tests\qemu\an385\run.ps1` | PASS: build/run/semihosting `QEMU-HARNESS-OK`, exit 0 |
| QEMU scheduler runtime | `.\tests\qemu\an385_lib\run.ps1` | PASS: heap + static TCB create/dispatch/exit, system resume, `Async_GetDebugInfo` |
| QEMU timestamp race | `.\tests\qemu\an385_time\run.ps1` | PASS: 30273882 reads, **0 rollbacks**, 0 invalid samples, 1250 retries, 0 fallbacks, 3003 ticks |
| STM32H750 DWT benchmark | `.\tests\bench\h750\run.ps1` | PASS: 596397 reads **0 rollbacks**, 0 fallbacks, 2101 retries; `Async_Now` 242/248 cycles; ISR 177–223 cycles (see §2.1) |
| Hardware debug chain | `.\tools\debug-h750.ps1` | ST-LINK/V2 + STM32H750: reset halt, HW breakpoints, step, regs/memory, detach — verified ([docs/TOOLS.md](docs/TOOLS.md) §8) |

## 7. Timestamp: three domains, race rollback, and seqlock

The timestamp is a 64-bit 16.16 fixed-point millisecond value assembled from three domains updated at
very different rates:

| Bits | Domain | Writer / rate | Purpose |
| --- | --- | --- | --- |
| bit[63:32] | long-term | tick ISR, carries every 65536 ms | absolute time |
| bit[31:16] | software fast | tick ISR, +1 every 1 ms | integer milliseconds |
| bit[15:0] | hardware | HW counter within a tick | fractional milliseconds |

**Race problem**: the legacy scheme (read software low word twice + splice hardware fraction) can mix two
tick generations when the tick lands between reads, stepping time **backwards by up to ~1 ms**.
Host test `test_time_legacy_scheme_rollback` reproduces this rollback as a regression guard.

**Seqlock fix**:

```c
// tick ISR (writer)
seq++;  barrier();  current_time += 1ms;  barrier();  seq++;
// reader
s1 = seq;
low = stamp[0]; high = stamp[1]; counter = *hw_counter;
s2 = seq;
if (s1 == s2 && (s2 & 1) == 0) { /* same generation, decode */ }
else retry (up to 8)
```

- Normal path is strictly non-decreasing: within one generation the HW fraction grows; across ticks the
  software domain increments by 1 ms and the fraction restarts at 0;
- If retries are exhausted: task context takes a short critical section (tick masked) and re-reads the same
  generation; ISR context degrades to the software domain only with `valid=false` — **mixed generations are
  never returned**;
- Diagnostics: `Async_TimeGetStats()` exposes retries/fallbacks (`fallbacks` should stay 0), `Async_TimeResetStats()` clears;
- Measured: QEMU M3 30273882 reads with 0 rollbacks; STM32H750 596397 reads with 0 rollbacks.

Implementation: `src/async_time.c`; `AsyncTime_DecodeSample()` is exposed for diagnostics/unit tests.

## 8. Known limitations (important)

1. **Coroutine suspension/frame migration depends on compiler addressing**: the suspend path needs locals
   addressed via the frame pointer (r7). `-fno-omit-frame-pointer` only maintains the r7 chain, it does
   **not** force r7-relative locals:

   | Compiler / options | Local addressing (`tests/compile/fp_probe.c`) |
   | --- | --- |
   | arm-none-eabi-gcc `-Os -fno-omit-frame-pointer` | `[r7]` (measured on this machine) |
   | arm-none-eabi-gcc `-Os -fomit-frame-pointer` | `[sp]` |
   | Zig/clang `-Os -fno-omit-frame-pointer` | `[sp]` (also with `-Xclang -mframe-pointer=all`) |
   | Zig/clang `-O0 -fno-omit-frame-pointer` | `[sp]` |

   So the v2 suspend/resume path is **not runtime-validated yet**; the QEMU scheduler test only covers
   non-suspending task bodies. The clean fix is one stack per coroutine plus SP save/restore (v2.1).
2. `async` (heap frame migration) and `asyncFast` (strict LIFO) remain experimental.
3. `examples/STM32H750VBTX` is still v1 API.
4. M0/M0+ compile-only; M4/M7 compile matrices pass, M7 has the DWT benchmark but no scheduler run.
5. No priorities, tickless idle, semaphores/event groups; `malloc` failure panics.
6. No CI or static analysis yet; `legacy/` needs cleanup.
7. QEMU does not emulate DWT (`available=0`); cycle numbers must come from hardware (§2.1).
8. Hardware DWT benchmark uses default HSI 64 MHz / default cache state — not tuned.

## 9. Development, testing, and debugging

```powershell
# toolchain (portable install, see docs/TOOLS.md)
node tools/install-tools.mjs
. .\.tools\env.ps1

tests\run-tests.ps1
powershell -File tests\compile\matrix.ps1
powershell -File tests\compile\matrix-gcc.ps1

.\tests\qemu\an385\run.ps1        # board harness
.\tests\qemu\an385_lib\run.ps1    # scheduler runtime
.\tests\qemu\an385_time\run.ps1   # timestamp race

.\tests\bench\h750\run.ps1        # HW DWT benchmark (ST-LINK, RAM load)
.\tools\debug-h750.ps1
```

**Debug friendliness**:

- `Async_GetDebugInfo(&info)`: current task, ready/run list sizes, timer count, tick, timestamp retries/fallbacks;
- `Async_TimeGetStats()`: timestamp race diagnostics (`fallbacks` should be 0);
- GDB can inspect the non-static global `async_kernel` (`current_time`, `time_seq`, `running`, `ready_head`, ...);
- Internal weak `Async_DebugHook(event, a, b)`: default empty; a debug firmware can override it with a strong symbol;
- Hardware RAM-load + DWT instrumentation is reproducible (`tests/bench/h750`) with zero flash-write risk;
  details in [docs/TOOLS.md](docs/TOOLS.md) §9 (VTOR, completion breakpoint, restoring the original flash reset vector).

Branching: `refactor/v2` is the v2 development branch (tags `v0.2.0-dev.*`); `main` is v1.

## 10. License

Apache License 2.0, see [LICENSE](LICENSE).
