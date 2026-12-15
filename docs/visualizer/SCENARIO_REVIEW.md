# Scenario Review — Pure-Stack Ping-Pong

**Reviewed:** `docs/visualizer/scenario.js` SHA-256 `fbf53e83cebef51594bc2b8daabb3c806e3aeb09a17fa6b5165edb5fa5acfd31`
(2026-12-15 22:26 +08:00), current `main.c` / `pingpong_noheap.elf` / measured run.

**Evidence used:** `examples/bench/h750_pingpong_noheap/main.c`, `out/result.txt`, `out/gdb.out`,
`pingpong_noheap.elf` (objdump prologues + DWARF CFI, symbols), `src/async_scheduler.c`,
`src/async_coroutine.c`, `src/async_sync.c`, `include/async/*.h`, `docs/visualizer/SPEC.md`.
**Scope:** independent review only; no scenario/firmware edits. Temporary checker:
`.tools/tmp/pp_scenario_review.mjs`.

## Verdict

| Area | Result |
|---|---|
| Measured values S0–S11 (SP/FP/sb/TCB/phase) | **PASS** — all 12 match `result.txt` / `gdb.out` |
| Frame geometry, `stack_base`, S7/S9 SP≠FP and reclaim | **PASS** — matches ELF prologues, CFI and measured values |
| Task / wait / Notify / initial-pass / LIFO / final flags & rounds | **PASS** — timeline matches `main.c`; no deadlock, race or wrong state |
| Caller semantics, static bootstrap migration, ready lists, TCB locations | **PASS** |
| Wait-label timing and UI text | **FAIL (minor)** — 5 findings below; no numeric or state-value mismatch |

**Overall: PASS on measured data, behavior and structural self-consistency (0 hard failures).**
The five text/label items are minor; S4 `waits.A` and the S8 event/detail text are the two I
recommend correcting before calling the scenario final. No firmware or numeric data needs changing.

**Decisions requested by the Lead:** S4 `waits.A` should be **`"—"`** (the wait is not installed
at SNAP(4)); S6 `waits.B` may keep **`"PASS"`** only as a step-event label (the initial pass is
real but occurs immediately after SNAP(6)) — add that definition to the S6 detail/legend, or
change it to `"—"` if `waits` must be snapshot-only (in which case the pass remains described in
S6 event/detail).

## Findings

| # | Severity | Step / field | Issue | Suggested correction |
|---|---|---|---|---|
| F1 | Medium | S4 `waits.A` | Shows `ARMED`, but `Async_WaitInstall(&g_wait_a, …)` is `main.c:223`, **after** `SNAP(4)` at `main.c:222`. `wait_a` is not installed yet. Elsewhere `ARMED` means installed-but-not-blocked (S2/S3 entry, S5 A). | Set S4 `waits.A` to `"—"`; keep S5 `"ARMED"`. Optionally add “A 随后安装 wait_a” to S4 event. |
| F2 | Medium | S8 `event` | `SP=FP=0x2407FE20/0x2407FE28` is self-contradictory. Measured S8: `SP=0x2407FE20`, `FP=0x2407FE28` (SP≠FP, same separation as S6/S7/S9). | `SP=0x2407FE20，FP=0x2407FE28（B 为栈顶 Fast）`. |
| F3 | Low | S8 `detail` | `stack_base=B FP=0x2407FE20` mislabels the value: `0x2407FE20` is B frame low / SP / `stack_base`; B's FP is `0x2407FE28`. | `stack_base=B 帧底 0x2407FE20，B 恢复时 SP=0x2407FE20，FP=0x2407FE28`. |
| F4 | Low | S6 `waits.B` | Shows `PASS`, but `SNAP(6)` is at `main.c:196`; `WaitInstall` is at 197 and the initial `Async_Wait` condition check at 198. At the snapshot `wait_b` is not installed yet. The pass itself is real and non-blocking. | Preferred: keep `PASS` as a **step-event** label (like `GO`), and note in S6 detail/legend “PASS = 本步内首次 Wait 的初始条件通过”；or set `"—"` at S6 (event/detail already explain the pass). |
| F5 | Low | `tasks.system.desc` | Says `不占 task 栈帧`, but the scenario shows a 24 B `system` frame at S1/S11 (the `Async_LoopHook` frame). | `静态 TCB 0x24001440；无 wrapper/TCB 栈帧；LoopHook 运行时占用共享栈 24 B（S1/S11）`. |

### Wait timeline vs `main.c` (SNAP-placement check)

| Waitable | `main.c` | `scenario.js` |
|---|---|---|
| entry | Install 249 (before SNAP 2 at 250); wait 253; woken by A Notify 240; uninstall 256 | S2/S3 `ARMED`; S4–S9 `WAIT`; S10 `GO`; S11 `EXIT` — **matches** |
| A | Install 223 (**after SNAP 4 at 222**); wait 229; woken by B Notify 202; wait 236; woken by B Notify 210; uninstall 241 | S4 `ARMED` ⚠ F1; S5 `ARMED`; S6 `WAIT`; S7 `GO`; S8 `WAIT`; S9 `GO`; S10 `EXIT` |
| B | Install 197 + initial check 198 (**after SNAP 6 at 196**); wait 203; woken by A Notify 235; uninstall 211 | S6 `PASS` ⚠ F4; S7 `WAIT`; S8 `GO`; S9 `EXIT` |

The pass in B is a genuine **initial-condition** pass (`cond_b(0)` sees `g_turn == 1`), not a
Notify wake: A's S5 Notify happens before B installs `wait_b`, which the scenario correctly notes.
A's wait is reused for two waits (turn==0, then g_b_done); B's wait is used for the initial pass
and one block. No lost wakeups: every required Notify happens while its target is already WAITING.
Note for the UI: at S7/S8/S9/S10 the task named in `notify` is not the running task at that
snapshot — it ran the Notify, then blocked/exited while the woken task resumed. At S5 the notifier
(A) is still running. This is correct and should not be “fixed”.

## Verified semantics (evidence)

1. **Measured data:** every step's `sp`, `fp`, `sb`, TCB and `phase` equals `out/result.txt`
   (and `out/gdb.out`). Final result: `magic=50494e47`, `local_ok=3`, `mismatch=0`, `CFSR=0`,
   `turn/b_done/a_done=0/1/1`, `a_rounds/b_rounds=1/2`.
2. **Timeline vs `main.c`:** SNAPs 0–11 at `main.c:267/168/250/252/222/228/196/230/205/237/254/172`
   map exactly to S0–S11 running tasks, states, flags and frame sets. Notify calls at
   `main.c:227/202/235/210/240` map to S5/S7/S8/S9/S10; these are exactly the flag-change steps.
   LIFO exit is B (S9) → A (S10) → entry (S11); `fast_top` exits match. Final flags/rounds match
   the measured result. No deadlock/race/wrong state.
3. **Waits/conditions:** `cond_entry` (`g_a_done != 0`), `cond_a` (`g_b_done || g_turn == 0`),
   `cond_b` (`g_turn == 1`) match `waitables[].condition` and `tasks[].waitCond`. Install/reuse/
   uninstall order matches `main.c` (except the S4/S6 snapshot-label timing above).
4. **Frame accounting (ELF + CFI):**

   | Region | Size | Derivation / measured anchor |
   |---|---|---|
   | main | 24 B | `Reset_Handler` push 8 + `main` push 16; S0 SP=0x2407FFE8, top=0x24080000 |
   | main/start | 56 B | main path 24 + `Async_Start` push 8 + `RunLoop` (push 12 + sub 12) 24; S1/S11 sb=0x2407FFC8 |
   | system | 24 B | `Async_LoopHook` push {r4,r5,r6,r7,r8,lr} = 24; S1/S11 SP=FP=0x2407FFB0 |
   | wrapper_entry/A/B | 40 B | push {r7,lr} 8 + sub #32 TCB; `r7` = TCB low = FP; saved r7=0 (root) |
   | entry | 80 B | push 9 regs 36 + sub #44; FP=low+8; SP=0x2407FF50, FP=0x2407FF58 |
   | A / B | 112 B | push 9 regs 36 + sub #76; FP=low+8; A SP=0x2407FEB8/FP=0x2407FEC0; B SP=0x2407FE20/FP=0x2407FE28 |

   `main` and `main/start` are aggregate snapshot regions (not single compiler frames); `main` is
   a subrange of `main/start` and they are never co-present. `RunLoop`'s 24 B frame sits inside
   `main/start`; the 24 B `system` frame is the LoopHook frame below `stack_base`. All measured
   SP/FP/sb values match; `S7` SP=0x2407FE20=stack_base=B low, FP=0x2407FEC0=A FP;
   `S9` SP=0x2407FE20, sb=0x2407FEB8, FP=0x2407FEC0, with B/wrapper_B removed.
   S9's SP lying below the lowest present frame is **by design** (stale B boundary after exit);
   the checker allows SP outside present frames.
5. **Caller semantics:** frames encode entry→`we`, A→`wa`, B→`wb`; wrappers are `root:true,tcb:true`
   with no caller; no cross-task links; entry is not A's caller, A is not B's caller. Creation
   relationships appear only in descriptions/events. Saved-r7 FP chain from CFI/disassembly:
   A `[FP+80]=0x2407FF28`, B `[FP+80]=0x2407FE90`, entry `[FP+48]=0x2407FFA0`, wrapper
   `[low+32]=0` — matches the scenario's caller graph and wrapper roots.
6. **Frame presence / TCB / ready / static:** RUN and WAIT tasks keep wrapper+frame; READY/EXIT/—
   have none; wrappers remain while the task lives. TCB strings match measured wrapper addresses
   (`0x2407FFA0/0x2407FF28/0x2407FE90`) and static system TCB `0x24001440`; bootstrap
   `entry_bootstrap/g_boot_a/g_boot_b` migrate at S2/S4/S6 and become stale. `ready` is a logical
   READY-only list (the kernel run queue also contains the RUN task); it equals READY tasks in all
   12 steps. `main` only S0, `system` only S1/S11, `mainbase` S1–S11.
7. **Static addresses vs ELF:** `entry_bootstrap 0x240013C0`, `g_boot_a 0x24001208`,
   `g_boot_b 0x240011D8`, system TCB `0x24001440` (`async_kernel+0x40`) — all match `nm`/objdump.
8. **Rounds/local_ok/mismatch:** not fields in `scenario.js`, but the step narrative (B round 1 at
   S7, A round 1 / B round 2 at S8, B round 2 completes at S9) matches `a_rounds=1`, `b_rounds=2`,
   `local_ok=3`, `mismatch=0`.

## Programmatic validation run

- Command: `node .tools/tmp/pp_scenario_review.mjs` (loads `scenario.js` in a Node `vm` with a
  `{window:{}}` stub, parses `result.txt`/`gdb.out`, checks every step).
- Result: **0 hard invariant failures; 5 semantic/text findings** (F1–F5); exit code 0.
- Existing checks: `node tools/validate-pure-stack-scenario.mjs` → **PASS**; `node --check
  docs/visualizer/scenario.js` → OK.
- Assertions executed:
  1. Schema: 12 steps in order, 9 frames, 5 tasks, 3 waitables, 4 statics; valid tokens.
  2. Measured cross-check for all S0–S11: `sp`, `fp`, `sb`, TCB, phase; final counters vs
     `gdb.out` RES and `result.txt` summary.
  3. Frame table vs ELF-derived geometry (addresses, sizes, alignment, bounds, FP/SP relations,
     wrapper root/tcb, same-task caller).
  4. Per-step: frames exist/unique, no overlap, contiguous high→low, top anchor; activeFrame
     present and its task==running; FP==active frame FP; SP/FP/sb invariants including S7/S9
     exceptions; main/mainbase/system presence; wrapper/frame pairing; state↔frame presence;
     ready==READY; flags expected, monotonic, equal measured phase; Notify steps==flag-change
     steps; static-bootstrap categories and migration order; TCB text; creation/exit order.
  5. Waits: allowed tokens; `WAIT`⇔state WAIT; `EXIT`⇔state EXIT; `ARMED/GO/PASS`⇒RUN;
     READY/uncreated⇒`—`; wait timeline vs SNAP placement (found F1/F4); reuse sequences.
  6. Caller/task metadata: entry→wrapper_entry, A→wrapper_A, B→wrapper_B; no entry→A/A→B;
     boot/wrapper/frame/caller addresses; `waitables` conditions vs `tasks.waitCond`; statics
     addresses/notes; meta (`heap=0`, bounds, `stackUsedMax`).
  7. Text: Notify actor/flag/wakee ordering; S7/S9 key addresses; round narration; S8
     contradictions (F2/F3); system description (F5); S9 SP-below-frames allowance.

The existing `tools/validate-pure-stack-scenario.mjs` passes but does **not** check wait
timing, `WAIT`⇔state WAIT, or TCB text; the independent checker above covers those. If the Lead
wants, add the wait assertions to the repo validator to keep F1/F4 from regressing.

## Other artifacts (outside `scenario.js`, optional)

- `examples/bench/h750_pingpong_noheap/RESULT.md:4` says entry creates A **and B**; actual code is
  entry → A (`main.c:251`), A → B (`main.c:224`). The task tree below it and the bench README are
  correct.
- `RESULT.md:61` “SP 为当前帧底” is only true when that frame is the innermost running frame; at
  S7/S9 SP=0x2407FE20 is below A's frame low (0x2407FEB8) and equals B's old boundary. Qualify it.
- `.tools/tmp/pp_fp.gdb` “saved LR” reads use A/B `FP+84` and entry `FP+52`; those slots hold
  saved r8, not LR (CFI: LR is at A/B `FP+100`, entry `FP+68`). The saved-r7 FP-chain reads
  (`A/B FP+80`, `entry FP+48`, wrappers `low+32`) are correct and are the ones used in RESULT.md.
- S11 title/event “system 回收” / “仅静态区保留” can read as system being reclaimed or no stack
  left. System keeps running on its static TCB and `main/start` 56 B remains; prefer “system
  接管/回收 entry 资源” and “仅静态 TCB 保留（main/start 仍在栈上）”.


---

## Lead response / re-validation

Applied after this review (scenario SHA-256 now `ab0af8b4255c1970b6c53f0f0cb77dc84347b4e1603d08346dae50c2327300d9`):

- F1: S4 `waits.A` → `"—"`; S5 stays `"ARMED"`; S4 detail notes install happens after the S4 snapshot.
- F2/F3: S8 event/detail corrected to `SP=0x2407FE20, FP=0x2407FE28` and `stack_base=B frame low 0x2407FE20`.
- F4: S6 `waits.B = "PASS"` retained as step-event label; S6 detail defines PASS as the initial
  condition pass after SNAP(6); `meta.waitNote` records the semantics for the UI.
- F5: `tasks.system.desc` clarified: static TCB, no wrapper/TCB stack frame, LoopHook occupies 24 B
  on the shared stack at S1/S11.
- S11 title/event/detail corrected: system keeps running on static TCB; `main/start` 56 B + system
  24 B remain; only entry/A/B wrapper/frame/stack-TCB are reclaimed (not "only static area remains").

Re-run: `node tools/validate-pure-stack-scenario.mjs` → PASS (12 steps, 9 frames, heap=0;
S7 SP=0x2407FE20/FP=0x2407FEC0/sb=0x2407FE20; S9 SP=0x2407FE20/FP=0x2407FEC0/sb=0x2407FEB8);
`node --check docs/visualizer/scenario.js` → OK. No numeric/frame/state changes.
