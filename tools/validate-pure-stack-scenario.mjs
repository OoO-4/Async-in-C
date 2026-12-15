#!/usr/bin/env node
/* Validate docs/visualizer/scenario.js (pure-stack multi-task scenario).
 * Usage: node tools/validate-pure-stack-scenario.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const file = root + 'docs/visualizer/scenario.js';
const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(file, 'utf8'), sandbox);
const sc = sandbox.window.PURE_STACK_SCENARIO;
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };

const frames = new Map(sc.frames.map(f => [f.id, f]));
const allowedStates = new Set(['RUN', 'READY', 'WAIT', 'EXIT', 'IDLE', 'BLOCKED', '—']);
const allowedWaits = new Set(['ARMED', 'WAIT', 'PASS', 'GO', 'EXIT', '—']);
const taskIds = ['main', 'system', 'entry', 'A', 'B'];

ok(sc.meta.mode === 'pure-stack', 'meta.mode');
ok(sc.meta.heapBytes === 0, 'meta.heapBytes must be 0');
ok(sc.steps.length === 12, 'must have 12 steps');
ok(sc.meta.stackTop === 0x24080000 && sc.meta.stackLow === 0x2407FE20, 'stack bounds');

let prev = null;
let maxUsed = 0;
for (const [i, s] of sc.steps.entries()) {
  const tag = `${s.id} (${i})`;
  ok(s.id === `S${i}`, `${tag}: id/order`);
  ok(taskIds.includes(s.running), `${tag}: running`);
  ok(frames.has(s.activeFrame), `${tag}: activeFrame exists`);
  ok(s.frames.includes(s.activeFrame), `${tag}: activeFrame listed`);
  const active = frames.get(s.activeFrame);
  ok(active && active.fp === s.fp, `${tag}: FP=${s.fp?.toString(16)} must equal active frame FP=${active?.fp?.toString(16)}`);

  // frames present: no overlap, sorted high->low contiguous (except S0 main-only)
  let used = 0;
  const ys = s.frames.map(id => frames.get(id)).sort((a, b) => b.high - a.high);
  for (const f of ys) {
    if (f) used += f.size;
    ok(f && f.high - f.low === f.size, `${tag}: frame ${f?.id} size/range`);
    ok(f && s.sp >= sc.meta.stackLow && s.sp <= sc.meta.stackTop, `${tag}: SP range`);
  }
  ok(ys.every(Boolean), `${tag}: unknown frame id`);
  for (let k = 1; k < ys.length; k++) {
    ok(ys[k - 1].low === ys[k].high, `${tag}: frames ${ys[k - 1].id}/${ys[k].id} not contiguous (${ys[k - 1].low.toString(16)} vs ${ys[k].high.toString(16)})`);
  }
  const bottom = ys.length ? Math.min(...ys.map(f => f.low)) : sc.meta.stackLow;
  // SP may run below the lowest present frame (e.g. S7/S9: A runs at stack_base while B's frame is above); only enclosure matters.
  ok(s.sp >= sc.meta.stackLow, `${tag}: SP below stackLow`);
  // contiguous from top to lowest frame (S0: main only does not start at base; allowed)
  if (s.id !== 'S0') ok(ys.length && ys[0].high === sc.meta.stackTop, `${tag}: frames must reach stack top`);

  // states
  ok(taskIds.every(t => allowedStates.has(s.states[t])), `${tag}: invalid task state`);
  const ready = taskIds.filter(t => s.states[t] === 'READY');
  ok(JSON.stringify(ready.sort()) === JSON.stringify([...s.ready].sort()), `${tag}: ready queue ${s.ready} != READY tasks ${ready}`);
  ok(taskIds.every(t => s.waits[t] === undefined || allowedWaits.has(s.waits[t])), `${tag}: invalid wait state`);
  ok(['RUN', 'READY', 'WAIT', 'EXIT', 'IDLE', 'BLOCKED'].includes(s.states[s.running]), `${tag}: running task state`);
  ok(s.states[s.running] === 'RUN', `${tag}: running task must be RUN`);
  ok(['RUN'].includes(s.states.main) || s.states.main === 'BLOCKED', `${tag}: main state`);

  // active frame task equals running (system/main map to own task)
  ok(active.task === s.running, `${tag}: activeFrame.task ${active.task} != running ${s.running}`);
  // active frame must exist and be RUN task; WAIT tasks may keep frames
  ok(s.states[active.task] === 'RUN', `${tag}: active task not RUN`);

  // flags monotonic
  if (prev) {
    ok(s.flags.b_done >= prev.flags.b_done, `${tag}: b_done monotonic`);
    ok(s.flags.a_done >= prev.flags.a_done, `${tag}: a_done monotonic`);
  }
  // SB: when present, must be a frame boundary boundary or base
  if (s.sb !== null) {
    ok([sc.meta.stackBase, ...ys.flatMap(f => [f.low, f.high])].includes(s.sb), `${tag}: sb ${s.sb.toString(16)} not a frame boundary/base`);
  }
  // TCB / static metadata sanity
  for (const t of ['entry', 'A', 'B']) {
    if (s.staticState[t] === undefined) errors.push(`${tag}: missing staticState.${t}`);
  }
  // caller arrows must target a present frame and stay in the same task
  for (const f of ys) {
    if (f.caller) {
      ok(s.frames.includes(f.caller), `${tag}: caller frame ${f.caller} of ${f.id} not present`);
      ok(frames.get(f.caller)?.task === f.task, `${tag}: caller of ${f.id} crosses tasks`);
    }
  }
  // key task-specific bootstrap / frame expectations
  if (s.states.A === 'READY') ok(/g_boot_a/.test(s.staticState.A), `${tag}: A READY should use g_boot_a`);
  if (s.states.B === 'READY') ok(/g_boot_b/.test(s.staticState.B), `${tag}: B READY should use g_boot_b`);
  if (s.states.entry === 'READY') ok(/entry_bootstrap/.test(s.staticState.entry), `${tag}: entry READY should use entry_bootstrap`);
  maxUsed = Math.max(maxUsed, sc.meta.stackTop - s.sp);
  prev = s;
}

// Specific key points
const S7 = sc.steps[7], S9 = sc.steps[9];
ok(S7.running === 'A' && S7.states.B === 'WAIT' && S7.states.entry === 'WAIT', 'S7: A running, B/entry WAIT');
ok(S7.sp === 0x2407FE20 && S7.fp === 0x2407FEC0 && S7.sb === 0x2407FE20, 'S7: SP=stack_base=B=0x2407FE20, FP=A=0x2407FEC0');
ok(S7.frames.includes('B') && S7.frames.includes('wb'), 'S7: B frame/wrapper must remain');
ok(S9.running === 'A' && S9.states.B === 'EXIT' && S9.frames.includes('A'), 'S9: B exited, A present');
ok(!S9.frames.includes('B') && !S9.frames.includes('wb'), 'S9: B frames removed');
ok(S9.sp === 0x2407FE20 && S9.fp === 0x2407FEC0 && S9.sb === 0x2407FEB8, 'S9: SP=0x2407FE20, FP=0x2407FEC0, sb=0x2407FEB8');
ok(S7.sp !== S7.fp, 'S7: SP must differ from FP');
ok(S9.sp !== S9.fp, 'S9: SP must differ from FP');
for (const st of ['S0', 'S1', 'S11']) {
  const s = sc.steps.find(x => x.id === st);
  ok(s.sp === s.fp, `${st}: system/main SP=FP expected`);
}
ok(sc.steps[11].staticState.entry === 'stale' && sc.steps[11].frames.length === 2, 'S11: wrapper/entry frames reclaimed');
ok(maxUsed === sc.meta.stackUsedMax, `max used ${maxUsed.toString(16)} != meta ${sc.meta.stackUsedMax.toString(16)}`);

if (errors.length) {
  console.error(`FAIL (${errors.length})`);
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`PASS: ${sc.steps.length} steps, ${sc.frames.length} frames, heap=${sc.meta.heapBytes}`);
console.log(`  S7 SP=0x${S7.sp.toString(16).toUpperCase()} FP=0x${S7.fp.toString(16).toUpperCase()} sb=0x${S7.sb.toString(16).toUpperCase()}`);
console.log(`  S9 SP=0x${S9.sp.toString(16).toUpperCase()} FP=0x${S9.fp.toString(16).toUpperCase()} sb=0x${S9.sb.toString(16).toUpperCase()}`);
