#!/usr/bin/env node
/* Validate docs/visualizer/scenario-heap.js (heap+stack mixed scenario).
 * Usage: node tools/validate-heap-stack-scenario.mjs
 */
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const load = (file, key) => {
  const sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(root + file, 'utf8'), sandbox);
  return sandbox.window[key];
};
const sc = load('docs/visualizer/scenario-heap.js', 'HEAP_STACK_SCENARIO');
const pure = load('docs/visualizer/scenario.js', 'PURE_STACK_SCENARIO');
const errors = [];
const ok = (cond, msg) => { if (!cond) errors.push(msg); };
const hex = (n) => '0x' + Number(n).toString(16).toUpperCase();

const tasks = ['main', 'system', 'entry', 'A', 'B'];
const frameMap = new Map(sc.frames.map(f => [f.id, f]));
const blockMap = new Map(sc.heapBlocks.map(b => [b.id, b]));
const allowedStates = new Set(['RUN', 'READY', 'WAIT', 'EXIT', 'IDLE', 'BLOCKED', '—']);
const allowedWaits = new Set(['ARMED', 'WAIT', 'PASS', 'GO', 'EXIT', '—']);

ok(sc.meta.mode === 'heap-stack', 'meta.mode');
ok(sc.steps.length === 14, '14 steps');
ok(sc.frames.length === 8 && sc.heapBlocks.length === 4, 'frames/heapBlocks count');
ok(sc.meta.heapPeak === 304 && sc.meta.heapFinal === 0 && sc.meta.heapBytes === 304, 'heap peak/final');
ok(sc.meta.heapArena.base === 0x240017C0 && sc.meta.heapArena.end === 0x240117C0, 'heap arena');
ok(sc.meta.stackTop === 0x24080000 && sc.meta.stackLow === 0x2407FF08 && sc.meta.stackBase === 0x2407FFC8, 'stack bounds');
ok(sc.meta.stackUsedMax === sc.meta.stackTop - sc.meta.stackLow, 'stackUsedMax');
ok(sc.meta.heapArena.usedStart === 0x240017C0 && sc.meta.heapArena.usedEnd === 0x240018F0 && sc.meta.heapArena.usedBytes === 304, 'heap used span');
ok(sc.meta.helperGdb.savedR7 === 0x24001880 && sc.meta.helperGdb.savedLr === 0x2400067D && sc.meta.helperGdb.returnAddr === 0x2400067C, 'helper GDB fields');

// Same structure as the pure-stack scenario: same steps/running/active task/states/waits/flags/ready/notify.
ok(pure.steps.length === sc.steps.length, 'same step count as pure');
for (const [i, step] of sc.steps.entries()) {
  const p = pure.steps[i];
  const tag = `${step.id} (${i})`;
  ok(step.id === `S${i}`, `${tag}: id/order`);
  ok(p.id === step.id, `${tag}: pure id`);
  ok(step.running === p.running, `${tag}: running differs from pure (${step.running} vs ${p.running})`);
  const pureActiveTask = pure.frames.find(f => f.id === p.activeFrame)?.task;
  const activeFrame = frameMap.get(step.activeFrame);
  ok(activeFrame && activeFrame.task === pureActiveTask, `${tag}: active task differs from pure`);
  ok(step.frames.includes(step.activeFrame), `${tag}: activeFrame listed`);
  ok(JSON.stringify(step.states) === JSON.stringify(p.states), `${tag}: states differ from pure`);
  ok(JSON.stringify(step.waits) === JSON.stringify(p.waits), `${tag}: waits differ from pure`);
  ok(JSON.stringify(step.flags) === JSON.stringify(p.flags), `${tag}: flags differ from pure`);
  ok(JSON.stringify(step.ready) === JSON.stringify(p.ready), `${tag}: ready differs from pure`);
  ok((step.notify || null) === (p.notify || null), `${tag}: notify differs from pure`);
  ok(tasks.every(t => allowedStates.has(step.states[t])), `${tag}: invalid state`);
  ok(tasks.every(t => step.waits[t] === undefined || allowedWaits.has(step.waits[t])), `${tag}: invalid wait`);
  const ready = tasks.filter(t => step.states[t] === 'READY');
  ok(JSON.stringify(ready.sort()) === JSON.stringify([...step.ready].sort()), `${tag}: ready mismatch`);
  ok(step.states[step.running] === 'RUN', `${tag}: running not RUN`);

  // present frames
  const present = step.frames.map(id => frameMap.get(id));
  ok(present.every(Boolean), `${tag}: unknown frame id`);
  for (const f of present) {
    ok(f.region === 'stack' || f.region === 'heap', `${tag}: frame ${f.id} region`);
    if (f.region === 'stack') {
      ok(f.low >= sc.meta.stackLow && f.high <= sc.meta.stackTop, `${tag}: stack frame ${f.id} out of range`);
      ok(f.high - f.low === f.size, `${tag}: frame ${f.id} size`);
    } else {
      ok(f.low >= sc.meta.heapArena.base && f.high <= sc.meta.heapArena.end, `${tag}: heap frame ${f.id} out of arena`);
      ok(f.high - f.low === f.size, `${tag}: heap frame ${f.id} size`);
      const b = blockMap.get(f.blockId);
      ok(b && f.low === b.frameLow && f.high === b.frameHigh && b.kind === 'frame', `${tag}: heap frame ${f.id} block mapping`);
      ok(step.heap.live.includes(b.id), `${tag}: heap frame ${f.id} block not live`);
    }
  }
  // stack frames contiguous from top (except S0 main-only)
  const stackFrames = present.filter(f => f.region === 'stack' && f.kind !== 'base').sort((a, b) => b.high - a.high);
  if (step.id !== 'S0') {
    const topFrame = present.filter(f => f.region === 'stack').sort((a, b) => b.high - a.high)[0];
    ok(topFrame && topFrame.high === sc.meta.stackTop, `${tag}: stack frames must reach top`);
  }
  // active frame & FP/SP/sb
  const active = frameMap.get(step.activeFrame);
  ok(active.fp === step.fp, `${tag}: step.fp != active frame fp`);
  ok(step.sp >= sc.meta.stackLow && step.sp <= sc.meta.stackTop, `${tag}: SP out of stack`);
  if (active.region === 'heap') {
    ok(step.fp >= sc.meta.heapArena.base && step.fp <= sc.meta.heapArena.end, `${tag}: heap FP out of arena`);
    ok(active.low <= step.fp && step.fp < active.high, `${tag}: heap FP outside active frame`);
  } else {
    ok(step.fp >= sc.meta.stackLow && step.fp <= sc.meta.stackTop, `${tag}: stack FP out of stack`);
    ok(active.low <= step.fp && step.fp <= active.high, `${tag}: stack FP outside active frame`);
  }
  if (step.sb !== null) {
    ok(step.sb >= sc.meta.stackLow && step.sb <= sc.meta.stackTop, `${tag}: sb range`);
    ok(step.sp === step.sb || step.sp < step.sb || step.sp > step.sb, `${tag}: sb`);
  }
  // heap replay: allocations with seq < step index are live; frees remove; freed = allocated - live
  const idx = i;
  const allocated = [];
  for (const ev of sc.allocEvents) {
    if (ev.seq >= idx) continue;
    if (ev.op === 'alloc') allocated.push(ev.blockId);
    else { const k = allocated.indexOf(ev.blockId); if (k >= 0) allocated.splice(k, 1); }
  }
  ok(JSON.stringify([...allocated].sort()) === JSON.stringify([...step.heap.live].sort()), `${tag}: heap live mismatch: ${allocated} vs ${step.heap.live}`);
  const allAllocated = sc.allocEvents.filter(e => e.op === 'alloc' && e.seq < idx).map(e => e.blockId);
  const freed = allAllocated.filter(id => !step.heap.live.includes(id));
  ok(JSON.stringify([...freed].sort()) === JSON.stringify([...step.heap.freed].sort()), `${tag}: heap freed mismatch`);
  const sum = step.heap.live.reduce((a, id) => a + blockMap.get(id).blockSize, 0);
  ok(sum === step.heap.current, `${tag}: heap current ${sum} != step.heap.current ${step.heap.current}`);
  const peak = Math.max(...sc.steps.slice(0, idx + 1).map(s => s.heap.current));
  ok(peak === step.heap.peak, `${tag}: heap peak ${peak} != ${step.heap.peak}`);
  // active TCB / TCB locations
  if (step.running === 'entry') ok(/0x240017C8/.test(step.tcb), `${tag}: entry TCB`);
  if (step.running === 'A') ok(/0x24001850/.test(step.tcb), `${tag}: A TCB`);
  if (step.running === 'B') ok(/0x2407FFA0/.test(step.tcb), `${tag}: B wrapper TCB`);
  if (step.running === 'system') ok(/0x24011810/.test(step.tcb), `${tag}: system TCB`);
}

// Frame presence per step
const expectFrames = {
  S0: ['main'], S1: ['mainbase', 'system'], S2: ['mainbase', 'entry'], S3: ['mainbase', 'entry'],
  S4: ['mainbase', 'entry', 'A'], S5: ['mainbase', 'entry', 'A'],
  S6: ['mainbase', 'wb', 'B', 'entry', 'A'], S7: ['mainbase', 'wb', 'B', 'entry', 'A'],
  S8: ['mainbase', 'wb', 'B', 'sync', 'entry', 'A'], S9: ['mainbase', 'wb', 'B', 'entry', 'A'],
  S10: ['mainbase', 'wb', 'B', 'entry', 'A'], S11: ['mainbase', 'entry', 'A'],
  S12: ['mainbase', 'entry'], S13: ['mainbase', 'system']
};
for (const [id, frames] of Object.entries(expectFrames)) {
  const step = sc.steps.find(s => s.id === id);
  ok(JSON.stringify([...step.frames].sort()) === JSON.stringify([...frames].sort()), `${id}: frames ${step.frames} != ${frames}`);
}

// Caller semantics
ok(sc.callers.length === 4, 'callers count');
ok(sc.callers.some(c => c.id === 'startup_entry' && c.fromRegion === 'heap' && c.to === 'entry'), 'startup→entry');
ok(sc.callers.some(c => c.id === 'startup_a' && c.fromRegion === 'heap' && c.to === 'A'), 'startup→A');
ok(sc.callers.some(c => c.id === 'wb_B' && c.fromRegion === 'stack' && c.to === 'B'), 'wb→B');
ok(sc.callers.some(c => c.id === 'A_sync' && c.fromRegion === 'heap' && c.to === 'sync' && c.toRegion === 'stack'), 'A(heap)→sync(stack)');
ok(frameMap.get('B').caller === 'wb', 'B caller wb');
ok(frameMap.get('sync').caller === 'A' && frameMap.get('sync').crossRegion, 'sync caller A cross-region');
ok(frameMap.get('A').region === 'heap' && frameMap.get('entry').region === 'heap', 'entry/A heap frames');
ok(sc.tasks.entry.role.includes('heap') && sc.tasks.A.mode === 'async-heap' && sc.tasks.B.mode === 'fast-static', 'task modes');

// Specific key points
const S1 = sc.steps[1], S2 = sc.steps[2], S3 = sc.steps[3], S4 = sc.steps[4], S5 = sc.steps[5];
const S6 = sc.steps[6], S7 = sc.steps[7], S8 = sc.steps[8], S9 = sc.steps[9];
const S10 = sc.steps[10], S11 = sc.steps[11], S12 = sc.steps[12], S13 = sc.steps[13];
ok(S1.heap.current === 40 && S1.frames.join(',') === 'mainbase,system', 'S1: entry TCB only, system stack');
ok(S2.heap.current === 136 && S2.fp === 0x240017F8 && S2.sp === 0x2407FFC8 && S2.sb === 0x2407FFC8, 'S2: entry heap frame, SP stack_base');
ok(S3.heap.current === 176 && S3.states.A === 'READY', 'S3: A TCB heap, READY');
ok(S4.heap.current === 304 && S4.fp === 0x24001880 && S4.states.A === 'RUN', 'S4: A heap frame');
ok(S5.heap.current === 304 && S5.states.B === 'READY' && S5.staticState.B === 'g_boot_b（B READY）', 'S5: B static bootstrap READY');
ok(S6.activeFrame === 'B' && S6.sp === 0x2407FF30 && S6.fp === 0x2407FF38 && S6.sb === 0x2407FF30 && S6.frames.includes('wb'), 'S6: B stack wrapper/frame');
ok(S7.running === 'A' && S7.activeFrame === 'A' && S7.sp === 0x2407FF30 && S7.fp === 0x24001880 && S7.sb === 0x2407FF30 && S7.states.B === 'WAIT', 'S7: SP stack, FP A heap, B retained');
ok(S7.frames.includes('B') && S7.frames.includes('wb') && !S7.frames.includes('sync'), 'S7: B stack frames retained, no helper');
ok(S8.activeFrame === 'sync' && S8.running === 'A' && S8.sp === 0x2407FF08 && S8.fp === 0x2407FF08 && S8.sb === 0x2407FF30, 'S8: helper SP=FP=0x2407FF08, sb=0x2407FF30');
ok(S8.frames.includes('sync') && S8.frames.includes('B') && S8.frames.includes('wb') && S8.frames.includes('entry') && S8.frames.includes('A'), 'S8: helper + B + heap frames');
const sync = frameMap.get('sync');
ok(sync.low === 0x2407FF08 && sync.high === 0x2407FF30 && sync.size === 40, 'sync frame geometry');
ok(S8.heap.current === 304, 'S8: heap unchanged 304');
ok(S9.activeFrame === 'A' && S9.sp === 0x2407FF30 && S9.fp === 0x24001880 && S9.sb === 0x2407FF30 && !S9.frames.includes('sync'), 'S9: helper returned, B retained');
ok(S10.activeFrame === 'B' && S10.sp === 0x2407FF30 && S10.fp === 0x2407FF38, 'S10: B resumed');
ok(S11.activeFrame === 'A' && S11.sp === 0x2407FFC8 && S11.fp === 0x24001880 && S11.sb === 0x2407FFC8, 'S11: A SP=stack_base, FP heap');
ok(!S11.frames.includes('B') && !S11.frames.includes('wb') && S11.heap.current === 304, 'S11: B stack frames reclaimed, A heap kept');
ok(S12.activeFrame === 'entry' && S12.sp === 0x2407FFC8 && S12.fp === 0x240017F8 && S12.heap.current === 136, 'S12: entry heap, A heap freed');
ok(S12.heap.live.includes('entry_tcb') && S12.heap.live.includes('entry_frame') && S12.heap.freed.includes('a_tcb') && S12.heap.freed.includes('a_frame'), 'S12: live/freed blocks');
ok(S13.activeFrame === 'system' && S13.sp === 0x2407FFB0 && S13.fp === 0x2407FFB0 && S13.sb === 0x2407FFC8 && S13.heap.current === 0, 'S13: system, heap 0');
ok(S13.frames.join(',') === 'mainbase,system' && S13.heap.live.length === 0 && S13.staticState.B.startsWith('stale'), 'S13: only mainbase+system, all heap freed');

// Heap block geometry and alloc/free logs
const b = Object.fromEntries(sc.heapBlocks.map(x => [x.id, x]));
ok(b.entry_tcb.blockLow === 0x240017C0 && b.entry_tcb.blockHigh === 0x240017E8 && b.entry_tcb.blockSize === 40, 'entry TCB block');
ok(b.entry_frame.blockLow === 0x240017E8 && b.entry_frame.blockHigh === 0x24001848 && b.entry_frame.blockSize === 96, 'entry frame block');
ok(b.entry_frame.frameLow === 0x240017F0 && b.entry_frame.frameHigh === 0x24001840 && b.entry_frame.callerLow === 0x24001840 && b.entry_frame.callerHigh === 0x24001848 && b.entry_frame.fp === 0x240017F8, 'entry frame/caller split (frame low, caller high)');
ok(b.a_tcb.blockLow === 0x24001848 && b.a_tcb.blockHigh === 0x24001870 && b.a_tcb.blockSize === 40, 'A TCB block');
ok(b.a_frame.blockLow === 0x24001870 && b.a_frame.blockHigh === 0x240018F0 && b.a_frame.blockSize === 128, 'A frame block');
ok(b.a_frame.frameLow === 0x24001878 && b.a_frame.frameHigh === 0x240018E8 && b.a_frame.callerLow === 0x240018E8 && b.a_frame.callerHigh === 0x240018F0 && b.a_frame.fp === 0x24001880, 'A frame/caller split (frame low, caller high)');
ok(b.entry_tcb.blockHigh === b.entry_frame.blockLow && b.entry_frame.blockHigh === b.a_tcb.blockLow && b.a_tcb.blockHigh === b.a_frame.blockLow, 'heap blocks contiguous');
ok(b.a_frame.blockHigh === sc.meta.heapArena.usedEnd, 'heap used end');
for (const id of ['entry_frame', 'a_frame']) {
  const x = b[id];
  const ci = id === 'entry_frame' ? 'startup_entry' : 'startup_a';
  const fr = frameMap.get(id === 'entry_frame' ? 'entry' : 'A');
  const ca = sc.callers.find(c => c.id === ci);
  ok(x.payloadLow === x.blockLow + 8, id + ': payloadLow = blockLow+8 (8B header)');
  ok(x.frameLow === x.payloadLow, id + ': frame starts at payloadLow');
  ok(x.callerHigh === x.payloadHigh, id + ': caller at payload high end');
  ok(x.frameHigh === x.callerLow, id + ': frame/caller contiguous');
  ok(x.frameHigh - x.frameLow === x.frameSize, id + ': frame size');
  ok(x.callerHigh - x.callerLow === x.callerSize && x.callerSize === 8, id + ': caller size 8');
  ok(x.fp === x.frameLow + 8, id + ': FP = frameLow+8 (entry/A prologue r7=sp+8)');
  ok(fr.low === x.frameLow && fr.high === x.frameHigh && fr.fp === x.fp, id + ': frame object matches block');
  ok(ca && ca.fromAddr === x.callerLow && ca.fromSize === x.callerSize && ca.fromRegion === 'heap' && ca.toRegion === 'heap', id + ': startup caller matches caller segment');
}
ok(sc.callers.find(c => c.id === 'A_sync').fromAddr === b.a_frame.fp, 'A_sync caller = A FP (0x24001880)');
ok(sc.allocEvents.length === 8, 'alloc event count');
ok(sc.allocEvents.filter(e => e.op === 'alloc').reduce((a, e) => a + e.block, 0) === 304, 'alloc blocks sum 304');
ok(sc.allocEvents.filter(e => e.op === 'free').reduce((a, e) => a + e.block, 0) === 304, 'free blocks sum 304');
ok(sc.statics.some(x => x.name === 'system TCB' && x.addr === '0x24011810'), 'system static TCB addr');
ok(sc.statics.some(x => x.name === 'g_boot_b' && x.addr === '0x240015F8'), 'g_boot_b addr');
ok(sc.statics.some(x => x.name === 'g_sink' && x.addr === '0x24001628'), 'g_sink addr');
ok(sc.statics.some(x => x.name === 'g_heap' && x.addr === '0x240017C0'), 'g_heap addr');

// Heap frames and blocks not overlapping
const heapRanges = sc.heapBlocks.map(x => [x.blockLow, x.blockHigh]).sort((x, y) => x[0] - y[0]);
for (let i = 1; i < heapRanges.length; i++) {
  ok(heapRanges[i - 1][1] <= heapRanges[i][0], 'heap blocks overlap');
}
for (let i = 0; i < sc.steps.length; i++) {
  const step = sc.steps[i];
  const ranges = step.frames.map(id => frameMap.get(id)).filter(f => f.region === 'stack').map(f => [f.low, f.high]).sort((x, y) => x[0] - y[0]);
  for (let k = 1; k < ranges.length; k++) ok(ranges[k - 1][1] <= ranges[k][0], `${step.id}: stack frames overlap`);
}

if (errors.length) {
  console.error(`FAIL (${errors.length})`);
  for (const e of errors) console.error(' - ' + e);
  process.exit(1);
}
console.log(`PASS: heap+stack scenario: ${sc.steps.length} steps, ${sc.frames.length} frames, ${sc.heapBlocks.length} heap blocks, 8 alloc events`);
console.log(`  heap current: ${sc.steps.map(s => s.heap.current).join(' → ')}; peak=${sc.meta.heapPeak}, final=${sc.meta.heapFinal}`);
console.log(`  S7 SP=${hex(S7.sp)} FP=${hex(S7.fp)} sb=${hex(S7.sb)}`);
console.log(`  S8 SP=FP=${hex(S8.sp)} sb=${hex(S8.sb)}`);
console.log(`  S11 SP=${hex(S11.sp)} FP=${hex(S11.fp)} sb=${hex(S11.sb)}; heap=${S11.heap.current}`);
console.log(`  S12 heap=${S12.heap.current}; S13 heap=${S13.heap.current}`);
