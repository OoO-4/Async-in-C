# UI/UX & Correctness Review — Pure-Stack Multi-Task Visualizer

**Initial reviewed snapshot (snapshot 1, report below):** 2026-12-15 22:43–23:05 +08:00 (final test run 23:03–23:05
on the frozen files; Lead confirmed the freeze at app.js 122,132 B / index.html 14,177 B / styles.css 79,964 B /
scenario.js 17,704 B).

**Post-fix re-check (snapshot 2):** 2026-12-15 23:06–23:15 +08:00 — Lead applied fixes after the report; results
are appended in **Lead response / re-check** at the end. The body below documents snapshot 1; addendum line numbers
refer to snapshot 2.

**Sync-call extension (snapshot 3):** 2026-12-15 23:20–23:38 +08:00 — 14 steps S0–S13, new S8/S9 and
`sync_helper`; results are appended in **Sync-call extension（同步调用扩展）** at the very end. Snapshot-2
addendum remains above it as history.

**N1–N4 fixes (snapshot 4):** 2026-12-15 23:37–23:42 +08:00 — caller tracks, notes/title, helper free labels and
system equal wording fixed; short verification note appended at the very end.

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `index.html` | `AF76FDA4947C4B4A71748F3A9C539C3CA3E7252D3EAC930C25834AEF013F148A` | 14,177 | 22:48:24 |
| `styles.css` | `DA8DFD16E990C83453DDFB87C3CFA73B432AD6BBB047B8B87569498DECD2EE66` | 79,964 | 22:45:23 |
| `app.js` | `1F4EC857EE8FB8D2DF91E68B0DF3BE04D178B60764541991BF38BEF62D6D58D6` | 122,132 | 22:48:32 |
| `scenario.js` | `AB0AF8B4255C1970B6C53F0F0CB77DC84347B4E1603D08346DAE50C2327300D9` | 17,704 | 22:35:01 |

Reviewed against `README.md`, `SPEC.md`, `SCENARIO_REVIEW.md` (scenario hash matches the Lead's re-validation hash
`AB0AF8B4…`), `examples/bench/h750_pingpong_noheap/{main.c,RESULT.md}` and `tools/validate-pure-stack-scenario.mjs`.

**Reviewer:** independent `ui-reviewer`; **no deliverable files were modified** (only this file and temp test
scripts under `.tools/tmp/domtest/`). Revision note: `index.html`, `styles.css`, `app.js` were updated at 22:45–22:48
while the review was in progress; every result below is from the final snapshot above (hashes unchanged before/after the
final run). If the deliverables change again, re-run the suite in `.tools/tmp/domtest/`.

**Method:** Node v26 + linkedom DOM harness (same approach as `boot_test.js`), static HTML/CSS/JS analysis
(`bs4`/`lxml`, `tinycss2`), independent re-implementation of pointer-offset/alert/table expectations from
`scenario.js`, and firmware/RESULT cross-checks. **No real browser/screenshot was available** (Edge headless blocked
by the sandbox); CSS clipping/layout/print/contrast conclusions are static/geometry-derived — see Limitations.

## Verdict

| Area | Result | Evidence |
|---|---|---|
| 1. Data fidelity (scenario.js → page) | **PASS** | 5,462/5,462 assertions; 12/12 steps, 9 frames, 12 table rows, 0 hardcoded addresses/step data; 0 cross-task caller arrows; heap 0 everywhere; 5,695 total DOM assertions across the suite, 0 failures |
| 2. Required teaching points | **PASS** | S4/S6/S7/S9/S11 values, alerts, badges, waitNote, free-region and TCB wording all verified (details below) |
| 3. Interaction & playback | **PASS** | 131 + 24 + 17 assertions; 1×/2×/0.5× dwell ≈1816–1822 / 917–921 / 3613–3619 ms; end-stop, loop wrap, manual pause, rapid clicks, reduced motion |
| 4. Accessibility / UX | **PASS with findings** | ARIA/IDs/headings/focus/keyboard strong; 1 Low–Medium contrast finding, skip-link offset, checkbox shortcut quirk, generic-div frame labels (F3–F5, notes) |
| 5. Code robustness / security | **PASS with findings** | HTML/CSS/JS parse clean; 0 missing IDs; hostile-scenario XSS test clean; no network; F7 static "12 步" hint, F8 prose-parsed creators |
| 6. Visual polish / layout (static) | **PASS with findings** | 1366×768 and 1920×1080 main layouts fit by geometry; **F1 Medium: S6/S8 SP pointer hint clipped**; F2 Medium print typography risk; F6 transient stale badges |

**Overall: PASS with 2 Medium + 7 Low findings; no correctness, data, interaction or security failures.**
Top items to fix before calling it final: **F1** (S6/S8 SP label clipping — one CSS/JS clamp change) and **F2** (print
table text 6.5–8 px ≈ 5–6 pt; SPEC requires print/static readability). Everything else is polish/robustness.

## 1. Data fidelity — PASS

Independent checks (not reusing `app.js` helpers for expected values) covered every rendered step: all 12
`steps[]` fields, all 9 frames, task cards, TCB locations, waitables, flags, ready queues, static `.bss` rows,
migration progress, timeline, event card, announcer, free/reclaimed region, pointer geometry, table rows and
ARIA attributes.

- **Source of truth:** `app.js` contains no hardcoded addresses (`0x2…`), no scenario numbers, and no step data.
  The only `S7 → S8 → S9 → S10` / `S0` literals are comments and a defensive `firstId` fallback; timeline eyebrow
  and `aria-label` now derive from `steps[0].id`/`steps[last].id` (`app.js:1446-1452`). All displayed
  SP/FP/sb/TCB/frame/address/state/event/flag/notify/wait text came from `scenario.js` in the DOM checks.
- **Firmware/RESULT cross-check:** S0–S11 SP/FP/sb/TCB match the `RESULT.md` snapshot table row-for-row (S7
  `0x2407FE20 / 0x2407FEC0 / 0x2407FE20 / wrapper_A 0x2407FF28`; S9 `0x2407FE20 / 0x2407FEC0 / 0x2407FEB8 /
  wrapper_A`; S11 `0x2407FFB0 / 0x2407FFB0 / 0x2407FFC8 / system 0x24001440`). All 9 frame `low..high`/`size`
  pairs match the RESULT stack-frame table; frame heights are derived from real ranges at 1.5 px/B
  (36/60/84/120/168 px for 24/40/56/80/112 B).
- **Heap:** `meta.heapBytes = 0`; heap card `0 B`, `data-heap-bytes="0"`, no `heap <n> B` or non-zero heapBytes
  anywhere in the rendered page text; no heap frame/task fabricated. Validated on all 12 steps.
- **Caller semantics:** every SVG arrow was checked against `frames[].caller`; all arrows originate at a
  `kind:"wrapper"` root and stay within one task. Observed arrows per step are exactly
  `we→entry` (S2–S10), `wa→A` (S4–S9), `wb→B` (S6–S8). **No `entry→A` / `A→B` arrow exists at any step**
  (and the legend/notes explicitly say they are not drawn). Wrapper frames are `ROOT`, have no caller, and
  show `FP=…（TCB 底）`; caller cards/legend/frames all agree (`wrapper_entry`, `wrapper_A`, `wrapper_B`).
- **Static table:** 12 rows × 10 columns (`步骤 / 运行 / entry / A / B / SP / FP / sb / g_turn / g_b_done / g_a_done
  / 事件`), generated from `buildTableRows`; every cell compared to `scenario.js` (addresses, states, flags,
  frames list, event/detail/notify). Caption says "全部 12 步"; current row highlighted + `aria-current`;
  jump buttons work. F7 covers the one static "12 步" hint.
- **Data immutability:** a deep JSON snapshot taken before app boot is byte-identical after a full 12-step walk
  and after all interaction/rapid-click tests — the app does not mutate `window.PURE_STACK_SCENARIO`.
- **Self-validation:** `validateScenario` reports 0 issues; repo validator: `PASS: 12 steps, 9 frames, heap=0`.

## 2. Required teaching points — PASS

All points were asserted on the live linkedom DOM after transitions settled (460 ms; exit timers are 260 ms).

| Step | Required | Verified |
|---|---|---|
| S4 | A `—` wait; A RUN; waitNote | `wait_a` row + A-card wait pill = `—`; `wait_entry` WAIT; `waitNote` quotes "S4 的 wait_a 在 SNAP(4) 之后才安装，故 S4 标 —"; alert minor `FP=SP+8`; A active; 5 frames |
| S6 | B `PASS` | `wait_b` row + B-card pill = `PASS`; `waitNote` quotes "B 的 PASS 在 SNAP(6) 之后发生"; A/entry WAIT; B active; `FP=0x2407FE28`, `sb=0x2407FE20` merged into `stackLow` tick; 7 frames |
| S7 | A RUN; SP/FP/sb; B + wrapper_B present, WAIT; entry WAIT; A red/active | running A; `SP=0x2407FE20`, `FP=0x2407FEC0`, `sb=0x2407FE20`, delta `+160 B`; 7 frames incl. `wb` (ROOT/TCB) and `B` (WAIT badge); entry frame + card WAIT; A `is-active` (red) + TCB wrapper_A 当前; alert split; 240 px bracket `+0xA0 / 160 B`; notify "B → 唤醒 A"; KEY callout; 3 caller arrows |
| S9 | B / wrapper_B gone; SP/FP/sb; retired B wording | after transition 5 frames, no `B`/`wb`; `SP=0x2407FE20`, `FP=0x2407FEC0`, `sb=0x2407FEB8`; alert split with "B 已退出并回收", "SP 停在旧边界", "stack_base 已回到 0x2407FEB8", "152 B", "空闲栈"; free region `已回收：B 帧 + wrapper_B` + `SP 低于 stack_base 0x98（152 B）`; B card EXIT/已回收; wait_b EXIT; sb label separate at 0x2407FEB8; 2 caller arrows |
| S11 | only mainbase + system; wrappers/entry gone; system keeps running | exactly 2 frame elements (`mainbase`, `system`); `we/entry/wa/A/wb/B` absent; system RUN, active, current static TCB, `静态 TCB` badge; entry/A/B EXIT + 已回收; free region `已回收：entry、A、B（含 wrapper 栈 TCB）` (no system); heap note exempts system; event mentions `system 回到 LoopHook` + `静态 TCB 保留`; `SP=FP=0x2407FFB0`, `sb=0x2407FFC8`; 0 caller arrows |
| All | S7/S9 SP≠FP; no heap; no cross-task caller | S7/S9 alert + bracket + 48 px-separated pointer labels + Δ card; all other steps `delta=0` or `+8 B` as appropriate; heap 0; no cross-task arrows; wrappers roots |

S7/S9 pointer geometry independently confirmed: S7/S9 `ySp=720`, `yFp=480`, gap 240 px, bracket 240 px,
`+0xA0/160 B`; S9 `sb` at 492 px, free region 492→720 px (152 B) and SP marker at 720 px (SP below the
lowest remaining frame, inside the hatched free region). S6/S8 `FP=SP+8` → 12 px marker gap; labels 48 px apart
and do not overlap each other (only the bottom clipping in F1).

## 3. Interaction & playback — PASS

131 assertions (`ui_interaction_test.js`) + 24 edge assertions (`ui_edge_test.js`) + 17 reduced-motion assertions.

- Buttons: reset, prev/next (disabled states at S0/S11), play/pause, speed 0.5×/1×/2× (aria-pressed + playback
  state text), loop checkbox, timeline nodes, table jump buttons. Prev/next at bounds and disabled buttons
  behave correctly.
- **Autoplay timing** (measured across 3 runs, expected 1800/900/3600 ms): 1× = **1816–1822 ms**, 2× = **917–921 ms**, 0.5× = **3613–3619 ms** (final log: 1816 / 921 / 3613).
  Speed change while playing reschedules (~917 ms after switching 1×→2× mid-dwell); speed button state updates.
- **End/loop:** no loop → stops at S11, `playing=false`, timer cleared, label `重播`, `aria-label="从头播放"`,
  state `已到末尾`; extra dwell does not advance. Loop on → S11 wraps to S0 and continues (checked at ~3.0 s and
  ~4.2 s); toggling loop off while at S11 with loop on → does not wrap and pauses on the pending timer.
  Play at S11 (loop on or off) restarts at S0 and plays.
- **Manual nav pauses:** prev/next, ArrowLeft/ArrowRight, R, reset, clicking the current timeline node, any
  timeline node, table jump — all pause and clear the timer (no stale auto-advance after 2.1 s wait). Reset while
  playing pauses and returns to S0/main. Clicking a non-button table cell does nothing.
- **Keyboard:** ←/→ step (repeat allowed), Space toggles play, R resets; Ctrl/Meta/Alt combos ignored; Space on
  buttons/checkbox uses native activation (not double-toggle); ArrowLeft during play pauses + steps back;
  ArrowRight during play pauses + steps forward; timeline child-span clicks delegate correctly. One quirk in F5.
- **Rapid clicks (25 ms apart):** `[7,6,7,9,7]`, `[9,7]`, `[7,9]`, `[6,7,8,9,11]`, `[11,7]`, `[9,9,9]`,
  `[4,5,6,7]` while playing, plus the same kind of transition under reduced motion. After 520 ms: frame set exactly
  equals `steps[].frames`, no `.is-leaving`/`.is-entering` leftovers, no duplicate frame elements, active/current-TCB
  classes correct, badges restored when leaving frames re-enter, no autoplay timer left, no console errors.
- **Reduced motion:** `matchMedia` true → `state.reducedMotion=true`; timeline auto-scroll uses
  `behavior:'auto'` (verified via `scrollBy` calls); CSS disables animations/transitions and hides leaving frames;
  frames still settle and re-enter correctly; autoplay still advances (starts only on user action; WCAG 2.2.2 ok).
- **Errors:** 0 `console.error`, 0 `console.warn`, 0 uncaught exceptions across all runs (scenario validation also
  0 issues).

## 4. Accessibility / UX — PASS with findings

Verified: 77 static IDs / 0 duplicates; 0 broken `aria-labelledby`/`aria-controls`/`aria-describedby`/`for`/`href`
targets after the `#hybrid-panel` placeholder was added (`index.html:256`); 9 `<button>`s all `type="button"`;
1 `<h1>`, no skipped heading levels; no inline handlers; `lang="zh-CN"`, viewport, skip link; `aria-live="polite"`
step announcer updated with step/running/activeFrame/SP/FP/sb/notify; progressbar has `aria-valuemin=1`,
`aria-valuenow/max` and `aria-valuetext`; migration progressbar has min/max/now; timeline uses `aria-current="step"`;
table has `<caption>`, `scope="col"`, `aria-current` row; play/speed use `aria-pressed` + live labels + titles;
global `:focus-visible` outline (2 px, offset 2) exists and no rule removes outlines; leaving frames get
`aria-hidden="true"` and lose it on re-entry (new in this snapshot); hybrid tab points to an existing hidden
panel; `labels`/`for` for the loop checkbox; frame `aria-label` + `title`; caller SVG `role="img"` label.

Findings (details in table): **F3** contrast below WCAG AA for several small/secondary texts (including the
informational `—` wait state and future timeline titles); **F4** skip-link target sits under the sticky playback
bar; **F5** focusing the loop checkbox disables ←/→/R; **F6** transient stale ACTIVE/当前 badges on leaving frames;
notes below on generic-div frame labels, clipped focus ring on the first timeline node, and 21 px table-jump
targets (spacing exception likely applies).

## 5. Code robustness / security — PASS with findings

- `node --check` passes for `app.js` and `scenario.js`; HTML stack parser: 0 tag errors, 0 unclosed tags at EOF;
  `tinycss2`: 578 rules / 2,426 declarations / 15 at-rules, **0 parse errors**, brace/comment balance 0, 6 media
  queries (`1320/980/760/520`, reduced-motion, print), 8 keyframes, 0 `@import`/`@font-face`/`url()`/external URLs.
- HTML external refs are only local `styles.css`, `scenario.js`, `app.js` and `#main`; JS has no `fetch`/
  `XMLHttpRequest`/`WebSocket`/dynamic import/`eval`/`new Function`. Zero network dependencies; file:// safe.
- **IDs:** all 87 JS ID lookups resolve to static or app-generated IDs; 0 duplicate IDs in the rendered DOM.
- **XSS:** booted the page with a hostile scenario (payload `<img data-pwn src=x onerror=…><svg onload=…>
  <script>…</script>"'><b>PWN</b>` appended to every string field: meta, tasks, frames labels, statics names/notes,
  waitables, step short/title/event/detail/key/notify/tcb/staticState). Result: 0 injected `img`/`[data-pwn]`/
  `iframe`/`object`/`embed`, 0 `on*` attributes, only the 2 static scripts and the page's own caller-lane SVG,
  `window.__pwned` undefined; payload rendered as literal escaped text; 0 warnings/errors. `escapeHtml` covers
  `& < > " '`; 37 `innerHTML` sites audited (the only raw-HTML segments are static markup/hardcoded labels).
  Note: the payload legitimately appears raw inside quoted `title="…"` attributes in serialized HTML — that is
  attribute-value text, not markup, and the DOM checks above confirm no injection.
- **Data-drivenness:** a mutated 13-step scenario (ids `T0…T12`, renamed task `MUT-A`, static `MUT-SYSTEM-TCB`)
  produced 13 timeline nodes/table rows/caption, counter `T0 · 1 / 13`, `aria-valuemax=13`, progress
  `aria-valuetext` "第 8 步 / 共 13 步", timeline eyebrow `Timeline · T0–T12`, correct navigation to `T12`,
  `next` disabled on the last step — everything except the static table hint (F7).
- **Creators** are inferred from prose in `tasks[].desc` (F8); **wait/notify** wakees are parsed from prose with
  regexes (`parseWaitState`, `parseNotify`). Current scenario parses correctly (verified main→entry, entry→A,
  A→B; S5 no direct wakee; S7/S8/S9/S10 actors/wakees), but wording changes could silently alter labels.
- Minor code notes (non-blocking): unused `SP_COLOR`/`FP_COLOR`/`SB_COLOR` constants (`app.js:29-31`) and an
  `is-ready` class with no CSS rule; `validateScenario` has an empty "activeFrame vs step.fp" placeholder block
  (my test verified `activeFrame.fp === step.fp` in all 12 steps; turning it into a real check is cheap);
  `CSS.escape` absent fallback isn't try/caught (current static names are safe).
- **Performance:** DOM is built once at boot; per-step work is bounded (5 cards, ≤7 frames, 3 waitables, 3 flags,
  12 timeline/table classes); forced reflows only for flash/notify animations; exit timers cleaned up; no
  obvious leaks. ~80 KB CSS / ~122 KB JS for a zero-dependency offline page is acceptable.

## 6. Visual polish / layout (static analysis) — PASS with findings

No browser rendering was available; numbers below are from CSS/JS geometry. Sub-pixel/1 px effects are ignored.

- **1366×768:** `.layout` content = 1318 px → tracks 300 / 646 / 340; stack panel content =
  646 − 32 − 2 = **612 px ≥ 600 px** stage min-width (12 px spare); table content = 1284 px ≥ 1120 px min-width;
  readout 4 columns, task cards 300 px, side 340 px; playback bar fits on one row (~52 px sticky). No horizontal
  page overflow. Page scrolls vertically (stack plot 720 px + headers/readout/alert ≈ 1100 px panel) — expected.
- **1920×1080:** layout max-width 1680 → content 1632 → tracks 300 / 960 / 340; stack panel content 926 px;
  table content 1598 px; legend 5 columns. Fits. Topbar/playback bar centered at 1680; no overflow.
- **Responsive:** ≤1320 → 2 columns + side panels side-by-side; ≤980 → 1 column; ≤760 → 13 px padding, 560 px
  stage + horizontal-scroll hint, 2-col readout, 1-col side; ≤520 → 1-col readout/flags, full-width controls.
  F9 covers a 33 px viewport band (1321–1353) where the 3-col stack plot scrolls without the hint.
- **Frame labels / 40 B wrappers:** heights from real ranges: 24 B = 36 px (compact), 40 B = 60 px, 56 B = 84 px,
  80 B = 120 px, 112 B = 168 px. 40 B wrapper content ≈ 16 head + 2×15.2 meta + 8 padding + 2 border ≈ 56 px < 60 px;
  24 B compact ≈ 32 px < 36 px; 80/112 B fast frames include caller line and fit. At 1366 frame content ≈ 294 px;
  longest meta ≈ 165 px → no ellipsis expected. A/B/entry caller lines present (`caller: wrapper_x（根）`);
  wrapper FP marked `（TCB 底）`; base frame `FP=—（base 帧）`; compact frames show size/range/FP.
- **Pointers:** 8 B separation (S2/S3/S4/S5/S6/S8/S10): markers 12 px apart, SP/FP labels 48 px apart (~10 px
  gap; no label-label overlap, verified), leaders connect, sb marker 3 px off SP. 160 B separation (S7/S9):
  markers 240 px apart, bracket 240 px, Δ card centered, labels at 480/720 px. S9 free region 492→720 px and SP
  at 720 px inside it; sb label separate in right gutter at 492 px. **F1:** at S6/S8 the SP label's hint line is
  clipped (see table).
- **Caller lane:** 26 px lane, arrows disjoint vertically: wrapper_entry→entry 114→204 px, wrapper_A→A
  294→408 px, wrapper_B→B 522→636 px (plot coords; ~1 px offset from the 1 px stack-column border — negligible).
  Arrowheads/origins fit lane; origin circle extends ~1 px over the stack-column edge (horizon, fine).
- **Markers/ticks:** marker-layer (z 7) over frames; SP/FP lines sit at frame boundaries/blank lower frame areas,
  not across label text. Ticks top/base/low at 0/84/720 px; sb merges into `stackBase` (S1, S11) or `stackLow`
  (S6/S7/S8); separate sb label at 0x2407FF50/0x2407FEB8/0x2407FEB8 is clear of ticks; tick/sb/label widths fit
  122 px gutter (and 110 px ≤760). Markers at the bottom extend ~1 px past the 720 px stack-column border
  (downstream of border-box height); not visible as an issue, but the stack-column 720 px height + 1 px border
  versus children `y=0..720` is a latent 1 px off-by-one.
- **Free/reclaimed region:** S0 456 B, S1 400 B, S2/S3 304 B, S4/S5 152 B, S6/S7/S8 0 (hidden),
  S9 152 B, S10 304 B, S11 400 B (system reuses 24 B of the old entry/wrapper area; label correctly lists only
  entry/A/B as reclaimed). Text fits (S9: 4 short chips in 228 px; S11: centered in 600 px).
- **Semantic palette overlap (observation):** task colors (entry blue ≈ SP blue; A green ≈ sb/PASS green; B
  amber ≈ WAIT/Notify amber; active red ≈ FP red) collide with semantic colors. Mitigated by dash patterns,
  labels, badges and the legend; B frames at S7 (amber) carry amber WAIT badges while A (green) is active red.
  Not a defect, but worth keeping in mind if the palette is revised.
- **Print (F2):** dedicated `@media print` exists (A4 landscape, hides controls/topbar chrome, table full width,
  static header, 7–8 px table type, `thead` sticky removed, `tl-node` un-dimmed, panel backgrounds printed).
  The table is present and complete; risk is tiny print type + no row break control + tall stack panel
  `break-inside: avoid`. Screen static table is denser but readable (8.5–11.5 px); timeline nodes are 150 px
  min and scrolled horizontally with auto-scroll.

## Findings

Severities: **Medium** = should fix before final; **Low** = non-blocking polish/robustness. File:line refer to the
snapshot hashes above.

| ID | Severity | Area | File:line | Finding | Suggested fix |
|---|---|---|---|---|---|
| F1 | **Medium** | Visual / stack plot | `styles.css:74`, `1445-1452`, `1940-1953`, `1996-2005`; `app.js:792-815`, `2254-2266` | **S6/S8 SP pointer label is clipped.** At S6/S8: `ySp=720`, `yFp=708`; `computePointerOffsets` returns SP **+16 px** / FP −20 px; labels are positioned with `top = offset`, label height ≈ 37.6 px (2 border + 8 padding + 14.4 row + 1 margin + 12.15 hint). SP label top = 26 (stage pad) + 720 + 16 = **762 px** → bottom ≈ **799.6 px**. Stage = 26 + 720 + 40 = **786 px**; `.stack-scroll` (`overflow-y:hidden`) clip edge ≈ **788 px** → ≈ **11.6 px clipped**; the hint line ("B 底 · = sb") spans ≈782–794 px, so only its top ≈4–6 px remains visible. The address row stays visible and the same hint is in the readout/alert, so information isn't lost, but the label is visibly sliced at two key B-run steps (S6/S8). S7/S9 fit by only ≈2.4 px inside the stage / ≈4.4 px to the scroll clip. Root cause: "center" values from `computePointerOffsets` are applied as label **top** (`MAX_CENTER = plotHeight + 16`) without reserving label height. Verified by DOM + CSS geometry; not screenshot-verified. | Reserve the label box: e.g. `MAX_CENTER = plotHeight - 22` (or subtract label height before clamping) and/or set `--stage-pad-bottom: 60px;` (clip edge 808 px ≥ ~800 px). Optionally measure `offsetHeight` in JS instead of assuming 38 px, and add a regression assertion `26 + labelTop + 38 ≤ stageBottom - 8` for every step. |
| F2 | **Medium** (print; not rendered here) | Print / static table | `styles.css:4194-4374` (esp. `4256-4259`, `4266-4269`, `4280-4294`, `4351-4357`), `4243-4248` | **Print typography is very small and rows can split.** `@media print` sets table body 8 px, headers/event/addr/flags 7.5 px, notify/detail/frames 7 px, timeline title/labels 6.5 px → ≈4.9–6 pt; SPEC requires "static table/print still readable". No `tr { break-inside: avoid }` or `thead { display: table-header-group }`; a tall event/detail row may split across pages. The stack panel is >900 px tall with `break-inside: avoid` (print area ≈718 px), so it can force a page push/awkward break. The table itself is complete and column widths fit A4 landscape (~1047 px content, event min 250 px). Screen table (8.5–11.5 px) is acceptable. | For print, raise body/event to ≥9–10 px (≥7 pt), drop or abbreviate `table-detail`/frames in print, keep column count ≤10; add `tr { break-inside: avoid; }` + `thead { display: table-header-group; }`; set `.panel--stack { break-inside: auto; }` if the stack is printed. Verify with a real print preview. |
| F3 | Low | A11y / contrast | `styles.css:19`, `713`, `1064`, `1222`, `1554`, `3644`, `2751`, `2851`, `911`, `1004`, `1863-1866`, `1896-1899`, `2487-2488`, `3216-3217`, `3904` | **Several informational texts are below WCAG AA 4.5:1.** `--text-faint #94a3b8`: 2.56 on white / 2.50 on #fbfcfe / 2.45 on #f8fafc — used by `—` state chips (`.chip--none`), wait pills (`.wait-pill--none`; S4's required `—`), S0 sb `—` in the table (`.table-addr--null`), queue-empty, readout sublabels, free-region meta, unused pills. `.tl-node.is-future {opacity:.8}` → title/running **3.24**. `.caller-chip.is-inactive {opacity:.45}` → **2.9**. `.frame__caller`/`.frame__meta--extra` #64748b on tinted frames → **4.04–4.16** (4.33 on active). Footer 4.36; table-step/timeline title on current row 4.37; idle chip 4.34. Core addresses, states, alerts, event text and active/current badges are high contrast and pass. | Use `#64748b` (4.76 white / 4.52 #f8fafc) instead of `#94a3b8` for informational `—` text (keep faint only for decorative); de-emphasize future nodes with border/background rather than 0.8 opacity (or darken to #475569); raise inactive caller-chip opacity to ≈0.65–0.7; use `--text-secondary`/`#475569` for the caller line; darken footer and current-row title. |
| F4 | Low | A11y / skip link | `index.html:12`; `styles.css:159-175`, `331-340` | `#main` has no `scroll-margin`; the sticky playback bar (top:0, ≈52 px at 1366, taller when wrapped/≤760) covers the top of `#main` after the skip link jumps to it — the tasks panel heading is partly hidden. Focus/reading order still works. | `#main { scroll-margin-top: 64px; }` (larger in the wrapped-bar breakpoints, or make the bar non-sticky on small screens); optionally `tabindex="-1"` on `<main>`. |
| F5 | Low | Keyboard / UX | `app.js:2702-2705`, `2712-2734`; `index.html:65-68` | `isEditableTarget` treats every `<input>` as a text-editing target. When the loop checkbox has focus (it gets focus after a click), **←/→ and R are ignored** (verified: index unchanged); Space toggles the checkbox natively (expected). Once focus moves off, shortcuts work again. | Narrow the editable check to text-entry controls: `input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])`, plus `textarea`, `select`, `[contenteditable="true"]`. Keep `isActivatableTarget` returning for Space. |
| F6 | Low | Visual / transient a11y | `app.js:2032-2051` (leaving branch), `1903-1949` (badge update only for present frames) | During the ≈200 ms exit fade, leaving frames keep their previous badges: at S8→S9 the leaving `B` frame shows **`ACTIVE · RUN`** and `wrapper_B` shows **`当前`** while `A`/`wrapper_A` are already active/current; same at S9→S10 (`A`/`wa`) and S10→S11 (`entry`/`we`). `data-active=false`, `is-active` removed and `aria-hidden=true` are applied, so semantics/AT are correct, but the visible badge contradicts the new step for a moment. Verified at +60 ms. | In the leaving branch clear or replace the badges (e.g. `badgesEl.innerHTML = ''` or a `回收/退出` chip) and set `data-state` to leaving; or shorten the exit animation. Keep `aria-hidden`. |
| F7 | Low | Data-drivenness | `index.html:230`; table caption generated at `app.js:1558-1561` | Table panel hint hardcodes **"全部 12 步由数据生成"** while the caption is generated. In a 13-step mutated scenario, caption/timeline/counter/progress/table all showed 13, but the hint still said 12. All other step-count/S0–S11 strings are data-driven (timeline eyebrow/aria-label now derive from first/last step ids). | Give the hint span an id and set its count from `rows.length` in `initTable`, or drop the count from the hint. |
| F8 | Low | Robustness / extensibility | `app.js:518-548` (`creatorOf`), `212-235` (`parseWaitState`/`parseNotify`), `603-613` | 创建者/`≠ caller` and notify wakee/actor labels are inferred from natural-language prose in `scenario.js` (`"X 通过 Async_TaskCreateFastStatic…"`, `Async_Start(entry)`, `"唤醒 A"`). Current scenario resolves correctly (main→entry, entry→A, A→B; S5 no wakee; S7–S10 actors/wakees), but rewording descriptions silently drops the creator note/flash or wake labels. | Add optional structured fields (`creator`, `via`) to `tasks` (or `meta`), keep prose as fallback; document the conventions in `scenario.js` comments/SPEC. |
| F9 | Low | Responsive edge | `styles.css:568-576`, `1454-1462`, `1438-1443`, `4004-4015`, `4080-4082` | At viewport widths **1321–1353 px** (3-col layout, above the 1320 breakpoint) the stack panel content is 567–599 px → stage `min-width:600px` causes 1–33 px horizontal scroll inside `.stack-scroll`; the scroll hint is `display:none` above 760 px, so only the scrollbar signals it. At 1366 (612 px) and 1920 (926 px) it fits; ≤1320 switches to 2-col. | Lower desktop stage `min-width` to ~560 px, move the 3-col breakpoint to ~1360 px, or show `.stack-scroll-hint` whenever the stage overflows (small ResizeObserver) / at ≤1360. |

### Accessibility / UX notes (optional, non-blocking)

- Frame `aria-label`/`title` live on plain `<div>`s (role=generic). ARIA 1.2 does not support naming generic
  roles, so some AT may ignore the label; the frame text, `present-frames` chips, table and the live announcer
  duplicate the information. If desired, add `role="group"`/`aria-roledescription` or make frames `aria-hidden`
  and rely on the chips/table; the `title` tooltip is still useful.
- `.caller-lane` is `aria-hidden="true"` while containing the SVG `role="img"` + `aria-label`; the label is
  therefore never announced. Caller links are already in the caller-legend chips, `caller:` lines and legend, so
  no information loss; either drop the SVG label or expose the lane.
- First timeline node's `:focus-visible` ring (2 px outline + 2 px offset) extends 4 px while `.timeline-scroll`
  has 2 px padding → ~2 px of the ring is clipped at the top/left; add a couple of px padding or
  `scroll-padding` if this matters.
- Table jump buttons are ≈21 px tall (WCAG 2.2 2.5.8 minimum is 24 px; the spacing exception likely applies
  because targets are isolated by table rows/cells). Speed buttons are ≈27 px, main buttons 34 px, timeline
  nodes large; checkbox target is wrapped in a label. No action needed unless strict target-size compliance is
  required.
- `aria-live` politely announces a full step summary every 1.8 s during 1× autoplay; acceptable but chatty if a
  screen-reader user lets it run. Mode tablist has only one enabled tab and no arrow-key roving; no real impact
  today.
- No dark mode (not required); `color-scheme: light` is stated so UA dark mode won't invert it.
- No reduced-motion indication in the UI; CSS + JS honor it; autoplay only starts on user action (WCAG 2.2.2 ok).

## Commands / tests run (final run 23:03–23:05 on the frozen snapshot, log: `.tools/tmp/domtest/review_run.log`)

| Command | Result |
|---|---|
| `node --check docs/visualizer/app.js` / `scenario.js` | exit 0 |
| `node tools/validate-pure-stack-scenario.mjs` | PASS 12 steps / 9 frames / heap=0; S7 & S9 expected values |
| `node .tools/tmp/domtest/boot_test.js` | boots; 5 cards, 12 timeline, 12 table rows; S0/S4/S6/S7/S8/S9/S11 readouts OK |
| `node .tools/tmp/domtest/ui_fidelity_test.js` | **5,462 checks, 0 failed**, 2 visual findings (F1) — all 12 steps walked + explicit S4/S6/S7/S9/S11 assertions |
| `node .tools/tmp/domtest/ui_interaction_test.js` | **131 checks, 0 failed** — controls, keyboard, autoplay, loop/end, manual pause, rapid clicks; observe F5 |
| `node .tools/tmp/domtest/ui_edge_test.js` | **24 checks, 0 failed** — speed change mid-play, ArrowLeft pause, loop-off at end, delegated clicks, restart at end |
| `node .tools/tmp/domtest/ui_reduced_motion_test.js` | **17 checks, 0 failed** — reduced-motion boot, scroll `behavior:'auto'`, leaving/re-enter transitions |
| `node .tools/tmp/domtest/ui_robustness_test.js` | **61 checks, 0 failed** — hostile-scenario XSS (0 injections; `window.__pwned` undefined), 13-step/renamed data mutation (incl. `aria-valuetext` "T7 · 第 8 步 / 共 13 步" / "T12 · 第 13 步 / 共 13 步"), new a11y attrs; 1 finding (F7), 3 observations |
| `node .tools/tmp/domtest/ui_leaving_test.js` | confirms F6 (leaving frames keep `ACTIVE · RUN` / `当前` at +60 ms) |
| `node .tools/tmp/domtest/ui_timing_measure.js` | dwell 1×=1816 ms, 2×=921 ms, 0.5×=3613 ms (3-run range 1816–1822 / 917–921 / 3613–3619); S6/S8 offsets +16/−20 px, S7/S9 0/0 px |
| `python .tools/tmp/domtest/static_checks.py` | HTML: 0 tag errors/unclosed, 77 IDs, 0 dup, 0 broken refs, 9 buttons typed, 1 h1, only local refs. CSS: 578 rules/2,426 decls, 0 parse errors, 0 imports/fonts/urls, 6 media, 8 keyframes. JS: 0 hardcoded addresses/step data, 87/87 IDs resolved, 0 external/fetch/eval. JSON: `.tools/tmp/domtest/static_report.json` |
| `python .tools/tmp/domtest/contrast_extra.py` | WCAG ratios for opacity/blended pairs (F3 evidence) |

**Total DOM assertions: 5,695, all passing** (fidelity 5,462 + interaction 131 + edge 24 + reduced-motion 17 +
robustness 61), plus timing/leaving/static checks. Every run captured 0 console errors/warnings.

**Key evidence artifacts:** `.tools/tmp/domtest/review_run.log` (full output), `static_report.json`,
`ui_harness.js`, `ui_*_test.js`, `static_checks.py`, `contrast_extra.py`, `line_lookup.py`.

## Limitations

- **No real browser/screenshot.** Edge headless is blocked in this environment; no rasterized rendering, no
  computed-style/layout engine, no actual print preview. F1's label height is derived from explicit CSS
  line-heights/padding (≈37.6 px; browsers could differ by ~1–2 px — the S6/S8 deficit is ≈12 px, robust to that;
  S7/S9's 2–4 px margin is not). F2/F9/print and the 1366/1920 fit math are static geometry.
- linkedom does not apply CSS or layout, does not implement native button Space activation, real focus, scroll
  geometry or the accessibility tree; `getBoundingClientRect` returns zeros and `requestAnimationFrame`/
  `matchMedia`/`scrollBy` are harness stubs. Keyboard tests dispatch synthetic events; Space-on-button relies on
  the browser's native click (code path inspected, not executed). Scroll centering could not be visually checked.
- Contrast ratios are computed from CSS hex values and alpha blends over assumed backgrounds (gradients/tints
  approximated); no automated axe/pa11y run and no screen-reader testing.
- Print output was not rendered; F2 is a risk assessment from the print stylesheet, not a confirmed visual defect.
- The deliverables were edited at 22:45–22:48 while the review was running; the tests above were re-run on the
  final snapshot listed at the top (frozen at 23:03, hashes unchanged before/after the final run). If any of
  `index.html`, `styles.css`, `app.js`, `scenario.js` changes after this report, re-run the suite (commands above)
  and re-check line numbers/hashes before merging.
- This is a UI/data-presentation review, not a re-review of the measured firmware semantics (covered by
  `SCENARIO_REVIEW.md`); firmware cross-checks here were spot/consistency checks against `main.c` and `RESULT.md`.

## Suggested fix order

1. **F1** — one clamp/CSS-padding change; add a regression assertion; re-run `ui_fidelity_test.js`.
2. **F2** — print type/row-break tuning; verify with a real print preview.
3. **F3 + F4 + F5** — accessibility polish (contrast tokens, scroll-margin, editable-target narrowing).
4. **F6–F9** — transient badges, static hint, structured creator field, 1321–1353 band.

## Lead response / re-check (post-fix snapshot)

**Re-checked snapshot (snapshot 2), 2026-12-15 23:12–23:14 +08:00:** Lead confirmed the fix list and new hashes;
reviewer re-ran the full updated suite. Deliverables were hash-stable before/after the run. No deliverable files
were modified by the reviewer; only this addendum and temp tests under `.tools/tmp/domtest/`.

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `index.html` | `B0E77BB4B0421CB6B2E13F61894E99B86ACA9813DDCB7AD9E1A63C96FC499748` | 14,431 | 23:06:52 |
| `styles.css` | `6A012DE752C9F1FF13FF6A8CAB0043ABD0F71E9DD0024FC9616D486CBF093330` | 84,888 | 23:06:52 |
| `app.js` | `66420B342022297423A831095A4607DDF51F6DA0092D01BE61A9ED44819CF6A7` | 125,321 | 23:06:52 |
| `scenario.js` | `AB0AF8B4255C1970B6C53F0F0CB77DC84347B4E1603D08346DAE50C2327300D9` | 17,704 | unchanged |
| `tools/validate-pure-stack-visualizer.mjs` (new) | `3D2B62AB4C66048DA341900B0C9660B124E44E6344DCCE395BE41E9C0F39A89A` | 5,871 | 23:06:58 |

`README.md` was also updated (6,247 B, 23:07:28) with the new validator command and a pointer to this review; its
claims are consistent with what was verified below.

### Verdict — snapshot 2

**PASS. All Medium findings (F1, F2) are fixed; F4, F5, F6, F7, F9 are fixed; F3 is largely fixed with one clear
Low residual (a hardcoded `#94a3b8` that missed the token change); F8 remains open/deferred. No regressions or new
functional issues found.**

Re-run totals: **5,838 DOM assertions, 0 failures**, 0 console errors/warnings; both validators PASS; static
HTML/CSS/JS checks clean; hostile-scenario XSS still clean; geometry/clipping re-derived and now matching.

| Item | Status | Verification | Residual / note |
|---|---|---|---|
| **F1** S6/S8 SP label clipping | **Fixed** | New geometry: `--stage-pad-bottom: 64px` (`styles.css:74`), stage bottom 810 / scroll clip 812; `MAX_CENTER = plotHeight − 22` (`app.js:796`). DOM: S6/S8 offsets **SP −22 / FP −58** (were +16 / −20); label tops 724 / 676 → bottoms **762 / 714** (48 px margin); S7/S9 labels 746 → 784 (26 px margin); S0/S1/S4/S5/S10 unchanged (same 48 px label gap). 5,485 fidelity checks, 0 failed, **0 geometry findings**. New validator passes its S6/S8 bottom-label assertion (`tools/validate-pure-stack-visualizer.mjs:83-88`). | Geometry constants are now coupled: CSS 26/64, app `−22`, validator 26/64/38 (label height 38). Keep in sync or derive from CSS/`offsetHeight`; validator only checks the 720/708 case (fidelity test covers all steps). |
| **F2** print readability | **Fixed** (static; print not rendered) | Effective print rules: table body/event/addr/flags/running/short/jump **9 px**; `th`, notify/detail/frames, chips **8.5 px**; timeline title/short **8 px**; footer 9 px. `thead { display: table-header-group }`; `tbody tr { break-inside: avoid; page-break-inside: avoid }`; `.panel--stack { break-inside: auto }`; `.table-event { min-width: 0 }` + `word-break`/`overflow-wrap:anywhere` on cells; CSS parses with 0 errors. | Secondary print text remains 7.5–8.5 px (key tag 7.5; timeline 8; detail/notify/frames/th/chips 8.5 ≈ 5.6–6.4 pt). Acceptable if print is secondary; confirm with an actual print preview. |
| **F3** contrast | **Mostly fixed** | `--text-faint` → `#64748b`: 4.76 white / 4.64 `#fbfcfe` / 4.55 `#f8fafc` (covers `—` chips, wait pills, table sb `—`, readout sublabels, queue-empty, unused pills). Future timeline opacity 1 → **4.76** (was 3.24). Inactive caller chip opacity .72 → **7.19** (was 2.96). Frame caller `#475569` → **6.44–7.33** on tinted/active frames (was 4.04–4.33). Footer `#475569` on `#f3f5f9` → **6.94** (was 4.36). | **Clear residual:** `.free-region__meta` still hardcodes `#94a3b8` on `#f8fafc` = **2.45** (`styles.css:1554`); it missed the token change. One-line fix: `color: var(--text-faint)` → 4.55. Minor: idle chip/badge `#64748b` on `#f1f5f9` = 4.34; current-row `.table-step__title` / table `—` chips and current-node running text ≈4.37 (`#64748b` on `#eff6ff`). `--text-faint` now equals `--text-muted` (visual hierarchy collapsed; harmless). |
| **F4** skip link under sticky bar | **Fixed** | `#main { scroll-margin-top: 96px }` (`styles.css:4192-4194`), `132px` at ≤760 (`4204-4208`). Skip target clears the sticky bar: ≈52 px one-row desktop, ≈80–96 px when the bar wraps (981–1320), ≈85–122 px at ≤520; main's 20 px padding puts the tasks panel below the bar. | Static only (no browser scroll test); timing of wrapped-bar heights is arithmetic. |
| **F5** checkbox focus blocks shortcuts | **Fixed** | `isEditableTarget` now matches `textarea, select, [contenteditable="true"], input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])` (`app.js:2705-2709`). Verified: with `#chk-loop` focused, ←/→ step, R resets; Space stays native (does **not** toggle play); text `<input>`/`<textarea>` still suppress ←/→/R/Space. 139 interaction + 71 robustness checks. | Non-text inputs such as `range`/`color`/`file`/`date` still match the "editable" branch (arrow keys would be captured); none exist on the page today — revisit if the hybrid version adds them. |
| **F6** stale ACTIVE/当前 badges on leaving frames | **Fixed** | Leaving branch now sets `data-state="EXIT"` and replaces badges with a single `EXIT` (`app.js:2043-2045`; `badge--exit` styled). Verified at +60 ms: leaving B/wb show only `EXIT`, `aria-hidden=true`, no active/current classes; quick re-entry at S7 restores `data-state=WAIT`, badges `WAIT` / `TCB|ROOT`, removes `aria-hidden`/`data-leaving`; S9→S10 leaving A/wa both `EXIT`; 22 leaving checks. All **11 transitions** (S0→S1 … S10→S11): the leaving set equals the frames removed, every leaving frame shows only `EXIT` and is `aria-hidden`, and the settled set matches `steps[].frames`; 80 all-transition checks. | `EXIT` is accurate for this scenario (every leaving frame belongs to a task that exits at that step). A future scenario where a frame leaves while its task keeps running would need a different badge. |
| **F7** static "全部 12 步" hint | **Fixed** | Hint is now "由数据生成 · 静态可读 · 适合打印<br>点击 S 编号跳转" (`index.html:230`); 13-step mutant: caption "全部 13 步", timeline/counter/progress/table all 13, hint contains no digits/step count. | none |
| **F8** prose-parsed creators/notify/wait | **Open / deferred (Low)** | Not in the applied fix list; `creatorOf`/`parseNotify`/`parseWaitState` unchanged; current scenario still resolves correctly (main→entry, entry→A, A→B; S5 no wakee; S7–S10 actors/wakees). No regression. | Remains a future-robustness item; optional structured `creator`/`via` fields. |
| **F9** 1321–1353 band scrolls without hint | **Fixed** | `.stack-stage min-width: 600 → 540px` (`styles.css:1461`). At 1321 content = 567 ≥ 540 (no scroll); 1366 = 612; 1920 = 926; ≤1320 → 2-col (middle ≥583 at 981); ≤760 → stage 560 + hint, content ≥560 from 616 px. No hint-less overflow band. At 1321 stack col = 273 → frame content 251 px; wrapper name+badges ≈202 px, longest A/B meta ≈165 px → fits. | Static geometry only; no visual check at 1321 px. |

### Other changes observed in snapshot 2 (not in the fix list)

- Free-region meta now says "未使用" when no task has exited (S0–S5) and "未使用 / 已回收" at S9–S11; the old
  "未使用 / 已回收" at S0–S5 was inaccurate. Fidelity test extended; passes.
- New `tools/validate-pure-stack-visualizer.mjs` validates views/caller links/TCB/statics/table/S7/S9/no-heap plus
  pointer geometry; it passes (`PASS: visualizer views for 12 steps; 12 table rows`). It runs `app.js` without a
  DOM (boot skipped) and duplicates the 26/64/38 px geometry constants (see F1 residual).
- `app.js`/`styles.css`/`index.html` are CRLF-terminated in this snapshot (`scenario.js` already was); no functional
  impact, only a whitespace/diff note if the docs are ever tracked.
- No new ARIA/ID regressions: 77 static IDs, 0 duplicates, 0 broken refs; `#hybrid-panel` / `aria-controls`,
  `aria-valuetext`, `role="group"` stage, `aria-hidden` leaving frames all intact. No external/network refs.

### Regression checks (snapshot 2; log: `.tools/tmp/domtest/recheck_run.log`)

| Check | Result |
|---|---|
| `node --check` app/scenario; scenario validator; new visualizer validator; `boot_test.js` | all exit 0 / PASS |
| `ui_fidelity_test.js` (updated: reads stage padding from CSS; new `MAX_CENTER`; new free-region meta) | **5,485 checks, 0 failed, 0 visual findings** |
| `ui_interaction_test.js` (updated: F5 checkbox + text-input cases) | **139 checks, 0 failed** |
| `ui_edge_test.js` | 24/0 |
| `ui_reduced_motion_test.js` | 17/0 |
| `ui_robustness_test.js` (updated: F5/F6/F7; hostile XSS; 13-step mutant; aria-valuetext) | **71 checks, 0 failed**; XSS 0 injections, `window.__pwned` undefined |
| `ui_leaving_test.js` (rewritten for F6; re-entry; S9→S10) | **22 checks, 0 failed** |
| `ui_all_transitions_test.js` (new: all 11 transitions, leaving set = frames removed, only EXIT, aria-hidden, settled sets) | **80 checks, 0 failed** |
| `ui_f1_detail.js` / `ui_timing_measure.js` | S6/S8 offsets −22/−58, S7/S9 0/0; dwell 1×=1814 ms, 2×=918 ms, 0.5×=3618 ms (expected 1800/900/3600) |
| `static_checks.py` | HTML 0 tag errors/unclosed, 77 IDs/0 dup/0 broken refs, 9 typed buttons, only local refs; CSS 585 rules/2,437 decls/16 at-rules/**0 parse errors**, brace balance 0, 6 media, 8 keyframes, 0 imports/urls; JS 0 hardcoded addresses, 87/87 IDs resolved, 0 external/fetch/eval, 38 `innerHTML`/180 `escapeHtml` |
| `recheck_metrics.py` | post-fix contrast ratios, print rule extraction, F1/F4/F9 geometry (numbers above) |

**Total: 5,838 DOM assertions (5,485 + 139 + 24 + 17 + 71 + 22 + 80), all passing**, plus static/geometry/timing checks
and both validators. No console errors/warnings in any test.

### New issues / remaining residuals

No new functional or data issues; no regressions. Remaining items, all Low/optional:

1. **F3 residual** — `.free-region__meta` hardcoded `#94a3b8` (2.45:1); switch to `var(--text-faint)` (4.55:1).
   Idle chip and current-row muted text are ~4.34–4.37:1 (borderline; optionally darken those backgrounds' text).
2. **F2 residual** — secondary print text 7.5–8.5 px (≈5.6–6.4 pt); verify with a real print preview; body/event
   are now 9 px and row-break/header rules are in place.
3. **F1 maintainability** — the 26/64/38 px geometry is duplicated across CSS, `app.js` (`−22`) and the validator;
   derive/measure it or add a comment linking the three, so a future pointer-label height/padding change doesn't
   reintroduce clipping.
4. **F8** — prose-inferred creators/notify/wait remain (deferred, Low).
5. **F5 edge** — non-text `input` types (range/color/file/date) still match the editable branch; none exist now.

**Limitations of the re-check:** same as the main review — no real browser, no print rendering, no screen reader.
F1/F4/F9 are DOM/CSS geometry; F2 is effective-CSS extraction. The snapshot-2 tests are in
`.tools/tmp/domtest/` (`ui_*_test.js`, `recheck_metrics.py`, `ui_f1_detail.js`, `recheck_run.log`); if the
deliverables change again, re-run the suite and re-check the hashes/line numbers above.

**Snapshot 2 conclusion: PASS — fixes verified, no regressions.** F1/F2 are closed; F4/F5/F6/F7/F9 are closed;
F3 is effectively closed except the one hardcoded free-region meta color; F8 remains deferred.


### Lead final touch (after re-check)

Applied the one-line contrast fix suggested above: `.free-region__meta { color: var(--text-faint); }`
(now 4.55:1 on #f8fafc; was #94a3b8, 2.45:1). No other CSS/JS/HTML changes after the re-check snapshot.
Final styles.css SHA-256 prefix: `55b44dc8af08f320`.


## Sync-call extension（同步调用扩展，14 步 S0–S13）

**Re-checked snapshot (snapshot 3), 2026-12-15 23:20–23:38 +08:00.** Requested addition: a synchronous C call
`sync_helper` after S7 → new S8/S9, old S8–S11 renumbered to S10–S13; new `sync` frame, `stackLow=0x2407FDF8`,
`stackUsedMax=520` (range 520 B, scale `720/520 = 1.3846 px/B`), 14 steps / 10 frames / 5 tasks.

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `index.html` | `1640E1F6E342B42C8F08A1AF684FC5EF8D0AC2A654E12ED7DE597EBD5E6901E1` | 14,459 | 23:30:27 |
| `styles.css` | `9BEC3D53153F180273490AE3EFB54E131AA9CDF006294D0A84F46F279B5108D8` | 84,959 | 23:21:03 |
| `app.js` | `C0DA2D45712389400471C9455242EB2C62298C9580440F04BD87939242EC298A` | 127,507 | 23:22:31 |
| `scenario.js` | `E5C5E9B46C0231BE991FC7B81712D56A48D7BF325205FDF2A7A674F5540173C4` | 27,549 | 23:30:13 |
| `README.md` / `SPEC.md` | `E31D8EDE…` / `754F699F…` | 8,050 / 9,668 | 23:23:17 / 23:30:07 |
| `SCENARIO_REVIEW.md` (sync addendum + Lead response) | `5AD42B56…` | 22,094 | 23:34:44 |
| `tools/validate-pure-stack-scenario.mjs` / `…visualizer.mjs` | `59C55440…` / `FCB11C57…` | 10,747 / 9,329 | 23:30:18 / 23:22:32 |

The hashes in the task message (`index 355dcaa7…`, `scenario 5f1d550a…`) were superseded by the two text-only
updates the Lead announced mid-review; the table above is the verified snapshot. Both text fixes were verified:
index fallbacks `1 / 14` / `aria-valuemax="14"` (`index.html:57,60`), and `tasks.system` desc/frame now `S1/S13`
(`scenario.js:63,66`, visible on the S1/S13 system card — earlier finding resolved). `app.js` and `styles.css`
were unchanged after 23:22/23:21. **Deliverables were not modified by the reviewer.**

### Verdict — snapshot 3

**PASS on data, renumbering, pointer geometry, interactions and escaping; no functional/data failures.** The new
S8/S9 sync call/return, S10–S13 renumbering, table/timeline, autoplay and F1 geometry all check out. **Two new
Medium presentation issues at S8** — overlapping caller-lane arrows and stale wrapper-only caller wording — plus
two Low annotation/wording items are listed below. F1 remains fixed for the new 520 B stack range.

Re-run totals: **3,379 DOM assertions, 0 failures** (fidelity 3,206 + interaction 64 + transitions 86 +
reduced-motion 12 + XSS 11) + 13 static print/docs checks; 0 console errors/warnings; both validators PASS;
static HTML/CSS/JS clean. Log: `.tools/tmp/domtest/sync_run.log`.

### What was verified

- **Data/renumbering:** 14 steps, 10 frames, 5 tasks; `stackLow=0x2407FDF8`, `stackUsedMax=0x208/520 B`;
  S7, S8, S9, S10, S11, S12, S13 values/frames/states/waits/flags match `scenario.js`; S8 has 8 frames incl.
  `sync`; S9 has 7 without it; S10 = old S8 (B resumes); S11 = old S9 (B exits, alert "B 已退出并回收",
  free region `已回收：B 帧 + wrapper_B`, 152 B below sb); S12 = entry; S13 = only `mainbase,system`
  (system 0x24001490). 14 timeline nodes, 14 table rows, caption "全部 14 步"; S8 table frames include
  `sync_helper`, S9 does not; timeline `S0–S13`/aria-label; counter `1 / 14`; progress max 14; KEY tags
  S7/S8/S9/S11; S1/S13/S0/S8 are the equal steps.
- **S8 sync call:** running A, activeFrame `sync`, TCB `wrapper_A 0x2407FF28`; `SP=FP=0x2407FDF8`,
  `sb=0x2407FE20`; helper 40 B `0x2407FDF8..0x2407FE20` (55.38 px, below B); B + `wrapper_B` present WAIT
  (B amber, not active); entry WAIT; A RUN; sync frame active red + `is-current-fp`, badges `ACTIVE · RUN`,
  `SYNC`; alert tone `equal`, badge **`SP = FP · 同步调用`**, text: "SP 与 FP 重合于 0x2407FDF8（sync_helper 底）；
  stack_base 仍为 0x2407FE20（B 底），SP 低于它 40 B（0x28）… B 帧保留在 sb 上方；返回后 SP/FP 回 A";
  `stack_base` line/sb label at B frame low 0x2407FE20 (separate, not the `stackLow` tick); free region hidden;
  caller arrows `we>entry, wa>A, wb>B, A>sync`; caller chips include `A → sync_helper`.
- **S9 sync return:** helper gone; A active; `SP=0x2407FE20`, `FP=0x2407FEC0`, `sb=0x2407FE20`; B retained
  WAIT; alert split (160 B); bracket 221.5 px; 40 B free region below B; caller arrows return to 3.
- **S13/S1 non-sync:** tone equal, badge plain `SP = FP`; no "同步调用" claim, no `sync_helper` mention; S13 free
  region lists entry/A/B only; system keeps static TCB; S1 same. (Residual N4 below: both texts still contain
  the negated clause "不是同步 helper 调用".)
- **F1 geometry for 520 B range (all 14 steps, independent reimplementation + DOM + validator):** stage bottom
  810, scroll clip 812; labels 38 px tall, 48 px apart, no overlap; all bottoms ≤806. S8 equal-bottom
  offsets **−70/−22** → SP/FP label tops 676/724, bottoms 714/762 (margins 96/48). S10 near-bottom offsets
  **+18.46/−18.46** → bottoms 747.1/699.1. S7/S9/S11 split offsets 0/0 → SP bottom 728.6, FP 507.1. S13/S1
  offsets −24/+24 → bottoms 150.8/198.8. S0 −13.23/+34.77; S6/S12/S4/S5/S2/S3 ±18.46; all fit (fidelity
  3,206 checks; updated validator loops all 14 steps and passes).
- **Interactions:** next/prev, timeline and table jumps to S8/S9/S13, table row current, autoplay stops at S13
  (2×: S11→S12→S13 then pause, label 重播, timer cleared), play-at-end restarts S0, manual nav pauses,
  ArrowLeft/Space/R, F5 checkbox-focus shortcuts, rapid S7→S8→S9→S10→S11→S9→S8 and S8→S9→S8 sync revive
  (no stale/duplicate frames), reduced-motion sync leave (12 checks).
- **Leaving frames (F6):** all 13 transitions (86 checks): leaving set equals removed frames, each only `EXIT`,
  `data-state=EXIT`, `aria-hidden`; S8→S9 leaves exactly `sync`; S10→S11 `B/wb`; S11→S12 `A/wa`;
  S12→S13 `entry/we`; settled sets match; sync re-entry restores `ACTIVE · RUN|SYNC`.
- **Print / static / XSS:** CSS 586 rules, 2,439 declarations, **0 parse errors**; print rules intact
  (table/event 9 px, th/detail/chips 8.5 px, timeline 8 px; thead repeats; tr break-inside avoid;
  `.panel--stack` auto; event min-width 0); F4 scroll-margin 96/132 and F9 min-width 540 unchanged;
  HTML 0 tag errors, 77 IDs, 0 dup/broken refs, only local refs; JS 87/87 IDs, no external/fetch/eval;
  hostile scenario (sync label/callerLabel/syncNote/S8/S9 text) → 0 injected elements, 0 `on*`, `__pwned`
  undefined; payload rendered as text. Docs/tools aligned: README/SPEC/SCENARIO_REVIEW addendum, scenario
  validator (`PASS 14 steps, 10 frames`) and visualizer validator (`PASS 14 steps, 14 table rows`).
- **40 B frames at the new scale:** wrappers/sync are now 55.38 px (was 60 px), non-compact; content
  ≈46.35 px vs 45.38 px content box — it extends ~1 px into the bottom padding and fits (~3 px effective
  bottom padding); no clipping expected. Sync frame text (`40 B`, range, FP, SP) is present. Monitor if
  font/line-height changes.

### New findings (snapshot 3)

| ID | Severity | Area | File:line | Issue | Suggested fix |
|---|---|---|---|---|---|
| **N1** | **Medium** | Visual / caller lane | `app.js:2085-2107` (`d = M 1 y1 H 16 V y2 H 9` at 2096), `styles.css:77` (`--caller-lane: 26px`), `scenario.js:620-628` | **S8 caller arrows overlap on the single x=16 track.** S8 draws `we>entry` (105.2→188.3), `wa>A` (271.4→376.6), `wb>B` (481.8→587.1), `A>sync` (376.6→692.3), in that order. `A>sync` is drawn last and spans B's row: its 5 px white halo + green 2 px path overpaint `wb>B`'s vertical shaft (481.8–587.1). `wb>B` keeps its origin at 481.8 and amber arrowhead at 587.1 but loses the connecting shaft; the green `A→sync` line passes through the B row. At A (y=376.6) `wa>A`'s arrowhead and `A>sync`'s origin also coincide (same task/green, merges). Verified from DOM paths/order; not screenshot-verified. | Give nested/long links a second track: e.g., wrapper links at x=16 and task→sync at x=22 (widen `--caller-lane` to ~34 px), or route long links around with curves; keep the A junction explicit (shared dot/offset). |
| **N2** | **Medium** | Teaching text / caller semantics | `app.js:1124` (`#caller-note`), `app.js:1290-1291` (`#stack-notes`), `app.js:2101` (arrow `<title>`) | **Stale "wrapper-only" caller wording contradicts `A → sync_helper`.** `#caller-note`: "栈上 caller 箭头只从 wrapper 连到本任务帧"; `#stack-notes`: "caller 箭头…（wrapper → 任务帧）；wrapper 是根"; and the `A→sync_helper` SVG title appends "（同任务；wrapper 是根）". The caller chips, legend caller card (`A → sync_helper`; wrappers are roots; no cross-task arrows) and arrow origin are correct, so only these texts mislead at the key S8 step. | Reword: "wrapper 是各任务的根；普通 C 调用 `A→sync_helper` 是任务帧发起的同任务 caller（非 wrapper）"; make the arrow title conditional (`from.kind === 'wrapper'` → "wrapper 是根"; fast caller → "普通 C 调用"). |
| **N3** | Low | Free-region annotation | `app.js:2237` (`free-region__meta` uses `view.exitedTasks` only), `app.js:718-719`, `scenario.js:663-708` | At S9 the 40 B region `0x2407FDF8..0x2407FE20` is the just-released `sync_helper` frame, but the free region says "空闲栈区 / 未使用" (no "已回收"/sync_helper), because `exitedTasks` only counts exited tasks. S11's 192 B region likewise includes the helper slot while its reclaimed chip lists only `B 帧 + wrapper_B`. | Track released non-task frames (e.g., derive frames removed at S8→S9, or a scenario `released`/`syncFreed` flag) and label S9 "已回收：sync_helper 帧" (or "helper 帧已释放"); optionally note the slot at S11. |
| **N4** | Low | Alert wording | `app.js:379-383` (text at 381) | S1/S13 equal alert still mentions sync: "…该帧位于 stack_base 下方的调度/调用帧中，**不是同步 helper 调用**；本步 SP 与 FP 没有分离。" Badge is plain `SP = FP`; the literal "同步调用" is absent and the claim is correct, but if the requirement is "no sync wording in system steps" the negated clause (and awkward "调度/调用帧") should be removed: "该帧为 system LoopHook 帧，SP 位于 stack_base 下方 24 B". | Drop the sync clause for non-sync equal steps (or state only the below-base fact). |

Existing items: **F3** — snapshot-2's free-region fix is present (`.free-region__meta { color: var(--text-faint) }`, 4.55:1); only borderline items remain (idle chip 4.34, current-row muted text ≈4.37). **F8** (prose-inferred creators/notify/wait) still open/deferred. **F1/F2/F4/F5/F6/F7/F9** remain fixed.

### Commands / evidence (snapshot 3; log `.tools/tmp/domtest/sync_run.log`)

| Check | Result |
|---|---|
| `node --check` app/scenario; scenario validator; visualizer validator | all exit 0 / PASS (14 steps, 10 frames / 14 steps, 14 rows) |
| `ui_sync_fidelity_test.js` (new; 14-step walk + S8/S9/S10–S13 + F1 + caller/legend/table/timeline + docs) | **3,206 checks, 0 failed, 7 findings** (grouped as N1–N4) |
| `ui_sync_interaction_test.js` (new; jumps, autoplay stop S13, rapid sync leave/revive, F5) | **64 / 0** |
| `ui_sync_transitions_test.js` (new; all 13 transitions, EXIT badges, settle) | **86 / 0** |
| `ui_sync_reduced_test.js` (new; reduced motion S8/S9, scroll auto) | **12 / 0** |
| `ui_sync_xss_test.js` (new; hostile sync fields/steps) | **11 / 0** |
| `static_checks.py`; `sync_print_check.py` (new; print rules, F4/F7/F9, docs) | HTML/CSS/JS clean; **13 / 0** |
| `sync_probe.js` (arrow paths/overlap, S8/S9/S13 DOM dump) | wb>B vs A>sync overlap confirmed (N1); S8/S9/S1/S13 texts above |

**Total DOM assertions: 3,379, all passing**, plus 13 static print/docs checks, validators and static parser.
New tests are under `.tools/tmp/domtest/`; old 12-step tests remain there as historical snapshot-1/2 artifacts.

### Limitations

No real browser/screenshot or print rendering (Edge headless blocked): F1/N1 geometry, the 40 B frame fit and
print rules are derived from CSS/DOM, not rasterized; SVG overlap is proven by path/order geometry, not a
rendered image. linkedom does not apply CSS or native button activation. Device fonts could shift label/frame
heights by ~1 px (S8 labels have 48 px margin; 40 B frames have ~3 px effective padding). The sync data is
measured on H750 per `RESULT.md`/`SCENARIO_REVIEW.md`; firmware semantics were reviewed separately.

**Snapshot 3 conclusion: PASS — extension data, renumbering, F1 geometry and interactions verified; no
functional regressions.** Recommended before final: **N1** (caller-lane overlap at S8) and **N2** (wrapper-only
caller notes/arrow title); N3/N4 are Low polish. F3/F8 notes are pre-existing.


### N1–N4 fixes (post-review, snapshot 4)

**Re-checked 2026-12-15 23:37–23:42 +08:00.** Deliverables unchanged by reviewer; log:
`.tools/tmp/domtest/n_verify_run.log`.

| File | SHA-256 | Bytes | Last write |
|---|---|---|---|
| `index.html` | `1640E1F6E342B42C8F08A1AF684FC5EF8D0AC2A654E12ED7DE597EBD5E6901E1` | 14,459 | 23:30:27 |
| `styles.css` | `58CE22496894BE7C8EB3C27A70FFD021DA9E97E314F0005303D062A1B9680359` | 84,959 | 23:37:21 |
| `app.js` | `E03024E9EFA72A753D3E3CDCBA33BFAEAFF9A637ECCADAF1E66CB82873E3A887` | 128,901 | 23:38:04 |
| `scenario.js` | `E5C5E9B46C0231BE991FC7B81712D56A48D7BF325205FDF2A7A674F5540173C4` | 27,549 | 23:30:13 |

`app.js` here is the Lead's final `e03024e9…` (the earlier `72057035…` was superseded by a comment-only change at
`app.js:2404`: Notify comment now "e.g. S10 → S11 → S12"). `README.md` / `SPEC.md` / `SCENARIO_REVIEW.md` unchanged
since snapshot 3 (23:23 / 23:30 / 23:34).

**Verdict: N1, N2, N3 and N4 are fixed; F1 still fits with the wider lane; no functional or data regressions.**
One new **Low** visual regression from N3 (short free-region chip clipped ~3 px at S9/S10) and two minor notes
remain. Focused re-run: **312 DOM assertions, 0 failed** (N1–N4 verify 139 + interaction 64 + transitions 86 +
reduced 12 + XSS 11) + 13 print/docs checks; both validators PASS; CSS 586 rules / 0 parse errors; 0 console
errors.

| Item | Result | Evidence |
|---|---|---|
| **N1** caller-lane overlap | **Fixed** | Lane 36 px (32 px ≤760, `styles.css:77,4094`). S8 DOM: wrapper links `M 1 y1 H 11 V y2 H 9`, origin `cx=2` (`we>entry`, `wa>A`, `wb>B`); sync `M 24 376.6 V 692.3 H 9`, origin `cx=24`; `data-track` wrapper/sync. No same-track vertical overlaps; at A row arrowhead base `x=10` vs sync origin `x=24`; at B row arrowhead base `x=10` vs sync track `x=24` — no intersection. F1 unchanged. Minor note below on `viewBox`. |
| **N2** caller wording/title | **Fixed** | `#caller-note`: "…caller 箭头默认从 wrapper 连到本任务帧；S8 的 A→sync_helper 是普通 C 同步调用（同任务），是唯一例外。" `#stack-notes`: "默认 wrapper → 任务帧；S8 的 A→sync_helper 为普通 C 同步调用". A→sync `<title>` = "caller 箭头：A → sync_helper（同任务；普通 C 同步调用）" (no wrapper-root claim); wrapper arrows still "wrapper 是根"; SVG aria marks A→sync as ordinary C call; chips/legend unchanged. |
| **N3** free labels | **Fixed** (one Low visual side-effect: N5) | S6/S7: "未使用" (no helper); S8 hidden; S9/S10: meta "未使用 / 已回收" + chip "已回收：sync_helper 帧（已返回）"; S11: "B（含 wrapper 栈 TCB）；sync_helper 帧（已返回）" + 152 B below; S12: "A、B（含 wrapper 栈 TCB）；sync_helper 帧（已返回）"; S13: "entry、A、B（含 wrapper 栈 TCB）；sync_helper 帧（已返回）" + 24 B below. |
| **N4** S1/S13 wording | **Fixed** | S1/S13: badge plain `SP = FP`; text "SP 与 FP 重合于 0x2407FFB0（system 底）；stack_base 为 0x2407FFC8…SP 低于它 24 B（0x18）；该帧位于 stack_base 下方（调度帧）；本步 SP 与 FP 没有分离。" — no `同步`/`sync` substring; S8 still `SP = FP · 同步调用` with "普通 C 同步调用". |
| **F1** with lane 36 | **Pass** | All 14 steps: offsets unchanged — S8 **−70/−22** (bottoms 714.0/762.0), S10 **±18.46** (747.1/699.1), S7/S9/S11 0/0 (728.6/507.1), S13 **−24/+24** (150.8/198.8), S6/S12 18.46, S0 −13.23/34.77; stage 810, labels ≤806; 48 px gaps. Layout: 1321 content 567 → stack col 263 → frame content ≈237 ≥ wrapper name+badges ≈202; 1366 stack col 308; ≤760 lane 32. F9 1321 stage 567 ≥ 540. |

**New finding (Low, visual — N5):** S9/S10's 40 B free region is 55.38 px tall, but now contains 3 lines —
title 19.2 + gap 3 + meta 14 + gap 3 + chip 20 = **59.2 px** — in a **53.38 px** clip box (padding box;
content box 41.38 px; `.free-region` has `overflow:hidden`, `styles.css:1516-1531`). The centered inner is
clipped **≈2.9 px top and bottom**: the helper chip's bottom border/padding are cut (its rounded bottom edge
disappears); title leading is trimmed; glyphs are intact. Caused by the new helper chip at `app.js:2250-2267`.
Fix (pick one): for short/helper-only regions omit the meta line (title + chip ≈ 42.2 px, fits the padding
box); or add a compact class for `freeHeight < 70` with reduced gap/padding/chip height; or hide the title.

**Minor notes (no action required):** (a) `viewBox` is still `0 0 26 720` (`app.js:2128`) while the lane is
36 px (32 px ≤760): x coords stretch ×1.38, so tracks render at ≈15.2/33.2 px and origin circles are ellipses;
the sync origin reaches ≈37.4 px, 1.4 px into the right-gutter padding (SVG overflow visible, no clipping).
Setting `viewBox` to `0 0 36` (and 32 at ≤760) would make tracks 1:1. (b) S11 now reads "B（含 wrapper 栈 TCB）"
instead of the earlier specific "B 帧 + wrapper_B" because the single-exit shortcut is skipped when
`helperRetired` (`app.js:2258`); accurate, just less specific — optional "B 帧 + wrapper_B；sync_helper 帧（已返回）".

**Regression checks:** `ui_n_verify_test.js` **139/0** (N1–N4 + F1 + lane math; 3 findings above);
`ui_sync_interaction_test.js` 64/0; `ui_sync_transitions_test.js` 86/0 (all 13 transitions, sync EXIT/revive);
`ui_sync_reduced_test.js` 12/0; `ui_sync_xss_test.js` 11/0; `sync_print_check.py` 13/0; `node --check` OK; both
validators PASS; HTML 0 tag errors, 77 IDs, 0 broken refs; CSS 586 rules / 2,439 declarations / 0 parse errors;
JS 87/87 IDs resolved, no external/fetch/eval; no console errors/warnings.

**Snapshot 4 conclusion: N1–N4 verified fixed; only the Low cosmetic N5 clipping (S9/S10 free-region chip) and
two optional notes remain — otherwise ready to finalize.**


### Lead final fixes (N5 + viewBox) — after N1–N4 verification

- N5: free-region render is now compact when `freeHeight < 64 px` (40 B helper slot at S6/S7/S9/S10):
  meta line omitted, compact CSS padding/gap/font; S9/S10 show title + `已回收：sync_helper 帧（已返回）`
  (≈42 px of content in a ~55 px region; no clipping). S6/S7 show title only.
- Caller-lane SVG `viewBox` changed `0 0 26 ...` → `0 0 36 ...` so tracks 11/24 render 1:1 at lane 36 px
  (≤760 lane 32 px; no overlap; origins are circles again).
- Final hashes: app.js `03da7201e8082189`, styles.css `c1307af551e8a012`, index.html `1640e1f6e342b42c`, scenario.js `e5c5e9b46c0231be`.
  `node tools/validate-pure-stack-scenario.mjs` / `validate-pure-stack-visualizer.mjs` PASS;
  linkedom N5/viewBox checks pass; no data/firmware changes after the sync re-check.
