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
    if (link.to.kind === 'sync') {
      ok(link.from.kind === 'fast' && link.to.caller === link.from.id, step.id + ': sync caller must be task frame');
    } else {
      ok(link.from.kind === 'wrapper' && link.to.caller === link.from.id, step.id + ': caller not wrapper→frame');
    }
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
const S8 = h.getStepView(sc, 'S8');
const S9 = h.getStepView(sc, 'S9');
const S10 = h.getStepView(sc, 'S10');
const S11 = h.getStepView(sc, 'S11');
const S12 = h.getStepView(sc, 'S12');
const S13 = h.getStepView(sc, 'S13');

ok(S7.alert.tone === 'split', 'S7 alert tone split');
ok(/0x2407FE20/.test(S7.alert.text) && /0x2407FEC0/.test(S7.alert.text), 'S7 alert addresses');
ok(S7.present.some(f => f.id === 'B') && S7.present.some(f => f.id === 'wb'), 'S7 B frames present');
ok(S7.tcbByTask.B.kind === 'stack', 'S7 B TCB on wrapper stack');
ok(!S7.present.some(f => f.id === 'sync'), 'S7 helper not yet entered');

ok(S8.alert.tone === 'equal', 'S8 alert tone equal');
ok(/同步调用/.test(S8.alert.badge) && /0x2407FDF8/.test(S8.alert.text) && /0x2407FE20/.test(S8.alert.text), 'S8 sync alert addresses');
ok(S8.hints.belowBase === 40, 'S8 belowBase 40');
ok(S8.present.some(f => f.id === 'sync') && S8.present.some(f => f.id === 'B') && S8.present.some(f => f.id === 'wb') && S8.present.some(f => f.id === 'A'), 'S8 A/B/sync frames present');
ok(S8.activeFrame && S8.activeFrame.id === 'sync', 'S8 active sync frame');
ok(S8.caller.links.some(l => l.from.id === 'A' && l.to.id === 'sync'), 'S8 caller A→sync');
ok(S8.tcbByTask.A.kind === 'stack' && S8.tcbByTask.B.kind === 'stack', 'S8 A/B TCB on wrapper stack');

ok(S9.alert.tone === 'split', 'S9 alert tone split');
ok(/0x2407FE20/.test(S9.alert.text) && /0x2407FEC0/.test(S9.alert.text), 'S9 alert addresses');
ok(S9.present.every(f => f.id !== 'sync'), 'S9 helper frame removed');
ok(S9.present.some(f => f.id === 'A') && S9.present.some(f => f.id === 'B'), 'S9 A/B frames present');
ok(S9.tcbByTask.A.kind === 'stack' && S9.tcbByTask.B.kind === 'stack', 'S9 A/B TCB stack');

ok(S10.activeFrame && S10.activeFrame.id === 'B' && S10.alert.tone === 'minor', 'S10 B active minor alert');
ok(S10.hints.sp === 0x2407FE20 && S10.hints.fp === 0x2407FE28, 'S10 B SP/FP');
ok(S10.present.length === 7 && S10.present.some(f => f.id === 'B'), 'S10 frames include B, no helper');

ok(S11.present.every(f => f.id !== 'B' && f.id !== 'wb'), 'S11 B frames removed');
ok(S11.alert.tone === 'split', 'S11 alert tone split');
ok(/0x2407FE20/.test(S11.alert.text) && /0x2407FEC0/.test(S11.alert.text), 'S11 alert addresses');
ok(/B 已退出/.test(S11.alert.text), 'S11 alert retired B wording');
ok(S11.tcbByTask.B.kind === 'reclaimed', 'S11 B TCB reclaimed');
ok(S11.present.some(f => f.id === 'A') && S11.present.some(f => f.id === 'entry'), 'S11 A/entry frames present');

ok(S12.activeFrame && S12.activeFrame.id === 'entry', 'S12 entry active');
ok(S12.present.map(f => f.id).join(',') === 'mainbase,we,entry', 'S12 frames mainbase+we+entry');
ok(S12.tcbByTask.entry.kind === 'stack', 'S12 entry stack TCB');

ok(S13.present.map(f => f.id).join(',') === 'mainbase,system', 'S13 frames mainbase+system');
ok(S13.tcbByTask.entry.kind === 'reclaimed' && S13.tcbByTask.A.kind === 'reclaimed' && S13.tcbByTask.B.kind === 'reclaimed', 'S13 wrappers reclaimed');
ok(S13.statics.rows.some(r => /system/.test(r.item.name) && r.kind === 'resident'), 'S13 system static TCB remains');
ok(S13.alert.tone === 'equal', 'S13 system SP=FP');
ok(!/同步调用/.test(S13.alert.badge) && !/sync_helper/.test(S13.alert.text), 'S13 system equal alert is not sync call');
const S1 = h.getStepView(sc, 'S1');
ok(S1.alert.tone === 'equal' && !/同步调用/.test(S1.alert.badge), 'S1 system equal alert is not sync call');

const rows = h.buildTableRows(ctx);
ok(rows.length === 14, 'table rows 14');
ok(rows[7].event.includes('SP=stack_base=0x2407FE20') && rows[7].event.includes('sync_helper'), 'table S7 event mentions helper');
ok(rows[8].event.includes('sync_helper') && rows[8].event.includes('0x2407FDF8') && rows[8].event.includes('caller=A'), 'table S8 sync call event');
ok(rows[9].event.includes('sync_helper 返回') && rows[9].event.includes('0x2407FE20'), 'table S9 sync return event');
ok(rows[10].event.includes('SP=0x2407FE20') && rows[10].event.includes('FP=0x2407FE28'), 'table S10 B event');
ok(rows[11].event.includes('B 第 2 轮') && rows[11].event.includes('A 恢复'), 'table S11 B exit event');
ok(rows[12].event.includes('g_a_done=1'), 'table S12 A exit event');
ok(rows[13].event.includes('main/start') && rows[13].event.includes('system 24'), 'table S13 event keeps main/start+system');
for (const step of ctx.steps) {
  ok(!/heap\s*=\s*[1-9]/i.test(JSON.stringify(step)) && step.frames.indexOf('heap') === -1, step.id + ': no heap');
}

// F1 geometry: for every step, offset SP/FP labels must fit inside the stage.
const stagePadTop = 26, stagePadBottom = 64, labelHeight = 38;
const layout = ctx.layout;
const stageBottom = stagePadTop + layout.plotHeight + stagePadBottom;
for (const step of ctx.steps) {
  const ySp = layout.yOf(step.sp);
  const yFp = layout.yOf(step.fp);
  const off = h.computePointerOffsets(ySp, yFp, layout.plotHeight);
  const maxBottom = stagePadTop + Math.max(ySp + off.sp, yFp + off.fp) + labelHeight;
  ok(maxBottom <= stageBottom - 4, step.id + ': SP/FP pointer label clipped (' + maxBottom.toFixed(1) + ' > ' + (stageBottom - 4) + ')');
  ok(ySp >= 0 && ySp <= layout.plotHeight && yFp >= 0 && yFp <= layout.plotHeight, step.id + ': pointer within plot');
}
const close = h.computePointerOffsets(200, 200 + 8 * layout.scale, layout.plotHeight);
ok(close.sp !== 0 && close.fp !== 0 && close.sp !== close.fp, 'pointer offsets for 8 B separation');
const split = h.computePointerOffsets(400, 160, layout.plotHeight);
ok(split.sp === 0 && split.fp === 0, 'pointer offsets for split');
const s8off = h.computePointerOffsets(layout.plotHeight, layout.plotHeight, layout.plotHeight);
ok(s8off.sp !== 0 && s8off.fp !== 0 && s8off.sp !== s8off.fp, 'S8 equal-pointer labels must be offset');
ok(stagePadTop + layout.plotHeight + Math.max(s8off.sp, s8off.fp) + labelHeight <= stageBottom - 4, 'S8 helper labels fit');
ok(!!app.getState, 'state accessor exists');

if (errors.length) {
  console.error(`FAIL (${errors.length})`);
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`PASS: visualizer views for ${ctx.steps.length} steps; ${rows.length} table rows`);
console.log(`  S7 ${S7.alert.badge}: ${S7.alert.text.slice(0, 80)}...`);
console.log(`  S8 ${S8.alert.badge}: ${S8.alert.text.slice(0, 80)}...`);
console.log(`  S9 ${S9.alert.badge}: ${S9.alert.text.slice(0, 80)}...`);
