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

---

## Sync-call extension re-check (14 steps, S0–S13)

**Reviewed:** `docs/visualizer/scenario.js` SHA-256 `5f1d550af6790bcb1b68ff61b67034cc67d5b3d3015819296cac637e1cc8bad5`
(2026-12-15 23:23:54 +08:00); `main.c` SHA-256 `ff5ef171…`; `pingpong_noheap.elf` `1311a7fb…`;
`out/result.txt` / `out/gdb.out` (23:24:49). Independent checker:
`.tools/tmp/pp_sync_scenario_review.mjs` (read-only). The earlier 12-step section above is
historical; old S8–S11 now correspond to S10–S13.

### Verdict

**PASS** on measured data, helper geometry/caller/return, A/B wait/Notify/LIFO, flags/rounds,
S8/S9 frame sets, static remeasure and stack bounds (0 hard failures). One scenario text leftover
(G1) and docs-consistency items G2–G3; no numeric, frame, state or behavior defect.

### Evidence

1. **Measured data:** all S0–S13 `sp/fp/sb/tcb/phase` match `out/result.txt` and `out/gdb.out`.
   Final: `magic=50494e47`, `local_ok=3`, `mismatch=0`, `CFSR=0`, `turn/b_done/a_done=0/1/1`,
   `a_rounds/b_rounds=1/2`. GDB helper line: `saved_r7=0x2407FEC0`, `saved_lr=0x24000509`.
2. **Helper call/return (ELF + GDB):** source `sync_helper(0xA7)` compiled as
   `sync_helper.constprop.0` at `0x24000418` (constant-arg clone; still an ordinary C call).
   Prologue `push {r7,lr}` 8 + `sub sp,#32` 32 = 40 B; at S8 `SP=FP=0x2407FDF8`, frame
   `0x2407FDF8..0x2407FE20`, immediately below B (`0x2407FE20..0x2407FE90`). Call site
   `task_a:0x24000504` (`bl sync_helper`), saved lr `0x24000509` returns to `0x24000508` in
   `task_a`; saved r7 at `0x2407FE18` = `0x2407FEC0` (A's FP); saved lr at `0x2407FE1C` = `0x24000509`.
   Epilogue `add r7,#32; mov sp,r7; pop {r7,pc}` restores SP=`0x2407FE20`, r7=`0x2407FEC0` for S9.
   A's guard now also checks `hv == 0xAE`; `local_ok=3` confirms the helper return value.
3. **Helper caller semantics:** `sync` frame has `task:"A"`, `caller:"A"`, `kind:"sync"`, no
   `root`/`tcb`, and A's own caller remains `wrapper_A`. A→sync is an ordinary C call within task A
   (saved r7 = A FP, saved lr in `task_a`); it is not cross-task, not a new task, and not a
   wrapper root. B's frame is physically above the helper but is **not** its caller — no B→sync link.
4. **S8/S9 frame sets and SP/FP/sb:** S8 has 8 frames (adds `sync`; B/`wb`/A/entry retained),
   `activeFrame=sync`, `SP=FP=0x2407FDF8`, `sb=0x2407FE20` (B low). S9 removes `sync` and returns
   to 7 frames, `SP=0x2407FE20`, `FP=0x2407FEC0`, `sb=0x2407FE20`, B/`wb` retained.
   S10 7 frames; S11 5 (B/`wb` removed); S12 3 (A/`wa` removed); S13 2 (`mainbase`,`system`).
   S11 SP=`0x2407FE20` is below the lowest present frame (`0x2407FEB8`) **by design**; all other
   steps have SP at the lowest present frame low (S8 at helper low `0x2407FDF8`).
5. **Wait/Notify/LIFO with the sync call:** S7/S8/S9 states/flags/staticState/TCB are identical
   (A RUN, B WAIT, entry WAIT; turn/b_done/a_done = 0/0/0; `wrapper_A` TCB); S8/S9 `notify:null`.
   A's `wait_a` stays installed/`GO` (step-event label) while `sync_helper` runs; B's `wait_b` stays
   `WAIT`; entry stays `WAIT`. S10 Notify (`g_turn=1`, wakes B) → B resumes; S11 B Notify
   (`g_b_done=1, g_turn=0`) wakes A, B exits; S12 A Notify (`g_a_done=1`) wakes entry, A exits;
   S13 entry exits → system. LIFO exit is B (S11) → A (S12) → entry (S13); helper returns before A
   blocks, so it cannot violate fast-scope LIFO. No deadlock/race/wrong state.
6. **Wait labels:** S4 A `—` (install after SNAP 4), S5 `ARMED`; S6 B `PASS` (after SNAP 6);
   S7/S8/S9 A `GO`; S10 B `GO`; S11 A `GO`; S12 entry `GO`; S13 all `EXIT`. This matches `main.c`
   SNAP placement and is documented by `meta.waitNote`, S4 detail and S6 detail.
7. **Static remeasure (nm/objdump):** `system TCB 0x24001490` (`async_kernel 0x24001450` + 0x40),
   `entry_bootstrap 0x24001410`, `g_boot_a 0x24001258`, `g_boot_b 0x24001228`; scenario
   `statics`/`boot`/`tcb` match. `g_sink 0x24001288` is recorded in the header comment and
   RESULT.md, not in `statics[]` (it is not a TCB — intentional; optional non-TCB row).
8. **Meta/geometry:** `stackLow=0x2407FDF8` = helper low; `stackUsedMax=520` = `0x24080000-0x2407FDF8`
   (`0x208`); `stackBase=0x2407FFC8`; heap=0. Old frame geometry unchanged (entry 80, A/B 112,
   wrapper 40, system 24 LoopHook, main 24, main/start 56); helper adds 40 B. Static addresses moved
   +0x50 as documented; stack frames/stack TCBs unchanged.

### Findings

| # | Severity | Where | Issue | Suggested correction |
|---|---|---|---|---|
| G1 | Low | `scenario.js` `tasks.system.desc` / `.frame` | Still say **S1/S11**; in the 14-step version system runs at **S1 and S13** (S11 is “B 退出 → A”). | Change to `S1/S13`; add system-frame presence assertions for S1/S13 to the scenario validator. |
| G2 | Low | `docs/visualizer/SPEC.md` | Stale 12-step facts remain: old static addresses (line 66), bottom `0x2407FE20` (line 61), autoplay stop at S11 (line 83), Notify steps `S5/S7/S8/S9/S10` (line 86), frame `kind` list omits `sync` (line 96), `7 / 12` example (line 35); frame/caller lists omit the helper (lines 51/59). | Update SPEC to 14-step geometry/addresses: bottom `0x2407FDF8`, statics `0x24001490/0x24001410/0x24001258/0x24001228`, stop S13, Notify steps S5/S7/S10/S11/S12, `kind` includes `sync`, add helper frame/caller `A→sync_helper`, 1/14 example. |
| G3 | Low | `docs/visualizer/index.html` | Static fallback still says `S0 · 1 / 12` and `aria-valuemax="12"` (lines 57/60); `app.js` rewrites both to `/14` on boot. | Set fallback to `1 / 14` and `aria-valuemax="14"` (or remove numeric fallback). |
| G4 | Note (coordination) | `docs/visualizer/README.md:117-118` / `UI_REVIEW.md` | README says both review docs have a sync-extension addendum; at this check `UI_REVIEW.md` still had no sync/14-step content. | UI reviewer appends its addendum, or adjust README wording. |

Prior findings status in the 14-step version: F1 fixed (S4 `—`, detail notes install after SNAP 4);
F2/F3 fixed (old S8 content now S10, with `SP=0x2407FE20, FP=0x2407FE28` and `B 帧底` wording);
F4 accepted as documented step-event semantics; F5 wording fixed, but its step reference is G1;
old S11 title/event wording is fixed in the new S13.

### Validation run

- `node .tools/tmp/pp_sync_scenario_review.mjs` → **0 hard invariant failures; 8 findings**
  (1 scenario label + 6 SPEC items + 1 index.html fallback = G1/G2/G3; exit 0).
- `node tools/validate-pure-stack-scenario.mjs` → **PASS** (14 steps, 10 frames, heap=0; S7/S8/S9/S11 values).
- `node tools/validate-pure-stack-visualizer.mjs` → **PASS** (views/table for 14 steps; S7/S8/S9 alerts,
  A→sync caller link, sync geometry, S13 reclaim).
- `node --check docs/visualizer/scenario.js` and `app.js` → OK.
- Independent assertions included: 14-step schema; frame table vs ELF prologues/CFI; all measured
  sp/fp/sb/TCB/phase and final counters; GDB helper saved r7/lr; frame presence/overlap/contiguity/
  bounds; active-frame/FP/SP/sb invariants (S7/S9 A outer, S8 helper, S11 stale SP, S13 system);
  helper-is-not-a-task and A→sync caller; S7/S8/S9 scheduling invariance; wait tokens/timing/Notify
  order; flags monotonic + flag-change steps == Notify steps; static bootstrap migration; LIFO exit
  order; meta bounds/heap; step-numbering and docs checks (G1–G3).

Repo validator gaps worth closing: it does not assert helper saved r7/lr (only geometry/caller),
S7–S9 scheduling invariance, system-frame presence at S1/S13, or wait timing; the independent
checker covers these. Bench docs (`examples/bench/h750_pingpong_noheap/README.md`, `RESULT.md`) and
`docs/VERIFY_v0.2.10.md`/`TEST_AUDIT.md` were checked and match S0–S13 and the remeasured statics.


---

## Lead response / post-review fixes (sync extension)

Applied after the sync-call re-check (scenario SHA-256 now `e5c5e9b46c0231be991fc7b81712d56a48d7bf325205fdf2a7a674f5540173c4`):

- G1: `tasks.system.desc` / `tasks.system.frame` now say **S1/S13** (was S1/S11); validator adds
  S1/S13 system-frame/SP=FP checks and an S1/S11-text guard. No numeric/state changes.
- G2: `docs/visualizer/SPEC.md` updated for the 14-step geometry: bottom `0x2407FDF8`, new static
  addresses (`0x24001490 / 0x24001410 / 0x24001258 / 0x24001228`), stop at S13, Notify steps
  S5/S7/S10/S11/S12, `kind` includes `sync`, helper frame/caller notes, 14 steps.
- G3: `index.html` static fallback progress changed to `1 / 14` / `aria-valuemax=14`; boot derives
  the same values from data.
- G4: UI re-check addendum is being appended separately to `UI_REVIEW.md`; README wording stands once present.
- Re-run: `node tools/validate-pure-stack-scenario.mjs` → PASS (14 steps, 10 frames, heap=0);
  `node tools/validate-pure-stack-visualizer.mjs` → PASS; `node --check` OK; no firmware/scenario numeric changes.
