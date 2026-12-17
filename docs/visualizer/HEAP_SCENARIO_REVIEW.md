# Heap + Stack Scenario Review (14 steps, S0–S13)

> **Status:** initial review (snapshot `4f2e94ca…`) found H1 (heap frame/caller order reversed). The corrected snapshot `dde00c4a…` was re-checked; see **“H1–H3 fixes / re-check”** at the end — **final verdict PASS, H1–H3 closed**. The initial FAIL table below is kept as history.

**Reviewed:** `docs/visualizer/scenario-heap.js` SHA-256 `4f2e94cad13aed90b7a5469a1451c4c4fe6d33b7dcd18efc9061193ba067d8b2`
(2026-12-17 21:11:11 +08:00); `examples/bench/h750_pingpong_heap/main.c` `f82af7a8…`,
`pingpong_heap.elf` `df9e1770…`, `out/result.txt` / `out/gdb.out` (21:09:43).
Compare baseline: pure `scenario.js` `e5c5e9b4…` (14-step version; system refs fixed to S1/S13).
Independent checker: `.tools/tmp/pp_heap_scenario_review.mjs` (read-only).

## Verdict

| Area | Result |
|---|---|
| Measured snapshots S0–S13 (SP/FP/sb/heap/TCB/frame/phase) | **PASS** — all 14 match `result.txt` and `gdb.out` |
| Heap accounting: 4 blocks, 8 alloc/free events, replay, current/peak 304/0 | **PASS** |
| Stack frames, stack_base, SP/FP, S7/S8/S9/S11/S12/S13 | **PASS** |
| Helper geometry, saved r7/lr, A→sync ordinary C (cross-region) | **PASS** |
| TCB locations, static remeasure, same structure as pure scenario | **PASS** |
| Heap frame/caller split inside entry/A frame blocks, startup-root addresses | **FAIL — H1 (High)** |

**Overall: FAIL on heap block geometry (H1); all measured/behavioral/accounting checks PASS.**
The heap blocks' **caller/frame order is reversed**: `AsyncTaskStartup`'s 8 B caller frame is at the
**high** end of each payload, and the 80/112 B task frame starts at `payloadLow`; the scenario puts
the caller at `payloadLow` and the frame at `FP..blockEnd`. This shifts `frames.entry/A.low/high`,
`heapBlocks.*.frameLow/High/callerLow/High`, the two `callers.startup_*` addresses, and several UI /
validator / doc assumptions. Everything else (snapshots, heap totals, stack/helper, TCB/static,
wait/Notify/LIFO, same structure) checks out.

## H1 — heap frame/caller order (High)

**What the firmware does**

- `entry` prologue: `push 9 regs` 36 + `sub sp,#44` = **80 B**; `r7 = sp+8`.
  `A` (`task_a`) prologue: 36 + `sub #76` = **112 B**; `r7 = sp+8`.
  `AsyncTaskStartup` does `push {r7,lr}` = **8 B** before `blx fn`.
  `__Async_CoroutineEnter` captures `scope->sp` **after** the task prologue and copies
  `[scope->sp, stack_base)` **ascending** into the `malloc` payload.
- Entry: `stack_base=0x2407FFC8`; startup caller frame `0x2407FFC0..C8`; entry frame
  `0x2407FF70..C0`; `scope->size=0x58=88` → measured `malloc(88)` payload `0x240017F0`.
  Copying low→low: **entry frame `0x240017F0..0x24001840`**, **caller `0x24001840..0x24001848`**.
  `r7 0x2407FF78` → **FP `0x240017F8` = frameLow+8**.
- A: `scope->size=0x78=120` → `malloc(120)` payload `0x24001878`;
  **A frame `0x24001878..0x240018E8`**, **caller `0x240018E8..0x240018F0`**;
  **FP `0x24001880` = frameLow+8**.
- Cross-check: FP=frameLow+8 matches both prologues; old `h750_memflow` had `add r7,sp,#0`
  (FP=frameLow), which is not true for this build. The measured `fe`/`fa` values
  (`0x240017F8`/`0x24001880`) and alloc requests (`88`/`120`) are only consistent with the split above.

**Scenario currently has (wrong):** caller at `payloadLow`, frame at `FP..blockEnd`.

| Field | Scenario (wrong) | Correct |
|---|---|---|
| `heapBlocks.entry_frame.frameLow` / `frameHigh` | `0x240017F8` / `0x24001848` | `0x240017F0` / `0x24001840` |
| `heapBlocks.entry_frame.callerLow` / `callerHigh` | `0x240017F0` / `0x240017F8` | `0x24001840` / `0x24001848` |
| `heapBlocks.a_frame.frameLow` / `frameHigh` | `0x24001880` / `0x240018F0` | `0x24001878` / `0x240018E8` |
| `heapBlocks.a_frame.callerLow` / `callerHigh` | `0x24001878` / `0x24001880` | `0x240018E8` / `0x240018F0` |
| `frames.entry.low` / `high` | `0x240017F8` / `0x24001848` | `0x240017F0` / `0x24001840` |
| `frames.A.low` / `high` | `0x24001880` / `0x240018F0` | `0x24001878` / `0x240018E8` |
| `callers.startup_entry.fromAddr` | `0x240017F0` | `0x24001840` |
| `callers.startup_a.fromAddr` | `0x24001878` | `0x240018E8` |

Unchanged and correct: `payloadLow/High`, `blockLow/High`, `blockSize` (96/128), `frameSize` (80/112),
`callerSize` (8), `fp` (`0x240017F8` / `0x24001880`), TCB blocks, alloc/free addresses/totals,
`A_sync.fromAddr = 0x24001880` (A FP / saved r7), `wb_B.fromAddr = 0x2407FFA0`.
Also update the scenario text: `tasks.entry.frame` / `tasks.A.frame`, `S2.detail`
(`frame [0x240017F0,0x24001840)`, `caller [0x24001840,0x24001848)`), and `S8.detail`
(`A heap 帧 [0x24001878,0x240018E8)`); the `allocEvents` label order can read
`8 头 + 80 帧 + 8 caller` / `8 头 + 112 帧 + 8 caller`.

## H2 — Downstream assumptions to fix with H1 (Medium)

- `tools/validate-heap-stack-scenario.mjs:174,177` **asserts the reversed split**; it passes now only
  because it encodes the same mistake. Update to the table above, and add order/consistency checks:
  `payloadLow === blockLow+8`, `frameLow === payloadLow`, `callerHigh === payloadHigh`,
  `frameHigh === callerLow`, `frameHigh-frameLow === frameSize`, `callerHigh-callerLow === callerSize`,
  `fp === frameLow+8`, `frames.entry/A.low/high === frameLow/High`, and
  `callers.startup_*.fromAddr === callerLow`.
- `docs/visualizer/heap-stack-app.js:1968-1982,2483-2486` compute
  `headerBytes = callerLow-blockLow` and print `头 + caller + 帧`; with the corrected data this
  becomes `88 头 + 8 caller + 80 帧`. Change to `header = payloadLow-blockLow` (8),
  `frame = frameHigh-frameLow`, `caller = callerHigh-callerLow`, order `8 头 + 帧 + 8 caller`;
  adjust the mini-bar (`.heap-block__mini*`, `heap-stack.css:509-531`) so the caller band is at the
  high end. Line 2720's legend “caller 段与帧段的边界（frameLow = FP）” is false: entry/A have
  `FP = frameLow+8` (helper has `FP=SP=low`). Add the order checks to `validateScenario` (~1355-1360).
- Docs that encode the old order/ranges: `SPEC-HEAP.md:64-66` and `10-11`,
  `DIAGRAMS.md:63-64`, `examples/bench/h750_pingpong_heap/RESULT.md:17-18,69,71`,
  `examples/bench/h750_pingpong_heap/README.md:54-55`.
- Existing checks: `heap_logic_check.mjs` (473), `heap_dom_test.js` (3948), `heap_motion_test.js`,
  `heap_audit.mjs` all pass on the current data, but **none assert the internal split**; re-run after
  H1/H2. `validate-heap-stack-visualizer.mjs` does not check it either.

## H3 — FP vs frame-low wording (Low)

`docs/visualizer/README.md:103-104` and `SPEC-HEAP.md:10-11` say “帧 0x240017F8 / 0x24001880”;
those are **FP** values, not frame lows. Write “帧 0x240017F0..0x24001840（FP=0x240017F8）” and
“帧 0x24001878..0x240018E8（FP=0x24001880）” to avoid mixing the two.

Other minor notes (non-blocking):

- Heap S4/S6 `detail` do not repeat the pure-stack SNAP-timing sentences (“wait_a installed after
  SNAP 4”, “B PASS after SNAP 6”); `meta.waitNote` still defines the semantics globally.
- `allocEvents` labels / `heap.freed` are not in strict event order in a couple of places (e.g.
  `80 帧 + 8 caller + 8 头`, freed lists address-ordered); cosmetic, but align them while fixing H1.

## Verified evidence (all PASS)

1. **Snapshots / result:** all 14 S0–S13 rows match `result.txt` and `gdb.out` for `sp`, `fp`, `sb`,
   `hc`, `hp`, `tcb`, `te/ta/tb`, `fe/fa/fb`, `phase`; `result.txt` == `gdb.out` on all snapshots.
   Final: `magic=50494e48`, `local_ok=3`, `mismatch=0`, `CFSR=0`, flags `0/1/1`, rounds `1/2`,
   `heap_peak=304`, `heap_final=0`, `alloc_count=8`.
2. **Heap replay:** `H00..H07` match `allocEvents` exactly (seq/op/addr/blk/req); current
   `0 → 40 → 136 → 176 → 304 (S4–S11) → 136 → 0`, peak 304; live/freed sets, `present[]`, per-block
   `freeSeq` (12/12/11/11 for entry TCB/frame, A TCB/frame) and `blockSize` sums (304 alloc, 304 free)
   all match; blocks are contiguous
   `0x240017C0..0x240018F0` inside the 64 KiB arena (`0x240017C0..0x240117C0`).
3. **TCB/static (nm/objdump):** entry `0x240017C8`; A `0x24001850`; B `g_boot_b 0x240015F8` → wrapper
   `0x2407FFA0`; system `0x24011810` (`async_kernel 0x240117D0`+0x40); `g_sink 0x24001628`;
   `g_heap 0x240017C0`. Measured `te/ta/tb` transitions match S1–S13; `staticState.B` matches
   S5 boot → S6 migrated → S11 stale/EXIT.
4. **Stack / SP / FP / stack_base:** stack frames unchanged (main 24, main/start 56, system 24,
   wrapper_B 40, B 112 @ `0x2407FF30..A0`, helper 40 @ `0x2407FF08..30`); `stackLow=0x2407FF08`,
   `stackUsedMax=248`. S7 SP=`0x2407FF30` (stack=B low), FP=`0x24001880` (heap=A FP), sb=`0x2407FF30`,
   B/`wb` retained; S8 SP=FP=`0x2407FF08`, sb=`0x2407FF30`, B/`wb`/A/entry retained, helper below B;
   S9 SP=`0x2407FF30`, FP=`0x24001880`, helper removed; S11 SP=`0x2407FFC8`=sb (Async A gets
   stack_base; contrast pure S11 old B boundary), B/`wb` removed, heap 304; S12 SP=`0x2407FFC8`,
   FP=`0x240017F8`, heap 136; S13 SP=FP=`0x2407FFB0`, sb=`0x2407FFC8`, heap 0. In heap mode SP is
   always at the lowest present stack-frame low; FP region matches the active frame region.
5. **Helper / callers:** `sync_helper.constprop.0` at `0x2400058c` (push `{r7,lr}`+`sub #32` = 40 B);
   call `task_a:0x24000678`, next `0x2400067c`, Thumb LR `0x2400067D`; GDB `HELPER fp=0x2407FF08
   saved_r7=0x24001880 saved_lr=0x2400067D`; slots `[0x2407FF28]=A FP`, `[0x2407FF2C]=LR`.
   `A→sync` is an ordinary C call from the heap frame into the stack helper (same task A; B is
   physically above but is **not** the caller); `B→wrapper_B` is the stack root; `A`'s own caller is
   the 8 B `AsyncTaskStartup` heap root — concept is right, but its heap address is H1.
6. **Structure vs pure:** running/active task/states/waits/flags/ready/notify all identical in the
   14 steps; Notify at S5/S7/S10/S11/S12 == flag-change steps; LIFO B (S11) → A (S12) → entry (S13);
   no deadlock/race/wrong state.
7. **Wait labels / same notes:** S4 A `—`, S6 B `PASS`, S7/S8/S9 A `GO`, S10 B `GO`, S11 A `GO`,
   S12 entry `GO`; S7/S8/S9 states/flags/static and TCB location identical (S8's `tcb` text only adds
   the helper note); helper does not Notify or change heap.
8. **TCB locations:** `entry 0x240017C8` heap; `A 0x24001850` heap; `wrapper_B 0x2407FFA0` stack;
   `system 0x24011810` static; TCB strings and measured TCBs agree at every step.

## Validation run

- `node .tools/tmp/pp_heap_scenario_review.mjs` → **all non-H1 checks pass**; 17 failures are the
  14 H1 address/range fields + 3 H1 text ranges; 7 doc/UI findings (H2/H3). Exit 1.
- `node tools/validate-heap-stack-scenario.mjs` → PASS (14 steps, 8 frames, 4 blocks, 8 events),
  but it asserts the reversed split at lines 174/177 (H2).
- `node tools/validate-heap-stack-visualizer.mjs` → PASS (14 views/14 rows; S7/S8/S9/S11 alerts).
- `node tools/validate-pure-stack-scenario.mjs` / `validate-pure-stack-visualizer.mjs` → PASS.
- `node --check` on all four visualizer JS files → OK.
- UI tests: `heap_logic_check.mjs` 473/0, `heap_dom_test.js` 3948/0, `heap_motion_test.js` PASS,
  `heap_audit.mjs` STATIC AUDIT PASSED — all on current (H1-affected) data; they do not assert the
  internal split, so re-run after the fix.

## Recommended action

1. Apply H1 to `scenario-heap.js` (frame ranges, caller bands, `startup_*` fromAddr, text ranges);
   keep `A_sync.fromAddr=0x24001880`, `wb_B.fromAddr=0x2407FFA0`, blocks/alloc logs unchanged.
2. Update `validate-heap-stack-scenario.mjs` and `heap-stack-app.js` formulas/legend/mini-bar
   (and `heap-stack.css` if the mini-bar order changes), then re-run all heap + pure validators and
   the linkedom tests.
3. Fix the listed docs (SPEC-HEAP, DIAGRAMS, RESULT, README) and the FP-vs-frame-low wording.

---

## H1–H3 fixes / re-check (corrected snapshot)

**Re-reviewed:** `scenario-heap.js` SHA-256 `dde00c4a6e74f0ad5047229224787cdf1cfe8f2bcb72b8ec831b103ed0bbe85c`
(37176 B, 2026-12-17 21:54:36); `heap-stack-app.js` `1d567b2d…`; `heap-stack.css` `dc123f36…`;
`heap-stack.html` unchanged `4666c6dc…`; `validate-heap-stack-scenario.mjs` `a3ec35d1…`;
bench firmware/results unchanged (`main.c` `f82af7a8…`, ELF `df9e1770…`, result/gdb 21:09:43).
The H1–H3 section above is the historical first review; this section supersedes it.

### Verdict: PASS — H1, H2 and H3 closed

- **H1 closed:** scenario now has entry frame `0x240017F0..0x24001840` / caller
  `0x24001840..0x24001848` / FP `0x240017F8=frameLow+8`; A frame `0x24001878..0x240018E8` /
  caller `0x240018E8..0x240018F0` / FP `0x24001880=frameLow+8`; `frames.entry/A.low/high`,
  `callers.startup_entry/a.fromAddr` (`0x24001840`/`0x240018E8`), task/event/detail ranges and
  alloc labels (`8 头 + 帧 + 8 caller`) are all corrected. `A_sync.fromAddr=0x24001880` (A FP) and
  `wb_B.fromAddr=0x2407FFA0` are correctly preserved.
- **H2 closed:** `validate-heap-stack-scenario.mjs` now asserts `frameLow=payloadLow`,
  `callerHigh=payloadHigh`, `frameHigh=callerLow`, size/FP rules, frame-object and startup-caller
  consistency, and passes; `heap-stack-app.js` computes header from `payloadLow-blockLow`, prints
  `8 头 + 帧 + caller`, draws the caller band at the high end (`heap-stack.css` right-side band +
  body padding), and `validateScenario` has the same order checks. Rendered probe (linkedom):
  entry `96 B = 8 头 + 80 帧 + 8 caller`, `FP=0x240017F8 · 帧 0x240017F0..0x24001840 · caller
  0x24001840..0x24001848`; A `128 B = 8 头 + 112 帧 + 8 caller`, `FP=0x24001880 · 帧
  0x24001878..0x240018E8 · caller 0x240018E8..0x240018F0`; caller title says high-address end.
  `RESULT.md` tree/table, bench README, `SPEC-HEAP.md`, `DIAGRAMS.md`, visualizer README all
  updated to `8 头 + 帧 + caller-high-end`; old-order/tree-range scan is clean.
- **H3 closed:** README/SPEC-HEAP now write frame ranges plus FP
  (`帧 0x240017F0..0x24001840，FP=0x240017F8`; A similarly); no “帧 0x<FP>” ambiguity remains.
- **Data unchanged and still PASS:** bench firmware/result/ELF are byte-identical to the first
  review; all 14 snapshots still match `result.txt`==`gdb.out`; heap replay/current/peak
  (`0→40→136→176→304×8→136→0`, peak 304, final 0), 8 alloc events, SP/FP/sb, helper r7/lr,
  TCB/static addresses, wait/Notify/LIFO and same-structure-vs-pure all remain as verified above.

### Residual notes (non-blocking, optional)

1. `heap-stack.html:165` (unchanged file) still carries the no-JS/pre-boot fallback hint
   “块内左侧为 8 B 头 / 8 B caller 段”; `heap-stack-app.js:2074-2075` overwrites it on boot with
   the correct “低地址端 8 B 头 / 高地址端 8 B caller”. Updating the static string is optional
   (would change the HTML hash), only affects no-JS/pre-boot.
2. The runtime hint/legend phrase “高地址端 = 8 B AsyncTaskStartup caller 段” is general; only
   **frame blocks** have a caller band (TCB blocks are `8 B 头 + 32 B TCB`). Per-block meta/detail
   is already correct; optional wording tweak to “帧块高地址端”.

### Validation run (post-fix)

- `node .tools/tmp/pp_heap_scenario_review.mjs` → **PASS; 0 hard failures, 0 findings**
  (previously 17 H1-related failures + 7 doc/UI findings).
- `node tools/validate-heap-stack-scenario.mjs` → **PASS** (14 steps, 8 frames, 4 blocks, 8 events;
  includes the new frame/caller order assertions).
- `node tools/validate-heap-stack-visualizer.mjs` → **PASS** (14 views/rows, S7/S8/S9/S11).
- `node tools/validate-pure-stack-scenario.mjs` / `validate-pure-stack-visualizer.mjs` → **PASS**;
  `node --check` on all four visualizer JS files → OK.
- UI: `heap_logic_check.mjs` 473/0, `heap_dom_test.js` 3948/0, `heap_motion_test.js` PASS,
  `heap_audit.mjs` STATIC AUDIT PASSED, `heap_smoke.js` PASS; independent linkedom probe checked
  entry/A block meta/detail/caller text at S2/S4/S7 and the updated heap-map hint.

**Conclusion: PASS; H1, H2 and H3 are closed.** Remaining items are two low-value wording/fallback
notes; no data, geometry, caller, heap-accounting or behavior issues remain.
