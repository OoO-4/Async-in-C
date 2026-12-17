# Heap+Stack UI/UX & Correctness Review — 堆+栈版（14 步 S0–S13）

**Reviewed:** 2026-12-17 21:43–22:08 +08:00 (final test run 22:03–22:04 on the frozen files).
**Reviewer:** independent UI/UX + correctness review (`ui-reviewer`); **deliverables not modified** (only this file and
temp harness under `.tools/tmp/domtest/`).
**Data source:** `docs/visualizer/scenario-heap.js` (`window.HEAP_STACK_SCENARIO`).
**References:** `SPEC-HEAP.md`, `README.md`, `HEAP_SCENARIO_REVIEW.md`, `examples/bench/h750_pingpong_heap`
(`RESULT.md`, `main.c`, `out/result.txt`, `out/gdb.out`), pure page `index.html` / `app.js` / `scenario.js` for
structure/contrast comparison.

**Post-fix re-check (S1/C1/P1/W1):** 2026-12-17 22:07–22:12 +08:00 — `heap-stack.css` `7f888168…` (39,968 B),
`heap-stack-app.js` `b2e54c9a…` (207,775 B), HTML/scenario unchanged. Results appended in **S1/C1/P1/W1 fixes —
re-check** at the end: **S1 closed** (XSS 107/0), **P1 addressed** statically, **W1 duplicate fixed** (S1 double
parentheses remains); **C1 mostly fixed but not fully closed** (inactive caller cards, unallocated badge, active
caller notes remain <4.5:1). The snapshot-1 body/verdict below is historical.

## Frozen snapshot (hashes recorded)

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `heap-stack.html` | `3EA60E10BC6622D33F43B92C77D9B7254CA1038C0C855C496F4E7DE85B59972F` | 17,802 | 21:58:50 |
| `heap-stack.css` | `DC123F36D764AEE8AEADBAC2BD7AA5EBA43DDF0E8A7127528167A1331F792270` | 39,851 | 21:55:08 |
| `heap-stack-app.js` | `951D403F9DA9023CAF06DDF64730235528775A06BF5E7876B994DEFE39835183` | 207,855 | 21:58:50 |
| `scenario-heap.js` | `DDE00C4A6E74F0AD5047229224787CDF1CFE8F2BCB72B8EC831B103ED0BBE85C` | 37,176 | 21:54:36 |
| pure `index.html` | `0BEF69B9C98CE216C4BDAA0219B33B772982B7AFCCA1310347EF31018CC6DCB7` | 14,250 | 21:11:43 |
| pure `styles.css` | `E53A2B2D6BC499ED543B33F0681F253FDA09E512845B6758AC04F9992D7029A2` | 85,313 | 21:11:43 |
| `README.md` / `SPEC-HEAP.md` | `DD260ED3…` / `577CC170…` | 12,014 / 10,582 | 21:55:41 / 21:55:36 |
| `HEAP_SCENARIO_REVIEW.md` (post-fix addendum) | `44C7DB6E…` | 15,799 | 21:58:20 |
| `scenario.js` / pure `app.js` (comparison) | `E5C5E9B4…` / `03DA7201…` | 27,549 / 129,132 | 23:30:13 / 23:42:25 (Dec 15) |
| validators (`…scenario.mjs` / `…visualizer.mjs`) | `A3EC35D1…` / `AD9B7C55…` | 16,962 / 7,729 | — |

This is the **post-H1 snapshot**. Two wording-only updates superseded the mid-review hashes: `heap-stack.html`
`4666c6dc…` → `3ea60e10…` (pre-boot heap-map hint), and `heap-stack-app.js` `1d567b2d…` → `951d403f…` (hint/legend
"帧块高地址端 = caller; TCB = 8 头 + 32 TCB"). `heap-stack.css` (`dc123f36…`) and `scenario-heap.js` (`dde00c4a…`)
were unchanged after the H1 fix. The H1 snapshot's `1d567b2d…`/`4666c6dc…` were also verified before those wording
edits; findings below are on the final hashes above.

## Verdict

| Area | Result |
|---|---|
| **H1 — heap frame/caller order** (caller at high end, frame from payloadLow, FP=frameLow+8) | **PASS — closed** (scenario, app, CSS, validator, docs, DOM all verified) |
| Data fidelity: 14 steps, 8 frames, 4 heap blocks, 8 alloc/free events, curve 0→40→136→176→304×8→136→0, peak 304/final 0 | **PASS** |
| Required teaching points S7 / S8 / S9 / S11 / S12 / S13; S0–S13 state/waits/flags/ready/notify = pure structure | **PASS** |
| Heap map: block geometry, caller band at high end, active/current/cross/freed states, TCB badges, FP placement, SP always stack, no FP duplication | **PASS** (one Low visual-density risk V1 on 40 B TCB blocks) |
| Caller links: 4 links filtered by present frames; startup roots, wrapper_B root, A(heap)→sync_helper(stack) cross-region; no creation arrows | **PASS** |
| Interaction/UX: controls, keyboard, autoplay stop S13, loop, speed, manual pause, rapid clicks, all 13 transitions/leaving, reduced motion | **PASS** |
| Tabs (heap↔pure), pure S11 contrast values, print table mechanics, responsive geometry | **PASS** (print readability/layout risk P1) |
| a11y / IDs / ARIA / external requests / console | **PASS** (contrast finding C1; tab-role note A1) |
| **Escaping / hostile-data robustness** | **FAIL — S1 (Medium)**: 3 unescaped scenario strings in `#stack-notes` can inject DOM; other surfaces escaped |
| Robustness / data-drivenness (hardcoded counts/facts, prose/regex couplings) | **PASS on frozen data**; Low notes R1 (fragile derivations) |

**Overall: CONDITIONAL PASS — H1 is closed; data, geometry, teaching points, callers, controls and tabs all pass;
no data/geometry/functional failures and 0 console errors. One correctness-class defect must be fixed before a
clean PASS: S1 (unescaped scenario strings in `#stack-notes`, reproducing 3 injected `<img onerror>` nodes when the
scenario carries HTML). C1 (contrast, Medium) and P1 (print readability/layout, Medium) are strongly recommended;
V1/W1/R1/A1 are Low polish/robustness. Under a strict "no unescaped data sinks" gate, the escaping dimension is
FAIL until S1 is fixed; exploitability in the frozen page is low because `scenario-heap.js` is local, trusted,
static data with no user/network input.**

Independent checks: **5,577 total, 4 failed — all 4 from the single S1 escaping defect** (data 812 + DOM 4,248 +
interaction 289 + reduced 17 + XSS 107 + tabs/pure 16 + static 88). All four validators PASS; `node --check` OK;
0 console errors/warnings in clean runs. Log: `.tools/tmp/domtest/heap_review_run.log`.

## Findings

| ID | Severity | Area | File:line | Issue | Suggested fix |
|---|---|---|---|---|---|
| **S1** | **Medium** | Escaping / XSS robustness | `heap-stack-app.js:1947,1949,1969-1970` | **`#stack-notes` injects three scenario strings unescaped.** `buildStackNotes()` builds HTML strings and assigns `state.els.stackNotes.innerHTML` (1970): (a) `helperBits` uses raw `helperName` (sync frame label) and raw `bpLabel` (B task label) at 1947; (b) `meta.syncNote` is appended raw at 1969. Hostile scenario (`<img src=x onerror=…>` in `meta.syncNote`, sync frame label, B task label) produces **3 `<img>` elements / 3 `onerror` attributes inside `#stack-notes`** (each field isolated: 1 node each). All other tested surfaces (alert, event card, task cards, caller-note, caller cards, legend, table, heap map, stack frames, waitables, statics, hint/notify) stayed clean; `window.__pwned` never executed (linkedom does not run handlers) and other fields were escaped correctly. Low real-world exploitability (trusted local data) but violates the page's escaping contract and would bite if scenario text ever comes from generated/tool output. | Escape `helperName` and `bpLabel` in `helperBits`, and `meta.syncNote` (`escapeHtml(...)`); preferably build these notes with DOM nodes/`textContent` instead of concatenated `innerHTML`. Add a hostile-scenario regression test. |
| **C1** | **Medium** | Accessibility / contrast | `heap-stack.css:62,452,638,665,916,1012,1065,1094,1099` | **17 of 64 checked heap color pairs are below 4.5:1** (normal-text threshold; all are 7.5–9px text). Most important: S8 cross-region indicators use white on `#ea580c` = **3.56:1** (`.heap-block__badge-cross`, `.cross-caller-pill__tag`, active cross caller tag); active caller tags use white on A green `#16a34a` = **3.30:1** and B amber `#d97706` = **3.19:1** (`.caller-link.is-active .caller-link__active-tag`); freed blocks at `.heap-block.is-freed .heap-block__body { opacity:.72 }` → address **2.73:1**, "已回收" badge **3.26:1**, meta **4.47:1** (S12/S13); inactive caller cards at `opacity:.6` → note/kind **2.26:1**, tag **3.17:1**; tinted `.heap-block__addr` **4.28–4.37:1** (entry/A tint) and active `.caller-link__note` **4.28–4.48:1**; `.region-tag--none` **4.34:1**. | Use darker backgrounds for white text (e.g. `#c2410c` for cross orange, task strong colors for A/B badges: `#15803d`/`#b45309`), raise freed-block body opacity to ~0.88–0.92 (or exempt state/address from opacity), raise inactive caller opacity to ~0.78–0.85 (or don't dim text, only border), use `--text-secondary` for addresses/notes on tinted backgrounds, and use `#475569` for `region-tag--none`. |
| **P1** | **Medium** (print; not render-verified) | Print readability / layout | `heap-stack.css:1833-1945` (`1884-1945` sizes; `1904,1908`; `1911`; `1849,1862,1871`) | Print table is **6.0–6.8px ≈ 4.5–5.1pt** (frames 6.2px, callers 6px, waits 6.3px, body 6.8px), vs pure page's 9px/8.5px; 11 columns. `.table-detail { display:none }` hides **H1 frame/caller ranges** and the **S11 pure contrast** from the printed table (pure contrast is still in the printed legend; ranges are in the heap map detail, not in the print-visible table columns). Stack map print height ≈ 690px stage + ~45–60px head/hint = **~735–750px > A4 landscape usable 718px**; `.memory-map { break-inside: avoid }` may force an oversized block to split/overflow (absolutely-positioned frames). Print mechanics otherwise correct: 14 rows × 11 cells, thead repeats, `tr { break-inside: avoid }`, table `min-width:0`, `@page A4 landscape`, color-adjust for blocks. | Raise print table text to ≥~8px (6pt) by trimming columns (e.g. merge/omit calls/waits or split memory vs flags/event into two tables) and/or allow multi-page with repeated header; keep `.table-detail` visible or move H1 ranges/S11 contrast into print-visible cells/legend; make the stack map print-safe (`break-inside:auto`/scale/hide) or explicitly document print as table-focused. Verify with a real print preview. |
| **V1** | Low (visual risk; not screenshot-verified) | Heap map density | `heap-stack.css:418-438,509-550,644-685`; `heap-stack-app.js:1975-2021` | 40 B TCB blocks (entry TCB, A TCB) are only **74–80px wide at 1321/1366** (40/304 of 560–612px map); body content after 20% header band is **45–50px**. At 1321 the current-TCB entry block needs 3 badge rows + 2-line name + ~2–3-line meta/addr/detail ≈ **176px** in a fixed 184px block (~8px margin; ~127px at 1366; ~178px at the 560px minimum map). `overflow:hidden` would silently clip if fonts/line-height differ; `overflow-wrap:anywhere` breaks addresses mid-token. Frame blocks have enough room after H1 (134–212px content, detail 2–3 lines); TCB blocks are the tight case. | At narrow widths use shorter TCB text (e.g. `0x…17C8` with a title/tooltip for full range), let TCB blocks grow / stagger labels, or give the 40 B blocks a larger minimum visual width with a break/zoom; verify in a real browser at 1321, 600 and with CJK fallback fonts. |
| **W1** | Low | Alert wording redundancy | `heap-stack-app.js:733,912,937-938,975` | Cross-region S2/S3/S4 alerts say **"B 尚未创建" twice** (from `bPhrase` at 912 and again at 937–938); S5 says **"B READY（静态 bootstrap，…）" twice** (912 + 937–938); S1/S13 equal alert has awkward double parentheses **"entry heap TCB（尚无帧）（heap 40 B / peak 40 B）"** (`describeTaskLiveBlocks` at 733 + `heapPhrase`). Content is correct/duplicated. | Drop the trailing `'；B 尚未创建/READY…'` clause in the cross branch (or omit `bPhrase` there), and fold `describeTaskLiveBlocks`' "(尚无帧)" into the heap phrase (`entry heap TCB（尚无帧，heap 40 B / peak 40 B）`). |
| **R1** | Low | Data-drivenness / fragility | `heap-stack-app.js:1328-1330,2354,558,365-366,924,2539`; `heap-stack.html:271,274`; `heap-stack-app.js:1696,1705,2075,2083,2726` | **Current data matches**, but several facts/derivations are hardcoded or prose-coupled: table eyebrow/hint hardcode "All 14 steps"/"14 步" (`html:271,274`; meta/tab title similar; not overwritten); hint/legend/alloc-note hardcode "8 B"/"8 B 头 + 32 B TCB"/"24 B" (`app:1696,1705,2075,2083,2726`); `validateScenario` hardcodes 4 blocks / 8 events / 4 callers (1328-1330); table task-state columns are derived from `ctx.waitables` (2354) — probe removing `B.waitCond` removed the B state column while B stayed in cards/steps; creators are inferred from `task.desc` prose (`creatorOf` 558; rewording `用→调用` made A's creator "—" and dropped the entry→A creation pair); Notify notifier/woken parse prose (`365-366`; a Notify without `X:` loses "触发：X"); S11 pure contrast is regex-extracted from S11 `detail` (`924,2539`; rewording removes contrast silently, no warning), though extracted values match real pure S11 (0x2407FE20 / 0x2407FEB8). | Derive counts/labels from blocks/tasks/frames; derive state columns from `taskOrder`/modes (not waitables); prefer structured `createdBy`, `notify.notifier/woken`, and a `contrast` field (or at least assert the regex match in `validateScenario`); keep fixed-count checks as warnings or central config. |
| **A1** | Low | ARIA / narrow-width UX | `heap-stack.html:31`; pure `index.html:30`; `heap-stack.css:342-348,1734-1759` | Cross-page mode switch is a navigation link carrying `role="tab"` (heap page `#tab-pure`; pure page `#tab-hybrid`) inside a `tablist` with the active button; no roving tabindex/arrow-key handling and the link is both a tab stop and a navigation. Works via Tab/Enter and is understandable; not a full ARIA tabs pattern. At very narrow viewports the heap map scrolls horizontally (min-width 560) but only the stack map has a scroll hint (`#stack-scroll-hint`). | Either treat the cross-page control as a link (`role="link"`) with `aria-current="page"` on the active one, or implement the full tabs keyboard pattern; add a heap-map scroll hint (or shared "图较宽时可横向滚动" note) for widths below ~608px. |

**Non-findings / notes:** H1, H2, H3 are closed (see below). No heap address/step data is hardcoded in HTML/JS
(`0x24…` scan clean in app/HTML/CSS; step ids absent from app/HTML/CSS); all addresses/states/events originate in
`scenario-heap.js`. S11 pure contrast (alert/legend/table detail) is correct and appears only at S11; S12/S13 do not
append it. `heap-stack-app.js` validates H1 order at boot (0 warnings on frozen data). No external requests, inline
handlers, CDN/fonts, `eval`/`fetch`. `HEAP_SCENARIO_REVIEW.md` now carries a post-fix addendum (H1–H3 closed); its
header/verdict still shows the old `4f2e94…` snapshot and "FAIL — H1" as historical text — scenario-verifier may
refresh the header (non-UI). Builder test files `heap_dom_test.js`/`heap_logic_check.mjs`/`heap_audit.mjs` in
`.tools/tmp/domtest/` predate H1; this review used independent, re-derived tests instead.

## H1 verification — heap frame/caller order (closed)

**Firmware/geometry expectation:** inside each Async frame block, low end = 8 B malloc header → task frame from
`payloadLow` → 8 B `AsyncTaskStartup` caller at the **high** end; `FP = frameLow + 8`; startup-root `fromAddr =
callerLow`. Verified against `HEAP_SCENARIO_REVIEW.md` and re-derived independently in data + DOM tests.

| Item | Entry frame block | A frame block |
|---|---|---|
| Block | `0x240017E8..0x24001848` (96 B) | `0x24001870..0x240018F0` (128 B) |
| Header low end | `0x240017E8..0x240017F0` (8 B) | `0x24001870..0x24001878` (8 B) |
| Task frame | `0x240017F0..0x24001840` (80 B) | `0x24001878..0x240018E8` (112 B) |
| Caller high end | `0x24001840..0x24001848` (8 B) | `0x240018E8..0x240018F0` (8 B) |
| `FP = frameLow+8` | `0x240017F8` | `0x24001880` |
| Frame object `low/high/fp` | `0x240017F0 / 0x24001840 / 0x240017F8` | `0x24001878 / 0x240018E8 / 0x24001880` |
| `startup_*` `fromAddr` | `0x24001840` | `0x240018E8` |
| Unchanged | `A_sync.fromAddr=0x24001880` (A FP), `wb_B=0x2407FFA0`, payload/block sizes, alloc addresses `0x240017F0` / `0x24001878`, totals/curve | same |

**Verified:**
- **Data:** `payloadLow=blockLow+8`; `frameLow=payloadLow`; `frameHigh=callerLow`; `callerHigh=payloadHigh`; frame/caller
  sizes 80/112 + 8; FP=frameLow+8; frame objects match blocks; `startup_*` fromAddr=callerLow; S2 detail shows
  `帧 [0x240017F0,0x24001840) / caller [0x24001840,0x24001848)`; S8 detail shows
  `A 帧 [0x24001878,0x240018E8)`; `tasks.entry/A.frame`, `callerNote`, caller notes (`帧块高地址端 0x24001840..…`),
  alloc labels (`8 头 + 80 帧 + 8 caller` / `8 头 + 112 帧 + 8 caller`); `validate-heap-stack-scenario.mjs` H1 order
  assertions PASS; app `validateScenario` H1 checks PASS with 0 warnings.
- **DOM/map:** block `--mini-w` (header) = 8.333% / 6.25% of frame blocks; `--caller-w` = 8.333% / 6.25%; caller band is
  `.heap-block__mini-caller` anchored `right:0` (`css:527-537`) and body padding clears `--mini-w` left / `--caller-w`
  right (`css:540-547`). Bands in the 304 B used span: entry header 13.158–15.789%, frame 15.789–42.105%, caller
  42.105–44.737%; A header 57.895–60.526%, frame 60.526–97.368%, caller 97.368–100%; caller bands sit at block high
  ends; FP markers at 18.42% / 63.16% = 8 B into each frame (markers, lines, alerts and readouts all unchanged:
  S2/S3/S4/S5/S12 FP `0x240017F8`, S7/S8/S9/S11 FP `0x24001880`).
- **Block text:** entry `96 B = 8 头 + 80 帧 + 8 caller`; `FP=0x240017F8 · 帧 0x240017F0..0x24001840 · caller
  0x24001840..0x24001848`; `caller 8 B：AsyncTaskStartup（root）（帧块高地址端）`. A `128 B = 8 头 + 112 帧 + 8
  caller`; `FP=0x24001880 · 帧 0x24001878..0x240018E8 · caller 0x240018E8..0x240018F0`. TCB blocks stay `40 B = 8 头 +
  32 TCB`; hint/legend state "帧块低地址端为 8 B malloc 头、高地址端为 8 B AsyncTaskStartup caller 段…；TCB 块为 8 B
  头 + 32 B TCB", "帧块顺序为 头 → 帧 → caller；TCB 块为 头 → TCB", "FP = frameLow + 8", "caller 8 B 位于帧块高地址端
  （帧之后）". No old-order strings remain in scenario/app/HTML/README/SPEC (scan clean).
- **Callers/S7–S13:** startup links still filter by present frames (entry/A live), `A_sync` cross-source lookup uses
  A FP `0x24001880` → A frame block; all 4 caller active sets, lane arrows, cross pill, heap cross-source and
  S7/S8/S9/S11/S12/S13 values/alerts/readouts/frames/heap states are unchanged and pass (see below).
- **Docs/tools:** README/SPEC frame ranges + H3 wording fixed; `HEAP_SCENARIO_REVIEW.md` post-fix addendum records
  PASS and H1–H3 closed.

## Required teaching points (all verified on the frozen snapshot)

- **S7** — running A, `activeFrame=A` (heap, red block + ACTIVE·RUN); `SP=0x2407FF30` (stack; B low = stack_base),
  `FP=0x24001880` (heap; **FP pointer/label/marker hidden on stack**, heap FP marker 63.16% + dashed line, heap idle
  note on other steps); `B` + `wrapper_B` retained WAIT on stack (chips; `TCB/ROOT`); `entry` WAIT; A/entry heap
  blocks live, A TCB current; `heap 304/304`; no helper; free stack region 40 B "未使用"; alert explains SP on stack /
  FP in heap, B stack frames retained, ordinary C helper will grow below without overwriting B.
- **S8** — running A, `activeFrame=sync_helper` (stack, ACTIVE·RUN + SYNC + 跨区); `SP=FP=0x2407FF08` (helper low),
  `sb=0x2407FF30`; helper 40 B `0x2407FF08..0x2407FF30` below B; `B`/`wrapper_B` retained WAIT; A/entry heap frames
  live; `heap 304`; A TCB current; **FP only in stack** (heap map marker hidden, idle "FP 在 stack"); caller
  `A→sync_helper` cross-region: cross-source highlight on A frame block, dashed cross arrow in lane (origin at lane
  right edge), cross pill (`A（heap）→ sync_helper（stack）`), 4 active caller cards; saved `r7=0x24001880`
  (`[0x2407FF28]`), `lr=0x2400067D` (`[0x2407FF2C]`) → return `0x2400067C` in alert + stack notes; GDB helper FP in
  notes.
- **S9** — A active (heap), `SP=0x2407FF30`, `FP=0x24001880`, `sb=0x2407FF30`; helper gone; B/wrapper retained WAIT;
  free region 40 B shows `已回收：sync_helper 帧（已返回）`; A→sync inactive; heap 304.
- **S11** — A active (heap); `SP=0x2407FFC8` (=stack_base=main/start low), `FP=0x24001880`, `sb=0x2407FFC8`; B/wrapper
  gone (stack only mainbase); heap 304 (A/entry live; A TCB current); caller links startup_entry + startup_a;
  pure-stack contrast in alert/legend/table detail: `纯栈版 S11 不同（纯栈 A 的 SP 停在旧 B 边界 0x2407FE20，
  sb=0x2407FEB8）` — cross-checked against the pure page (actual pure S11 SP `0x2407FE20`, sb `0x2407FEB8`, FP
  `0x2407FEC0`). Free region: `B 帧 + wrapper_B（栈 TCB）；sync_helper 帧（已返回）`.
- **S12** — entry active (heap frame red, entry TCB current); `SP=0x2407FFC8`, `FP=0x240017F8`, `sb=0x2407FFC8`;
  `heap 136/304`; A TCB + A frame blocks `已回收`, not active; entry blocks live; stack only mainbase; A EXIT, flags
  `b_done=1,a_done=1`; alert "A TCB 40 B + A 帧块 128 B（heap 304→136 B）", entry blocks retained; no pure contrast.
- **S13** — system active (static TCB, stack); `SP=FP=0x2407FFB0`, `sb=0x2407FFC8`; `heap 0/304`; all 4 blocks
  `已回收`, 0 live/active; stack mainbase+system; entry/A/B EXIT; waits EXIT; system static TCB; free below-base
  24 B; alert heap 136→0 and all blocks reclaimed, peak 304 kept.
- **S0–S13:** 14 steps, 8 frames (6 stack + 2 heap), 5 tasks, 4 heap blocks, 8 alloc/free events (4 alloc + 4 free),
  4 callers, 4 statics; current curve `0,40,136,176,304×8,136,0`; peak `0,40,136,176,304×8,304,304`; live/freed sets
  and sums match (entry TCB S1–S12, entry frame S2–S12, A TCB S3–S11, A frame S4–S11); `running/activeFrame/states/
  waits/flags/ready/notify` are identical to pure structure for all 14 steps; KEY = S7,S8,S9,S11,S12,S13; Notify =
  S5,S7,S10,S11,S12; waitNote/syncNote/heapNote/callerNote present; `g_boot_b` active at S5, stale S6+; migration
  0/1 → 1/1; TCB locations (`entry 0x240017C8`, `A 0x24001850`, `wrapper_B 0x2407FFA0`, `system 0x24011810`) correct
  at every step. Firmware `RESULT.md` S1–S13 rows and heap block/alloc tables match.

## Heap map, pointers and callers

- **Blocks:** 4 blocks contiguous in `0x240017C0..0x240018F0`, geometry `left/width%` exact
  (`0/13.158`, `13.158/31.579`, `44.737/13.158`, `57.895/42.105`); active frame block red (`is-active`, badge
  `ACTIVE · <state>`), current TCB block green outline (`当前 TCB`), cross-source block orange at S8, freed blocks
  striped `已回收` and never active, unallocated `未分配`; TCB/frame badges + FP/TCB detail + caller 8 B band labels;
  arena 64 KiB summary (`空闲 63.7 KiB`), used span 304 B; freed blocks never shown active; S12 A freed, S13 all
  freed.
- **No FP duplication:** when `step.fp` is heap (S2–S5, S7, S9, S11, S12), the stack `ptr-fp`/marker are hidden and
  the heap marker/line/readout show the heap FP; when FP is stack (S0/S1/S6/S8/S10/S13), the heap marker is hidden
  and the idle text says "FP 在 stack（addr，见下方栈图）". SP is always `stack` in readout, table, stage datasets and
  marker; SP label always visible and inside the stage; no SP marker in the heap map.
- **F1 geometry (600px plot, 248 B stack, scale 2.4194 px/B, stage top 26, bottom 690):** all 14 steps fit; labels
  48px apart, no clipping (max bottom 642 at S8; stage bottom 690). Offsets: S8 −70/−22; S6/S10 +14.32/−14.32;
  S13/S1/S0 −24/+24; S7/S9/S11 SP 0; cross steps FP hidden. Recorded per-step label boxes: S0 60.1–98.1/108.1–146.1;
  S1 195.5–233.5/243.5–281.5; S2–S5 161.5–199.5; S6 543.5–581.5/495.5–533.5; S7 529.2–567.2; S8 556.0–594.0/
  604.0–642.0; S9 529.2–567.2; S10 543.5–581.5/495.5–533.5; S11/S12 161.5–199.5; S13 195.5–233.5/243.5–281.5.
  SP/FP markers and sb markers match expected y; sb merged into `stackBase` tick at S1/S2–S5/S11–S13, separate
  `sb-label` at S6–S10/S8; free-region `top/height` exact (40 B = 96.77px; 168 B = 406.45px; 192 B = 464.52px) and
  all free-region content fits (S9/S10 3 lines 59.2px in 96.8px; S11/S13 3–4 lines ≤98px in 406–465px).
- **Callers:** 4 defs; active sets — S0/S1/S13 none; S2/S3 startup_entry; S4/S5 +startup_a; S6/S7/S9/S10
  +wb_B; S8 all 4 (+A_sync); S11 startup_entry+startup_a; S12 startup_entry. Lane arrows only stack-target links:
  wrapper_B→B at S6–S10 (scaled x=11, origin 2), A→sync cross at S8 (horizontal `M 34 y H 9`, origin 34; no vertical
  track, so it never crosses B's row); 34px lane/viewBox match. No entry→A/A→B/main→entry creation arrows; creation
  pairs only in "创建对" text; caller cards show active tag, aria-label, notes with H1 ranges; roots chips 2.
  Cross pill at S8 top = sync center 551.6; no overlap with sb label (at B low 503.2) or tick low (600).
- **S11 pure contrast extraction:** alert matches `/纯栈版[^。]*。/` in S11 detail; S12/S13 do not trigger; values
  match real pure page. It is regex/prose-coupled (R1): if S11 detail is reworded, contrast disappears silently from
  alert/legend/table (probe confirmed); no validation asserts it.

## Interaction / UX

- Controls: reset/prev/play/next, 0.5×/1×/2×, loop, progress, counter `S0 · 1 / 14`; next disabled at S13, prev
  disabled at S0; play at end restarts S0; label `重播`/aria `从头播放`; playback state `已到末尾`.
- Autoplay at 2× stops at S13 (pauses, no further advance after 1.2s); loop wraps S13→S0 and continues; manual
  next/timeline/table jumps pause; speed switches update aria-pressed/dwell; manual pause holds.
- Keyboard: ←/→ step, Space play/pause (body), R reset, Ctrl/Alt/Meta ignored, text input ignored, Space on
  button/checkbox does not toggle play (F5 checkbox focus safe); timeline/table jumps; progressbar aria-valuenow/
  valuetext; announcer updates per step.
- All **13 transitions**: leaving stack frames = removed stack frames; only S0→S1 `main`, S1→S2 `system`, S8→S9
  `sync`, S10→S11 `wb,B`; leaving frames get `is-leaving`, `EXIT` badge, `data-state=EXIT`, `aria-hidden`, lose
  active/current classes, are removed after 260ms; no stale frames/active/current/entering; heap blocks update to
  live/freed; active heap block matches active frame; caller counts/arrows match; rapid S8/S9/S10/S11/S8/S7/S8 clicks
  restore one sync frame, 4 callers, cross source, helper alert; clamp at S13.
- Reduced motion: `state.reducedMotion=true`; heap-specific transitions disabled by CSS; controls/leaving/scrollBy
  `behavior:auto` work; S8 helper and S9 cross intact.
- Tabs: heap `#tab-pure` → `index.html`; pure `#tab-hybrid` → `heap-stack.html`; pure page boots (14/14), pure S11
  SP/sb/FP = `0x2407FE20`/`0x2407FEB8`/`0x2407FEC0` matching heap's contrast text; styles.css `.mode-tab`
  text-decoration rule present; no console errors on pure page.
- Responsive layout math: 1366 → panel 612 (stack col 296); 1920 → 926; 1321 → 567 (stack col 251, stage ≥560);
  1320 → 2-col 922; 980 → 1-col 898; 760 → 678; ≤760 caller lane 30, gutters 128/122; heap/stack maps min 560 with
  horizontal scroll; stack scroll hint present, heap map scroll hint absent (A1); F1 labels unaffected by lane.
- Print: 14 rows × 11 cols, 1 thead row, 14 `.table-detail`; table/caption/legend/maps present; `@page A4
  landscape`; thead repeats; rows avoid breaks; table `min-width:0`; heap map `min-width:0`, blocks 184px; `print-
  color-adjust: exact`; see P1 for readability/layout risks. No print render available.
- A11y/static: skip link `#main`; `#step-announcer` aria-live; tablist/tab/tabpanel, active tab aria-selected/
  aria-controls; progressbar aria-valuemin/max/now/valuetext; timeline current aria-current; table caption/jump
  buttons; SVG and block/frame group aria-labels; buttons `type=button`; checkbox label; 95 static IDs unique, 0
  broken ID/anchor/ARIA refs, JS `$()` refs resolve; no external/CDN/font/network, no inline handlers, no
  `eval`/`fetch`; 0 console errors/warnings. Contrast C1; tab semantics A1.

## Tests / evidence

Log: `.tools/tmp/domtest/heap_review_run.log` (hashes before/after identical). Harness: `.tools/tmp/domtest/heap_harness.js`;
tests: `heap_data_review.mjs`, `heap_dom_review.js`, `heap_interaction_review.js`, `heap_reduced_review.js`,
`heap_xss_review.js`, `heap_tabs_pure_review.js`, `heap_static_check.py`, `heap_contrast.py`, `heap_print_calc.py`,
`heap_fragility_review.js`.

| Run | Result |
|---|---|
| `node --check` app + scenario; 4 validators (heap scenario/visualizer, pure scenario/visualizer) | all exit 0 / PASS (heap 14 steps, 8 frames, 4 blocks, 8 events; 14 views/rows; pure 14 steps, 10 frames, heap=0) |
| `heap_data_review.mjs` | **812 / 0** — H1 fields, counts, blocks, alloc events, frames, statics/GDB, curve, S7/S8/S9/S11/S12/S13, pure-structure comparison (14 steps), S11 pure values, callers, waitables |
| `heap_dom_review.js` | **4,248 / 0**, 1 finding (V1) — per-step frames/pointers/heap blocks/callers/free regions/alerts/cards/table/timeline/statics/waitables; H1 text/bands/FP; F1 all 14; layout math; print table structure |
| `heap_interaction_review.js` | **289 / 0** — controls, keyboard, autoplay stop S13, loop, speed, pause, rapid, **all 13 transitions + leaving**, heap state, no console errors |
| `heap_reduced_review.js` | **17 / 0** — reduced-motion transitions/leaving/scroll/keyboard |
| `heap_xss_review.js` | **107 / 4 failed** — all from S1: 3 `<img onerror>` nodes in `#stack-notes`; all other tested surfaces clean; no execution |
| `heap_tabs_pure_review.js` | **16 / 0** — tabs both ways, pure page boot, pure S11 values, styles `.mode-tab` |
| `heap_static_check.py` | **88 / 0** — HTML tag balance/IDs/ARIA/links/buttons; CSS braces/print/reduced/responsive/H1 rules; JS IDs/no addresses/no step ids/no old order; docs/validator H1; hardcoded facts reported |
| `heap_contrast.py` | **17 / 64 pairs < 4.5:1** (C1) |
| `heap_print_calc.py` | A4 usable 1046.9×718.1px; table 6.0–6.8px (4.5–5.1pt); stack map ~735–750px > 718px; detail hidden (P1) |
| `heap_fragility_review.js` | evidence for R1: remove B.waitCond → 2 waitables + B column dropped from table; reword S11 detail → contrast silently gone; remove alloc event → warning + 7 events; reword A.desc → creator "—"/pair dropped; Notify without `:` → notifier "—" |

Counts: **5,577 independent checks, 4 failed (all S1)**; 0 data/geometry/functional failures; 0 console errors.
Builder tests from before H1 (`heap_dom_test.js`, `heap_logic_check.mjs`, `heap_audit.mjs`) were not used for this
verdict; their expectations predate the H1 order fix.

## Limitations

- No real browser, screenshot, focus/AT or print rendering was available: layout/geometry/F1/free-region fit/TCB
  density are derived from CSS + DOM positions; contrast is computed from declared colors (including alpha/opacity
  blends); print behavior is CSS/geometry analysis only. V1/P1/C1 have no pixel confirmation.
- linkedom does not apply CSS or native activation: keyboard tests use synthetic keydown; checkbox/button native
  Space/Enter behavior is reasoned, not run in a browser.
- S1's XSS reproduction mutates the local scenario in-memory; the frozen page loads trusted local data with no
  network/user input, so the finding is an escaping/hardening defect rather than a known exploitable path.
- Firmware semantics/values were cross-checked via `RESULT.md`/`HEAP_SCENARIO_REVIEW.md`, not re-measured; H1 was
  accepted from the scenario-verifier's firmware analysis and verified throughout the UI/data/tools.
- Device font metrics could change the V1 estimate (~176px in 184px at 1321) and wrap points; print output could be
  better or worse than P1 predicts.
- `.tools/tmp/domtest/` contains pre-H1 builder tests; only the independent tests listed above were used here.

## Recommendation

1. **Must fix for a clean PASS:** S1 — escape `helperName`, `bpLabel` (`heap-stack-app.js:1947`) and `meta.syncNote`
   (`1969`) in `#stack-notes` (or build notes via `textContent`); add the hostile-scenario test to the suite.
2. **Recommended (Medium):** C1 contrast (darken cross-orange/A/B badge backgrounds, raise freed/inactive opacity,
   darken tinted address/note text); P1 print (increase table type / trim columns; make stack map print-safe,
   surface H1 ranges + S11 contrast in print-visible content).
3. **Optional (Low):** V1 TCB-block density at 1321/600; W1 duplicate alert phrases; R1 derive counts/labels and
   structured fields, decouple table state columns from waitables; A1 tab-link semantics + heap-map scroll hint.
4. Refresh `HEAP_SCENARIO_REVIEW.md`'s header/verdict to mark the old `4f2e94…` FAIL as historical (the append-only
   post-fix addendum already records H1–H3 closed); non-UI.

**After S1 (and ideally C1/P1), the heap+stack page is ready for final delivery: H1, data, geometry, S7–S13
teaching points, callers, controls and tabs are verified.**


## S1/C1/P1/W1 fixes — re-check (post-fix snapshot 2)

**Re-checked 2026-12-17 22:07–22:12 +08:00.** Deliverables not modified; log: `.tools/tmp/domtest/heap_recheck_run.log`.

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `heap-stack.html` | `3EA60E10BC6622D33F43B92C77D9B7254CA1038C0C855C496F4E7DE85B59972F` | 17,802 | 21:58:50 (unchanged) |
| `heap-stack.css` | `7F888168373BB845E4588B078304EC0049A22A2C25C89DD492654830A7657D2C` | 39,968 | 22:07:08 |
| `heap-stack-app.js` | `B2E54C9ABF4BFB28C7F6BF72E3D9276A4504E1A5DD0B49EA1E9AADF438CBE27A` | 207,775 | 22:07:03 |
| `scenario-heap.js` | `DDE00C4A6E74F0AD5047229224787CDF1CFE8F2BCB72B8EC831B103ED0BBE85C` | 37,176 | 21:54:36 (unchanged) |
| pure `index.html` / `styles.css` | `0BEF69B9…` / `E53A2B2D…` | 14,250 / 85,313 | unchanged |

`SPEC-HEAP.md` unchanged (`577CC170…`, 10,582 B, 21:55:36). `README.md` (`1B1280A8…`, 12,452 B) and
`HEAP_SCENARIO_REVIEW.md` (`B6180F14…`, 16,320 B) were updated at 22:08:03: README links this review and states
S1/C1/P1/W1 handled; HEAP_SCENARIO_REVIEW now opens with a Status note (initial H1 FAIL kept as history; final PASS,
H1–H3 closed) — our earlier "old header" note is resolved. H1/H2/H3 remain closed (scenario unchanged); no
regressions.

**Verdict after fixes: PASS on H1/data/geometry/escaping/controls/interactions. S1 is closed; P1 and W1 are
addressed; C1 is substantially improved but NOT fully closed (7/30 key pairs remain <4.5:1, including the inactive
caller-card issue that the fix summary lists as changed but which is not present in the frozen CSS). The page is
functionally and data-wise ready; a 3-rule CSS pass is recommended for a fully clean a11y PASS.**

| Item | Result | Evidence |
|---|---|---|
| **S1** escaping | **CLOSED** | `helperName`/`bpLabel` escaped at `heap-stack-app.js:1946`, `meta.syncNote` at `1968`; hostile-scenario test **107/0** (was 107/4), 0 warnings, no injected nodes/handlers on any tested surface, `__pwned` never set. Matches the Lead's 107/0. |
| **P1** print | **Addressed (static; no print render)** | Print table body/event **8.8px (6.60pt)**, th/frames/detail **8.2px (6.15pt)**, addr/flags/running 8.5px, waits 8.2px, callers/chips/caption 8px (6.0pt), vs 6.0–6.8px before and pure 9px. `.table-detail { display:block; font-size:8.2px }` → **H1 ranges + S11 pure contrast now print-visible**. `.memory-map { break-inside:auto }` → stack map (~735–750px > A4 landscape usable 718px) may split instead of being forced as an avoid block. 14 rows × 11 cells, thead repeat, tr avoid, min-width 0 intact. Residual (non-blocking): 8px min still below pure 9px; 11 columns with visible detail will likely span pages; stack map split across pages is untested — verify in print preview. |
| **W1** duplicate wording | **CLOSED for duplicates; S1 double parentheses remains (Low)** | `heap-stack-app.js:937` no longer appends the second B clause; DOM re-check: S2/S3/S4 contain "B 尚未创建" **once**, S5 "B READY" **once**. S1 equal alert still has "entry heap TCB（尚无帧）（heap 40 B / peak 40 B）" (`app:733 + heapPhrase`) — cosmetic Low residual. |
| **C1** contrast | **PARTIAL — 23/30 pass; 7 residual** | See below. Fixed: cross white/`#9a3412` **7.31** (badge/pill/tag), neutral active caller tag white/`#334155` **10.35**, cross active tag **7.31**, freed block at .95 → state **5.47** / addr **6.39** / meta **8.59** / name **15.97**, heap-block addr on entry/A tints **6.81–6.95**, `region-tag--none` **6.92**, unallocated addr/meta/name 5.04/6.51/11.99, live state 5.21, active/current TCB badges 6.47/5.02. |
| Regressions | **None** | data **812/0**, DOM **4,249/0** (1 known finding V1), interaction **289/0**, reduced **17/0**, tabs/pure **16/0**, static **91/0**, XSS **107/0**; all four validators PASS; `node --check` OK; 0 console errors/warnings; hashes stable before/after. **5,581 checks, 0 failed** (excludes the 7 contrast-ratio residuals). |

**C1 residuals (Medium, a11y):**

| Pair | Ratio | Location | Why / fix |
|---|---|---|---|
| inactive caller note/kind | **2.26** | `heap-stack.css:1012-1016,1065-1079` | `.caller-link.is-inactive` is still `background:#fbfcfe; opacity:0.6`, and `.caller-link__note`/`__kind` are still `var(--text-muted)` (#64748b). The claimed `opacity:1; background:#f8fafc; note/kind #475569` is **not present in `7f888168…`** (grep finds no other inactive override). Fix: set inactive opacity 1 + `#f8fafc`; set note/kind to `#475569`. |
| inactive caller active-tag | **3.17** | `heap-stack.css:1012-1016,1081-1092` | Same opacity .6 card; this is the "未生效" tag (`#334155` on task-bg). Fix follows from inactive opacity 1. |
| unallocated "未分配" state badge | **3.59** | `heap-stack.css:467-469,604-610` | New body opacity .85 over `#fbfcfe` with state color `var(--text-faint)` (#64748b); addr/meta/name now pass (5.04/6.51/11.99), the badge does not. Fix: `.heap-block__state--unallocated { color:#475569; }` or body opacity .95. |
| active caller note on entry/A/B/cross tints | **4.28 / 4.37 / 4.37 / 4.48** | `heap-stack.css:1065-1070` | Still `#64748b` on tinted active cards; `#475569` would give >6.5 on each tint. This also fixes the inactive notes. |

C1 testing method: `heap_contrast_recheck.py` (30 current pairs; alpha/opacity blended; 7.5–9px normal text, threshold 4.5:1).
The old 17/64 count was for the pre-fix palette/pairs and is not comparable one-to-one. **C1 residual is the only
remaining Medium finding; no escaping/correctness/data/geometry failures remain.**

**Still open from snapshot 1 (unchanged, non-C1):** V1 TCB-block density at 1321/600 (40 B blocks 74–80px wide; body
~45–50px; estimate ~176px in 184px box); R1 hardcoded counts/8 B/24 B, waitables→table columns, prose creator/notify,
S11 contrast regex; A1 tab-link roles + heap-map scroll hint. `HEAP_SCENARIO_REVIEW.md`'s header note is now fixed
(22:08:03). **README (22:08:03) already says "C1 对比度…已处理"** — with the residuals above, either apply the 3 CSS
tweaks or soften that line to "mostly handled / residual tracked in HEAP_UI_REVIEW".

**Bottom line:** S1 is confirmed closed (107/0, 0 warnings); H1/data/geometry/callers/controls/transitions are
unchanged and pass; P1 static checks pass; W1 duplicates fixed. A clean a11y PASS still needs the 3 CSS tweaks above
(inactive card opacity/bg + note/kind #475569; unallocated state color or opacity). No other blockers.


### Lead final C1 closure (post-re-check)

Applied the three CSS tweaks from the re-check:

- `.caller-link.is-inactive`: `opacity:1; background:#f8fafc` (was `.6`/`#fbfcfe`); inactive note/kind `#475569`.
- `.caller-link__note` / `.caller-link__kind`: `#475569` (also fixes active-tint notes).
- `.heap-block.is-unallocated .heap-block__body`: `opacity:.95`; `.heap-block__state--unallocated`: `color:#475569`.

Computed contrast (WCAG relative luminance): inactive note/kind 7.24, active cross note 7.14, active A note 7.24, active B note 7.31, unallocated state 7.58; cross badges 7.31; active caller tag 10.35. All previously residual pairs now pass 4.5:1. No layout/functional changes; only `heap-stack.css`.

Final hashes: heap-stack.html `3ea60e10bc6622d3`, heap-stack.css `c4e7bdf550d9a183`, heap-stack-app.js `b2e54c9abf4bfb28`, scenario-heap.js `dde00c4a6e74f0ad`; pure index `0bef69b9c98ce216`, styles `e53a2b2d6bc499ed`.
Validators PASS; heap_dom 3948/0; XSS 107/0; linkedom smoke PASS; no browser/print rendering available (static checks only).
