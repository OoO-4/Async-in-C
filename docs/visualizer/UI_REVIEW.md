# UI/UX & Correctness Review — Pure-Stack Multi-Task Visualizer

**Initial reviewed snapshot (snapshot 1, report below):** 2026-12-15 22:43–23:05 +08:00 (final test run 23:03–23:05
on the frozen files; Lead confirmed the freeze at app.js 122,132 B / index.html 14,177 B / styles.css 79,964 B /
scenario.js 17,704 B).

**Post-fix re-check (snapshot 2):** 2026-12-15 23:06–23:15 +08:00 — Lead applied fixes after the report; results
are appended in **Lead response / re-check** at the end. The body below documents snapshot 1; addendum line numbers
refer to snapshot 2.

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
