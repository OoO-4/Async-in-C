#!/usr/bin/env node
/* Validate the pure-stack visualizer's data-driven view logic (no DOM required).
 * Usage: node tools/validate-pure-stack-visualizer.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const sandbox = { window: {}, console };
vm.runInNewContext(fs.readFileSync(root + 'docs/visualizer/scenario.js', 'utf8'), sandbox);
vm.runInNewContext(fs.readFileSync(root + 'docs/visualizer/app.js', 'utf8'), sandbox);
const app = sandbox.window.PureStackApp;
const sc = sandbox.window.PURE_STACK_SCENARIO;
if (!app || !app.helpers) {
  console.error('FAIL: PureStackApp helpers not exported');
  process.exit(1);
}
const h = app.helpers;
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };
const ctx = h.buildIndex(sc);
const validation = h.validateScenario(ctx);
ok(validation.issues.length === 0, 'validateScenario issues: ' + JSON.stringify(validation.issues));
ok(validation.migration.map(m => m.stepId + ':' + m.task).join(',') === 'S2:entry,S4:A,S6:B',
   'bootstrap migration events: ' + JSON.stringify(validation.migration));

for (const step of ctx.steps) {
  const v = h.getStepView(sc, step.id);
  ok(!!v, step.id + ': view');
  ok(!!v.activeFrame && v.activeFrame.id === step.activeFrame, step.id + ': activeFrame');
  ok(v.hints.sp === step.sp && v.hints.fp === step.fp, step.id + ': SP/FP');
  ok(v.present.length === step.frames.length, step.id + ': present count');
  ok(v.caller && Array.isArray(v.caller.links), step.id + ': caller links shape');
  ok(v.caller.skipped.length === 0, step.id + ': skipped caller links');
  for (const link of v.caller.links) {
    ok(link.from.task === link.to.task, step.id + ': caller crosses tasks');
    ok(link.from.kind === 'wrapper' && link.to.caller === link.from.id, step.id + ': caller not wrapper→frame');
  }
  for (const key of Object.keys(v.tcbByTask)) {
    ok(!!v.tcbByTask[key], step.id + ': TCB view for ' + key);
  }
  ok(['equal', 'minor', 'split'].includes(v.hints.tone), step.id + ': tone');
  ok(!!v.alert && !!v.alert.badge && !!v.alert.text, step.id + ': alert text');
  ok(v.statics && v.statics.rows && v.statics.rows.length === ctx.statics.length, step.id + ': statics rows');
}

const S4 = h.getStepView(sc, 'S4');
ok(S4.waitStates.wait_a && S4.waitStates.wait_a.tone === 'none', 'S4 wait_a should be none (installed after SNAP4)');
const S6 = h.getStepView(sc, 'S6');
ok(S6.waitStates.wait_b && S6.waitStates.wait_b.tone === 'pass', 'S6 wait_b should be PASS');
const S7 = h.getStepView(sc, 'S7');
const S9 = h.getStepView(sc, 'S9');
ok(S7.alert.tone === 'split', 'S7 alert tone split');
ok(/0x2407FE20/.test(S7.alert.text) && /0x2407FEC0/.test(S7.alert.text), 'S7 alert addresses');
ok(S7.present.some(f => f.id === 'B') && S7.present.some(f => f.id === 'wb'), 'S7 B frames present');
ok(S7.tcbByTask.B.kind === 'stack', 'S7 B TCB on wrapper stack');
ok(S9.present.every(f => f.id !== 'B' && f.id !== 'wb'), 'S9 B frames removed');
ok(S9.alert.tone === 'split', 'S9 alert tone split');
ok(/0x2407FE20/.test(S9.alert.text) && /0x2407FEC0/.test(S9.alert.text), 'S9 alert addresses');
ok(/B 已退出/.test(S9.alert.text), 'S9 alert retired B wording');
ok(S9.tcbByTask.B.kind === 'reclaimed', 'S9 B TCB reclaimed');
ok(S9.present.some(f => f.id === 'A') && S9.present.some(f => f.id === 'entry'), 'S9 A/entry frames present');
const S11 = h.getStepView(sc, 'S11');
ok(S11.present.map(f => f.id).join(',') === 'mainbase,system', 'S11 frames mainbase+system');
ok(S11.tcbByTask.entry.kind === 'reclaimed' && S11.tcbByTask.A.kind === 'reclaimed' && S11.tcbByTask.B.kind === 'reclaimed', 'S11 wrappers reclaimed');
ok(S11.statics.rows.some(r => /system/.test(r.item.name) && r.kind === 'resident'), 'S11 system static TCB remains');

const rows = h.buildTableRows(ctx);
ok(rows.length === 12, 'table rows 12');
ok(rows[7].event.includes('SP=stack_base=0x2407FE20'), 'table S7 event');
ok(rows[8].event.includes('SP=0x2407FE20') && rows[8].event.includes('FP=0x2407FE28'), 'table S8 event fixed');
ok(rows[11].event.includes('main/start') && rows[11].event.includes('system 24'), 'table S11 event keeps main/start+system');
for (const step of ctx.steps) {
  ok(!/heap\s*=\s*[1-9]/i.test(JSON.stringify(step)) && step.frames.indexOf('heap') === -1, step.id + ': no heap');
}

// pointer offsets: close SP/FP (8 B) must separate labels; split (160 B) can stay aligned
const close = h.computePointerOffsets(200, 200 + 8 * 1, 720);
ok(close.sp !== 0 && close.fp !== 0 && close.sp !== close.fp, 'pointer offsets for 8 B separation');
const split = h.computePointerOffsets(400, 160, 720);
ok(split.sp === 0 && split.fp === 0, 'pointer offsets for 160 B split');
// F1 geometry: bottom SP/FP labels (S6/S8: SP=stackLow y=720, FP y=708) must stay inside the stage.
const nearBottom = h.computePointerOffsets(720, 708, 720);
const stagePadTop = 26, stagePadBottom = 64, labelHeight = 38;
const maxLabelBottom = stagePadTop + Math.max(720 + nearBottom.sp, 708 + nearBottom.fp) + labelHeight;
const stageBottom = stagePadTop + 720 + stagePadBottom;
ok(nearBottom.sp !== 0 && nearBottom.fp !== 0, 'bottom SP/FP labels must be offset');
ok(maxLabelBottom <= stageBottom - 4, 'bottom SP/FP labels clipped: ' + maxLabelBottom + ' > ' + (stageBottom - 4));
ok(!!app.getState, 'state accessor exists');

if (errors.length) {
  console.error(`FAIL (${errors.length})`);
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`PASS: visualizer views for ${ctx.steps.length} steps; ${rows.length} table rows`);
console.log(`  S7 ${S7.alert.badge}: ${S7.alert.text.slice(0, 80)}...`);
console.log(`  S9 ${S9.alert.badge}: ${S9.alert.text.slice(0, 80)}...`);
