#!/usr/bin/env node
/* Validate the heap+stack visualizer view logic (no DOM required).
 * Usage: node tools/validate-heap-stack-visualizer.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sandbox = { window: {}, console };
vm.runInNewContext(fs.readFileSync(root + 'docs/visualizer/scenario-heap.js', 'utf8'), sandbox);
vm.runInNewContext(fs.readFileSync(root + 'docs/visualizer/heap-stack-app.js', 'utf8'), sandbox);
const app = sandbox.window.HeapStackApp;
const sc = sandbox.window.HEAP_STACK_SCENARIO;
if (!app || !app.helpers) {
  console.error('FAIL: HeapStackApp helpers not exported');
  process.exit(1);
}
const h = app.helpers;
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };
const ctx = h.buildIndex(sc);
const validation = h.validateScenario(ctx);
ok(validation.issues.length === 0, 'validateScenario issues: ' + JSON.stringify(validation.issues));
ok(validation.migration.map(m => m.stepId + ':' + m.task).join(',') === 'S6:B', 'migration: ' + JSON.stringify(validation.migration));

const expectedCallerIds = {
  S0: [], S1: [], S2: ['startup_entry'], S3: ['startup_entry'],
  S4: ['startup_entry', 'startup_a'], S5: ['startup_entry', 'startup_a'],
  S6: ['startup_entry', 'startup_a', 'wb_B'], S7: ['startup_entry', 'startup_a', 'wb_B'],
  S8: ['startup_entry', 'startup_a', 'wb_B', 'A_sync'], S9: ['startup_entry', 'startup_a', 'wb_B'],
  S10: ['startup_entry', 'startup_a', 'wb_B'], S11: ['startup_entry', 'startup_a'],
  S12: ['startup_entry'], S13: []
};

for (const step of ctx.steps) {
  const v = h.getStepView(sc, step.id);
  const tag = step.id;
  ok(!!v, tag + ': view');
  ok(!!v.activeFrame && v.activeFrame.id === step.activeFrame, tag + ': activeFrame');
  ok(v.activeRegion === v.activeFrame.region, tag + ': activeRegion');
  ok(v.hints.sp === step.sp && v.hints.fp === step.fp && v.hints.sb === step.sb, tag + ': SP/FP/sb');
  ok(v.hints.spRegion === 'stack', tag + ': SP must be stack');
  ok(v.hints.fpRegion === v.activeFrame.region, tag + ': FP region must match active frame region');
  ok(v.stackFrames.every(f => f.region === 'stack'), tag + ': stackFrames only stack');
  ok(v.heapFrames.every(f => f.region === 'heap'), tag + ': heapFrames only heap');
  ok(v.heap.current === step.heap.current && v.heap.peak === step.heap.peak, tag + ': heap current/peak');
  ok(!!v.alert && !!v.alert.badge && !!v.alert.text, tag + ': alert');
  ok(Array.isArray(v.caller.links), tag + ': caller links');
  const activeCallerIds = v.caller.links.map(l => l.id).sort();
  ok(JSON.stringify(activeCallerIds) === JSON.stringify([...expectedCallerIds[tag]].sort()), tag + ': caller links ' + activeCallerIds + ' != ' + expectedCallerIds[tag]);
  ok(v.caller.links.every(l => l.def && (l.def.fromRegion === 'heap' || l.def.fromRegion === 'stack') && (l.def.toRegion === 'heap' || l.def.toRegion === 'stack')), tag + ': caller regions');
  for (const k of Object.keys(v.waitStates)) ok(!!v.waitStates[k], tag + ': wait state ' + k);
  for (const k of Object.keys(v.tcbByTask)) ok(!!v.tcbByTask[k], tag + ': TCB ' + k);
  ok(!!v.statics && !!v.statics.rows && v.statics.rows.length === ctx.statics.length, tag + ': statics');
}

const S7 = h.getStepView(sc, 'S7');
ok(S7.activeRegion === 'heap' && S7.activeFrame.id === 'A', 'S7: A heap active');
ok(S7.hints.sp === 0x2407FF30 && S7.hints.fp === 0x24001880 && S7.hints.sb === 0x2407FF30, 'S7 SP/FP/sb');
ok(S7.hints.spRegion === 'stack' && S7.hints.fpRegion === 'heap', 'S7 cross-region SP/FP');
ok(/跨区/.test(S7.alert.badge), 'S7 cross-region alert');
ok(S7.stackFrames.some(f => f.id === 'B') && S7.stackFrames.some(f => f.id === 'wb'), 'S7 B stack frames retained');
ok(S7.heap.current === 304, 'S7 heap 304');

const S8 = h.getStepView(sc, 'S8');
ok(S8.activeRegion === 'stack' && S8.activeFrame.id === 'sync', 'S8 helper stack active');
ok(S8.hints.sp === 0x2407FF08 && S8.hints.fp === 0x2407FF08 && S8.hints.sb === 0x2407FF30, 'S8 SP=FP=0x2407FF08 sb=0x2407FF30');
ok(/同步调用/.test(S8.alert.badge), 'S8 sync alert');
ok(/0x24001880/.test(S8.alert.text) && /0x2400067D/.test(S8.alert.text) && /0x2400067C/.test(S8.alert.text), 'S8 alert A FP + helper saved r7/lr/return');
ok(S8.caller.links.some(l => l.id === 'A_sync' && l.def.fromRegion === 'heap' && l.def.toRegion === 'stack'), 'S8 A(heap)→sync(stack) caller');
ok(S8.stackFrames.some(f => f.id === 'sync') && S8.stackFrames.some(f => f.id === 'B') && S8.stackFrames.some(f => f.id === 'wb'), 'S8 sync + B frames');
ok(S8.heapFrames.some(f => f.id === 'entry') && S8.heapFrames.some(f => f.id === 'A'), 'S8 entry/A heap frames');
ok(S8.heap.current === 304, 'S8 heap 304');

const S9 = h.getStepView(sc, 'S9');
ok(S9.activeRegion === 'heap' && S9.activeFrame.id === 'A', 'S9 A heap active');
ok(S9.hints.sp === 0x2407FF30 && S9.hints.fp === 0x24001880 && S9.hints.sb === 0x2407FF30, 'S9 SP/FP/sb');
ok(!S9.stackFrames.some(f => f.id === 'sync'), 'S9 helper gone');
ok(S9.stackFrames.some(f => f.id === 'B') && S9.stackFrames.some(f => f.id === 'wb'), 'S9 B retained');
ok(S9.helperRetired === true, 'S9 helper retired');

const S11 = h.getStepView(sc, 'S11');
ok(S11.activeRegion === 'heap' && S11.activeFrame.id === 'A', 'S11 A heap active');
ok(S11.hints.sp === 0x2407FFC8 && S11.hints.fp === 0x24001880 && S11.hints.sb === 0x2407FFC8, 'S11 SP=stack_base, FP=A heap');
ok(!S11.stackFrames.some(f => f.id === 'B' || f.id === 'wb'), 'S11 B/wrapper gone');
ok(S11.heap.current === 304 && S11.heapFrames.length === 2, 'S11 heap 304, entry/A heap frames');
ok(/0x2407FE20/.test(S11.alert.text) && /0x2407FEB8/.test(S11.alert.text), 'S11 pure-stack contrast in alert');

const S12 = h.getStepView(sc, 'S12');
ok(S12.activeRegion === 'heap' && S12.activeFrame.id === 'entry', 'S12 entry heap active');
ok(S12.hints.sp === 0x2407FFC8 && S12.hints.fp === 0x240017F8 && S12.hints.sb === 0x2407FFC8, 'S12 SP/FP/sb');
ok(S12.heap.current === 136 && S12.heap.peak === 304, 'S12 heap 136/304');
ok(S12.heap.freed.includes('a_tcb') && S12.heap.freed.includes('a_frame') && S12.heapFrames.length === 1, 'S12 A freed, entry frame only');

const S13 = h.getStepView(sc, 'S13');
ok(S13.activeRegion === 'stack' && S13.activeFrame.id === 'system', 'S13 system stack active');
ok(S13.hints.sp === 0x2407FFB0 && S13.hints.fp === 0x2407FFB0 && S13.hints.sb === 0x2407FFC8, 'S13 SP=FP=0x2407FFB0');
ok(S13.heap.current === 0 && S13.heap.peak === 304 && S13.heapFrames.length === 0, 'S13 heap 0/304, no heap frames');
ok(S13.stackFrames.map(f => f.id).sort().join(',') === 'mainbase,system', 'S13 only mainbase+system');

const rows = h.buildTableRows(ctx);
ok(rows.length === 14, 'table rows 14');
ok(rows[7].heap.current === 304 && rows[8].heap.current === 304, 'table S7/S8 heap');
ok(rows[11].heap.current === 304 && rows[12].heap.current === 136 && rows[13].heap.current === 0, 'table S11-S13 heap');
ok(!!app.getState, 'state accessor exists');

if (errors.length) {
  console.error(`FAIL (${errors.length})`);
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`PASS: heap+stack views for ${ctx.steps.length} steps; ${rows.length} table rows`);
console.log(`  S7 active=${S7.activeRegion}; SP=${S7.hints.sp.toString(16)} stack, FP=${S7.hints.fp.toString(16)} heap`);
console.log(`  S8 active=${S8.activeRegion}; SP=FP=${S8.hints.sp.toString(16)}; alert has saved r7/lr`);
console.log(`  S11 SP=${S11.hints.sp.toString(16)} FP=${S11.hints.fp.toString(16)}; S12 heap=${S12.heap.current}; S13 heap=${S13.heap.current}`);
