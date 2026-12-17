/* ==========================================================================
 * 共享栈多任务运行时 · 堆+栈版 — visualizer application
 *
 * Zero dependencies. Everything on screen is derived from
 * window.HEAP_STACK_SCENARIO (docs/visualizer/scenario-heap.js).
 *
 * Two address-scaled maps:
 *   - HEAP  : entry/A Async TCB + frame blocks inside g_heap used span.
 *   - STACK : shared stack frames (main/mainstart/system/wrapper_B/B/sync_helper).
 * SP is always on the stack; FP is drawn in the heap map when the active frame
 * lives in heap, and in the stack map only when the active frame lives on stack.
 *
 * Sections:
 *   1. constants & pure formatting helpers
 *   2. pure heap+stack scenario helpers (views, hints, alerts, validation)
 *   3. DOM bootstrap: header, cards, dual maps, heap ledger, statics, waitables,
 *      caller links, timeline, table, legend
 *   4. per-step renderers
 *   5. playback controls, keyboard, events
 * ========================================================================== */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------------
   * 1. Constants & formatting helpers
   * ---------------------------------------------------------------------- */

  var BASE_DWELL_MS = 1800;          // 1× dwell per step
  var SPEEDS = [0.5, 1, 2];
  var STACK_TARGET_HEIGHT = 600;     // px; scale = 600 / data stack range
  var FRAME_ENTER_MS = 320;
  var FRAME_EXIT_MS = 220;

  var FALLBACK_COLOR = '#64748b';

  var TASK_STATE_CLASS = {
    'RUN': 'run',
    'READY': 'ready',
    'WAIT': 'wait',
    'EXIT': 'exit',
    'IDLE': 'idle',
    'BLOCKED': 'blocked',
    '—': 'none'
  };

  var WAIT_TONE_CLASS = {
    'ARMED': 'armed',
    'WAIT': 'wait',
    'PASS': 'pass',
    'GO': 'go',
    'EXIT': 'exit',
    '—': 'none'
  };

  var HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return HTML_ESCAPES[ch];
    });
  }

  function isNum(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function formatAddr(value) {
    if (!isNum(value)) return '—';
    return '0x' + value.toString(16).toUpperCase().padStart(8, '0');
  }

  function formatBytes(value) {
    if (!isNum(value)) return '—';
    return String(value) + ' B';
  }

  function formatHexValue(value) {
    if (!isNum(value)) return '—';
    return '0x' + Math.abs(value).toString(16).toUpperCase();
  }

  function formatDeltaBytes(delta) {
    if (!delta) return '0 B';
    return (delta > 0 ? '+' : '−') + Math.abs(delta) + ' B';
  }

  function formatDeltaHex(delta) {
    if (!delta) return '0x0';
    return (delta > 0 ? '+' : '−') + formatHexValue(delta);
  }

  function hexToRgba(hex, alpha) {
    var h = String(hex == null ? '' : hex).replace('#', '').trim();
    if (h.length === 3) {
      h = h.split('').map(function (c) { return c + c; }).join('');
    }
    if (!/^[0-9a-fA-F]{6}$/.test(h)) {
      return 'rgba(100, 116, 139, ' + alpha + ')';
    }
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')';
  }

  function stateClass(stateValue) {
    return TASK_STATE_CLASS[stateValue] || 'none';
  }

  function waitClass(tone) {
    return WAIT_TONE_CLASS[tone] || 'none';
  }

  function unique(list) {
    var out = [];
    (list || []).forEach(function (item) {
      if (item != null && out.indexOf(item) === -1) out.push(item);
    });
    return out;
  }

  /* ------------------------------------------------------------------------
   * 2. Pure heap+stack scenario helpers
   * ---------------------------------------------------------------------- */

  // scenario-heap.js keeps wait conditions on tasks[].waitCond (same waits map per
  // step as the pure scenario); derive the waitable list (id/condition/desc) for
  // the condition panel without duplicating any scenario text.
  function deriveWaitables(tasks, taskOrder) {
    var out = [];
    taskOrder.forEach(function (taskKey) {
      var task = tasks[taskKey] || {};
      if (!task.waitCond) return;
      out.push({
        id: 'wait_' + String(taskKey).toLowerCase(),
        task: taskKey,
        condition: task.waitCond,
        desc: (task.label || taskKey) + '：' + (task.role || '任务') + '；条件来自 tasks.' + taskKey +
          '.waitCond，状态来自 steps[].waits（口径见 meta.waitNote）。'
      });
    });
    return out;
  }

  function buildIndex(scenario) {
    var meta = (scenario && scenario.meta) || {};
    var frames = Array.isArray(scenario && scenario.frames) ? scenario.frames : [];
    var steps = Array.isArray(scenario && scenario.steps) ? scenario.steps : [];
    var tasks = (scenario && scenario.tasks) || {};
    var taskOrder = Object.keys(tasks);
    var waitables = Array.isArray(scenario && scenario.waitables)
      ? scenario.waitables
      : deriveWaitables(tasks, taskOrder);
    var statics = Array.isArray(scenario && scenario.statics) ? scenario.statics : [];
    var heapBlocks = Array.isArray(scenario && scenario.heapBlocks) ? scenario.heapBlocks : [];
    var allocEvents = Array.isArray(scenario && scenario.allocEvents) ? scenario.allocEvents : [];
    var callers = Array.isArray(scenario && scenario.callers) ? scenario.callers : [];

    var frameMap = new Map();
    frames.forEach(function (frame) { frameMap.set(frame.id, frame); });
    var stepMap = new Map();
    steps.forEach(function (step) { stepMap.set(step.id, step); });
    var blockMap = new Map();
    heapBlocks.forEach(function (block) { blockMap.set(block.id, block); });

    var top = isNum(meta.stackTop) ? meta.stackTop : 0;
    var low = isNum(meta.stackLow) ? meta.stackLow : 0;
    var range = Math.max(1, top - low);
    var scale = STACK_TARGET_HEIGHT / range;
    var plotHeight = range * scale;

    var arena = meta.heapArena || {};
    var usedStart = isNum(arena.usedStart) ? arena.usedStart : 0;
    var usedEnd = isNum(arena.usedEnd) ? arena.usedEnd : usedStart + 1;
    var usedBytes = isNum(arena.usedBytes) ? arena.usedBytes : Math.max(1, usedEnd - usedStart);

    return {
      scenario: scenario,
      meta: meta,
      frames: frames,
      frameMap: frameMap,
      steps: steps,
      stepMap: stepMap,
      tasks: tasks,
      taskOrder: taskOrder,
      waitables: waitables,
      statics: statics,
      heapBlocks: heapBlocks,
      allocEvents: allocEvents,
      callers: callers,
      blockMap: blockMap,
      layout: {
        range: range,
        scale: scale,
        plotHeight: plotHeight,
        top: top,
        low: low,
        yOf: function (addr) { return (top - addr) * scale; }
      },
      heapLayout: {
        arena: arena,
        base: arena.base,
        end: arena.end,
        size: arena.size,
        usedStart: usedStart,
        usedEnd: usedEnd,
        usedBytes: usedBytes,
        xPct: function (addr) {
          return clamp(((addr - usedStart) / usedBytes) * 100, 0, 100);
        },
        widthPct: function (bytes) {
          return (bytes / usedBytes) * 100;
        }
      }
    };
  }

  function colorFor(taskKey, ctx) {
    var colors = (ctx.meta && ctx.meta.taskColors) || {};
    return colors[taskKey] || FALLBACK_COLOR;
  }

  function taskLabel(taskKey, ctx) {
    var task = ctx.tasks[taskKey];
    return (task && (task.label || taskKey)) || taskKey || '—';
  }

  function taskMode(taskKey, ctx) {
    var task = ctx.tasks[taskKey] || {};
    if (task.mode) return task.mode;
    if (task.wrapper) return 'fast-static';
    if (task.boot) return 'static';
    return 'host';
  }

  function taskAllocInfo(taskKey, ctx) {
    var task = ctx.tasks[taskKey] || {};
    var mode = taskMode(taskKey, ctx);
    if (mode === 'async-heap') {
      return {
        mode: mode,
        tag: 'Async · heap',
        tagClass: 'heap',
        detail: 'heap TCB + 帧（无 wrapper / 栈帧）',
        kind: 'heap'
      };
    }
    if (mode === 'fast-static') {
      var bootMatch = /^([^\s（(]+)/.exec(String(task.boot || ''));
      var wrapMatch = /^([^\s（(]+)/.exec(String(task.wrapper || ''));
      var bootName = bootMatch ? bootMatch[1] : '静态 bootstrap';
      var wrapName = wrapMatch ? wrapMatch[1] : 'wrapper';
      return {
        mode: mode,
        tag: 'FastStatic · 栈',
        tagClass: 'stack',
        detail: bootName + ' → ' + wrapName + '（栈 TCB + 栈帧）',
        kind: 'stack'
      };
    }
    if (mode === 'static') {
      var addrMatch = /0x[0-9A-Fa-f]+/.exec(String(task.tcb || task.boot || ''));
      return {
        mode: mode,
        tag: '静态 TCB',
        tagClass: 'static',
        detail: (addrMatch ? addrMatch[0] : '—') + '（.bss；无 wrapper / TCB 栈帧）',
        kind: 'static'
      };
    }
    return {
      mode: 'host',
      tag: '宿主',
      tagClass: 'host',
      detail: 'main/start 栈帧（无独立 TCB）',
      kind: 'host'
    };
  }

  function getStepFrames(step, ctx) {
    return (step && Array.isArray(step.frames) ? step.frames : [])
      .map(function (id) { return ctx.frameMap.get(id); })
      .filter(Boolean);
  }

  function getStackFrames(step, ctx) {
    return getStepFrames(step, ctx).filter(function (frame) { return frame.region === 'stack'; });
  }

  function getHeapFrames(step, ctx) {
    return getStepFrames(step, ctx).filter(function (frame) { return frame.region === 'heap'; });
  }

  function wrapperFrameForTask(taskKey, ctx) {
    for (var i = 0; i < ctx.frames.length; i += 1) {
      var frame = ctx.frames[i];
      if (frame.task === taskKey && (frame.kind === 'wrapper' || frame.tcb)) return frame;
    }
    return null;
  }

  function wrapperNameForTask(taskKey, ctx) {
    var task = ctx.tasks[taskKey] || {};
    if (typeof task.wrapper === 'string') {
      var m = /^([^\s（(]+)/.exec(task.wrapper);
      if (m) return m[1];
    }
    var wf = wrapperFrameForTask(taskKey, ctx);
    return wf ? wf.label.replace(/\s*\+\s*TCB\s*$/i, '') : 'wrapper';
  }

  function callerBaseName(raw) {
    return String(raw == null ? '' : raw).split(/[\s（(]/)[0] || '';
  }

  function heapFrameForTask(taskKey, ctx) {
    for (var i = 0; i < ctx.frames.length; i += 1) {
      var frame = ctx.frames[i];
      if (frame.task === taskKey && frame.region === 'heap') return frame;
    }
    return null;
  }

  function blocksForTask(taskKey, ctx, kind) {
    return ctx.heapBlocks.filter(function (block) {
      return block.task === taskKey && (!kind || block.kind === kind);
    });
  }

  function activeFastTask(ctx) {
    for (var i = 0; i < ctx.taskOrder.length; i += 1) {
      var key = ctx.taskOrder[i];
      if (ctx.tasks[key] && taskMode(key, ctx) === 'fast-static') return key;
    }
    return null;
  }

  function heapBlockState(blockId, step) {
    var heap = (step && step.heap) || {};
    if ((heap.live || []).indexOf(blockId) !== -1) return 'live';
    if ((heap.freed || []).indexOf(blockId) !== -1) return 'freed';
    return 'unallocated';
  }

  function parseWaitState(raw) {
    var text = raw == null ? '—' : String(raw);
    var match = /^([^（(]+?)(?:\s*[（(]([^）)]*)[）)])?\s*$/.exec(text);
    var base = match && match[1] ? match[1].trim() : text.trim();
    var detail = match && match[2] ? match[2].trim() : '';
    return {
      text: text,
      base: base,
      detail: detail,
      tone: WAIT_TONE_CLASS[base] || 'none'
    };
  }

  function parseNotify(raw) {
    if (!raw) return null;
    var text = String(raw);
    var notifierMatch = /^([^:：]+)[:：]/.exec(text);
    var wokenMatch = /唤醒\s*([A-Za-z_][\w]*)/.exec(text);
    return {
      text: text,
      notifier: notifierMatch ? notifierMatch[1].trim() : null,
      woken: wokenMatch ? wokenMatch[1] : null
    };
  }

  /* ---- current TCB location (stack frame / heap block / static) ---- */

  function currentTcbInfo(step, ctx, presentFrames) {
    var present = presentFrames || getStepFrames(step, ctx);
    var raw = step && step.tcb != null ? String(step.tcb) : '';
    var hexMatch = /0x[0-9A-Fa-f]+/.exec(raw);
    var addr = hexMatch ? parseInt(hexMatch[0], 16) : null;
    var i;
    var frame;
    var block;

    // 1) a present stack frame (wrapper_T CB / helper / system / main)
    if (addr !== null) {
      frame = present.find(function (f) {
        return f.region === 'stack' && (f.fp === addr || f.low === addr || f.high === addr);
      });
      if (frame) {
        return {
          region: 'stack',
          frameId: frame.id,
          blockId: null,
          task: frame.task || null,
          addr: addr,
          label: raw,
          detail: frame.label
        };
      }
    }

    // 2) a heap block (Async heap TCB or its payload range)
    if (addr !== null) {
      block = ctx.heapBlocks.find(function (b) {
        return b.tcbAddr === addr || (addr >= b.blockLow && addr < b.blockHigh);
      });
      if (block) {
        return {
          region: 'heap',
          frameId: null,
          blockId: block.id,
          task: block.task,
          addr: addr,
          label: raw,
          detail: block.label
        };
      }
    }

    // 3) static TCB (e.g. system)
    for (i = 0; i < ctx.taskOrder.length; i += 1) {
      var key = ctx.taskOrder[i];
      var task = ctx.tasks[key] || {};
      if (taskMode(key, ctx) !== 'static') continue;
      var staticText = String(task.tcb || task.boot || '');
      if (addr !== null && staticText.indexOf(hexMatch[0]) !== -1) {
        frame = present.find(function (f) { return f.region === 'stack' && f.task === key; });
        return {
          region: 'static',
          frameId: frame ? frame.id : null,
          blockId: null,
          task: key,
          addr: addr,
          label: raw,
          detail: frame ? frame.label : key
        };
      }
    }

    // 4) fallback by task prefix in the TCB string
    for (i = 0; i < ctx.taskOrder.length; i += 1) {
      var key2 = ctx.taskOrder[i];
      if (raw === key2 || raw.indexOf(key2 + ' ') === 0 || raw.indexOf(key2 + '（') === 0) {
        var mode = taskMode(key2, ctx);
        if (mode === 'static') {
          frame = present.find(function (f) { return f.region === 'stack' && f.task === key2; });
          return { region: 'static', frameId: frame ? frame.id : null, blockId: null, task: key2, addr: addr, label: raw, detail: frame ? frame.label : key2 };
        }
        if (mode === 'fast-static') {
          frame = present.find(function (f) { return f.region === 'stack' && f.task === key2; });
          return { region: 'stack', frameId: frame ? frame.id : null, blockId: null, task: key2, addr: addr, label: raw, detail: frame ? frame.label : key2 };
        }
        if (mode === 'async-heap') {
          block = blocksForTask(key2, ctx, 'tcb')[0] || null;
          return { region: 'heap', frameId: null, blockId: block ? block.id : null, task: key2, addr: addr, label: raw, detail: block ? block.label : key2 };
        }
      }
    }

    return { region: 'none', frameId: null, blockId: null, task: null, addr: null, label: raw || '—', detail: '—' };
  }

  /* ---- per-task TCB location for task cards ---- */

  function tcbLocation(taskKey, step, ctx, tcbInfo) {
    var task = ctx.tasks[taskKey] || {};
    var mode = taskMode(taskKey, ctx);
    var stateValue = (step.states && step.states[taskKey]) || '—';
    var label = taskLabel(taskKey, ctx);

    if (mode === 'host') {
      var hostFrames = getStepFrames(step, ctx).filter(function (frame) {
        return frame.task === taskKey || frame.kind === 'base';
      });
      if (hostFrames.length) {
        return {
          kind: 'host',
          tag: '宿主栈帧',
          detail: hostFrames.map(function (frame) { return frame.label; }).join(' / ') + '（无独立 TCB）',
          current: step.running === taskKey
        };
      }
      return { kind: 'none', tag: '—', detail: '—', current: false };
    }

    if (mode === 'static') {
      var addrMatch = /0x[0-9A-Fa-f]+/.exec(String(task.tcb || task.boot || ''));
      return {
        kind: 'static',
        tag: '静态 TCB',
        detail: (addrMatch ? addrMatch[0] : '—') + '（static）',
        current: step.running === taskKey && stateValue === 'RUN'
      };
    }

    if (mode === 'async-heap') {
      var tcbBlock = blocksForTask(taskKey, ctx, 'tcb')[0] || null;
      if (!tcbBlock) return { kind: 'none', tag: '尚未创建', detail: '—', current: false };
      var blockState = heapBlockState(tcbBlock.id, step);
      if (blockState === 'live') {
        return {
          kind: 'heap',
          tag: 'heap TCB',
          detail: label + ' ' + formatAddr(tcbBlock.tcbAddr) + '（heap）',
          current: !!(tcbInfo && tcbInfo.region === 'heap' && tcbInfo.blockId === tcbBlock.id)
        };
      }
      if (blockState === 'freed') {
        return {
          kind: 'reclaimed',
          tag: '已回收',
          detail: label + ' heap TCB ' + formatAddr(tcbBlock.tcbAddr) + ' + 帧块已释放',
          current: false
        };
      }
      return { kind: 'none', tag: '尚未创建', detail: '—', current: false };
    }

    // fast-static (B): static bootstrap → stack wrapper TCB → reclaimed
    var wrapperFrame = wrapperFrameForTask(taskKey, ctx);
    var wrapperAddrMatch = /0x[0-9A-Fa-f]+/.exec(String(task.wrapper || ''));
    var wrapperAddr = wrapperAddrMatch ? wrapperAddrMatch[0] : (wrapperFrame ? formatAddr(wrapperFrame.fp) : '—');
    var wrapperName = wrapperNameForTask(taskKey, ctx);
    var staticRaw = step.staticState && step.staticState[taskKey] != null ? String(step.staticState[taskKey]) : '—';
    var migrated = /stale|已迁/.test(staticRaw);
    var presentIds = new Set(step.frames || []);
    if (migrated) {
      if (wrapperFrame && presentIds.has(wrapperFrame.id)) {
        return {
          kind: 'stack',
          tag: '栈 wrapper TCB',
          detail: wrapperName + ' ' + wrapperAddr + '（stack）',
          current: !!(tcbInfo && tcbInfo.region === 'stack' && tcbInfo.frameId === wrapperFrame.id)
        };
      }
      return {
        kind: 'reclaimed',
        tag: '已回收',
        detail: wrapperName + ' / ' + label + ' 栈帧与栈 TCB 已回收',
        current: false
      };
    }
    if (stateValue === '—' && staticRaw === '—') {
      return { kind: 'none', tag: '尚未创建', detail: '—', current: false };
    }
    var bootText = String(task.boot || staticRaw);
    return {
      kind: 'static',
      tag: /bootstrap|g_boot/.test(bootText) ? '静态 bootstrap' : '静态 TCB',
      detail: bootText,
      current: false
    };
  }

  /* ---- creation vs caller ---- */

  function creatorOf(taskKey, ctx) {
    var ownDesc = String((ctx.tasks[taskKey] && ctx.tasks[taskKey].desc) || '');
    var own = /^([A-Za-z_]\w*)\s+(?:通过|用)\s+(Async_TaskCreateFastStatic|Async_TaskCreate)\(/.exec(ownDesc);
    if (own && ctx.tasks[own[1]]) {
      return { creator: own[1], via: own[2] === 'Async_TaskCreateFastStatic' ? '创建' : 'Async_TaskCreate' };
    }
    var target = 'task_' + String(taskKey).toLowerCase();
    var escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var createRe = new RegExp('Async_TaskCreate(?:FastStatic)?\\([^)]*\\b' + escaped + '\\)');
    var keys = Object.keys(ctx.tasks);
    var i;
    for (i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      if (key === taskKey) continue;
      var desc = String((ctx.tasks[key] && ctx.tasks[key].desc) || '');
      if (createRe.test(desc)) {
        return { creator: key, via: desc.indexOf('Async_TaskCreateFastStatic') !== -1 ? '创建' : 'Async_TaskCreate' };
      }
    }
    for (i = 0; i < keys.length; i += 1) {
      var key2 = keys[i];
      if (key2 === taskKey) continue;
      var desc2 = String((ctx.tasks[key2] && ctx.tasks[key2].desc) || '');
      var startMatch = /Async_Start\((\w+)\)/.exec(desc2);
      if (startMatch && startMatch[1] === taskKey) {
        return { creator: key2, via: 'Async_Start' };
      }
    }
    return null;
  }

  function buildCreationPairs(ctx) {
    var pairs = [];
    ctx.taskOrder.forEach(function (key) {
      var task = ctx.tasks[key];
      var creator = creatorOf(key, ctx);
      if (!creator || !task || !task.caller) return;
      pairs.push({
        creator: creator.creator,
        via: creator.via,
        task: key,
        caller: callerBaseName(task.caller)
      });
    });
    // FastStatic/Async create pairs first (entry→A, A→B), Async_Start (main→entry) last.
    pairs.sort(function (a, b) {
      var av = a.via === 'Async_Start' ? 1 : 0;
      var bv = b.via === 'Async_Start' ? 1 : 0;
      return av - bv;
    });
    return pairs;
  }

  /* ---- caller links (scenario.callers) filtered by present frames ---- */

  function buildCallerLinkStates(step, ctx) {
    var present = getStepFrames(step, ctx);
    var presentIds = new Set(present.map(function (frame) { return frame.id; }));
    var stackPresent = present.filter(function (frame) { return frame.region === 'stack'; });

    return ctx.callers.map(function (def) {
      var toFrame = ctx.frameMap.get(def.to) || null;
      var toPresent = !!(toFrame && presentIds.has(def.to) && toFrame.region === def.toRegion);
      var active = toPresent;
      var fromId = def.id;
      if (def.kind === 'startup') {
        // 8 B caller root lives inside the heap frame block; active iff the frame is present.
        active = toPresent && !!toFrame && toFrame.region === 'heap';
      } else if (def.kind === 'wrapper-root') {
        // wrapper frame must also be present
        var wf = stackPresent.find(function (f) {
          return (f.kind === 'wrapper' || f.tcb) && f.fp === def.fromAddr;
        });
        active = toPresent && !!wf;
        if (wf) fromId = wf.id;
      } else if (def.kind === 'ordinary-c') {
        // ordinary C call from a heap task frame (A) into the stack helper frame
        var fromFrame = present.find(function (f) {
          return f.region === def.fromRegion && f.task === toFrame.task;
        });
        active = toPresent && !!fromFrame;
        if (fromFrame) fromId = fromFrame.id;
      }
      var task = toFrame ? toFrame.task : null;
      return {
        def: def,
        id: def.id,
        kind: def.kind,
        task: task,
        color: task ? colorFor(task, ctx) : FALLBACK_COLOR,
        toFrame: toFrame,
        fromId: fromId,
        fromRegion: def.fromRegion,
        toRegion: def.toRegion,
        crossRegion: def.fromRegion !== def.toRegion,
        active: active,
        sameTask: true
      };
    });
  }

  function callerLinks(step, ctx) {
    var states = buildCallerLinkStates(step, ctx);
    var links = states.filter(function (s) { return s.active; }).map(function (s) {
      return {
        id: s.id,
        kind: s.kind,
        task: s.task,
        sameTask: true,
        crossRegion: s.crossRegion,
        def: s.def,
        state: s,
        from: {
          id: s.fromId,
          task: s.task,
          region: s.fromRegion,
          label: s.def.label,
          addr: s.def.fromAddr,
          size: s.def.fromSize
        },
        to: s.toFrame
      };
    });
    return { links: links, skipped: [], states: states };
  }

  /* ---- helper (ordinary C sync_helper) state ---- */

  function helperState(step, ctx) {
    var syncs = ctx.frames.filter(function (frame) { return frame.kind === 'sync'; });
    var present = syncs.filter(function (frame) { return (step.frames || []).indexOf(frame.id) !== -1; });
    var firstIdx = -1;
    ctx.steps.forEach(function (st, idx) {
      if (firstIdx !== -1) return;
      if ((st.frames || []).some(function (id) {
        var f = ctx.frameMap.get(id);
        return f && f.kind === 'sync';
      })) firstIdx = idx;
    });
    var currentIdx = ctx.steps.indexOf(step);
    var retired = !present.length && firstIdx !== -1 && currentIdx > firstIdx;
    return {
      syncs: syncs,
      present: present,
      frame: present[0] || null,
      retired: retired,
      firstIdx: firstIdx,
      currentIdx: currentIdx,
      everPresent: firstIdx !== -1 && currentIdx >= firstIdx
    };
  }

  function helperStepId(ctx) {
    for (var i = 0; i < ctx.steps.length; i += 1) {
      var hasSync = (ctx.steps[i].frames || []).some(function (id) {
        var f = ctx.frameMap.get(id);
        return f && f.kind === 'sync';
      });
      if (hasSync) return ctx.steps[i].id;
    }
    return '';
  }

  function helperLabel(ctx) {
    var f = ctx.frames.find(function (frame) { return frame.kind === 'sync'; });
    return f ? f.label : 'helper';
  }

  /* ---- human-readable heap / B-stack / helper descriptions ---- */

  function describeTaskLiveBlocks(taskKey, liveBlocks) {
    var own = liveBlocks.filter(function (block) { return block.task === taskKey; });
    var kinds = own.map(function (block) { return block.kind; });
    if (kinds.indexOf('tcb') !== -1 && kinds.indexOf('frame') !== -1) return 'heap TCB + 帧块';
    if (kinds.indexOf('frame') !== -1) return 'heap 帧块';
    if (kinds.indexOf('tcb') !== -1) return 'heap TCB（尚无帧）';
    return 'heap 块';
  }

  function describeHeapState(step, ctx) {
    var heap = (step && step.heap) || { current: 0, peak: 0, live: [], freed: [] };
    var liveBlocks = (heap.live || []).map(function (id) { return ctx.blockMap.get(id); }).filter(Boolean);
    var freedBlocks = (heap.freed || []).map(function (id) { return ctx.blockMap.get(id); }).filter(Boolean);
    var idx = ctx.steps.indexOf(step);
    var prevStep = idx > 0 ? ctx.steps[idx - 1] : null;
    var prevCur = prevStep && prevStep.heap ? prevStep.heap.current : 0;
    var cur = heap.current;
    var peak = heap.peak;

    if (!liveBlocks.length && !freedBlocks.length) {
      return 'heap 0 B（尚未分配）';
    }
    if (freedBlocks.length) {
      var freedTasks = unique(freedBlocks.map(function (b) { return b.task; }));
      var freedText = freedBlocks.map(function (b) { return b.label + ' ' + b.blockSize + ' B'; }).join(' + ');
      var text = freedTasks.map(function (k) { return taskLabel(k, ctx); }).join('/') +
        ' 已退出：释放 ' + freedText + '（heap ' + prevCur + '→' + cur + ' B）';
      if (liveBlocks.length) {
        var liveTasks = unique(liveBlocks.map(function (b) { return b.task; }));
        text += '；' + liveTasks.map(function (k) {
          return taskLabel(k, ctx) + ' ' + describeTaskLiveBlocks(k, liveBlocks);
        }).join('、') + '保留（' + cur + ' B / peak ' + peak + ' B）';
      } else {
        text += '；全部 heap 块已回收（峰值 ' + peak + ' B 保留记录）';
      }
      return text;
    }
    var liveTasks2 = unique(liveBlocks.map(function (b) { return b.task; }));
    return liveTasks2.map(function (k) {
      return taskLabel(k, ctx) + ' ' + describeTaskLiveBlocks(k, liveBlocks);
    }).join('、') + '（heap ' + cur + ' B / peak ' + peak + ' B）';
  }

  function describeBStackState(step, ctx) {
    var bKey = activeFastTask(ctx);
    if (!bKey) return '';
    var label = taskLabel(bKey, ctx);
    var stateValue = (step.states && step.states[bKey]) || '—';
    var wrapperName = wrapperNameForTask(bKey, ctx);
    var framesB = ctx.frames.filter(function (frame) { return frame.task === bKey && frame.region === 'stack'; });
    var presentIds = step.frames || [];
    var allPresent = framesB.length > 0 && framesB.every(function (frame) { return presentIds.indexOf(frame.id) !== -1; });
    var bFrame = framesB.find(function (frame) { return frame.kind === 'fast'; });
    var wrapperFrame = framesB.find(function (frame) { return frame.kind === 'wrapper' || frame.tcb; });

    if (stateValue === '—') return label + ' 尚未创建';
    if (stateValue === 'READY') return label + ' READY（静态 bootstrap，尚未迁栈；无栈帧）';
    if (stateValue === 'EXIT') return label + ' 已退出并回收：' + wrapperName + '/' + label + ' 栈帧与栈 TCB 回收';
    if (allPresent) {
      var ranges = [];
      if (wrapperFrame) ranges.push(formatAddr(wrapperFrame.low) + '..' + formatAddr(wrapperFrame.high));
      if (bFrame) ranges.push(formatAddr(bFrame.low) + '..' + formatAddr(bFrame.high));
      var rangeText = ranges.length ? '（' + ranges.join(' / ') + '）' : '';
      if (stateValue === 'WAIT') return label + ' 挂起（WAIT），' + wrapperName + '/' + label + ' 栈帧保留在 stack' + rangeText;
      if (stateValue === 'RUN') return label + ' 运行（RUN），' + wrapperName + '/' + label + ' 栈帧在 stack' + rangeText;
    }
    return label + ' 状态 ' + stateValue;
  }

  function describeHelperState(step, ctx) {
    var helper = helperState(step, ctx);
    var helperName = helperLabel(ctx);
    if (helper.present.length) {
      var frame = helper.present[0];
      return helperName + ' 帧 ' + formatAddr(frame.low) + '..' + formatAddr(frame.high) + '（' + frame.size + ' B）在 stack 下方，caller=' +
        (frame.callerLabel || 'A') + '（跨区普通 C 调用）';
    }
    if (helper.retired) return helperName + ' 已返回（helper 帧已释放）';
    return '';
  }

  /* ---- address hints (SP always stack; FP may be heap or stack) ---- */

  function buildAddressHints(step, ctx, presentFrames) {
    var present = presentFrames || getStepFrames(step, ctx);
    var stackPresent = present.filter(function (frame) { return frame.region === 'stack'; });
    var meta = ctx.meta;
    var sp = step.sp;
    var fp = step.fp;
    var sb = step.sb == null ? null : step.sb;
    var states = step.states || {};
    var active = ctx.frameMap.get(step.activeFrame) || null;
    var heapLayout = ctx.heapLayout;

    var fpRegion = active ? active.region : (fp >= heapLayout.usedStart && fp < heapLayout.usedEnd ? 'heap' : 'stack');
    if (fpRegion !== 'heap' && fpRegion !== 'stack') fpRegion = 'stack';
    var spRegion = 'stack';
    var fpInStack = fpRegion === 'stack';
    var fpInHeap = fpRegion === 'heap';

    var spLowFrame = stackPresent.find(function (frame) { return frame.low === sp; });
    var spHint;
    if (spLowFrame) {
      spHint = spLowFrame.label + ' 底' + (sb !== null && sp === sb ? ' · = sb' : '');
    } else {
      var oldFrames = ctx.frames.filter(function (frame) {
        return frame.region === 'stack' && frame.low === sp && frame.task && frame.kind !== 'wrapper' && states[frame.task] === 'EXIT';
      });
      var oldLabels = unique(oldFrames.map(function (frame) { return frame.label; }));
      var spParts = [];
      if (sp === meta.stackLow) spParts.push('stackLow');
      else if (sp === meta.stackBase) spParts.push('stackBase');
      if (oldLabels.length) spParts.push('旧 ' + oldLabels.join('/') + ' 边界');
      if (!spParts.length) spParts.push('SP 位置');
      spHint = spParts.join(' · ');
    }

    var fpFrame = present.find(function (frame) { return isNum(frame.fp) && frame.fp === fp; });
    var fpHint;
    if (fpFrame) {
      if (fpFrame.region === 'heap') fpHint = taskLabel(fpFrame.task, ctx) + ' heap 帧 FP';
      else fpHint = fpFrame.label + ' 帧 FP';
    } else if (fp === sp) {
      fpHint = '与 SP 重合';
    } else {
      fpHint = 'FP 位置';
    }

    var sbHint = '未设置（null）';
    if (sb !== null) {
      var sbLowFrame = stackPresent.find(function (frame) { return frame.low === sb; });
      var sbParts = [];
      if (sbLowFrame) sbParts.push(sbLowFrame.label + ' 底');
      if (sb === meta.stackLow && sbParts.indexOf('stackLow') === -1) sbParts.push('stackLow');
      if (sb === meta.stackBase && sbParts.indexOf('stackBase') === -1) sbParts.push('stackBase');
      if (sb === meta.stackTop) sbParts.push('stackTop');
      sbHint = sbParts.length ? sbParts.join(' · ') : '作用域边界';
    }

    var delta = fp - sp;
    var absDelta = Math.abs(delta);
    var belowBase = sb !== null && sp < sb ? sb - sp : 0;
    var tone;
    if (fpRegion === 'heap') tone = 'cross';
    else if (active && active.kind === 'sync' && fp === sp) tone = 'helper';
    else if (fp === sp) tone = 'equal';
    else tone = 'minor';

    return {
      sp: sp,
      fp: fp,
      sb: sb,
      delta: delta,
      absDelta: absDelta,
      belowBase: belowBase,
      spRegion: spRegion,
      fpRegion: fpRegion,
      fpInStack: fpInStack,
      fpInHeap: fpInHeap,
      tone: tone,
      spHint: spHint,
      fpHint: fpHint,
      sbHint: sbHint
    };
  }

  function buildSpFpAlert(step, ctx, hints) {
    var sp = hints.sp;
    var fp = hints.fp;
    var sb = hints.sb;
    var active = ctx.frameMap.get(step.activeFrame) || null;
    var heap = step.heap || { current: 0, peak: 0, live: [], freed: [] };
    var bPhrase = describeBStackState(step, ctx);
    var heapPhrase = describeHeapState(step, ctx);
    var helper = helperState(step, ctx);
    var helperStep = helperStepId(ctx);
    var helperName = helperLabel(ctx);
    var bKey = activeFastTask(ctx);
    var bState = bKey ? ((step.states && step.states[bKey]) || '—') : '—';
    var gdb = ctx.meta.helperGdb || {};
    var readout = 'SP = ' + formatAddr(sp) + '（' + hints.spHint + '，stack）；FP = ' + formatAddr(fp) + '（' +
      hints.fpHint + '，' + hints.fpRegion + '）。';

    if (hints.fpRegion === 'heap') {
      var parts = [readout, 'heap current ' + heap.current + ' B / peak ' + heap.peak + ' B。', bPhrase + '。'];
      parts.push(heapPhrase + '。');
      if (bState === 'EXIT') {
        var firstBExitId = null;
        for (var bi = 1; bi < ctx.steps.length; bi += 1) {
          var curB = ctx.steps[bi].states ? ctx.steps[bi].states[bKey] : undefined;
          var prevB = ctx.steps[bi - 1].states ? ctx.steps[bi - 1].states[bKey] : undefined;
          if (curB === 'EXIT' && prevB !== 'EXIT') { firstBExitId = ctx.steps[bi].id; break; }
        }
        var isFirstBExit = step.id === firstBExitId;
        parts.push((isFirstBExit ? 'B 栈帧回收后，' : '') + 'stack 仅 mainbase；SP 回到 stack_base ' + formatAddr(sp) + '（' + hints.spHint + '）' +
          (isFirstBExit && sp === ctx.meta.stackBase ? '，不再停在旧 B 边界' : '') + '；FP 仍为 heap 帧。');
        var pureContrastMatch = /纯栈版[^。]*。/.exec(String(step.detail || ''));
        if (pureContrastMatch) parts.push('纯栈对比：' + pureContrastMatch[0]);
      } else if (bState === 'WAIT' && bKey) {
        var activeTask = active ? active.task : step.running;
        var activeLabel = taskLabel(activeTask, ctx);
        if (helper.retired) {
          parts.push(activeLabel + ' 在 ' + taskLabel(bKey, ctx) + ' 挂起时运行：SP 停在 B 栈帧底（stack_base），FP 指向 ' +
            activeLabel + ' 的 heap 帧；' + helperName + ' 已返回、helper 帧已释放；' + activeLabel + ' 的局部变量仍在 heap，B 栈帧保留。');
        } else {
          parts.push(activeLabel + ' 在 ' + taskLabel(bKey, ctx) + ' 挂起时运行：SP 停在 B 栈帧底（stack_base），FP 指向 ' +
            activeLabel + ' 的 heap 帧；' + activeLabel + ' 的局部变量在 heap；普通 C 调用（' + helperName + '）会用共享栈向下增长（见 ' + helperStep + '），不会覆盖 B 栈帧。');
        }
      } else {
        parts.push('stack 仅 mainbase；' + taskLabel(step.running, ctx) + ' 的 heap 帧与 TCB 在 heap 运行（FP 在 heap）。');
      }
      return {
        tone: 'cross',
        badge: '跨区 · SP 在 stack / FP 在 heap',
        text: parts.join(''),
        spRegion: 'stack',
        fpRegion: 'heap'
      };
    }

    if (hints.tone === 'helper' && active) {
      var syncFrame = active;
      var range = formatAddr(syncFrame.low) + '..' + formatAddr(syncFrame.high);
      var aFrame = heapFrameForTask(syncFrame.task, ctx);
      var aFp = aFrame ? formatAddr(aFrame.fp) : '—';
      var helperParts = [
        'SP = FP = ' + formatAddr(sp) + '（' + hints.spHint + '，stack）；',
        'stack_base 仍为 ' + formatAddr(sb) + '（' + hints.sbHint + '）；helper 帧 ' + range + '（' + syncFrame.size + ' B）位于 B 栈帧下方，SP = FP。',
        bPhrase + '。',
        heapPhrase + '。',
        'A 的 FP 仍在 heap ' + aFp + '；caller=' + (syncFrame.callerLabel || 'A') + '；跨区普通 C 调用（heap → stack）。'
      ];
      if (gdb.savedR7 != null || gdb.savedLr != null) {
        helperParts.push(' GDB：saved r7=' + formatAddr(gdb.savedR7) + '（[' + formatAddr(gdb.savedR7Slot) + ']）、saved lr=' +
          formatAddr(gdb.savedLr) + '（[' + formatAddr(gdb.savedLrSlot) + ']）→ 返回 ' + formatAddr(gdb.returnAddr) + '。');
      }
      return {
        tone: 'helper',
        badge: 'SP = FP · 同步调用（跨区 caller）',
        text: helperParts.join(''),
        spRegion: 'stack',
        fpRegion: 'stack'
      };
    }

    if (hints.tone === 'equal') {
      var eqText = readout + bPhrase + '。' + heapPhrase + '。';
      if (sb !== null && hints.belowBase > 0) {
        eqText += 'stack_base ' + formatAddr(sb) + '（' + hints.sbHint + '），SP 低于它 ' + hints.belowBase + ' B（' +
          formatHexValue(hints.belowBase) + '）。';
      }
      if (step.running && taskMode(step.running, ctx) === 'static') {
        var sysTask = ctx.tasks[step.running] || {};
        var sysAddr = /0x[0-9A-Fa-f]+/.exec(String(sysTask.tcb || sysTask.boot || ''));
        eqText += ' system 使用静态 TCB' + (sysAddr ? ' ' + sysAddr[0] : '') + '，LoopHook 栈帧在共享栈。';
      }
      return {
        tone: 'equal',
        badge: 'SP = FP',
        text: eqText,
        spRegion: 'stack',
        fpRegion: 'stack'
      };
    }

    // same-stack B (FP = SP + 8) or other small separation
    var minorText = readout + 'FP 比 SP 高 ' + hints.absDelta + ' B（' + formatHexValue(hints.absDelta) + '），B 栈帧满足 FP = SP + 8 B。' +
      bPhrase + '；' + heapPhrase + '；stack_base = ' + formatAddr(sb) + '（' + hints.sbHint + '）。';
    return {
      tone: 'minor',
      badge: 'SP ≠ FP',
      text: minorText,
      spRegion: 'stack',
      fpRegion: 'stack'
    };
  }

  /* ---- statics / bootstrap migration ---- */

  function staticStateKind(raw) {
    if (raw == null || raw === '—') return 'unused';
    if (/stale|已迁/.test(String(raw))) return 'stale';
    return 'active';
  }

  function mutableBootTasks(ctx) {
    return ctx.taskOrder.filter(function (key) {
      var task = ctx.tasks[key];
      return !!(task && task.boot && task.wrapper);
    });
  }

  function computeMigrationEvents(ctx) {
    var events = [];
    var mutable = mutableBootTasks(ctx);
    var prev = null;
    ctx.steps.forEach(function (step, index) {
      if (prev) {
        mutable.forEach(function (taskKey) {
          var before = staticStateKind(prev.staticState ? prev.staticState[taskKey] : undefined);
          var after = staticStateKind(step.staticState ? step.staticState[taskKey] : undefined);
          if (before !== 'stale' && after === 'stale') {
            events.push({ stepId: step.id, stepIndex: index, task: taskKey });
          }
        });
      }
      prev = step;
    });
    return events;
  }

  function staticTaskForItem(item, ctx) {
    for (var i = 0; i < ctx.taskOrder.length; i += 1) {
      var key = ctx.taskOrder[i];
      var boot = ctx.tasks[key] && ctx.tasks[key].boot;
      if (typeof boot !== 'string') continue;
      if (item.addr && boot.indexOf(item.addr) !== -1) return key;
      if (item.name && boot.indexOf(item.name) !== -1) return key;
    }
    return null;
  }

  function staticRowState(item, step, ctx) {
    var arena = ctx.meta.heapArena || {};
    var heap = step.heap || { current: 0, peak: 0 };
    var itemAddr = String(item.addr || '').toLowerCase();

    // g_heap arena row
    if (isNum(arena.base) && itemAddr === formatAddr(arena.base).toLowerCase()) {
      return {
        taskKey: null,
        kind: 'arena',
        pill: heap.current > 0 ? '已用 ' + heap.current + ' B' : '空闲',
        pillClass: 'arena',
        raw: '',
        currentText: 'g_heap 64 KiB（' + formatAddr(arena.base) + '..' + formatAddr(arena.end) + '）；used span ' +
          formatAddr(arena.usedStart) + '..' + formatAddr(arena.usedEnd) + '（' + arena.usedBytes + ' B）；当前 ' +
          heap.current + ' B / 峰值 ' + heap.peak + ' B'
      };
    }

    var taskKey = staticTaskForItem(item, ctx);
    if (taskKey && taskMode(taskKey, ctx) === 'fast-static') {
      var raw = step.staticState && step.staticState[taskKey] != null ? String(step.staticState[taskKey]) : '—';
      var kind = staticStateKind(raw);
      var pill = kind === 'stale' ? 'STALE' : (kind === 'active' ? '生效中' : '未使用');
      var currentText = kind === 'unused'
        ? '—（尚未使用）'
        : (kind === 'stale' && raw === 'stale' ? 'stale（bootstrap 已失效，不再引用）' : raw);
      return {
        taskKey: taskKey,
        kind: kind,
        pill: pill,
        pillClass: kind,
        raw: raw,
        currentText: currentText
      };
    }
    if (taskKey && taskMode(taskKey, ctx) === 'static') {
      var running = step.running === taskKey;
      return {
        taskKey: taskKey,
        kind: running ? 'current' : 'resident',
        pill: running ? '运行中' : '常驻',
        pillClass: running ? 'resident' : 'resident',
        raw: '',
        currentText: running
          ? '当前运行：LoopHook 栈帧在共享栈，TCB 静态常驻（不参与迁移）'
          : '静态 TCB 常驻 .bss，不参与迁移'
      };
    }
    // other statics, e.g. g_sink (sync_helper write-back)
    if (item.note && /sync_helper/i.test(item.note)) {
      var helper = helperState(step, ctx);
      var helperStep = helperStepId(ctx);
      var helperName = helperLabel(ctx);
      if (helper.present.length) {
        return {
          taskKey: null,
          kind: 'used',
          pill: (helperStep || 'helper') + ' 写回',
          pillClass: 'used',
          raw: '',
          currentText: helperName + ' 写回用静态变量（' + (helperStep || 'helper 步') + ' 写入；非 TCB，不参与迁移）'
        };
      }
      return {
        taskKey: null,
        kind: 'resident',
        pill: '常驻',
        pillClass: 'resident',
        raw: '',
        currentText: '常驻静态变量（非 TCB；sync_helper 写回用）'
      };
    }
    return {
      taskKey: null,
      kind: 'resident',
      pill: '常驻',
      pillClass: 'resident',
      raw: '',
      currentText: '常驻静态区（非 TCB；不参与迁移）'
    };
  }

  function buildStaticsView(step, ctx) {
    var rows = ctx.statics.map(function (item) {
      return Object.assign({ item: item }, staticRowState(item, step, ctx));
    });
    var mutable = mutableBootTasks(ctx);
    var migrated = mutable.filter(function (taskKey) {
      return staticStateKind(step.staticState ? step.staticState[taskKey] : undefined) === 'stale';
    });
    var tasksState = mutable.map(function (taskKey) {
      var raw = step.staticState ? step.staticState[taskKey] : '—';
      return { task: taskKey, kind: staticStateKind(raw), raw: raw };
    });
    return {
      rows: rows,
      migratedCount: migrated.length,
      total: mutable.length,
      migratedTasks: migrated,
      tasksState: tasksState,
      events: computeMigrationEvents(ctx)
    };
  }

  function stepSummary(step, ctx) {
    var states = (step && step.states) || {};
    var parts = [];
    ctx.taskOrder.forEach(function (key) {
      var value = states[key];
      if (!value || value === '—' || value === 'IDLE' || value === 'BLOCKED') return;
      parts.push({ task: key, state: value });
    });
    if (!parts.length) {
      ctx.taskOrder.forEach(function (key) {
        var value = states[key];
        if (value && value !== '—') parts.push({ task: key, state: value });
      });
    }
    return parts;
  }

  function buildViewModel(step, ctx) {
    var present = getStepFrames(step, ctx);
    var stackFrames = present.filter(function (frame) { return frame.region === 'stack'; });
    var heapFrames = present.filter(function (frame) { return frame.region === 'heap'; });
    var presentIds = present.map(function (frame) { return frame.id; });
    var presentSet = new Set(presentIds);
    var activeFrame = present.find(function (frame) { return frame.id === step.activeFrame; }) || null;
    var hints = buildAddressHints(step, ctx, present);
    var alert = buildSpFpAlert(step, ctx, hints);
    var caller = callerLinks(step, ctx);
    var tcbInfo = currentTcbInfo(step, ctx, present);
    var activeRegion = activeFrame ? activeFrame.region : 'none';
    var stackCurrentTcbFrameId = (tcbInfo.region === 'stack' || tcbInfo.region === 'static') ? tcbInfo.frameId : null;
    var currentHeapBlockId = tcbInfo.region === 'heap' ? tcbInfo.blockId : null;
    var activeBlockId = activeFrame && activeFrame.region === 'heap' ? activeFrame.blockId : null;

    var minLow = stackFrames.length
      ? Math.min.apply(null, stackFrames.map(function (frame) { return frame.low; }))
      : ctx.meta.stackLow;
    var freeTop = ctx.layout.yOf(minLow);
    var freeHeight = Math.max(0, ctx.layout.yOf(ctx.meta.stackLow) - freeTop);

    var exitedTasks = ctx.taskOrder.filter(function (key) {
      return step.states && step.states[key] === 'EXIT';
    });
    var stackExitedTasks = exitedTasks.filter(function (key) {
      return ctx.frames.some(function (frame) {
        return frame.task === key && frame.region === 'stack' && frame.kind !== 'sync';
      });
    });
    var helper = helperState(step, ctx);

    var tcbByTask = {};
    var creatorByTask = {};
    ctx.taskOrder.forEach(function (key) {
      tcbByTask[key] = tcbLocation(key, step, ctx, tcbInfo);
      creatorByTask[key] = creatorOf(key, ctx);
    });

    var waitStates = {};
    ctx.waitables.forEach(function (waitable) {
      var raw = step.waits ? step.waits[waitable.task] : null;
      waitStates[waitable.id] = parseWaitState(raw == null ? '—' : raw);
    });

    var heap = step.heap || { current: 0, peak: 0, live: [], freed: [] };

    return {
      step: step,
      present: present,
      stackFrames: stackFrames,
      heapFrames: heapFrames,
      presentIds: presentIds,
      presentSet: presentSet,
      activeFrame: activeFrame,
      activeRegion: activeRegion,
      activeBlockId: activeBlockId,
      hints: hints,
      alert: alert,
      caller: caller,
      callerStates: caller.states,
      tcbInfo: tcbInfo,
      stackCurrentTcbFrameId: stackCurrentTcbFrameId,
      currentHeapBlockId: currentHeapBlockId,
      minLow: minLow,
      freeTop: freeTop,
      freeHeight: freeHeight,
      exitedTasks: exitedTasks,
      stackExitedTasks: stackExitedTasks,
      helper: helper,
      helperRetired: helper.retired,
      heap: heap,
      notify: parseNotify(step.notify),
      tcbByTask: tcbByTask,
      creatorByTask: creatorByTask,
      waitStates: waitStates,
      summary: stepSummary(step, ctx),
      statics: buildStaticsView(step, ctx)
    };
  }

  function getStepView(scenario, stepOrId) {
    var ctx = buildIndex(scenario);
    var step = null;
    if (typeof stepOrId === 'string') step = ctx.stepMap.get(stepOrId);
    else if (typeof stepOrId === 'number') step = ctx.steps[stepOrId];
    else if (stepOrId && typeof stepOrId === 'object') step = stepOrId;
    if (!step) return null;
    return buildViewModel(step, ctx);
  }

  function buildTableRows(ctx) {
    return ctx.steps.map(function (step, index) {
      return {
        index: index,
        id: step.id,
        short: step.short || '',
        title: step.title || '',
        running: step.running || '—',
        activeFrame: step.activeFrame || '',
        states: step.states || {},
        waits: step.waits || {},
        flags: step.flags || {},
        sp: step.sp,
        fp: step.fp,
        sb: step.sb == null ? null : step.sb,
        tcb: step.tcb || '—',
        frames: Array.isArray(step.frames) ? step.frames.slice() : [],
        heap: step.heap || { current: 0, peak: 0, live: [], freed: [] },
        notify: step.notify || null,
        event: step.event || '',
        detail: step.detail || '',
        key: step.key || null
      };
    });
  }

  function computePointerOffsets(ySp, yFp, plotHeight) {
    var OFFSET = 24;
    var THRESHOLD = 52;
    var MIN_CENTER = 20;
    var MAX_CENTER = plotHeight - 22;
    if (Math.abs(yFp - ySp) >= THRESHOLD) return { sp: 0, fp: 0 };
    var mid = (ySp + yFp) / 2;
    var upper = ySp <= yFp ? 'sp' : 'fp';
    var lower = upper === 'sp' ? 'fp' : 'sp';
    var upperCenter = mid - OFFSET;
    var lowerCenter = mid + OFFSET;
    if (upperCenter < MIN_CENTER) {
      var shiftDown = MIN_CENTER - upperCenter;
      upperCenter += shiftDown;
      lowerCenter += shiftDown;
    }
    if (lowerCenter > MAX_CENTER) {
      var shiftUp = lowerCenter - MAX_CENTER;
      upperCenter -= shiftUp;
      lowerCenter -= shiftUp;
    }
    var result = { sp: 0, fp: 0 };
    result[upper] = upperCenter - (upper === 'sp' ? ySp : yFp);
    result[lower] = lowerCenter - (lower === 'sp' ? ySp : yFp);
    return result;
  }

  function validateScenario(ctx) {
    var issues = [];
    var meta = ctx.meta || {};
    var arena = meta.heapArena || {};
    var top = meta.stackTop;
    var low = meta.stackLow;

    if (meta.mode !== 'heap-stack') issues.push('meta.mode 应为 heap-stack');
    if (!isNum(top) || !isNum(low) || top <= low) issues.push('meta.stackTop / stackLow 无效');
    if (!ctx.steps.length) issues.push('scenario.steps 为空');
    if (!isNum(arena.base) || !isNum(arena.end) || arena.end <= arena.base) issues.push('meta.heapArena 无效');
    if (ctx.heapBlocks.length !== 4) issues.push('heapBlocks 数量应为 4，实际 ' + ctx.heapBlocks.length);
    if (ctx.allocEvents.length !== 8) issues.push('allocEvents 数量应为 8，实际 ' + ctx.allocEvents.length);
    if (ctx.callers.length !== 4) issues.push('callers 数量应为 4，实际 ' + ctx.callers.length);

    ctx.frames.forEach(function (frame) {
      if (!isNum(frame.low) || !isNum(frame.high) || frame.high <= frame.low) {
        issues.push('frame ' + frame.id + ': low/high 无效');
      }
      if (frame.region === 'stack') {
        if (isNum(low) && frame.low < low) issues.push('stack frame ' + frame.id + ': low 低于 stackLow');
        if (isNum(top) && frame.high > top) issues.push('stack frame ' + frame.id + ': high 高于 stackTop');
      } else if (frame.region === 'heap') {
        if (isNum(arena.base) && frame.low < arena.base) issues.push('heap frame ' + frame.id + ': low 低于 arena');
        if (isNum(arena.end) && frame.high > arena.end) issues.push('heap frame ' + frame.id + ': high 高于 arena');
        var block = ctx.blockMap.get(frame.blockId);
        if (!block || block.kind !== 'frame') issues.push('heap frame ' + frame.id + ': block 映射无效');
      } else {
        issues.push('frame ' + frame.id + ': region 无效');
      }
      if (frame.caller) {
        var callerFrame = ctx.frameMap.get(frame.caller);
        if (!callerFrame) issues.push('frame ' + frame.id + ': caller ' + frame.caller + ' 不存在');
        else if (callerFrame.task !== frame.task) issues.push('frame ' + frame.id + ': caller 跨任务');
      }
    });

    ctx.heapBlocks.forEach(function (block) {
      if (!isNum(block.blockLow) || !isNum(block.blockHigh) || block.blockHigh <= block.blockLow) {
        issues.push('heap block ' + block.id + ': 地址无效');
      }
      if (block.kind === 'tcb' && !isNum(block.tcbAddr)) issues.push('heap block ' + block.id + ': 缺少 tcbAddr');
      if (isNum(block.payloadLow) && block.payloadLow !== block.blockLow + 8) issues.push('heap block ' + block.id + ': payloadLow 应为 blockLow+8');
      if (block.kind === 'frame') {
        if (!isNum(block.frameLow) || !isNum(block.frameHigh)) issues.push('heap block ' + block.id + ': 缺少 frame 范围');
        if (isNum(block.payloadLow) && block.frameLow !== block.payloadLow) issues.push('heap block ' + block.id + ': 帧应从 payloadLow 开始');
        if (isNum(block.payloadHigh) && block.callerHigh !== block.payloadHigh) issues.push('heap block ' + block.id + ': caller 应在 payload 高地址端');
        if (isNum(block.frameHigh) && isNum(block.callerLow) && block.frameHigh !== block.callerLow) issues.push('heap block ' + block.id + ': 帧/caller 不连续');
        if (isNum(block.frameHigh) && isNum(block.frameLow) && block.frameHigh - block.frameLow !== block.frameSize) issues.push('heap block ' + block.id + ': 帧大小不符');
        if (isNum(block.callerHigh) && isNum(block.callerLow) && block.callerHigh - block.callerLow !== 8) issues.push('heap block ' + block.id + ': caller 应为 8 B');
        if (isNum(block.fp) && isNum(block.frameLow) && block.fp !== block.frameLow + 8) issues.push('heap block ' + block.id + ': entry/A FP 应为 frameLow+8');
        var mapped = ctx.frameMap.get(block.id === 'entry_frame' ? 'entry' : (block.id === 'a_frame' ? 'A' : ''));
        if (mapped && (mapped.low !== block.frameLow || mapped.high !== block.frameHigh || mapped.fp !== block.fp)) issues.push('heap block ' + block.id + ': 帧对象与块范围不一致');
        var startup = ctx.callers.find(function (c) { return c.kind === 'startup' && c.to === block.task; });
        if (startup && (startup.fromAddr !== block.callerLow || startup.fromSize !== 8 || startup.fromRegion !== 'heap')) issues.push('heap block ' + block.id + ': startup caller 与 caller 段不一致');
      }
    });

    ctx.steps.forEach(function (step, idx) {
      var heap = step.heap || {};
      if (!isNum(heap.current) || heap.current < 0) issues.push(step.id + ': heap current 无效');
      if (!isNum(heap.peak) || heap.peak < 0) issues.push(step.id + ': heap peak 无效');
      var live = heap.live || [];
      var freed = heap.freed || [];
      var liveSum = 0;
      live.forEach(function (id) {
        var block = ctx.blockMap.get(id);
        if (!block) { issues.push(step.id + ': live heap block 不存在 ' + id); return; }
        liveSum += block.blockSize || 0;
        if (freed.indexOf(id) !== -1) issues.push(step.id + ': block ' + id + ' 同时 live/freed');
      });
      if (liveSum !== heap.current) issues.push(step.id + ': heap current ' + heap.current + ' != live sum ' + liveSum);
      var expectedPeak = Math.max.apply(null, ctx.steps.slice(0, idx + 1).map(function (s) {
        return (s.heap && s.heap.current) || 0;
      }));
      if (expectedPeak !== heap.peak) issues.push(step.id + ': heap peak ' + heap.peak + ' != ' + expectedPeak);
      if (!Array.isArray(step.frames)) { issues.push(step.id + ': frames 不是数组'); return; }
      if (step.frames.indexOf(step.activeFrame) === -1) issues.push(step.id + ': activeFrame 不在 frames 中');
      var present = step.frames.map(function (id) { return ctx.frameMap.get(id); }).filter(Boolean);
      if (present.length !== step.frames.length) issues.push(step.id + ': 存在未知 frame');
      var active = ctx.frameMap.get(step.activeFrame);
      if (active && active.fp !== step.fp) issues.push(step.id + ': active frame fp != step.fp');
      if (!(step.sp >= low && step.sp <= top)) issues.push(step.id + ': SP 不在 stack 范围');
      if (step.sb !== null && step.sb !== undefined && !(step.sb >= low && step.sb <= top)) issues.push(step.id + ': sb 不在 stack 范围');
      if (active) {
        if (active.region === 'heap') {
          if (!(step.fp >= arena.usedStart && step.fp < arena.usedEnd)) issues.push(step.id + ': heap FP 超出 used span');
          if (step.fp < active.low || step.fp >= active.high) issues.push(step.id + ': heap FP 不在 active frame 内');
        } else if (active.region === 'stack') {
          if (!(step.fp >= low && step.fp <= top)) issues.push(step.id + ': stack FP 超出栈范围');
        }
      }
      present.forEach(function (frame) {
        if (frame.region === 'heap') {
          var block = ctx.blockMap.get(frame.blockId);
          if (!block) issues.push(step.id + ': heap frame ' + frame.id + ' block 不存在');
          else if (live.indexOf(block.id) === -1) issues.push(step.id + ': heap frame ' + frame.id + ' block 未 live');
        }
      });
      ctx.taskOrder.forEach(function (key) {
        if (!step.states || !(key in step.states)) issues.push(step.id + ': states 缺少 ' + key);
      });
      // caller definitions: never cross-task; no entry→A / A→B creation arrows
      var states = buildCallerLinkStates(step, ctx);
      states.forEach(function (s) {
        if (s.toFrame && s.task !== s.toFrame.task) issues.push(step.id + ': caller ' + s.id + ' 跨任务');
      });
      stateColsGuard(step, ctx, issues);
    });

    ctx.callers.forEach(function (def) {
      var to = ctx.frameMap.get(def.to);
      if (!to) issues.push('caller ' + def.id + ': 目标 frame 不存在 ' + def.to);
      else if (to.region !== def.toRegion) issues.push('caller ' + def.id + ': toRegion 不一致');
      var nt = ctx.tasks[to ? to.task : ''];
      if (!nt) issues.push('caller ' + def.id + ': 目标任务不存在');
    });

    return { issues: issues, migration: computeMigrationEvents(ctx) };
  }

  function stateColsGuard(step, ctx, issues) {
    // B must not own heap blocks; Async heap tasks must not own stack frames.
    ctx.frames.forEach(function (frame) {
      if (!frame.task) return;
      var mode = taskMode(frame.task, ctx);
      if (frame.region === 'heap' && mode !== 'async-heap') issues.push(step.id + ': 非 Async 任务 ' + frame.task + ' 出现 heap 帧');
      // A stack frame owned (task) by an Async task is only allowed for the ordinary C helper frame.
      if (frame.region === 'stack' && mode === 'async-heap' && frame.kind !== 'sync') issues.push(step.id + ': Async 任务 ' + frame.task + ' 出现 stack 帧');
    });
  }

  /* ------------------------------------------------------------------------
   * 3. Application state & DOM bootstrap
   * ---------------------------------------------------------------------- */

  var state = {
    scenario: null,
    ctx: null,
    index: 0,
    prevStep: null,
    playing: false,
    speed: 1,
    loop: false,
    timer: null,
    reducedMotion: false,
    initialized: false,
    frameEls: new Map(),
    frameExitTimers: new Map(),
    frameEnterTimers: new WeakMap(),
    cardEls: new Map(),
    waitEls: new Map(),
    flagEls: new Map(),
    staticEls: new Map(),
    timelineEls: [],
    tableRows: new Map(),
    callerEls: new Map(),
    callerDefs: [],
    staticRows: [],
    tickDefs: [],
    tickEls: {},
    laneTickEls: {},
    heapMap: { blockEls: new Map(), fpMarker: null, fpIdle: null, fpLine: null },
    heapLedger: { curveEls: [], eventEls: [] },
    els: {},
    stack: {}
  };

  var SPEED_BUTTONS = [];
  var FLAG_NAMES = [];

  function $(id) {
    return document.getElementById(id);
  }

  function cacheEls() {
    state.els = {
      app: $('app'),
      main: $('main'),
      brandTags: $('brand-tags'),
      pageTitle: $('page-title'),
      pageSubtitle: $('page-subtitle'),
      pageMeasured: $('page-measured'),
      btnReset: $('btn-reset'),
      btnPrev: $('btn-prev'),
      btnPlay: $('btn-play'),
      btnNext: $('btn-next'),
      playIcon: $('play-icon'),
      playLabel: $('play-label'),
      chkLoop: $('chk-loop'),
      stepCounter: $('step-counter'),
      playbackState: $('playback-state'),
      stepProgress: $('step-progress'),
      progressFill: $('progress-fill'),
      taskCards: $('task-cards'),
      allocNote: $('alloc-note'),
      readyQueue: $('ready-queue'),
      callerNote: $('caller-note'),
      stackStepId: $('stack-step-id'),
      stackStepTitle: $('stack-step-title'),
      stackRunning: $('stack-running'),
      stackActiveFrame: $('stack-active-frame'),
      stackReadout: $('stack-readout'),
      readoutSp: $('readout-sp'),
      readoutSpHint: $('readout-sp-hint'),
      readoutSpRegion: $('readout-sp-region'),
      readoutFp: $('readout-fp'),
      readoutFpHint: $('readout-fp-hint'),
      readoutFpRegion: $('readout-fp-region'),
      readoutSb: $('readout-sb'),
      readoutSbHint: $('readout-sb-hint'),
      readoutHeap: $('readout-heap'),
      readoutHeapHint: $('readout-heap-hint'),
      readoutTcb: $('readout-tcb'),
      readoutTcbRegion: $('readout-tcb-region'),
      readoutActiveFrame: $('readout-active-frame'),
      readoutActiveRegion: $('readout-active-region'),
      spAlert: $('sp-alert'),
      spAlertBadge: $('sp-alert-badge'),
      spAlertText: $('sp-alert-text'),
      heapMapSection: $('heap-map-section'),
      heapSummary: $('heap-summary'),
      heapMapHint: $('heap-map-hint'),
      heapMapScroll: $('heap-map-scroll'),
      heapMap: $('heap-map'),
      heapMapLegend: $('heap-map-legend'),
      heapPresentBlocks: $('heap-present-blocks'),
      stackMapSection: $('stack-map-section'),
      stackScrollHint: $('stack-scroll-hint'),
      stackScroll: $('stack-scroll'),
      stackStage: $('stack-stage'),
      presentFrames: $('present-frames'),
      callerLegend: $('caller-legend'),
      stackNotes: $('stack-notes'),
      heapTitle: $('heap-title'),
      heapPeakPill: $('heap-peak-pill'),
      heapLedger: $('heap-ledger'),
      staticTitle: $('static-title'),
      migrationSummary: $('migration-summary'),
      staticList: $('static-list'),
      migrationNote: $('migration-note'),
      waitTitle: $('wait-title'),
      notifyBox: $('notify-box'),
      waitableList: $('waitable-list'),
      waitNote: $('wait-note'),
      syncNote: $('sync-note'),
      flagGrid: $('flag-grid'),
      readyQueueSide: $('ready-queue-side'),
      timelineScroll: $('timeline-scroll'),
      timeline: $('timeline'),
      eventCard: $('event-card'),
      tableWrap: $('table-wrap'),
      legendContent: $('legend-content'),
      footerMeasured: $('footer-measured'),
      footerHeap: $('footer-heap'),
      stepAnnouncer: $('step-announcer'),
      readoutItemSp: $('readout-item-sp'),
      readoutItemFp: $('readout-item-fp'),
      readoutItemHeap: $('readout-item-heap')
    };
  }

  function showFatal(message) {
    var app = $('app');
    var box = document.createElement('div');
    box.className = 'fatal-error';
    box.setAttribute('role', 'alert');
    box.innerHTML = message;
    if (app && app.parentNode) app.parentNode.insertBefore(box, app);
    else document.body.appendChild(box);
    if (app) app.hidden = true;
  }

  /* ---------------------------- header -------------------------------- */

  function initHeader() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var title = meta.title || '共享栈多任务运行时 · 堆+栈版';
    var subtitle = meta.subtitle || '';
    var measured = meta.measured || '';
    var peak = isNum(meta.heapPeak) ? meta.heapPeak : 0;
    var heapTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'async-heap'; });
    var fastTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'fast-static'; });
    var staticTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'static'; });

    document.title = title;
    state.els.pageTitle.textContent = title;
    state.els.pageSubtitle.textContent = subtitle;
    state.els.pageMeasured.textContent = measured;
    state.els.footerMeasured.textContent = measured || 'H750 实测';
    if (state.els.footerHeap) {
      state.els.footerHeap.textContent = 'heap 峰值 ' + formatBytes(peak) + ' / 最终 ' +
        formatBytes(isNum(meta.heapFinal) ? meta.heapFinal : 0);
    }
    state.els.heapPeakPill.textContent = 'peak ' + formatBytes(peak);

    var tags = [
      { text: 'Async heap TCB/帧', cls: 'tag--accent' },
      { text: 'AsyncFast ' + (fastTasks.map(function (k) { return taskLabel(k, ctx); }).join('/') || 'B') + ' 栈 TCB/帧', cls: '' },
      { text: 'ASYNC_ENABLE_HEAP=1', cls: 'tag--heap' },
      { text: 'heap peak ' + formatBytes(peak), cls: 'tag--muted' }
    ];
    if (/H750/i.test(measured)) tags.push({ text: 'H750 实测', cls: 'tag--muted' });
    else if (measured) tags.push({ text: '实测数据', cls: 'tag--muted' });
    state.els.brandTags.innerHTML = tags.map(function (tag) {
      return '<span class="tag ' + tag.cls + '">' + escapeHtml(tag.text) + '</span>';
    }).join('');
  }

  /* --------------------------- task cards ----------------------------- */

  function initTaskCards() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var html = '';

    ctx.taskOrder.forEach(function (taskKey) {
      var task = ctx.tasks[taskKey] || {};
      var color = colorFor(taskKey, ctx);
      var alloc = taskAllocInfo(taskKey, ctx);
      var creator = creatorOf(taskKey, ctx);
      var callerBase = callerBaseName(task.caller);
      var creatorHtml = '—';
      if (creator) {
        creatorHtml = '<span class="creator-name">' + escapeHtml(creator.creator) + '</span>';
        if (creator.via === 'Async_Start') creatorHtml += ' <span class="via">Async_Start</span>';
        if (callerBase && creator.creator !== callerBase) creatorHtml += ' <span class="neq">≠ caller</span>';
      }
      var waitHtml = task.waitCond
        ? '<code>' + escapeHtml(task.waitCond) + '</code><span class="wait-pill wait-pill--none" data-role="wait-pill">—</span>'
        : '—';
      var allocHtml = '<span class="alloc-tag alloc-tag--' + escapeHtml(alloc.tagClass) + '">' + escapeHtml(alloc.tag) + '</span>' +
        ' <span class="alloc-detail">' + escapeHtml(alloc.detail) + '</span>';

      html += '<article class="task-card" data-task="' + escapeHtml(taskKey) + '" data-state="—" data-tcb-kind="none" data-allocation="' + escapeHtml(alloc.mode) + '" title="' +
        escapeHtml(task.desc || task.role || '') + '" ' +
        'style="--task-color:' + escapeHtml(color) + '; --task-bg:' + hexToRgba(color, 0.09) + '; --task-border:' + hexToRgba(color, 0.4) + '">' +
        '<div class="task-card__head">' +
          '<span class="task-card__dot" aria-hidden="true"></span>' +
          '<span class="task-card__name">' + escapeHtml(task.label || taskKey) + '</span>' +
          '<span class="task-card__role">' + escapeHtml(task.role || '') + '</span>' +
          '<span class="chip chip--none" data-role="state-chip">—</span>' +
        '</div>' +
        '<dl class="task-card__meta">' +
          '<dt>TCB</dt><dd data-role="tcb"></dd>' +
          '<dt>分配</dt><dd data-role="alloc">' + allocHtml + '</dd>' +
          '<dt>caller</dt><dd data-role="caller">' + escapeHtml(task.caller || '—') + '</dd>' +
          '<dt>创建者</dt><dd data-role="creator">' + creatorHtml + '</dd>' +
          '<dt>等待</dt><dd data-role="wait">' + waitHtml + '</dd>' +
        '</dl>' +
        (task.desc ? '<p class="task-card__desc">' + escapeHtml(task.desc) + '</p>' : '') +
      '</article>';
    });

    state.els.taskCards.innerHTML = html;
    state.cardEls.clear();
    state.els.taskCards.querySelectorAll('.task-card').forEach(function (card) {
      state.cardEls.set(card.dataset.task, {
        card: card,
        chip: card.querySelector('[data-role="state-chip"]'),
        tcb: card.querySelector('[data-role="tcb"]'),
        waitPill: card.querySelector('[data-role="wait-pill"]')
      });
    });

    // Mixed-allocation summary (data-driven)
    var heapTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'async-heap'; });
    var fastTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'fast-static'; });
    var staticTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'static'; });
    var hostTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'host'; });
    var bKey = activeFastTask(ctx);
    var bBoot = bKey ? (/^([^\s（(]+)/.exec(String(ctx.tasks[bKey].boot || '')) || [])[1] : null;
    var bWrapper = bKey ? wrapperNameForTask(bKey, ctx) : null;
    var syncLabels = unique(ctx.frames.filter(function (f) { return f.kind === 'sync'; }).map(function (f) { return f.label; }));
    var helperStep = helperStepId(ctx);
    var allocParts = [];
    if (heapTasks.length) {
      allocParts.push('<b>' + escapeHtml(heapTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ')) +
        '</b> 为 Async：heap TCB + heap 帧（帧块内含 8 B AsyncTaskStartup caller 帧，root；不占栈帧）');
    }
    if (fastTasks.length) {
      allocParts.push('<b>' + escapeHtml(fastTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ')) +
        '</b> 为 FastStatic：静态 <code>' + escapeHtml(bBoot || 'g_boot') + '</code> → <code>' + escapeHtml(bWrapper || 'wrapper') +
        '</code> 栈 TCB + 栈帧（不占 heap）');
    }
    if (staticTasks.length) {
      allocParts.push('<b>' + escapeHtml(staticTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ')) +
        '</b> 为静态 TCB（无 wrapper/TCB 栈帧，运行时占 24 B 共享栈帧）');
    }
    if (hostTasks.length) {
      allocParts.push('<b>' + escapeHtml(hostTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ')) + '</b> 为宿主栈帧');
    }
    if (syncLabels.length) {
      allocParts.push('<code>' + escapeHtml(syncLabels.join('/')) + '</code> 为普通 C 栈帧（' + escapeHtml(helperStep || 'helper 步') +
        '，位于 ' + escapeHtml(bKey ? taskLabel(bKey, ctx) : 'B') + ' 帧下方；无 TCB/迁移/堆分配）');
    }
    state.els.allocNote.innerHTML = '<strong>混合分配：</strong>' + allocParts.join('；') + '。heap 峰值 ' +
      escapeHtml(formatBytes(isNum(meta.heapPeak) ? meta.heapPeak : 0)) + '，最终 ' +
      escapeHtml(formatBytes(isNum(meta.heapFinal) ? meta.heapFinal : 0)) + '。';

    // Creation vs caller note (meta.callerNote + derived creation pairs)
    var pairs = buildCreationPairs(ctx);
    var pairHtml = pairs.map(function (pair) {
      return '<b>' + escapeHtml(pair.creator) + '</b> 创建 <b>' + escapeHtml(pair.task) + '</b> 但不是 ' +
        escapeHtml(pair.task) + ' 的 caller（' + escapeHtml(pair.task) + ' 的 caller 是 <code>' +
        escapeHtml(pair.caller) + '</code>）';
    }).join('；');
    var callerNoteText = meta.callerNote
      ? String(meta.callerNote)
      : '创建关系 ≠ caller：main 创建 entry，entry 创建 A，A 创建 B；entry/A 的 caller 是各自 8 B AsyncTaskStartup caller 帧（heap root），B 的 caller 是 wrapper_B（栈 root），helper 的 caller 是 A（跨区普通 C 调用）。';
    state.els.callerNote.innerHTML = '<strong>Caller 口径：</strong>' + escapeHtml(callerNoteText) +
      (pairHtml ? '<br><span class="caller-pairs">创建对：' + pairHtml + '。</span>' : '');
  }

  /* --------------------------- stack stage ---------------------------- */

  function initStackStage() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var layout = ctx.layout;
    var stage = state.els.stackStage;
    var stackMapHint = $('stack-map-hint');
    if (stackMapHint) {
      stackMapHint.innerHTML = '高地址在上 · 向下增长<br>' + escapeHtml(formatAddr(meta.stackLow) + '..' + formatAddr(meta.stackTop));
    }

    stage.style.setProperty('--plot-h', layout.plotHeight + 'px');
    stage.classList.add('is-initializing');
    stage.dataset.range = String(layout.range);
    stage.dataset.rangeLow = formatAddr(meta.stackLow);
    stage.dataset.rangeTop = formatAddr(meta.stackTop);

    // address ticks: stackTop / stackBase / stackLow (deduplicated)
    state.tickDefs = [];
    var seen = new Set();
    [
      { key: 'top', addr: meta.stackTop, name: 'stackTop' },
      { key: 'base', addr: meta.stackBase, name: 'stackBase' },
      { key: 'low', addr: meta.stackLow, name: 'stackLow' }
    ].forEach(function (def) {
      if (!isNum(def.addr) || seen.has(def.addr)) return;
      seen.add(def.addr);
      state.tickDefs.push(def);
    });

    var laneTicksHtml = state.tickDefs.map(function (def) {
      return '<div class="lane-tick" data-tick="' + def.key + '" data-addr="' + escapeHtml(formatAddr(def.addr)) + '" style="top:' + layout.yOf(def.addr) + 'px"></div>';
    }).join('') + '<div class="lane-sb" id="lane-sb" hidden></div>';

    var tickElsHtml = state.tickDefs.map(function (def) {
      return '<div class="tick tick--' + def.key + '" id="tick-' + def.key + '" data-tick="' + def.key + '" data-addr="' +
        escapeHtml(formatAddr(def.addr)) + '" style="top:' + layout.yOf(def.addr) + 'px">' +
        '<span class="tick__addr">' + escapeHtml(formatAddr(def.addr)) + '</span>' +
        '<span class="tick__name">' + escapeHtml(def.name) + '</span>' +
      '</div>';
    }).join('');

    stage.innerHTML =
      '<div class="stack-gutter stack-gutter--left" id="stack-gutter-left">' +
        '<div class="spfp-bracket" id="spfp-bracket" hidden>' +
          '<div class="spfp-bracket__line"></div>' +
          '<div class="spfp-bracket__delta">' +
            '<span class="spfp-bracket__label">FP − SP</span>' +
            '<span class="spfp-bracket__hex" id="spfp-delta-hex">+0x0</span>' +
            '<span class="spfp-bracket__bytes" id="spfp-delta-bytes">0 B</span>' +
          '</div>' +
        '</div>' +
        '<div class="ptr-anchor ptr-anchor--sp" id="ptr-sp" data-marker="sp" style="top:0px">' +
          '<div class="ptr-leader" id="ptr-sp-leader" hidden></div>' +
          '<div class="ptr-label ptr-label--sp">' +
            '<div class="ptr-label__row"><span class="ptr-tag">SP</span><span class="ptr-addr" id="ptr-sp-addr">—</span></div>' +
            '<div class="ptr-label__hint" id="ptr-sp-hint">—</div>' +
          '</div>' +
          '<div class="ptr-tip" aria-hidden="true"></div>' +
        '</div>' +
        '<div class="ptr-anchor ptr-anchor--fp" id="ptr-fp" data-marker="fp" style="top:0px" hidden>' +
          '<div class="ptr-leader" id="ptr-fp-leader" hidden></div>' +
          '<div class="ptr-label ptr-label--fp">' +
            '<div class="ptr-label__row"><span class="ptr-tag">FP</span><span class="ptr-addr" id="ptr-fp-addr">—</span></div>' +
            '<div class="ptr-label__hint" id="ptr-fp-hint">—</div>' +
          '</div>' +
          '<div class="ptr-tip" aria-hidden="true"></div>' +
        '</div>' +
      '</div>' +
      '<div class="stack-col" id="stack-col">' +
        '<div class="free-region" id="free-region" hidden><div class="free-region__inner" id="free-region-inner"></div></div>' +
        '<div class="frame-layer" id="frame-layer"></div>' +
        '<div class="marker-layer" aria-hidden="true">' +
          '<div class="marker marker--sp" id="marker-sp" data-marker="sp" hidden></div>' +
          '<div class="marker marker--fp" id="marker-fp" data-marker="fp" hidden></div>' +
          '<div class="marker marker--sb" id="marker-sb" data-marker="sb" hidden></div>' +
        '</div>' +
      '</div>' +
      '<div class="caller-lane" id="caller-lane">' +
        '<div class="caller-lane__ticks" id="lane-ticks" aria-hidden="true">' + laneTicksHtml + '</div>' +
        '<div class="caller-lane__arrows" id="caller-arrows"></div>' +
      '</div>' +
      '<div class="stack-gutter stack-gutter--right" id="stack-gutter-right">' +
        tickElsHtml +
        '<div class="sb-label" id="sb-label" hidden></div>' +
        '<div class="cross-caller-pill" id="cross-caller-pill" hidden></div>' +
      '</div>';

    state.stack = {
      stage: stage,
      col: $('stack-col'),
      frameLayer: $('frame-layer'),
      markerSp: $('marker-sp'),
      markerFp: $('marker-fp'),
      markerSb: $('marker-sb'),
      ptrSp: $('ptr-sp'),
      ptrFp: $('ptr-fp'),
      ptrSpAddr: $('ptr-sp-addr'),
      ptrFpAddr: $('ptr-fp-addr'),
      ptrSpHint: $('ptr-sp-hint'),
      ptrFpHint: $('ptr-fp-hint'),
      ptrSpLeader: $('ptr-sp-leader'),
      ptrFpLeader: $('ptr-fp-leader'),
      ptrSpLabel: $('ptr-sp').querySelector('.ptr-label'),
      ptrFpLabel: $('ptr-fp').querySelector('.ptr-label'),
      bracket: $('spfp-bracket'),
      bracketHex: $('spfp-delta-hex'),
      bracketBytes: $('spfp-delta-bytes'),
      freeRegion: $('free-region'),
      freeInner: $('free-region-inner'),
      laneTicks: $('lane-ticks'),
      laneSb: $('lane-sb'),
      callerArrows: $('caller-arrows'),
      sbLabel: $('sb-label'),
      crossPill: $('cross-caller-pill')
    };
    state.tickEls = {};
    state.laneTickEls = {};
    state.tickDefs.forEach(function (def) {
      state.tickEls[def.key] = $('tick-' + def.key);
      var laneTick = state.stack.laneTicks.querySelector('[data-tick="' + def.key + '"]');
      if (laneTick) state.laneTickEls[def.key] = laneTick;
    });

    buildCallerLinks();
    buildStackNotes();
  }

  function buildCallerLinks() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var cards = ctx.callers.map(function (def) {
      var toFrame = ctx.frameMap.get(def.to) || null;
      var toLabel = toFrame ? toFrame.label : def.to;
      var taskKey = toFrame ? toFrame.task : null;
      var color = taskKey ? colorFor(taskKey, ctx) : FALLBACK_COLOR;
      var cross = def.fromRegion !== def.toRegion;
      var kindText;
      if (def.kind === 'startup') kindText = def.fromSize + ' B caller root · heap';
      else if (def.kind === 'wrapper-root') kindText = 'wrapper ' + def.fromSize + ' B · stack root';
      else if (def.kind === 'ordinary-c') kindText = '普通 C · 跨区调用';
      else kindText = def.kind;
      var regions = '<span class="region-tag region-tag--' + escapeHtml(def.fromRegion) + '">' + escapeHtml(def.fromRegion) + '</span>' +
        ' <span class="caller-link__arrow" aria-hidden="true">→</span> ' +
        '<span class="region-tag region-tag--' + escapeHtml(def.toRegion) + '">' + escapeHtml(def.toRegion) + '</span>';
      var route = '<b>' + escapeHtml(def.label) + '</b> → <b>' + escapeHtml(toLabel) + '</b>';
      return '<span class="caller-link' + (cross ? ' caller-link--cross' : '') + ' is-inactive" role="listitem" ' +
        'data-caller-id="' + escapeHtml(def.id) + '" data-kind="' + escapeHtml(def.kind) + '" data-from-region="' + escapeHtml(def.fromRegion) +
        '" data-to-region="' + escapeHtml(def.toRegion) + '" data-to="' + escapeHtml(def.to) + '" data-cross-region="' + (cross ? 'true' : 'false') +
        '" data-active="false" style="--task-color:' + escapeHtml(color) + '; --task-bg:' + hexToRgba(color, 0.08) + '; --task-border:' + hexToRgba(color, 0.4) + '" ' +
        'title="' + escapeHtml(def.note || '') + '">' +
        '<span class="caller-link__head">' + regions + '<span class="caller-link__active-tag" data-role="caller-active-tag">未生效</span></span>' +
        '<span class="caller-link__route">' + route + '</span>' +
        '<span class="caller-link__note">' + escapeHtml(def.note || '') + '</span>' +
        '<span class="caller-link__kind">' + escapeHtml(kindText) + '</span>' +
      '</span>';
    }).join('');

    var roots = Array.isArray(meta.roots) ? meta.roots : [];
    var rootHtml = roots.map(function (root) {
      return '<span class="root-chip">' + escapeHtml(root) + '</span>';
    }).join('');

    var crossDef = ctx.callers.find(function (def) { return def.fromRegion !== def.toRegion; }) || null;
    var crossTarget = crossDef ? ctx.frameMap.get(crossDef.to) : null;
    var crossHead = crossDef ? ('跨区 ' + crossDef.label + '→' + (crossTarget ? crossTarget.label : crossDef.to) + ' 单独标注') : '跨区 caller 单独标注';
    state.els.callerLegend.innerHTML =
      '<div class="caller-links-head"><b>caller 链接（' + ctx.callers.length + ' 条）</b>' +
        '<span class="hint">随帧存在过滤 · 不画创建关系箭头 · ' + escapeHtml(crossHead) + '</span></div>' +
      '<div class="caller-links" role="list">' + cards + '</div>' +
      '<div class="caller-roots"><span>执行流 root：</span>' + (rootHtml || '<span class="queue-empty">—</span>') +
        '<span class="hint">root ≠ 创建者；创建关系见左侧 Caller 口径与图例</span></div>';

    state.callerEls.clear();
    state.callerDefs = ctx.callers.slice();
    state.els.callerLegend.querySelectorAll('.caller-link').forEach(function (el) {
      state.callerEls.set(el.dataset.callerId, el);
    });
  }

  function buildStackNotes() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var gdb = meta.helperGdb || {};
    var helperName = helperLabel(ctx);
    var helperStep = helperStepId(ctx);
    var syncFrame = ctx.frames.find(function (f) { return f.kind === 'sync'; });
    var pairs = buildCreationPairs(ctx);
    var createText = pairs.map(function (p) { return p.creator + ' 创建 ' + p.task; }).join('、');
    var createArrows = pairs.map(function (p) { return p.creator + '→' + p.task; }).join('、');
    var stackRange = ctx.layout.range;
    var heapLayout = ctx.heapLayout;
    var crossIds = [];
    var nullSbIds = [];
    var bp = activeFastTask(ctx);
    var bpLabel = bp ? taskLabel(bp, ctx) : 'B';
    var bpWrap = bp ? wrapperNameForTask(bp, ctx) : 'wrapper_B';
    ctx.steps.forEach(function (step) {
      var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      if (h.fpRegion === 'heap') crossIds.push(step.id);
      if (h.sb === null) nullSbIds.push(step.id);
    });
    var notes = [
      '栈图只显示 <code>region=stack</code> 的帧（当前步骤 <code>steps[].frames</code> 过滤）；entry/A 的 heap 帧在 HEAP 块图，不在栈图中伪造 A 帧。',
      'SP 永远在 stack（包括跨区步骤：' + escapeHtml(crossIds.join('、') || '无') + '）；FP 只在 <code>activeFrame</code> 位于 stack 时画在栈图；FP 在 heap 时只画在 HEAP 图，绝不两处重复画。栈范围 ' +
        formatAddr(ctx.meta.stackLow) + '..' + formatAddr(ctx.meta.stackTop) + '（' + stackRange + ' B）；heap used span ' +
        formatAddr(heapLayout.usedStart) + '..' + formatAddr(heapLayout.usedEnd) + '（' + heapLayout.usedBytes + ' B）。',
      'caller：<code>' + escapeHtml(bpWrap) + ' → ' + escapeHtml(bpLabel) + '</code> 为栈根；<code>' +
        escapeHtml(syncFrame && syncFrame.callerLabel ? syncFrame.callerLabel : 'A') + ' → ' + escapeHtml(helperName) +
        '</code> 为跨区普通 C 调用（' + escapeHtml(helperStep || 'helper 步') + '）；<code>AsyncTaskStartup</code> 8 B caller 帧位于 entry/A 帧块内（heap root）。' +
        (createText ? '创建关系（' + escapeHtml(createText) + '）不等于 caller，因此不画 ' + escapeHtml(createArrows) + ' 的 caller 箭头。' : '')
    ];
    if (syncFrame || Object.keys(gdb).length) {
      var helperBits = [];
      if (syncFrame) helperBits.push(escapeHtml(helperName) + ' 帧 ' + formatAddr(syncFrame.low) + '..' + formatAddr(syncFrame.high) + '（' + syncFrame.size + ' B，普通 C）位于 ' + escapeHtml(bpLabel) + ' 栈帧下方；返回后释放，SP 回 stack_base');
      if (isNum(gdb.fp)) helperBits.push('GDB：helper FP=0x' + gdb.fp.toString(16).toUpperCase() + '；saved r7=' + formatAddr(gdb.savedR7) + '（[' + formatAddr(gdb.savedR7Slot) + ']）、saved lr=' + formatAddr(gdb.savedLr) + '（[' + formatAddr(gdb.savedLrSlot) + ']）→ 返回 ' + formatAddr(gdb.returnAddr));
      notes.push(helperBits.join('；') + '。');
    }
    if (crossIds.length) {
      var bPresentIds = bp ? ctx.frames.filter(function (f) {
        return f.task === bp && f.region === 'stack' && f.kind !== 'sync';
      }).map(function (f) { return f.id; }) : [];
      var crossActiveLabels = unique(crossIds.map(function (id) {
        var st = ctx.stepMap.get(id);
        return st ? taskLabel(st.running, ctx) : '';
      }).filter(Boolean));
      var crossBOverlap = crossIds.filter(function (id) {
        var st = ctx.stepMap.get(id);
        return bPresentIds.length && bPresentIds.every(function (fid) { return (st.frames || []).indexOf(fid) !== -1; });
      });
      notes.push('跨区步（' + escapeHtml(crossIds.join('、')) + '）：SP 停在 stack 边界（stack_base 或 main/start 底），FP 指向 heap 帧；' +
        escapeHtml(crossActiveLabels.join('/')) + ' 在 heap 运行。' +
        (crossBOverlap.length ? '在 ' + escapeHtml(crossBOverlap.join('、')) + '，' + escapeHtml(bpLabel) + ' 栈帧保留；后续 ' +
          escapeHtml(helperName) + ' 使用共享栈向下增长，不会覆盖 ' + escapeHtml(bpLabel) + ' 栈帧。' : ''));
    }
    if (nullSbIds.length) notes.push('stack_base 为 null 的步骤：' + escapeHtml(nullSbIds.join('、')) + '（不显示 sb 标记/标签）。');
    if (meta.syncNote) notes.push('syncNote：' + escapeHtml(meta.syncNote));
    state.els.stackNotes.innerHTML = '<ul>' + notes.map(function (note) { return '<li>' + note + '</li>'; }).join('') + '</ul>';
  }

  /* --------------------------- HEAP map ------------------------------- */

  function buildHeapBlockHtml(block, ctx) {
    var hl = ctx.heapLayout;
    var color = colorFor(block.task, ctx);
    var left = hl.xPct(block.blockLow);
    var width = hl.widthPct(block.blockSize);
    var isFrame = block.kind === 'frame';
    var headerBytes = isNum(block.payloadLow) ? block.payloadLow - block.blockLow : 8;
    var callerBytes = isFrame && isNum(block.callerHigh) && isNum(block.callerLow)
      ? block.callerHigh - block.callerLow
      : 0;
    var headPct = block.blockSize ? (headerBytes / block.blockSize) * 100 : 20;
    var callerPct = block.blockSize ? (callerBytes / block.blockSize) * 100 : 0;
    var metaText;
    var detailText;
    var callerText = '';
    if (isFrame) {
      var callerDef = ctx.callers.find(function (c) { return c.kind === 'startup' && c.to === block.task; });
      metaText = block.blockSize + ' B = ' + headerBytes + ' 头 + ' + block.frameSize + ' 帧 + ' + callerBytes + ' caller';
      detailText = 'FP=<b>' + escapeHtml(formatAddr(block.fp)) + '</b> · 帧 ' + escapeHtml(formatAddr(block.frameLow) + '..' + formatAddr(block.frameHigh)) +
        ' · caller ' + escapeHtml(formatAddr(block.callerLow) + '..' + formatAddr(block.callerHigh));
      callerText = 'caller ' + callerBytes + ' B：' + escapeHtml(callerDef ? (callerDef.label + '（root）') : 'AsyncTaskStartup（root）') + '（帧块高地址端）';
    } else {
      var payloadBytes = isNum(block.payloadHigh) && isNum(block.payloadLow) ? block.payloadHigh - block.payloadLow : (block.size || 0);
      metaText = block.blockSize + ' B = ' + headerBytes + ' 头 + ' + payloadBytes + ' TCB';
      detailText = 'TCB=<b>' + escapeHtml(formatAddr(block.tcbAddr)) + '</b>';
    }
    var admin = block.label + ' · ' + formatAddr(block.blockLow) + '..' + formatAddr(block.blockHigh) + ' · ' + block.blockSize + ' B';
    return '<div class="heap-block" data-block-id="' + escapeHtml(block.id) + '" data-kind="' + escapeHtml(block.kind) +
      '" data-task="' + escapeHtml(block.task) + '" data-region="heap" role="group" aria-label="' + escapeHtml(admin) + '" ' +
      'style="left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%;--block-color:' + escapeHtml(color) +
      ';--block-bg:' + hexToRgba(color, 0.08) + ';--block-border:' + hexToRgba(color, 0.42) + ';--mini-w:' + headPct.toFixed(3) + '%;--caller-w:' + callerPct.toFixed(3) + '%;">' +
      '<div class="heap-block__mini" aria-hidden="true">' +
        '<div class="heap-block__mini-head" title="' + headerBytes + ' B malloc 头（块低地址端）"></div>' +
      '</div>' +
      (callerBytes ? '<div class="heap-block__mini-caller" aria-hidden="true" title="' + callerBytes + ' B AsyncTaskStartup caller 帧（root；帧块高地址端）"></div>' : '') +
      '<div class="heap-block__body">' +
        '<div class="heap-block__badges">' +
          '<span class="heap-block__kind' + (isFrame ? ' heap-block__kind--frame' : '') + '">' + (isFrame ? 'FRAME' : 'TCB') + '</span>' +
          '<span class="heap-block__state" data-role="block-state">未分配</span>' +
          '<span class="heap-block__badge-active" data-role="block-active" hidden>ACTIVE</span>' +
          '<span class="heap-block__badge-current" data-role="block-current" hidden>当前 TCB</span>' +
          '<span class="heap-block__badge-cross" data-role="block-cross" hidden></span>' +
        '</div>' +
        '<div class="heap-block__name">' + escapeHtml(block.label) + '</div>' +
        '<div class="heap-block__meta">' + escapeHtml(metaText) + '</div>' +
        '<div class="heap-block__addr">' + escapeHtml(formatAddr(block.blockLow) + '..' + formatAddr(block.blockHigh)) + '</div>' +
        '<div class="heap-block__detail">' + detailText + '</div>' +
        (callerText ? '<div class="heap-block__caller">' + callerText + '</div>' : '') +
      '</div>' +
    '</div>';
  }

  function initHeapMap() {
    var ctx = state.ctx;
    var hl = ctx.heapLayout;
    var map = state.els.heapMap;

    var trackHtml =
      '<div class="heap-map__track" id="heap-fp-track">' +
        '<div class="heap-fp-marker" id="heap-fp-marker" hidden>' +
          '<span class="heap-fp-marker__label"><span data-role="fp-addr">FP → —</span><span class="region-tag region-tag--heap">heap</span></span>' +
          '<span class="heap-fp-marker__arrow" aria-hidden="true"></span>' +
        '</div>' +
        '<span class="heap-fp-idle" id="heap-fp-idle">FP 在 stack（见下方栈图）</span>' +
      '</div>';

    var blocksHtml = '<div class="heap-map__blocks" id="heap-blocks"><div class="heap-fp-line" id="heap-fp-line" hidden></div>';
    ctx.heapBlocks.forEach(function (block) {
      blocksHtml += buildHeapBlockHtml(block, ctx);
    });
    blocksHtml += '</div>';

    var axisHtml = '<div class="heap-map__axis" id="heap-axis">' +
      '<span>' + escapeHtml(formatAddr(hl.usedStart)) + '</span>' +
      '<span class="heap-map__axis-mid">used span ' + hl.usedBytes + ' B · ' + ctx.heapBlocks.length + ' blocks（地址自左向右递增）</span>' +
      '<span>' + escapeHtml(formatAddr(hl.usedEnd)) + '</span>' +
    '</div>';

    map.innerHTML = trackHtml + blocksHtml + axisHtml;

    state.heapMap.fpMarker = $('heap-fp-marker');
    state.heapMap.fpIdle = $('heap-fp-idle');
    state.heapMap.fpLine = $('heap-fp-line');
    state.heapMap.blockEls.clear();
    ctx.heapBlocks.forEach(function (block) {
      var el = map.querySelector('.heap-block[data-block-id="' + (global.CSS && CSS.escape ? CSS.escape(block.id) : block.id) + '"]');
      if (!el) {
        el = Array.prototype.find.call(map.querySelectorAll('.heap-block'), function (node) { return node.dataset.blockId === block.id; });
      }
      if (!el) return;
      state.heapMap.blockEls.set(block.id, {
        el: el,
        stateEl: el.querySelector('[data-role="block-state"]'),
        activeEl: el.querySelector('[data-role="block-active"]'),
        currentEl: el.querySelector('[data-role="block-current"]'),
        crossEl: el.querySelector('[data-role="block-cross"]')
      });
    });

    state.els.heapMapHint.textContent = '按 used span ' + formatAddr(hl.usedStart) + '..' + formatAddr(hl.usedEnd) +
      '（' + hl.usedBytes + ' B）定标；帧块低地址端为 8 B malloc 头、高地址端为 8 B AsyncTaskStartup caller 段，中间为载荷（帧）；TCB 块为 8 B 头 + 32 B TCB。FP 在 heap 时只画在 HEAP 图。';

    state.els.heapMapLegend.innerHTML =
      '<span class="heap-legend-item"><span class="swatch swatch--heap-live"></span>live 块</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--heap-active"></span>活跃 heap 帧（activeFrame）</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--heap-freed"></span>已回收 freed</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--heap-unalloc"></span>未分配</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--mini-head"></span>8 B 头</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--mini-caller"></span>8 B caller（root）</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--heap-current"></span>当前 TCB（绿框）</span>' +
      '<span class="heap-legend-item"><span class="swatch swatch--fp"></span>FP 在 heap</span>';
  }

  /* --------------------------- HEAP ledger ---------------------------- */

  function initHeapLedger() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var steps = ctx.steps;
    var lastId = steps.length ? steps[steps.length - 1].id : '';
    var peak = Math.max(1, isNum(meta.heapPeak) ? meta.heapPeak : 0);
    var arena = meta.heapArena || {};

    var curveHtml = steps.map(function (step) {
      var cur = step.heap ? step.heap.current : 0;
      var pct = cur > 0 ? Math.max(4, (cur / peak) * 100) : 2;
      return '<span class="heap-curve__bar' + (cur === 0 ? ' is-zero' : '') + (cur === peak ? ' is-peak' : '') +
        '" data-step="' + escapeHtml(step.id) + '" data-value="' + cur + '" style="--h:' + pct.toFixed(1) + '%" title="' +
        escapeHtml(step.id + ' · heap current ' + cur + ' B') + '"></span>';
    }).join('');

    var eventHtml = ctx.allocEvents.map(function (ev) {
      var stepIdx = ctx.stepMap.has(ev.step) ? ctx.steps.indexOf(ctx.stepMap.get(ev.step)) : -1;
      return '<div class="heap-event is-pending' + (ev.op === 'alloc' ? ' is-alloc' : ' is-free') + '" data-event-seq="' + ev.seq +
        '" data-event-index="' + stepIdx + '" data-op="' + escapeHtml(ev.op) + '" data-block-id="' + escapeHtml(ev.blockId) +
        '" data-step="' + escapeHtml(ev.step) + '">' +
        '<span class="heap-event__op heap-event__op--' + escapeHtml(ev.op) + '">' + escapeHtml(ev.op) + '</span>' +
        '<span class="heap-event__main">' +
          '<span class="heap-event__label"><span class="step-badge">' + escapeHtml(ev.step) + '</span>' + escapeHtml(ev.label) + '</span>' +
          '<span class="heap-event__meta">seq ' + ev.seq + ' · addr ' + escapeHtml(formatAddr(ev.addr)) + ' · block ' + ev.block +
            ' B · req ' + ev.req + ' B</span>' +
        '</span>' +
      '</div>';
    }).join('');

    var arenaInfo = 'arena <code>' + escapeHtml(formatAddr(arena.base)) + '..' + escapeHtml(formatAddr(arena.end)) + '</code>（' +
      (isNum(arena.size) ? (arena.size / 1024) + ' KiB' : '—') + '）；used span <code>' + escapeHtml(formatAddr(arena.usedStart)) +
      '..' + escapeHtml(formatAddr(arena.usedEnd)) + '</code>（' + arena.usedBytes + ' B）；空闲 span ' +
      (isNum(arena.size) && isNum(arena.usedBytes) ? (arena.size - arena.usedBytes) + ' B（' + ((arena.size - arena.usedBytes) / 1024).toFixed(1) + ' KiB）' : '—') + '；峰值 ' +
      (isNum(meta.heapPeak) ? meta.heapPeak : 0) + ' B，最终 ' + (isNum(meta.heapFinal) ? meta.heapFinal : 0) + ' B。';

    var heapNote = meta.heapNote || 'heap 只放 Async 的 entry/A；B 是 FastStatic（g_boot_b→wrapper_B 栈 TCB + 栈帧）；g_heap 为 64 KiB 静态堆区；system/g_boot_b/g_sink 在静态区。';

    state.els.heapLedger.innerHTML =
      '<div class="heap-stats">' +
        '<div class="heap-stat-card heap-stat-card--current"><span class="heap-stat-card__label">current</span><span class="heap-stat-card__value" id="heap-cur-val">0 B</span><span class="heap-stat-card__sub">当前已分配</span></div>' +
        '<div class="heap-stat-card heap-stat-card--peak"><span class="heap-stat-card__label">peak</span><span class="heap-stat-card__value" id="heap-peak-val">0 B</span><span class="heap-stat-card__sub">全程峰值</span></div>' +
        '<div class="heap-stat-card"><span class="heap-stat-card__label">final</span><span class="heap-stat-card__value" id="heap-final-val">0 B</span><span class="heap-stat-card__sub">' +
          escapeHtml(lastId) + ' 结束</span></div>' +
      '</div>' +
      '<div class="heap-arena-line" id="heap-arena-info">' + arenaInfo + '</div>' +
      '<div class="heap-section-title"><span>current 曲线（' + escapeHtml(steps[0].id) + '→' + escapeHtml(steps[steps.length - 1].id) + '）</span><span class="hint">峰值 ' +
        (isNum(meta.heapPeak) ? meta.heapPeak : 0) + ' B</span></div>' +
      '<div class="heap-curve" id="heap-curve" role="img" aria-label="heap current 曲线：' +
        escapeHtml(steps.map(function (s) { return s.id + ' ' + (s.heap ? s.heap.current : 0) + ' B'; }).join('，')) + '">' + curveHtml + '</div>' +
      '<div class="heap-curve-axis" id="heap-curve-axis"><span>' + escapeHtml(steps[0].id) + '</span><span>峰值 ' + (isNum(meta.heapPeak) ? meta.heapPeak : 0) + ' B</span><span>' +
        escapeHtml(steps[steps.length - 1].id) + '</span></div>' +
      '<div class="heap-section-title"><span>alloc / free 事件（' + ctx.allocEvents.length + '）</span><span class="hint">按快照序号触发</span></div>' +
      '<div class="heap-events" id="heap-events">' + eventHtml + '</div>' +
      '<div class="heap-live-grid">' +
        '<div class="heap-list"><div class="heap-list__title">live <span id="heap-live-sum">0 B</span></div><div class="heap-list__chips" id="heap-live-chips"></div></div>' +
        '<div class="heap-list heap-list--freed"><div class="heap-list__title">freed <span id="heap-freed-sum">0 B</span></div><div class="heap-list__chips" id="heap-freed-chips"></div></div>' +
      '</div>' +
      '<p class="heap-note"><b>heap 口径：</b>' + escapeHtml(heapNote) + '</p>';

    state.heapLedger = {
      curEl: $('heap-cur-val'),
      peakEl: $('heap-peak-val'),
      finalEl: $('heap-final-val'),
      curveEl: $('heap-curve'),
      curveEls: Array.prototype.slice.call(document.querySelectorAll('#heap-curve .heap-curve__bar')),
      eventEls: Array.prototype.slice.call(document.querySelectorAll('#heap-events .heap-event')),
      liveChips: $('heap-live-chips'),
      freedChips: $('heap-freed-chips'),
      liveSum: $('heap-live-sum'),
      freedSum: $('heap-freed-sum')
    };
  }

  /* --------------------------- static panel --------------------------- */

  function initStaticPanel() {
    var ctx = state.ctx;
    var mutable = mutableBootTasks(ctx);
    var mutableNames = mutable.map(function (key) { return taskLabel(key, ctx); });

    state.els.migrationSummary.innerHTML =
      '<div class="migration-summary__top">' +
        '<span>静态 bootstrap 迁移（' + escapeHtml(mutableNames.join(' / ') || '—') + '）</span>' +
        '<span class="migration-summary__count" id="migration-count">0 / ' + mutable.length + '</span>' +
      '</div>' +
      '<div class="migration-track" role="progressbar" aria-label="静态 bootstrap 迁移进度" aria-valuemin="0" aria-valuemax="' + mutable.length + '" aria-valuenow="0" id="migration-track">' +
        '<span class="migration-fill" id="migration-fill"></span>' +
      '</div>' +
      '<div class="migration-chips" id="migration-chips"></div>';

    state.els.staticList.innerHTML = ctx.statics.map(function (item, index) {
      return '<article class="static-row" data-static="' + escapeHtml(item.name) + '" data-index="' + index + '" data-state-kind="unused">' +
        '<div class="static-row__head">' +
          '<code class="static-row__name">' + escapeHtml(item.name) + '</code>' +
          '<span class="static-row__addr">' + escapeHtml(item.addr || '—') + '</span>' +
          '<span class="static-pill static-pill--unused" data-role="pill">—</span>' +
        '</div>' +
        '<p class="static-row__note">' + escapeHtml(item.note || '') + '</p>' +
        '<p class="static-row__current" data-role="current">当前：—</p>' +
      '</article>';
    }).join('');

    state.staticRows = [];
    state.staticEls.clear();
    ctx.statics.forEach(function (item) {
      var row = Array.prototype.find.call(state.els.staticList.querySelectorAll('.static-row'), function (el) {
        return el.dataset.static === item.name;
      });
      if (!row) return;
      var entry = {
        item: item,
        taskKey: staticTaskForItem(item, ctx),
        row: row,
        pill: row.querySelector('[data-role="pill"]'),
        current: row.querySelector('[data-role="current"]')
      };
      state.staticRows.push(entry);
      state.staticEls.set(item.name, entry);
    });

    var events = computeMigrationEvents(ctx);
    var eventText = events.length
      ? events.map(function (event) { return event.stepId + ' · ' + taskLabel(event.task, ctx); }).join('、')
      : '—';
    var bKey = mutable[0] || activeFastTask(ctx);
    var bootName = bKey ? (/^([^\s（(]+)/.exec(String(ctx.tasks[bKey].boot || '')) || [])[1] : null;
    var wrapName = bKey ? wrapperNameForTask(bKey, ctx) : null;
    var activeStepId = null;
    var staleStepId = null;
    if (bKey) {
      ctx.steps.forEach(function (st) {
        var kind = staticStateKind(st.staticState ? st.staticState[bKey] : undefined);
        if (kind === 'active' && !activeStepId) activeStepId = st.id;
        if (kind === 'stale' && !staleStepId) staleStepId = st.id;
      });
    }
    var residentNames = ctx.statics.filter(function (item) {
      var taskKey = staticTaskForItem(item, ctx);
      return !taskKey || !(ctx.tasks[taskKey] && ctx.tasks[taskKey].wrapper);
    }).map(function (item) { return item.name; });
    state.els.migrationNote.innerHTML =
      (bKey ? escapeHtml(taskLabel(bKey, ctx)) + ' 的静态 bootstrap <code>' + escapeHtml(bootName || 'g_boot_b') +
        '</code> 只在首次调度前使用：' + escapeHtml(activeStepId || '—') + ' READY 使用；' + escapeHtml(staleStepId || '—') +
        ' 迁到 <code>' + escapeHtml(wrapName || 'wrapper_B') + '</code> 后 stale，不再引用。' : '') +
      '迁移步骤（由 <code>staticState</code> 变化推导）：<b>' + escapeHtml(eventText) + '</b>。' +
      (residentNames.length ? ' ' + escapeHtml(residentNames.join('、')) + ' 常驻静态区（g_heap 为 64 KiB 堆区基址），不参与 bootstrap 迁移。' : '');
  }

  /* ---------------------------- waitables ----------------------------- */

  function flagHint(name, value) {
    if (name === 'turn') return value ? 'B 回合' : 'A 回合';
    if (name === 'b_done') return value ? 'B 已完成' : 'B 未完成';
    if (name === 'a_done') return value ? 'A 已完成' : 'A 未完成';
    return value ? '1' : '0';
  }

  function initWaitables() {
    var ctx = state.ctx;
    state.els.waitableList.innerHTML = ctx.waitables.map(function (waitable) {
      var task = ctx.tasks[waitable.task] || {};
      var color = colorFor(waitable.task, ctx);
      return '<article class="waitable" data-waitable="' + escapeHtml(waitable.id) + '" data-task="' + escapeHtml(waitable.task) +
        '" data-wait-state="—" style="--task-color:' + escapeHtml(color) + '; --task-bg:' + hexToRgba(color, 0.12) + '">' +
        '<div class="waitable__head">' +
          '<span class="waitable__task"><span class="task-dot" aria-hidden="true"></span>' + escapeHtml(task.label || waitable.task) +
            ' <span class="waitable__id">' + escapeHtml(waitable.id) + '</span></span>' +
          '<span class="chip chip--sm chip--none" data-role="wait-chip">—</span>' +
        '</div>' +
        '<code class="waitable__cond">' + escapeHtml(waitable.condition || '—') + '</code>' +
        '<p class="waitable__desc">' + escapeHtml(waitable.desc || '') + '</p>' +
        '<p class="waitable__wake" data-role="wake" hidden></p>' +
      '</article>';
    }).join('');

    state.waitEls.clear();
    state.els.waitableList.querySelectorAll('.waitable').forEach(function (row) {
      state.waitEls.set(row.dataset.waitable, {
        row: row,
        chip: row.querySelector('[data-role="wait-chip"]'),
        wake: row.querySelector('[data-role="wake"]')
      });
    });

    var waitNote = ctx.meta && ctx.meta.waitNote
      ? String(ctx.meta.waitNote)
      : 'waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒，EXIT=已退出，—=未安装/未创建。';
    if (state.els.waitNote) {
      state.els.waitNote.innerHTML = '<b>waits 口径：</b>' + escapeHtml(waitNote);
      state.els.waitNote.dataset.hasWaitNote = ctx.meta && ctx.meta.waitNote ? 'true' : 'false';
    }
    var syncNote = ctx.meta && ctx.meta.syncNote
      ? String(ctx.meta.syncNote)
      : 'A 在 B 挂起时调用普通 C 函数 sync_helper；helper 帧位于共享栈 B 栈帧下方；A/entry 帧在 heap；返回后 SP 回 stack_base、FP 仍为 A heap 帧；B 栈帧保留。';
    if (state.els.syncNote) {
      state.els.syncNote.innerHTML = '<b>同步调用口径（meta.syncNote）：</b>' + escapeHtml(syncNote);
      state.els.syncNote.dataset.hasSyncNote = ctx.meta && ctx.meta.syncNote ? 'true' : 'false';
    }

    var firstFlags = (ctx.steps[0] && ctx.steps[0].flags) || {};
    FLAG_NAMES = Object.keys(firstFlags);
    state.els.flagGrid.innerHTML = FLAG_NAMES.map(function (name) {
      return '<div class="flag" data-flag="' + escapeHtml(name) + '" data-value="0">' +
        '<span class="flag__name">g_' + escapeHtml(name) + '</span>' +
        '<span class="flag__value">0</span>' +
        '<span class="flag__hint">—</span>' +
      '</div>';
    }).join('');

    state.flagEls.clear();
    state.els.flagGrid.querySelectorAll('.flag').forEach(function (el) {
      state.flagEls.set(el.dataset.flag, {
        el: el,
        value: el.querySelector('.flag__value'),
        hint: el.querySelector('.flag__hint')
      });
    });
  }

  /* --------------------------- timeline ------------------------------- */

  function initTimeline() {
    var ctx = state.ctx;
    var firstId = ctx.steps[0] ? ctx.steps[0].id : '';
    var lastId = ctx.steps[ctx.steps.length - 1] ? ctx.steps[ctx.steps.length - 1].id : '';
    var eyebrow = document.querySelector('.panel--timeline .eyebrow');
    if (eyebrow) eyebrow.textContent = 'Timeline · ' + firstId + '–' + lastId;
    state.els.timeline.setAttribute('aria-label', '步骤时间轴 ' + firstId + ' 到 ' + lastId);
    state.timelineEls = [];
    ctx.steps.forEach(function (step, index) {
      var color = colorFor(step.running, ctx);
      var summary = stepSummary(step, ctx).map(function (part) {
        return '<span class="tl-mini tl-mini--' + stateClass(part.state) + '">' + escapeHtml(part.task) + ' ' + escapeHtml(part.state) + '</span>';
      }).join('');
      var node = document.createElement('button');
      node.type = 'button';
      node.className = 'tl-node is-future';
      node.dataset.stepIndex = String(index);
      node.dataset.step = step.id;
      node.dataset.state = 'future';
      node.title = step.id + ' · ' + (step.title || '');
      node.setAttribute('aria-label', '跳到 ' + step.id + '：' + (step.title || '') + '（running ' + (step.running || '—') + '）');
      node.innerHTML =
        '<span class="tl-node__top">' +
          '<span class="tl-dot" aria-hidden="true"></span>' +
          '<span class="tl-node__id">' + escapeHtml(step.id) + '</span>' +
          (step.key ? '<span class="tl-key-tag">KEY</span>' : '') +
          '<span class="tl-node__running" style="--task-color:' + escapeHtml(color) + '">running ' + escapeHtml(step.running || '—') + '</span>' +
        '</span>' +
        '<span class="tl-node__short">' + escapeHtml(step.short || '') + '</span>' +
        '<span class="tl-node__title">' + escapeHtml(step.title || '') + '</span>' +
        '<span class="tl-node__summary">' + summary + '</span>';
      state.els.timeline.appendChild(node);
      state.timelineEls.push(node);
    });
  }

  /* ----------------------------- table -------------------------------- */

  function initTable() {
    var ctx = state.ctx;
    var rows = buildTableRows(ctx);
    var flagNames = FLAG_NAMES;
    var stateCols = ctx.waitables.map(function (w) { return w.task; });
    if (!stateCols.length) {
      stateCols = ctx.taskOrder.filter(function (k) {
        var m = taskMode(k, ctx);
        return m === 'async-heap' || m === 'fast-static';
      });
    }
    state.tableStateCols = stateCols;
    state.tableFlagNames = flagNames;

    var head = '<tr>' +
      '<th scope="col">步骤 / 帧</th>' +
      '<th scope="col">运行 / 活跃</th>' +
      stateCols.map(function (taskKey) {
        return '<th scope="col">' + escapeHtml(taskLabel(taskKey, ctx)) + '</th>';
      }).join('') +
      '<th scope="col">SP（stack）</th>' +
      '<th scope="col">FP（heap / stack）</th>' +
      '<th scope="col">sb</th>' +
      '<th scope="col">heap current / peak</th>' +
      '<th scope="col">' + escapeHtml(flagNames.map(function (name) { return 'g_' + name; }).join(' / ')) + ' / waits</th>' +
      '<th scope="col">事件</th>' +
    '</tr>';

    var body = rows.map(function (row) {
      var color = colorFor(row.running, ctx);
      var framesList = row.frames.map(function (id) {
        var frame = ctx.frameMap.get(id);
        if (!frame) return id;
        return '[' + (frame.region === 'heap' ? 'H' : 'S') + '] ' + frame.label;
      }).join(' · ');
      var activeFrame = ctx.frameMap.get(row.activeFrame) || null;
      var activeRegion = activeFrame ? activeFrame.region : '—';
      var fpFrame = ctx.frames.find(function (frame) { return isNum(frame.fp) && frame.fp === row.fp; });
      var fpRegion = fpFrame ? fpFrame.region : (row.fp >= ctx.heapLayout.usedStart && row.fp < ctx.heapLayout.usedEnd ? 'heap' : 'stack');

      var stateCells = stateCols.map(function (taskKey) {
        var value = row.states[taskKey] || '—';
        return '<td><span class="chip chip--sm chip--' + stateClass(value) + '">' + escapeHtml(value) + '</span></td>';
      }).join('');

      var flagHtml = flagNames.map(function (name) {
        var value = row.flags[name];
        var display = value == null ? '—' : value;
        return '<span class="table-flag' + (Number(value) === 1 ? ' is-one' : '') + '">g_' + escapeHtml(name) + ' <b>' + escapeHtml(display) + '</b></span>';
      }).join('');
      var waitsHtml = ctx.waitables.map(function (w) {
        var raw = row.waits[w.task] == null ? '—' : String(row.waits[w.task]);
        var parsed = parseWaitState(raw);
        return '<span class="table-wait table-wait--' + waitClass(parsed.tone) + '" data-wait-task="' + escapeHtml(w.task) + '">' +
          escapeHtml(taskLabel(w.task, ctx)) + ' <b>' + escapeHtml(raw) + '</b></span>';
      }).join('');

      var notifyHtml = row.notify
        ? '<span class="table-notify"><b>Notify：</b>' + escapeHtml(row.notify) + '</span>'
        : '';
      var detailHtml = row.detail
        ? '<span class="table-detail">' + escapeHtml(row.detail) + '</span>'
        : '';
      var rowStep = ctx.stepMap.get(row.id);
      var activeCallers = buildCallerLinkStates(rowStep, ctx).filter(function (s) { return s.active; });
      var callerText = activeCallers.map(function (s) {
        return s.def.label + '→' + (s.toFrame ? s.toFrame.label : s.def.to) + (s.crossRegion ? '（跨区）' : '');
      }).join('；');

      return '<tr data-step="' + escapeHtml(row.id) + '" data-step-index="' + row.index + '" data-heap-current="' + row.heap.current +
        '" data-heap-peak="' + row.heap.peak + '" data-fp-region="' + escapeHtml(fpRegion) + '">' +
        '<td>' +
          '<div class="table-step">' +
            '<div class="table-step__top">' +
              '<button class="table-jump" type="button" data-step-index="' + row.index + '" data-step="' + escapeHtml(row.id) +
                '" aria-label="跳转到 ' + escapeHtml(row.id) + '：' + escapeHtml(row.title) + '">' + escapeHtml(row.id) + '</button>' +
              (row.key ? '<span class="table-key-tag">KEY</span>' : '') +
            '</div>' +
            '<span class="table-step__short">' + escapeHtml(row.short) + '</span>' +
            '<span class="table-step__title">' + escapeHtml(row.title) + '</span>' +
            '<span class="table-frames">帧：' + escapeHtml(framesList || '—') + '</span>' +
            '<span class="table-callers">caller：' + escapeHtml(callerText || '—') + '</span>' +
          '</div>' +
        '</td>' +
        '<td>' +
          '<span class="table-running" style="--task-color:' + escapeHtml(color) + '">' + escapeHtml(row.running) + '</span>' +
          '<span class="table-active">active: ' + escapeHtml(activeFrame ? activeFrame.label : row.activeFrame) +
            ' <span class="region-tag region-tag--' + escapeHtml(activeRegion) + '">' + escapeHtml(activeRegion) + '</span></span>' +
        '</td>' +
        stateCells +
        '<td><span class="table-addr">' + escapeHtml(formatAddr(row.sp)) + '</span> <span class="table-region">stack</span></td>' +
        '<td><span class="table-addr">' + escapeHtml(formatAddr(row.fp)) + '</span> <span class="region-tag region-tag--' + escapeHtml(fpRegion) + '">' + escapeHtml(fpRegion) + '</span></td>' +
        '<td><span class="table-addr' + (row.sb === null ? ' table-addr--null' : '') + '">' + escapeHtml(row.sb === null ? '—' : formatAddr(row.sb)) + '</span></td>' +
        '<td><span class="table-heap"><b>' + row.heap.current + '</b> / ' + row.heap.peak + ' B</span></td>' +
        '<td><div class="table-flags">' + flagHtml + '</div><div class="table-waits">' + waitsHtml + '</div></td>' +
        '<td><div class="table-event">' + escapeHtml(row.event) + notifyHtml + detailHtml + '</div></td>' +
      '</tr>';
    }).join('');

    state.els.tableWrap.innerHTML =
      '<table class="steps-table steps-table--heap" id="steps-table" aria-describedby="table-caption">' +
        '<caption id="table-caption">全部 ' + rows.length + ' 步由 scenario-heap.js 生成（列：步骤·帧 / 运行·活跃 / ' +
          escapeHtml(stateCols.join(' · ')) + ' 状态 / SP（始终 stack）/ FP（heap 或 stack）/ sb / heap current·peak / ' +
          escapeHtml(flagNames.map(function (name) { return 'g_' + name; }).join(' / ')) + ' / waits / 事件）。' +
          '帧列表前缀 [H] = heap 块内帧，[S] = 共享栈帧；caller 行只列当前生效的 caller（含跨区普通 C 调用）。点击 S 编号跳转到该步并暂停播放。</caption>' +
        '<thead>' + head + '</thead>' +
        '<tbody>' + body + '</tbody>' +
      '</table>';

    state.tableRows.clear();
    state.els.tableWrap.querySelectorAll('tbody tr').forEach(function (row) {
      state.tableRows.set(row.dataset.step, row);
    });
  }

  /* ---------------------------- legend -------------------------------- */

  function initLegend() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var layout = ctx.layout;
    var hl = ctx.heapLayout;
    var steps = ctx.steps;
    var bKey = activeFastTask(ctx);
    var bLabel = bKey ? taskLabel(bKey, ctx) : 'B';
    var bBootName = bKey ? (/^([^\s（(]+)/.exec(String(ctx.tasks[bKey].boot || '')) || [])[1] : 'g_boot_b';
    var bWrapName = bKey ? wrapperNameForTask(bKey, ctx) : 'wrapper_B';
    var heapTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'async-heap'; });
    var fastTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'fast-static'; });
    var staticTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'static'; });
    var hostTasks = ctx.taskOrder.filter(function (k) { return taskMode(k, ctx) === 'host'; });
    var syncFrames = ctx.frames.filter(function (f) { return f.kind === 'sync'; });
    var syncFrame = syncFrames[0] || null;
    var syncLabels = unique(syncFrames.map(function (f) { return f.label; }));
    var gdb = meta.helperGdb || {};

    var taskSwatches = ctx.taskOrder.map(function (key) {
      var task = ctx.tasks[key] || {};
      return '<span class="legend__item"><span class="swatch swatch--round" style="background:' + escapeHtml(colorFor(key, ctx)) + '"></span>' +
        escapeHtml(task.label || key) + ' <code>' + escapeHtml(task.role || '') + '</code></span>';
    }).join('');

    // Block composition summary derived from heapBlocks.
    var blockDescParts = ctx.heapBlocks.map(function (block) {
      var isFrame = block.kind === 'frame';
      var head = isNum(block.payloadLow) ? block.payloadLow - block.blockLow : 8;
      var caller = isFrame && isNum(block.callerHigh) && isNum(block.callerLow) ? block.callerHigh - block.callerLow : 0;
      var payload = isFrame ? (block.frameSize || 0) : (isNum(block.payloadHigh) && isNum(block.payloadLow) ? block.payloadHigh - block.payloadLow : (block.size || 0));
      return block.label + ' ' + block.blockSize + ' B（' + head + ' 头 + ' + payload + (isFrame ? ' 帧' : ' TCB') + (caller ? ' + ' + caller + ' caller' : '') + '）';
    });
    var blockDesc = blockDescParts.join('、');
    var heapSeq = steps.map(function (s) { return (s.heap && s.heap.current) || 0; }).join(' → ');

    // Region dynamics
    var crossSteps = [];
    var fpStackSteps = [];
    var equalSteps = [];
    var minorSteps = [];
    var belowBaseSteps = [];
    steps.forEach(function (step) {
      var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      if (h.fpRegion === 'heap') crossSteps.push({ id: step.id, step: step, hints: h });
      else {
        fpStackSteps.push(step.id);
        if (h.tone === 'equal') equalSteps.push(step.id);
        else if (h.tone === 'minor') minorSteps.push(step.id);
      }
      if (h.belowBase > 0) {
        belowBaseSteps.push({ id: step.id, bytes: h.belowBase, hex: formatHexValue(h.belowBase) });
      }
    });
    var crossIds = crossSteps.map(function (item) { return item.id; });
    var crossStepText = crossSteps.map(function (item) {
      return item.id + '：SP=' + formatAddr(item.step.sp) + '（stack），FP=' + formatAddr(item.step.fp) + '（heap）';
    }).join('；');
    var belowBaseText = belowBaseSteps.length
      ? belowBaseSteps.map(function (item) { return item.id + '（' + item.hex + ' = ' + item.bytes + ' B）'; }).join('、')
      : '';
    var s11Like = steps.filter(function (step, idx) {
      var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      var prev = idx > 0 ? steps[idx - 1] : null;
      var bExit = bKey && step.states && step.states[bKey] === 'EXIT';
      var prevExit = bKey && prev && prev.states && prev.states[bKey] === 'EXIT';
      return bExit && !prevExit && h.fpRegion === 'heap' && step.sp === meta.stackBase;
    }).map(function (step) { return step.id; });
    var pureContrastText = '';
    s11Like.forEach(function (id) {
      if (pureContrastText) return;
      var st = ctx.stepMap.get(id);
      var m = /纯栈版[^。]*。/.exec(String((st && st.detail) || ''));
      if (m) pureContrastText = m[0];
    });
    var firstId = steps.length ? steps[0].id : '';
    var lastId = steps.length ? steps[steps.length - 1].id : '';
    var helperStep = helperStepId(ctx);
    var helperName = helperLabel(ctx);
    var nullSbSteps = steps.filter(function (step) { return step.sb == null; }).map(function (step) { return step.id; });
    var bFrame = bKey ? ctx.frames.find(function (f) { return f.task === bKey && f.kind === 'fast'; }) : null;
    var wrapperFrame = bKey ? wrapperFrameForTask(bKey, ctx) : null;
    var bWrapLabel = wrapperFrame ? wrapperFrame.label : (bWrapName + ' + TCB');
    var bStackSteps = steps.filter(function (step) {
      return !!(bFrame && wrapperFrame && step.frames.indexOf(bFrame.id) !== -1 && step.frames.indexOf(wrapperFrame.id) !== -1);
    }).map(function (step) { return step.id; });
    var bSbSteps = steps.filter(function (step) {
      var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      return !!(bFrame && h.sb === bFrame.low);
    }).map(function (step) { return step.id; });
    var belowBaseHelperIds = [];
    var belowBaseSystemIds = [];
    steps.forEach(function (step) {
      var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      if (h.belowBase <= 0) return;
      var active = ctx.frameMap.get(step.activeFrame);
      if (active && active.kind === 'sync') belowBaseHelperIds.push(step.id);
      if (active && taskMode(active.task, ctx) === 'static') belowBaseSystemIds.push(step.id);
    });
    var freedTransitions = [];
    steps.forEach(function (step, idx) {
      if (!idx) return;
      var prev = steps[idx - 1];
      var prevFreed = prev.heap ? (prev.heap.freed || []) : [];
      var newly = step.heap ? (step.heap.freed || []).filter(function (id) { return prevFreed.indexOf(id) === -1; }) : [];
      if (!newly.length) return;
      var tasksFreed = unique(newly.map(function (id) { var b = ctx.blockMap.get(id); return b && b.task; }).filter(Boolean));
      freedTransitions.push({
        stepId: step.id,
        prev: prev.heap ? prev.heap.current : 0,
        cur: step.heap ? step.heap.current : 0,
        tasks: tasksFreed
      });
    });
    var freedText = freedTransitions.map(function (t) {
      return t.tasks.map(function (k) { return taskLabel(k, ctx); }).join('/') + ' 释放于 ' + t.stepId + '（' + t.prev + '→' + t.cur + ' B）';
    }).join('；');
    var tcbPayloads = unique(ctx.heapBlocks.filter(function (b) { return b.kind === 'tcb' && isNum(b.payloadHigh) && isNum(b.payloadLow); }).map(function (b) { return b.payloadHigh - b.payloadLow; }));
    var framePayloads = unique(ctx.heapBlocks.filter(function (b) { return b.kind === 'frame'; }).map(function (b) { return b.frameSize; }));
    var startupDefs = ctx.callers.filter(function (def) { return def.kind === 'startup'; });
    var crossDef = ctx.callers.find(function (def) { return def.fromRegion !== def.toRegion; }) || null;
    var crossDefTo = crossDef ? ctx.frameMap.get(crossDef.to) : null;
    var crossRouteText = crossDef ? crossDef.label + '（heap 帧）→ ' + (crossDefTo ? crossDefTo.label : crossDef.to) + '（stack 帧）' : '跨区普通 C 调用';
    var savedR7Frame = ctx.frames.find(function (f) { return f.region === 'heap' && f.fp === gdb.savedR7; });

    // Caller links
    var linkItems = ctx.callers.map(function (def) {
      var toFrame = ctx.frameMap.get(def.to);
      var toLabel = toFrame ? toFrame.label : def.to;
      var rule;
      if (def.kind === 'startup') rule = '目标 heap 帧存在时生效';
      else if (def.kind === 'wrapper-root') rule = 'wrapper 与目标栈帧均存在时生效';
      else if (def.kind === 'ordinary-c') rule = 'helper 帧存在（A heap 帧存在）时生效';
      else rule = '目标帧存在时生效';
      return {
        def: def,
        toLabel: toLabel,
        route: def.label + ' → ' + toLabel,
        regions: def.fromRegion + ' → ' + def.toRegion + (def.fromRegion !== def.toRegion ? '（跨区）' : ''),
        kind: def.kind,
        rule: rule,
        note: def.note || ''
      };
    });
    var linkTextHtml = linkItems.map(function (item) {
      return '<b>' + escapeHtml(item.route) + '</b>（<code>' + escapeHtml(item.regions) + '</code>；' + escapeHtml(item.rule) + '）';
    }).join('；');
    var roots = Array.isArray(meta.roots) ? meta.roots : [];
    var pairs = buildCreationPairs(ctx);
    var createPairsText = pairs.map(function (p) { return p.creator + ' 创建 ' + p.task; }).join('、');
    var createArrowsText = pairs.map(function (p) { return p.creator + '→' + p.task; }).join('、');

    // Notify dynamics
    var notifySteps = steps.filter(function (step) { return !!step.notify; });
    var notifierNotRunning = [];
    var noWokenSteps = [];
    notifySteps.forEach(function (step) {
      var info = parseNotify(step.notify);
      if (!info) return;
      if (info.notifier && info.notifier !== step.running) notifierNotRunning.push(step.id);
      if (!info.woken) noWokenSteps.push(step.id);
    });
    var notifyNote = (notifierNotRunning.length || noWokenSteps.length)
      ? '<li>Notify 只是本步事件：' +
        (notifierNotRunning.length ? '触发方 ≠ running 的步骤有 ' + escapeHtml(notifierNotRunning.join('、')) + '（触发方先挂起/退出，被唤醒者随后恢复）；' : '') +
        (noWokenSteps.length ? '未直接唤醒任务的步骤有 ' + escapeHtml(noWokenSteps.join('、')) + '（如等待尚未安装/条件 false）。' : '') +
        '这来自实测时序，不是错误。</li>'
      : '';

    var waitNote = meta.waitNote
      ? String(meta.waitNote)
      : 'waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒，EXIT=已退出，—=未安装/未创建。';
    var syncNote = meta.syncNote
      ? String(meta.syncNote)
      : 'A 在 B 挂起时调用普通 C 函数 sync_helper；helper 帧位于共享栈，A/entry 帧在 heap；返回后 SP 回 stack_base、FP 仍为 A heap 帧；B 栈帧保留。';
    var heapNote = meta.heapNote
      ? String(meta.heapNote)
      : 'heap 只放 Async 的 entry/A；B 为 FastStatic（栈 TCB/帧）；g_heap 为 64 KiB 静态堆区。';

    var keySteps = steps.filter(function (step) { return !!step.key; });
    var helperSteps = steps.filter(function (step) { return (step.frames || []).some(function (id) { var f = ctx.frameMap.get(id); return f && f.kind === 'sync'; }); }).map(function (s) { return s.id; });
    var keySbBullet = '';
    if (keySteps.length) {
      keySbBullet = '<li>关键步骤 stack_base：' + keySteps.map(function (step) {
        var h = buildAddressHints(step, ctx, getStepFrames(step, ctx));
        return escapeHtml(step.id) + ' sb=' + escapeHtml(formatAddr(h.sb)) + '（' + escapeHtml(h.sbHint) + '），SP=' + escapeHtml(formatAddr(step.sp)) +
          '（' + (h.sp === h.sb ? '= sb' : (h.belowBase > 0 ? '低于 sb ' + escapeHtml(formatHexValue(h.belowBase)) + ' = ' + h.belowBase + ' B' : '与 sb 不同')) + '）';
      }).join('；') + '。</li>';
    }

    var heapActiveSteps = crossSteps.map(function (item) { return item.id; });
    var heapHeapActiveText = heapActiveSteps.length
      ? '活跃 heap 帧（activeFrame 为 ' + heapTasks.map(function (k) { return taskLabel(k, ctx); }).join('/') + '）的步骤：' + heapActiveSteps.join('、') +
        '（红色高亮所在 heap 帧块；其余 heap 帧保留但非活跃）'
      : '本数据没有活跃 heap 帧步骤';
    var helperGdbText = '';
    if (isNum(gdb.fp) || isNum(gdb.savedR7) || isNum(gdb.savedLr)) {
      helperGdbText = 'GDB：helper FP=' + formatAddr(gdb.fp) + '；saved r7=' + formatAddr(gdb.savedR7) + '（[' + formatAddr(gdb.savedR7Slot) +
        '] = ' + (savedR7Frame ? taskLabel(savedR7Frame.task, ctx) + ' heap FP' : 'heap FP') + '）；saved lr=' + formatAddr(gdb.savedLr) +
        '（[' + formatAddr(gdb.savedLrSlot) + ']）→ 返回 ' + formatAddr(gdb.returnAddr) + '。';
    }

    state.els.legendContent.innerHTML =
      '<div class="legend__swatches">' +
        taskSwatches +
        '<span class="legend__item"><span class="swatch swatch--active"></span>活跃帧 activeFrame（红）</span>' +
        '<span class="legend__item"><span class="swatch swatch--sp"></span>SP（始终 stack）</span>' +
        '<span class="legend__item"><span class="swatch swatch--fp"></span>FP（heap 或 stack）</span>' +
        '<span class="legend__item"><span class="swatch swatch--sb"></span>stack_base</span>' +
        '<span class="legend__item"><span class="swatch swatch--heap-live"></span>heap live 块</span>' +
        '<span class="legend__item"><span class="swatch swatch--heap-active"></span>活跃 heap 帧</span>' +
        '<span class="legend__item"><span class="swatch swatch--heap-freed"></span>heap 已回收</span>' +
        '<span class="legend__item"><span class="swatch swatch--cross"></span>跨区 caller / 跨区指针</span>' +
        '<span class="legend__item"><span class="swatch swatch--static"></span>静态 .bss</span>' +
        '<span class="legend__item"><span class="swatch swatch--caller"></span>caller（同任务；含跨区）</span>' +
      '</div>' +
      '<div class="legend__grid">' +
        '<div class="legend__card">' +
          '<h3>混合分配与两块地图</h3>' +
          '<ul>' +
            '<li><b>' + escapeHtml(heapTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ') || 'entry / A') +
              '</b> 为 Async：heap TCB + heap 帧（帧块内含 8 B AsyncTaskStartup caller 帧，root）；无 wrapper/栈帧。</li>' +
            '<li><b>' + escapeHtml(fastTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ') || 'B') +
              '</b> 为 FastStatic：静态 <code>' + escapeHtml(bBootName || 'g_boot_b') + '</code> → <code>' + escapeHtml(bWrapName || 'wrapper_B') +
              '</code> 栈 TCB（' + (wrapperFrame ? wrapperFrame.size : '—') + ' B，root）+ 栈帧（' + (bFrame ? bFrame.size : '—') + ' B）；不占 heap。</li>' +
            '<li><b>' + escapeHtml(staticTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ') || 'system') +
              '</b> 使用静态 TCB（无 wrapper/TCB 栈帧，运行时 LoopHook 占 ' +
              (function () { var sf = ctx.frames.find(function (f) { return f.kind === 'system'; }); return sf ? sf.size + ' B' : '—'; })() + ' 共享栈帧）；' +
              escapeHtml(hostTasks.map(function (k) { return taskLabel(k, ctx); }).join(' / ') || 'main') + ' 为宿主栈帧；' +
              (syncLabels.length ? '<code>' + escapeHtml(syncLabels.join('/')) + '</code> 为普通 C 栈帧（无 TCB/迁移/堆分配）。' : '') + '</li>' +
            '<li><b>HEAP used span</b> <code>' + escapeHtml(formatAddr(hl.usedStart)) + '..' + escapeHtml(formatAddr(hl.usedEnd)) + '</code>（' +
              hl.usedBytes + ' B，' + ctx.heapBlocks.length + ' 块）：' + escapeHtml(blockDesc) + '。arena 为 ' + (isNum(hl.size) ? (hl.size / 1024) + ' KiB' : '—') + '（' +
              escapeHtml(formatAddr(hl.base)) + '..' + escapeHtml(formatAddr(hl.end)) + '）。</li>' +
            '<li><b>共享栈</b> <code>' + escapeHtml(formatAddr(layout.low)) + '..' + escapeHtml(formatAddr(layout.top)) + '</code>（' +
              layout.range + ' B）；只显示 <code>region=stack</code> 的帧：' +
              escapeHtml(unique(ctx.frames.filter(function (f) { return f.region === 'stack'; }).map(function (f) { return f.label; })).join(' / ')) + '。</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>双区指针：SP 永远 stack，FP 按区域</h3>' +
          '<ul>' +
            '<li><b>SP</b> 始终在 stack（包括跨区步，SP=stack_base / 栈边界）；SP 绝不画在 heap。</li>' +
            '<li><b>FP 在 heap</b> 的步骤：' + (crossIds.length ? escapeHtml(crossIds.join('、')) + '。这些步骤栈图隐藏 FP 指针与 FP 标记，FP 只画在 HEAP 图（红色虚线 + <code>FP → 地址</code>）。' : '无。') + '</li>' +
            '<li><b>FP 在 stack</b> 的步骤：' + escapeHtml(fpStackSteps.join('、')) + '。这些步骤 HEAP 图不画 FP（显示“FP 在 stack”），FP 只画在栈图。绝不把 FP 同时画在两处。</li>' +
            '<li>跨区（SP 在 stack、FP 在 heap）：' + (crossStepText ? escapeHtml(crossStepText) + '。' : '无。') +
              '同栈关系：B 帧 FP=SP+8（' + escapeHtml(minorSteps.join('、') || '—') + '）；helper SP=FP（' + escapeHtml(helperSteps.join('、') || '—') +
              '）；main/system SP=FP（' + escapeHtml(equalSteps.filter(function (id) { return helperSteps.indexOf(id) === -1; }).join('、') || '—') + '）。</li>' +
            (belowBaseText ? '<li>SP 低于 stack_base 的步骤：' + escapeHtml(belowBaseText) +
              (belowBaseHelperIds.length ? '；' + escapeHtml(belowBaseHelperIds.join('、')) + ' 为 helper 在 ' + escapeHtml(bLabel) + ' 帧下方继续向下增长' : '') +
              (belowBaseSystemIds.length ? '；' + escapeHtml(belowBaseSystemIds.join('、')) + ' 为 system LoopHook 栈帧位于 stack_base 下方' : '') + '。</li>' : '') +
            (s11Like.length ? '<li><b>B 退出后的对比（' + escapeHtml(s11Like.join('、')) + '）</b>：SP 回到 stack_base ' + escapeHtml(formatAddr(meta.stackBase)) +
              '（不再停在旧 B 边界；纯栈版对照见 ' + escapeHtml(s11Like.join('/')) + ' 的 detail / key），而 FP 仍为 A heap 帧。' +
              (pureContrastText ? ' ' + escapeHtml(pureContrastText) : '') + '</li>' : '') +
            keySbBullet +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>HEAP 块图与账本</h3>' +
          '<ul>' +
            '<li>块内低地址端：灰色斜纹 = <b>8 B malloc 头</b>；帧块高地址端：橙色斜纹 = <b>8 B AsyncTaskStartup caller 帧（root）</b>；中间为该块载荷（TCB ' +
              escapeHtml(tcbPayloads.join('/') || '—') + ' B / 帧 ' + escapeHtml(framePayloads.join(' 或 ') || '—') + ' B）。帧块顺序为 头 → 帧 → caller；TCB 块为 头 → TCB。</li>' +
            '<li>' + escapeHtml(heapHeapActiveText) + '。活跃 heap 帧为红色描边/浅红底；当前 TCB 所在 heap 块为绿色描边并标“当前 TCB”；已回收块为斜纹 + “已回收”，不再活跃。</li>' +
            '<li>heap current 曲线（' + escapeHtml(firstId) + '→' + escapeHtml(lastId) + '）：' + escapeHtml(heapSeq) + '；峰值 ' + escapeHtml(String(isNum(meta.heapPeak) ? meta.heapPeak : 0)) + ' B、最终 ' +
              escapeHtml(String(isNum(meta.heapFinal) ? meta.heapFinal : 0)) + ' B。' +
              escapeHtml(freedText || '无释放事件') + '；' + ctx.allocEvents.length + ' 条 alloc/free 事件见账本。</li>' +
            '<li>FP 在 heap 时：HEAP 图顶部显示 <code>FP → 0x…</code> 红色标签 + 贯穿块图的红色虚线；落点在活跃帧帧内（entry/A：<code>FP = frameLow + 8</code>；helper：<code>FP = SP = 帧底</code>）。caller 8 B 位于帧块高地址端（帧之后）。</li>' +
            '<li><code>meta.heapNote</code>：' + escapeHtml(heapNote) + '</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>共享栈、B 与 helper</h3>' +
          '<ul>' +
            '<li>' + escapeHtml(bWrapLabel) + ' 帧（' + (wrapperFrame ? wrapperFrame.size : '—') + ' B，含 TCB 与保存的 r7/lr）是 ' + escapeHtml(bLabel) +
              ' 的 caller/root；' + escapeHtml(bLabel) + ' 栈帧 ' + (bFrame ? bFrame.size : '—') + ' B；SP=' + escapeHtml(bLabel) + ' 帧底、FP=' + escapeHtml(bLabel) +
              ' 帧内；stack_base=' + escapeHtml(bLabel) + ' 帧底（' + escapeHtml(bSbSteps.join('、') || '—') + '）。</li>' +
            '<li>' + escapeHtml(helperStep || 'helper 步') + ' ' + escapeHtml(helperName) + ' 帧 ' + (syncFrame ? syncFrame.size : '—') + ' B 位于 ' + escapeHtml(bLabel) +
              ' 栈帧下方：SP=FP；stack_base 仍为 ' + escapeHtml(bLabel) + ' 边界；' + escapeHtml(bLabel) + '/' + escapeHtml(bWrapName) + ' 保留；' +
              (syncFrame ? 'helper 帧 ' + escapeHtml(formatAddr(syncFrame.low) + '..' + escapeHtml(formatAddr(syncFrame.high))) + '；' : '') +
              '返回后 helper 帧释放，SP 回 stack_base，FP 仍为 A heap 帧。</li>' +
            (helperGdbText ? '<li>' + escapeHtml(helperGdbText) + '</li>' : '') +
            '<li><b>同步调用口径（meta.syncNote）</b>：' + escapeHtml(syncNote) + '</li>' +
            '<li>' + escapeHtml(s11Like.join('、') || 'B 退出后') + '：' + escapeHtml(bLabel) + ' 退出 → ' + escapeHtml(bWrapName) + '/' + escapeHtml(bLabel) +
              ' 栈帧与栈 TCB 回收，stack 仅 mainbase；SP 回 stack_base，FP 仍在 heap（与纯栈版 SP 停在旧 B 边界不同，见 ' + escapeHtml(s11Like.join('/') || '对应步') + ' detail/key）。</li>' +
            '<li>stack_base 绿色虚线/标签；stack_base 为 null 的步骤（' + escapeHtml(nullSbSteps.join('、') || '无') + '）不显示；SP=stack_base 时标注 <code>= sb</code>。</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card legend__card--caller">' +
          '<h3>caller 链接与跨区 caller</h3>' +
          '<ul>' +
            '<li>' + ctx.callers.length + ' 条 caller（随帧存在过滤）：' + linkTextHtml + '。</li>' +
            '<li>root：' + escapeHtml(roots.join('；') || '—') + '。root 是执行流根，不等于创建者。</li>' +
            '<li>创建关系（' + escapeHtml(createPairsText || '—') + '）不是 caller；不会画 ' + escapeHtml(createArrowsText || '—') +
              ' 的 caller 箭头，也不画任何跨任务箭头。</li>' +
            '<li><b>跨区 caller</b>：' + escapeHtml(crossRouteText) + ' 是普通 C 调用；栈图用橙色虚线箭头 + 右侧“跨区 caller”标签标注，caller 列表同步高亮；' +
              '不会伪造 stack 内的 A 帧。</li>' +
            '<li><code>AsyncTaskStartup</code> → ' + escapeHtml(startupDefs.map(function (d) { var f = ctx.frameMap.get(d.to); return f ? f.label : d.to; }).join(' / ') || 'entry / A') +
              ' 是各自 heap 帧块内的 8 B caller 帧（root），在 HEAP 块图与 caller 列表中表示。</li>' +
            '<li>meta.callerNote：' + escapeHtml(meta.callerNote || '—') + '</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>等待状态（waits）与 Notify</h3>' +
          '<ul>' +
            '<li><code>waits</code> 是步骤级状态：<code>ARMED</code>=已安装未阻塞，<code>WAIT</code>=挂起，<code>PASS</code>=本步内初始条件通过，<code>GO</code>=本步内被唤醒，<code>EXIT</code>=已退出，<code>—</code>=未安装/未创建。条件文本来自 <code>tasks[].waitCond</code>（waitable 列表由数据推导）。</li>' +
            '<li><code>meta.waitNote</code>：' + escapeHtml(waitNote) + '</li>' +
            notifyNote +
          '</ul>' +
        '</div>' +
        '<div class="legend__card legend__card--key">' +
          '<h3>关键步骤（KEY）</h3>' +
          '<ul class="legend__key-list">' +
            (keySteps.length
              ? keySteps.map(function (step) {
                  return '<li><b>' + escapeHtml(step.id) + '</b>' + escapeHtml(step.title || '') + '：' + escapeHtml(step.key) + '</li>';
                }).join('')
              : '<li>本数据未标记 key 步骤。</li>') +
          '</ul>' +
        '</div>' +
      '</div>' +
      '<p class="legend__footer">数据来源：' + escapeHtml(meta.measured || 'scenario-heap.js') +
        '。全部步骤、地址、heap 块、帧、alloc/free 事件、caller、状态、标志与 KEY 文案均读取自 <code>scenario-heap.js</code>（<code>window.HEAP_STACK_SCENARIO</code>）；页面未手写任何步骤数据或地址。</p>';
  }

  /* ------------------------------------------------------------------------
   * 4. Per-step renderers
   * ---------------------------------------------------------------------- */

  function flashClass(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    // force reflow so the animation restarts on repeated changes
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function activeFrameText(view) {
    if (!view.activeFrame) return '—';
    var label = view.activeFrame.label;
    // Heap frame labels already carry "（heap 帧）"; stack labels get the region appended.
    if (view.activeFrame.region === 'heap' && /heap/.test(label)) return label;
    return label + '（' + view.activeFrame.region + '）';
  }

  function renderTaskCards(step, view, prevStep) {
    var ctx = state.ctx;
    ctx.taskOrder.forEach(function (taskKey) {
      var ref = state.cardEls.get(taskKey);
      if (!ref) return;
      var stateValue = (step.states && step.states[taskKey]) || '—';
      var tcb = view.tcbByTask[taskKey] || { kind: 'none', tag: '—', detail: '—', current: false };
      var waitRaw = step.waits && Object.prototype.hasOwnProperty.call(step.waits, taskKey) ? step.waits[taskKey] : null;

      ref.chip.textContent = stateValue;
      ref.chip.className = 'chip chip--' + stateClass(stateValue);
      ref.card.classList.toggle('is-running', step.running === taskKey);
      ref.card.dataset.state = stateValue;
      ref.card.dataset.tcbKind = tcb.kind;

      var tcbHtml = '<span class="tcb-kind tcb-kind--' + escapeHtml(tcb.kind) + '" data-tcb-kind="' + escapeHtml(tcb.kind) + '">' +
        escapeHtml(tcb.tag) + '</span>';
      if (tcb.detail && tcb.detail !== '—') {
        tcbHtml += ' <span class="tcb-detail">' + escapeHtml(tcb.detail) + '</span>';
      }
      if (tcb.current) tcbHtml += '<span class="cur-badge">当前</span>';
      ref.tcb.innerHTML = tcbHtml;

      if (ref.waitPill) {
        if (waitRaw == null) {
          ref.waitPill.textContent = '—';
          ref.waitPill.className = 'wait-pill wait-pill--none';
          ref.waitPill.dataset.waitState = '—';
        } else {
          var parsed = parseWaitState(waitRaw);
          ref.waitPill.textContent = parsed.text;
          ref.waitPill.className = 'wait-pill wait-pill--' + parsed.tone;
          ref.waitPill.dataset.waitState = parsed.base;
        }
      }

      if (prevStep) {
        var prevState = prevStep.states ? prevStep.states[taskKey] : undefined;
        var prevInfo = currentTcbInfo(prevStep, ctx);
        var prevTcb = tcbLocation(taskKey, prevStep, ctx, prevInfo);
        if (prevState !== stateValue || prevTcb.kind !== tcb.kind || prevTcb.detail !== tcb.detail || prevTcb.current !== tcb.current) {
          flashClass(ref.card, 'is-flash');
        }
      }
    });
  }

  function renderReadyQueues(step) {
    var ctx = state.ctx;
    var ready = Array.isArray(step.ready) ? step.ready : [];
    var html = ready.length
      ? ready.map(function (taskKey) {
          var label = taskLabel(taskKey, ctx);
          var color = colorFor(taskKey, ctx);
          return '<span class="queue-chip" data-ready-task="' + escapeHtml(taskKey) + '" style="--task-color:' + escapeHtml(color) +
            '; --task-border:' + hexToRgba(color, 0.45) + '">' + escapeHtml(label) + '</span>';
        }).join('')
      : '<span class="queue-empty">—（无就绪任务）</span>';
    state.els.readyQueue.innerHTML = html;
    state.els.readyQueueSide.innerHTML = html;
    state.els.readyQueue.dataset.ready = ready.join(',');
    state.els.readyQueueSide.dataset.ready = ready.join(',');
  }

  function applyMarker(el, y, addr, hidden) {
    if (!el) return;
    el.hidden = !!hidden;
    if (hidden) return;
    el.style.top = y + 'px';
    el.dataset.addr = formatAddr(addr);
  }

  function setLeader(el, offset) {
    if (!el) return;
    if (Math.abs(offset) < 3) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    el.style.top = Math.min(0, offset) + 'px';
    el.style.height = Math.abs(offset) + 'px';
  }

  function createFrameEl(frame, ctx) {
    var layout = ctx.layout;
    var height = Math.max(1, (frame.high - frame.low) * layout.scale);
    var compact = height < 64;
    var extra = (frame.kind === 'fast' || frame.kind === 'sync') && height >= 80;
    var color = frame.task ? colorFor(frame.task, ctx) : FALLBACK_COLOR;
    var el = document.createElement('div');

    el.className = 'frame frame--' + (frame.kind || 'generic') + (compact ? ' frame--compact' : '') + (extra ? ' frame--extra' : '');
    el.setAttribute('role', 'group');
    el.dataset.frameId = frame.id;
    el.dataset.task = frame.task || '';
    el.dataset.kind = frame.kind || '';
    el.dataset.region = 'stack';
    el.dataset.caller = frame.caller || '';
    el.dataset.crossRegion = frame.crossRegion ? 'true' : 'false';
    el.style.top = layout.yOf(frame.high) + 'px';
    el.style.height = height + 'px';
    el.style.setProperty('--frame-color', color);
    el.style.setProperty('--frame-bg', hexToRgba(color, frame.task ? 0.08 : 0.05));
    el.style.setProperty('--frame-border', hexToRgba(color, frame.task ? 0.36 : 0.28));
    el.style.setProperty('--frame-color-strong', hexToRgba(color, 0.8));

    var fpText = isNum(frame.fp) ? formatAddr(frame.fp) : '—';
    var rangeText = formatAddr(frame.low) + '–' + formatAddr(frame.high);
    var sizeText = frame.size != null ? frame.size + ' B' : '—';
    var callerText = frame.callerLabel || (frame.task && ctx.tasks[frame.task] ? ctx.tasks[frame.task].caller : null);

    var metaHtml = '';
    if (compact) {
      metaHtml = '<div class="frame__meta frame__meta--compact">' +
        '<span class="frame__size">' + escapeHtml(sizeText) + '</span><span class="sep">·</span>' +
        '<span class="mono">' + escapeHtml(rangeText) + '</span><span class="sep">·</span>' +
        '<span class="frame__fp">FP=' + escapeHtml(fpText) + '</span>' +
      '</div>';
    } else {
      metaHtml += '<div class="frame__meta">' +
        '<span class="frame__size">' + escapeHtml(sizeText) + '</span><span class="sep">·</span>' +
        '<span class="mono">' + escapeHtml(rangeText) + '</span>' +
      '</div>';
      var fpSuffix = frame.kind === 'wrapper' ? '（TCB 底）' : (!isNum(frame.fp) ? '（base 帧）' : '');
      var fpLine = '<span class="frame__fp">FP=' + escapeHtml(fpText) + escapeHtml(fpSuffix) + '</span>';
      if (isNum(frame.sp)) {
        fpLine += '<span class="sep">·</span><span class="mono">SP=' + escapeHtml(formatAddr(frame.sp)) + '</span>';
      }
      metaHtml += '<div class="frame__meta">' + fpLine + '</div>';
      if (extra && callerText) {
        metaHtml += '<div class="frame__meta frame__meta--extra"><span class="frame__caller">caller: <b>' + escapeHtml(callerText) + '</b></span></div>';
      }
    }

    el.innerHTML =
      '<div class="frame__head">' +
        '<span class="frame__name"><span class="frame__dot" aria-hidden="true"></span>' + escapeHtml(frame.label || frame.id) + '</span>' +
        '<span class="frame__badges" data-role="badges"></span>' +
      '</div>' +
      metaHtml;
    return el;
  }

  function updateFrameEl(el, frame, step, view) {
    var isActive = frame.id === step.activeFrame;
    var isCurrentTcb = frame.id === view.stackCurrentTcbFrameId;
    var isCurrentFp = !!view.hints.fpInStack && isNum(frame.fp) && frame.fp === step.fp;
    var isRoot = !!(frame.root || frame.kind === 'wrapper');
    var stateValue = frame.task && step.states ? (step.states[frame.task] || '—') : '—';

    el.classList.toggle('is-active', isActive);
    el.classList.toggle('is-current-tcb', isCurrentTcb);
    el.classList.toggle('is-current-fp', isCurrentFp);
    el.classList.toggle('is-root', isRoot);
    el.dataset.active = isActive ? 'true' : 'false';
    el.dataset.currentTcb = isCurrentTcb ? 'true' : 'false';
    el.dataset.currentFp = isCurrentFp ? 'true' : 'false';
    el.dataset.state = stateValue;
    el.dataset.root = isRoot ? 'true' : 'false';
    el.dataset.tcb = frame.tcb ? 'true' : 'false';

    var badges = [];
    if (isActive) {
      var suffix = stateValue && stateValue !== '—' ? ' · ' + stateValue : '';
      badges.push('<span class="badge badge--active">ACTIVE' + escapeHtml(suffix) + '</span>');
    } else if (frame.task && frame.kind !== 'wrapper' && frame.kind !== 'sync' && stateValue && stateValue !== '—') {
      badges.push('<span class="badge badge--' + stateClass(stateValue) + '">' + escapeHtml(stateValue) + '</span>');
    }
    if (frame.kind === 'sync') badges.push('<span class="badge badge--sync">SYNC</span>');
    if (frame.crossRegion) badges.push('<span class="badge badge--cross">跨区</span>');
    if (frame.tcb) badges.push('<span class="badge badge--tcb">TCB</span>');
    if (isRoot) badges.push('<span class="badge badge--root">ROOT</span>');
    if (isCurrentTcb) {
      if (frame.tcb) badges.push('<span class="badge badge--current">当前</span>');
      else badges.push('<span class="badge badge--static">静态 TCB</span>');
    }
    if (frame.kind === 'base') badges.push('<span class="badge badge--base">BASE</span>');

    var badgesEl = el.querySelector('[data-role="badges"]');
    if (badgesEl) badgesEl.innerHTML = badges.join('');

    var aria = frame.label + ' 帧' +
      (frame.size != null ? '，' + frame.size + ' B' : '') +
      '，地址 ' + formatAddr(frame.low) + ' 到 ' + formatAddr(frame.high) +
      (isNum(frame.fp) ? '，FP ' + formatAddr(frame.fp) : '') +
      (isNum(frame.sp) ? '，SP ' + formatAddr(frame.sp) : '') +
      (frame.tcb ? '，含 TCB' : '') +
      (frame.crossRegion ? '，跨区普通 C 调用帧' : '') +
      (isActive ? '，当前活跃帧' : '') +
      (stateValue && stateValue !== '—' ? '，任务状态 ' + stateValue : '');
    el.setAttribute('aria-label', aria);
    el.title = aria;
  }

  function scheduleEnterCleanup(el) {
    if (state.frameEnterTimers.has(el)) clearTimeout(state.frameEnterTimers.get(el));
    var timer = setTimeout(function () {
      state.frameEnterTimers.delete(el);
      el.classList.remove('is-entering');
    }, FRAME_ENTER_MS + 40);
    state.frameEnterTimers.set(el, timer);
  }

  function renderFrameLayer(step, view) {
    var ctx = state.ctx;
    var layer = state.stack.frameLayer;
    var presentIds = new Set(view.stackFrames.map(function (frame) { return frame.id; }));

    view.stackFrames.forEach(function (frame) {
      var el = state.frameEls.get(frame.id);
      var isNew = false;
      if (!el) {
        el = createFrameEl(frame, ctx);
        state.frameEls.set(frame.id, el);
        layer.appendChild(el);
        isNew = true;
      }
      var exitTimer = state.frameExitTimers.get(frame.id);
      if (exitTimer) {
        clearTimeout(exitTimer);
        state.frameExitTimers.delete(frame.id);
      }
      if (el.classList.contains('is-leaving')) {
        el.classList.remove('is-leaving');
        el.classList.remove('is-entering');
        el.removeAttribute('aria-hidden');
        delete el.dataset.leaving;
        void el.offsetWidth;
        el.classList.add('is-entering');
        scheduleEnterCleanup(el);
      } else if (isNew) {
        el.classList.add('is-entering');
        scheduleEnterCleanup(el);
      }
      delete el.dataset.leaving;
      updateFrameEl(el, frame, step, view);
    });

    Array.from(state.frameEls.keys()).forEach(function (id) {
      if (presentIds.has(id)) return;
      var el = state.frameEls.get(id);
      if (!el || el.classList.contains('is-leaving')) return;
      el.classList.remove('is-active', 'is-current-tcb', 'is-current-fp', 'is-root', 'is-entering');
      el.classList.add('is-leaving');
      el.dataset.leaving = 'true';
      el.setAttribute('aria-hidden', 'true');
      el.dataset.active = 'false';
      el.dataset.currentTcb = 'false';
      el.dataset.currentFp = 'false';
      el.dataset.state = 'EXIT';
      var leavingBadges = el.querySelector('[data-role="badges"]');
      if (leavingBadges) leavingBadges.innerHTML = '<span class="badge badge--exit">EXIT</span>';
      var timer = setTimeout(function () {
        state.frameExitTimers.delete(id);
        if (state.frameEls.get(id) === el) {
          state.frameEls.delete(id);
          if (el.parentNode) el.parentNode.removeChild(el);
        }
      }, FRAME_EXIT_MS + 40);
      state.frameExitTimers.set(id, timer);
    });
  }

  function renderCallerArrows(step, view) {
    var ctx = state.ctx;
    var layout = ctx.layout;
    var active = view.callerStates.filter(function (s) { return s.active; });
    var laneLinks = active.filter(function (s) { return s.toFrame && s.toFrame.region === 'stack'; });
    var stackFrames = view.stackFrames;
    var toY = function (frame) {
      return (layout.yOf(frame.high) + layout.yOf(frame.low)) / 2;
    };
    var groups = laneLinks.map(function (s) {
      var def = s.def;
      var to = s.toFrame;
      var y2 = toY(to);
      if (def.kind === 'wrapper-root') {
        var wf = stackFrames.find(function (f) {
          return (f.kind === 'wrapper' || f.tcb) && f.fp === def.fromAddr;
        });
        if (!wf) return '';
        var y1 = toY(wf);
        var color = colorFor(to.task, ctx);
        var d = 'M 1 ' + y1.toFixed(1) + ' H 11 V ' + y2.toFixed(1) + ' H 9';
        return '<g data-caller-id="' + escapeHtml(def.id) + '" data-caller-from="' + escapeHtml(wf.id) + '" data-caller-to="' + escapeHtml(to.id) +
          '" data-task="' + escapeHtml(to.task) + '" data-same-task="true" data-track="wrapper" data-from-region="stack" data-to-region="stack" data-cross-region="false">' +
          '<title>caller 箭头：' + escapeHtml(wf.label) + ' → ' + escapeHtml(to.label) + '（同任务；wrapper 是根）</title>' +
          '<path class="caller-path-halo" d="' + d + '"></path>' +
          '<path class="caller-path" d="' + d + '" stroke="' + escapeHtml(color) + '"></path>' +
          '<polygon class="caller-arrow" points="1,' + y2.toFixed(1) + ' 10,' + (y2 - 5.5).toFixed(1) + ' 10,' + (y2 + 5.5).toFixed(1) + '" fill="' + escapeHtml(color) + '"></polygon>' +
          '<circle class="caller-origin" cx="2" cy="' + y1.toFixed(1) + '" r="3" fill="' + escapeHtml(color) + '"></circle>' +
        '</g>';
      }
      if (def.kind === 'ordinary-c') {
        var crossColor = '#ea580c';
        var d2 = 'M 34 ' + y2.toFixed(1) + ' H 9';
        return '<g data-caller-id="' + escapeHtml(def.id) + '" data-caller-from="' + escapeHtml(def.label) + '" data-caller-to="' + escapeHtml(to.id) +
          '" data-task="' + escapeHtml(to.task) + '" data-same-task="true" data-track="cross" data-from-region="heap" data-to-region="stack" data-cross-region="true">' +
          '<title>跨区 caller：' + escapeHtml(def.label) + '（heap 帧 ' + escapeHtml(formatAddr(def.fromAddr)) + '）→ ' + escapeHtml(to.label) + '（stack；普通 C 调用）</title>' +
          '<path class="caller-path-halo" d="' + d2 + '"></path>' +
          '<path class="caller-path caller-path--cross" d="' + d2 + '" stroke="' + crossColor + '"></path>' +
          '<polygon class="caller-arrow" points="1,' + y2.toFixed(1) + ' 10,' + (y2 - 5.5).toFixed(1) + ' 10,' + (y2 + 5.5).toFixed(1) + '" fill="' + crossColor + '"></polygon>' +
          '<circle class="caller-origin" cx="34" cy="' + y2.toFixed(1) + '" r="3" fill="' + crossColor + '"></circle>' +
        '</g>';
      }
      return '';
    }).join('');

    var aria = laneLinks.length
      ? '栈图 caller 箭头：' + laneLinks.map(function (s) {
          return s.def.label + ' → ' + s.toFrame.label + (s.crossRegion ? '（跨区普通 C 调用）' : '（栈根）');
        }).join('；')
      : '当前步骤没有栈图 caller 箭头';
    state.stack.callerArrows.innerHTML =
      '<svg class="caller-lane__svg" viewBox="0 0 34 ' + layout.plotHeight + '" preserveAspectRatio="none" role="img" aria-label="' +
      escapeHtml(aria) + '">' + groups + '</svg>';
    state.stack.stage.dataset.callerCount = String(laneLinks.length);
    state.stack.stage.dataset.callerLinks = laneLinks.map(function (s) { return s.def.id; }).join(',');
    state.stack.stage.dataset.activeCallers = active.map(function (s) { return s.def.id; }).join(',');

    var crossLink = laneLinks.find(function (s) { return s.crossRegion; });
    var pill = state.stack.crossPill;
    if (crossLink && pill) {
      pill.hidden = false;
      pill.style.top = toY(crossLink.toFrame) + 'px';
      pill.dataset.callerId = crossLink.def.id;
      pill.dataset.fromRegion = 'heap';
      pill.dataset.toRegion = 'stack';
      pill.innerHTML = '<span class="cross-caller-pill__tag">跨区 caller</span><span class="cross-caller-pill__route"><b>' +
        escapeHtml(crossLink.def.label) + '</b>（heap）→ <b>' + escapeHtml(crossLink.toFrame.label) + '</b>（stack）</span>';
      pill.title = '跨区 caller：' + crossLink.def.label + '（heap 帧 ' + formatAddr(crossLink.def.fromAddr) + '）→ ' +
        crossLink.toFrame.label + '（stack；普通 C 调用）';
    } else if (pill) {
      pill.hidden = true;
      pill.innerHTML = '';
      pill.dataset.callerId = '';
    }
  }

  function renderRightGutter(step, view) {
    var ctx = state.ctx;
    var layout = ctx.layout;
    var hints = view.hints;
    var sb = hints.sb;
    var mergedKey = null;
    if (sb !== null) {
      var hit = state.tickDefs.find(function (def) { return def.addr === sb; });
      if (hit) mergedKey = hit.key;
    }

    state.tickDefs.forEach(function (def) {
      var el = state.tickEls[def.key];
      if (!el) return;
      var merged = mergedKey === def.key;
      el.classList.toggle('is-sb', merged);
      el.dataset.sb = merged ? 'true' : 'false';
      if (merged) {
        el.innerHTML = '<span class="tick__addr">' + escapeHtml(formatAddr(def.addr)) + '</span>' +
          '<span class="tick__name"><span class="sb-tag">sb</span> = ' + escapeHtml(def.name) + '</span>';
      } else {
        el.innerHTML = '<span class="tick__addr">' + escapeHtml(formatAddr(def.addr)) + '</span>' +
          '<span class="tick__name">' + escapeHtml(def.name) + '</span>';
      }
      var laneTick = state.laneTickEls[def.key];
      if (laneTick) laneTick.classList.toggle('is-sb', sb !== null && def.addr === sb);
    });

    var sbLabel = state.stack.sbLabel;
    var laneSb = state.stack.laneSb;
    if (sb === null) {
      sbLabel.hidden = true;
      sbLabel.innerHTML = '';
      sbLabel.dataset.addr = '';
      laneSb.hidden = true;
    } else if (mergedKey) {
      sbLabel.hidden = true;
      sbLabel.innerHTML = '';
      sbLabel.dataset.addr = formatAddr(sb);
      laneSb.hidden = false;
      laneSb.style.top = layout.yOf(sb) + 'px';
    } else {
      sbLabel.hidden = false;
      sbLabel.style.top = layout.yOf(sb) + 'px';
      sbLabel.dataset.addr = formatAddr(sb);
      var sbHintShort = String(hints.sbHint || '').replace(/\s*·\s*stackBase\s*$/i, '');
      sbLabel.innerHTML = '<span class="sb-label__row"><span class="sb-tag">sb</span><span class="sb-label__addr">' +
        escapeHtml(formatAddr(sb)) + '</span></span><span class="sb-label__hint">stack_base · ' + escapeHtml(sbHintShort) + '</span>';
      laneSb.hidden = false;
      laneSb.style.top = layout.yOf(sb) + 'px';
    }
    state.stack.stage.dataset.sbMerged = sb === null ? 'none' : (mergedKey || 'separate');
  }

  function renderCallerList(step, view) {
    var byId = {};
    view.callerStates.forEach(function (s) { byId[s.id] = s; });
    state.callerEls.forEach(function (el, id) {
      var s = byId[id];
      var active = !!(s && s.active);
      el.classList.toggle('is-active', active);
      el.classList.toggle('is-inactive', !active);
      el.dataset.active = active ? 'true' : 'false';
      var tag = el.querySelector('[data-role="caller-active-tag"]');
      if (tag) tag.textContent = active ? '当前生效' : '未生效';
      if (s) {
        el.setAttribute('aria-label', s.def.label + ' → ' + (s.toFrame ? s.toFrame.label : s.def.to) + '（' +
          s.fromRegion + ' → ' + s.toRegion + '，' + (active ? '当前生效' : '未生效') + '）');
      }
    });
    var activeIds = view.callerStates.filter(function (s) { return s.active; }).map(function (s) { return s.id; });
    state.els.callerLegend.dataset.activeCount = String(activeIds.length);
    state.els.callerLegend.dataset.activeIds = activeIds.join(',');
  }

  function renderHeapMap(step, view) {
    var ctx = state.ctx;
    var hl = ctx.heapLayout;
    var heap = view.heap;
    var live = new Set(heap.live || []);
    var freed = new Set(heap.freed || []);
    var activeBlockId = view.activeBlockId || null;
    var currentBlockId = view.currentHeapBlockId || null;
    var crossCaller = view.callerStates.find(function (s) { return s.active && s.crossRegion; }) || null;
    var crossSourceFrame = crossCaller
      ? ctx.frames.find(function (f) { return f.region === 'heap' && f.fp === crossCaller.def.fromAddr; }) || null
      : null;
    var crossBlockId = crossSourceFrame ? crossSourceFrame.blockId : null;

    ctx.heapBlocks.forEach(function (block) {
      var ref = state.heapMap.blockEls.get(block.id);
      if (!ref) return;
      var st = live.has(block.id) ? 'live' : (freed.has(block.id) ? 'freed' : 'unallocated');
      var isActive = block.id === activeBlockId;
      var isCurrent = block.id === currentBlockId;
      ref.el.classList.toggle('is-live', st === 'live');
      ref.el.classList.toggle('is-freed', st === 'freed');
      ref.el.classList.toggle('is-unallocated', st === 'unallocated');
      ref.el.classList.toggle('is-active', isActive);
      ref.el.classList.toggle('is-current-tcb', isCurrent);
      ref.el.classList.toggle('is-cross-source', block.id === crossBlockId);
      ref.el.dataset.state = st;
      ref.el.dataset.active = isActive ? 'true' : 'false';
      ref.el.dataset.currentTcb = isCurrent ? 'true' : 'false';
      ref.el.dataset.crossSource = block.id === crossBlockId ? 'true' : 'false';
      ref.el.dataset.task = block.task || '';
      ref.el.dataset.kind = block.kind || '';
      ref.el.dataset.region = 'heap';
      if (ref.stateEl) {
        ref.stateEl.textContent = st === 'live' ? 'LIVE' : (st === 'freed' ? '已回收' : '未分配');
        ref.stateEl.className = 'heap-block__state heap-block__state--' + st;
      }
      if (ref.activeEl) {
        ref.activeEl.hidden = !isActive;
        ref.activeEl.textContent = isActive ? 'ACTIVE · ' + ((step.states && step.states[block.task]) || 'RUN') : 'ACTIVE';
      }
      if (ref.currentEl) ref.currentEl.hidden = !isCurrent;
      if (ref.crossEl) {
        var showCross = block.id === crossBlockId && !!crossCaller;
        ref.crossEl.hidden = !showCross;
        ref.crossEl.textContent = showCross ? '跨区 → ' + (crossCaller.toFrame ? crossCaller.toFrame.label : crossCaller.def.to) : '';
      }
      var stateText = st === 'live' ? 'live' : (st === 'freed' ? '已回收' : '未分配');
      ref.el.setAttribute('aria-label', block.label + '，' + formatAddr(block.blockLow) + '..' + formatAddr(block.blockHigh) + '，' +
        block.blockSize + ' B，' + stateText + (isActive ? '，当前活跃 heap 帧' : '') + (isCurrent ? '，当前 TCB' : '') +
        (block.id === crossBlockId && crossCaller ? '，跨区 caller → ' + (crossCaller.toFrame ? crossCaller.toFrame.label : crossCaller.def.to) : ''));
      ref.el.title = block.label + ' · ' + formatAddr(block.blockLow) + '..' + formatAddr(block.blockHigh) + ' · ' +
        block.blockSize + ' B · ' + stateText +
        (block.id === crossBlockId && crossCaller ? ' · 跨区 caller → ' + (crossCaller.toFrame ? crossCaller.toFrame.label : crossCaller.def.to) : '');
    });

    var marker = state.heapMap.fpMarker;
    var idle = state.heapMap.fpIdle;
    var line = state.heapMap.fpLine;
    if (view.hints.fpInHeap) {
      var x = hl.xPct(step.fp);
      marker.hidden = false;
      idle.hidden = true;
      line.hidden = false;
      marker.style.left = x.toFixed(2) + '%';
      line.style.left = x.toFixed(2) + '%';
      marker.dataset.addr = formatAddr(step.fp);
      line.dataset.addr = formatAddr(step.fp);
      var addrEl = marker.querySelector('[data-role="fp-addr"]');
      if (addrEl) addrEl.textContent = 'FP → ' + formatAddr(step.fp);
      marker.title = 'FP → ' + formatAddr(step.fp) + '（' + view.hints.fpHint + '，heap）';
    } else {
      marker.hidden = true;
      idle.hidden = false;
      line.hidden = true;
      marker.dataset.addr = '';
      line.dataset.addr = '';
      idle.textContent = 'FP 在 stack（' + formatAddr(step.fp) + '，见下方栈图）';
    }

    state.els.heapSummary.innerHTML =
      '<span class="heap-stat heap-stat--current">current <b>' + heap.current + ' B</b></span>' +
      '<span class="heap-stat heap-stat--peak">peak <b>' + heap.peak + ' B</b></span>' +
      '<span class="heap-stat">used span <b>' + hl.usedBytes + ' B</b></span>' +
      '<span class="heap-stat">arena <b>' + (isNum(hl.size) ? (hl.size / 1024) + ' KiB' : '—') + '</b></span>' +
      '<span class="heap-stat">arena 空闲 <b>' + (isNum(hl.size) && isNum(hl.usedBytes) ? ((hl.size - hl.usedBytes) / 1024).toFixed(1) + ' KiB' : '—') + '</b></span>';

    var chips = ['<span class="present-frames__label">heap 块（' + ctx.heapBlocks.length + '）</span>'];
    ctx.heapBlocks.forEach(function (block) {
      var st = live.has(block.id) ? 'live' : (freed.has(block.id) ? 'freed' : 'unallocated');
      var cls = ['heap-block-chip', 'heap-block-chip--' + st];
      if (block.id === activeBlockId) cls.push('heap-block-chip--active');
      var color = colorFor(block.task, ctx);
      var text = block.label + ' · ' + (st === 'live' ? 'LIVE' : (st === 'freed' ? '已回收' : '未分配'));
      chips.push('<span class="' + cls.join(' ') + '" data-block-chip="' + escapeHtml(block.id) + '" data-state="' + st +
        '" data-active="' + (block.id === activeBlockId ? 'true' : 'false') + '" style="--task-color:' + escapeHtml(color) +
        '" title="' + escapeHtml(block.label + ' · ' + formatAddr(block.blockLow) + '..' + formatAddr(block.blockHigh)) + '">' +
        escapeHtml(text) + '</span>');
    });
    state.els.heapPresentBlocks.innerHTML = chips.join('');
    state.els.heapPresentBlocks.dataset.live = (heap.live || []).join(',');
    state.els.heapPresentBlocks.dataset.freed = (heap.freed || []).join(',');

    var sec = state.els.heapMapSection;
    sec.dataset.current = String(heap.current);
    sec.dataset.peak = String(heap.peak);
    sec.dataset.activeBlock = activeBlockId || '';
    sec.dataset.currentTcbBlock = currentBlockId || '';
    sec.dataset.fpInHeap = view.hints.fpInHeap ? 'true' : 'false';
    sec.dataset.fpAddr = view.hints.fpInHeap ? formatAddr(step.fp) : '';
    var mapEl = state.els.heapMap;
    mapEl.dataset.current = String(heap.current);
    mapEl.dataset.peak = String(heap.peak);
    mapEl.dataset.fpInHeap = view.hints.fpInHeap ? 'true' : 'false';
    mapEl.dataset.fpAddr = view.hints.fpInHeap ? formatAddr(step.fp) : '';
    mapEl.dataset.activeBlock = activeBlockId || '';
    mapEl.dataset.currentTcbBlock = currentBlockId || '';
  }

  function renderHeapLedger(step, view) {
    var ctx = state.ctx;
    var hl = state.heapLedger;
    var heap = view.heap;
    var idx = state.index;
    if (hl.curEl) hl.curEl.textContent = heap.current + ' B';
    if (hl.peakEl) hl.peakEl.textContent = heap.peak + ' B';
    if (hl.finalEl) hl.finalEl.textContent = (isNum(ctx.meta.heapFinal) ? ctx.meta.heapFinal : 0) + ' B';

    hl.curveEls.forEach(function (bar, i) {
      var v = ctx.steps[i].heap ? ctx.steps[i].heap.current : 0;
      bar.classList.toggle('is-current', i === idx);
      bar.classList.toggle('is-past', i < idx);
      bar.dataset.current = i === idx ? 'true' : 'false';
      bar.dataset.value = String(v);
      bar.setAttribute('aria-label', ctx.steps[i].id + ' heap current ' + v + ' B');
    });
    hl.eventEls.forEach(function (el) {
      var evIdx = Number(el.dataset.eventIndex);
      var occurred = idx >= evIdx;
      var current = idx === evIdx;
      el.classList.toggle('is-pending', !occurred);
      el.classList.toggle('is-current', current);
      el.dataset.occurred = occurred ? 'true' : 'false';
      el.dataset.current = current ? 'true' : 'false';
    });

    var liveBlocks = (heap.live || []).map(function (id) { return ctx.blockMap.get(id); }).filter(Boolean);
    var freedBlocks = (heap.freed || []).map(function (id) { return ctx.blockMap.get(id); }).filter(Boolean);
    if (hl.liveChips) {
      hl.liveChips.innerHTML = liveBlocks.length
        ? liveBlocks.map(function (b) {
            return '<span class="heap-chip heap-chip--live" data-block-id="' + escapeHtml(b.id) + '" title="' +
              escapeHtml(b.label + ' · ' + formatAddr(b.blockLow) + '..' + formatAddr(b.blockHigh)) + '">' +
              escapeHtml(b.label) + ' ' + b.blockSize + ' B</span>';
          }).join('')
        : '<span class="heap-chip heap-chip--empty">—（无 live 块）</span>';
    }
    if (hl.freedChips) {
      hl.freedChips.innerHTML = freedBlocks.length
        ? freedBlocks.map(function (b) {
            return '<span class="heap-chip heap-chip--freed" data-block-id="' + escapeHtml(b.id) + '" title="' +
              escapeHtml(b.label + ' · ' + formatAddr(b.blockLow) + '..' + formatAddr(b.blockHigh)) + '">' +
              escapeHtml(b.label) + ' ' + b.blockSize + ' B</span>';
          }).join('')
        : '<span class="heap-chip heap-chip--empty">—（无 freed 块）</span>';
    }
    var liveBytes = liveBlocks.reduce(function (a, b) { return a + (b.blockSize || 0); }, 0);
    var freedBytes = freedBlocks.reduce(function (a, b) { return a + (b.blockSize || 0); }, 0);
    if (hl.liveSum) hl.liveSum.textContent = liveBytes + ' B';
    if (hl.freedSum) hl.freedSum.textContent = freedBytes + ' B';
  }

  function renderStaticPanel(step, view, prevStep) {
    var ctx = state.ctx;
    var statics = view.statics;
    state.staticRows.forEach(function (entry) {
      var current = statics.rows.find(function (row) { return row.item === entry.item; });
      if (!current) return;
      var changed = false;
      if (prevStep) {
        var prev = staticRowState(entry.item, prevStep, ctx);
        changed = prev.kind !== current.kind || prev.raw !== current.raw || prev.currentText !== current.currentText;
      }
      entry.row.dataset.stateKind = current.kind;
      entry.row.dataset.task = current.taskKey || '';
      entry.row.className = 'static-row static-row--' + current.kind;
      entry.pill.className = 'static-pill static-pill--' + current.pillClass;
      entry.pill.textContent = current.pill;
      entry.current.innerHTML = '当前：' + escapeHtml(current.currentText);
      if (changed) flashClass(entry.row, 'is-flash');
    });

    var countEl = $('migration-count');
    var trackEl = $('migration-track');
    var fillEl = $('migration-fill');
    var chipsEl = $('migration-chips');
    if (countEl) countEl.textContent = statics.migratedCount + ' / ' + statics.total;
    if (trackEl) {
      trackEl.setAttribute('aria-valuenow', String(statics.migratedCount));
      trackEl.setAttribute('aria-valuemax', String(statics.total));
    }
    if (fillEl) fillEl.style.width = (statics.total ? (statics.migratedCount / statics.total) * 100 : 0) + '%';
    if (chipsEl) {
      chipsEl.innerHTML = statics.tasksState.map(function (item) {
        var label = item.kind === 'stale' ? 'STALE' : (item.kind === 'active' ? 'BOOT' : '—');
        return '<span class="mig-chip mig-chip--' + escapeHtml(item.kind) + '" data-task="' + escapeHtml(item.task) +
          '" data-kind="' + escapeHtml(item.kind) + '">' + escapeHtml(taskLabel(item.task, ctx)) + ' ' + escapeHtml(label) + '</span>';
      }).join('');
    }
    state.els.migrationSummary.dataset.migrated = String(statics.migratedCount);
    state.els.migrationSummary.dataset.total = String(statics.total);
  }

  function renderWaitables(step, view, prevStep) {
    var ctx = state.ctx;
    var notify = view.notify;
    var box = state.els.notifyBox;

    // Reset attribute before reflow so the pulse re-triggers on consecutive Notify steps.
    box.dataset.notify = 'false';
    box.classList.remove('is-active');
    void box.offsetWidth;
    if (notify) {
      box.dataset.notify = 'true';
      box.classList.add('is-active');
      var notifierText = notify.notifier || '—';
      var wakeText = notify.woken ? '唤醒 ' + notify.woken : '未直接唤醒任务';
      box.innerHTML =
        '<span class="notify-box__icon" aria-hidden="true">⚡</span>' +
        '<div class="notify-box__body">' +
          '<div class="notify-box__head">' +
            '<span class="notify-tag">ASYNC_NOTIFY</span>' +
            '<span class="notify-who">触发：' + escapeHtml(notifierText) + ' → ' + escapeHtml(wakeText) + '</span>' +
          '</div>' +
          '<p class="notify-box__text">' + escapeHtml(notify.text) + '</p>' +
        '</div>';
    } else {
      box.innerHTML =
        '<span class="notify-box__icon notify-box__icon--idle" aria-hidden="true">○</span>' +
        '<div class="notify-box__body">' +
          '<div class="notify-box__head">' +
            '<span class="notify-tag notify-tag--idle">NO NOTIFY</span>' +
            '<span class="notify-who">本步无 Async_Notify</span>' +
          '</div>' +
        '</div>';
    }
    if (notify) {
      box.dataset.notifier = notify.notifier || '';
      box.dataset.woken = notify.woken || '';
    } else {
      box.dataset.notifier = '';
      box.dataset.woken = '';
    }

    ctx.waitables.forEach(function (waitable) {
      var ref = state.waitEls.get(waitable.id);
      if (!ref) return;
      var raw = step.waits && Object.prototype.hasOwnProperty.call(step.waits, waitable.task) ? step.waits[waitable.task] : '—';
      var parsed = parseWaitState(raw == null ? '—' : raw);
      var changed = !!(prevStep && prevStep.waits && prevStep.waits[waitable.task] !== raw);
      var woken = !!(notify && notify.woken && notify.woken === waitable.task);
      var notifier = !!(notify && notify.notifier && notify.notifier === waitable.task && !woken);

      ref.chip.textContent = parsed.text;
      ref.chip.className = 'chip chip--sm chip--' + waitClass(parsed.tone);
      ref.row.dataset.waitState = parsed.base;
      ref.row.classList.remove('is-woken', 'is-notifier');
      if (woken || notifier) void ref.row.offsetWidth;
      ref.row.classList.toggle('is-woken', woken);
      ref.row.classList.toggle('is-notifier', notifier);
      if (ref.wake) {
        ref.wake.hidden = !woken;
        ref.wake.textContent = woken ? '已唤醒 ' + waitable.task + '（Async_Notify）' : '';
      }
      if (changed) flashClass(ref.row, 'is-flash');
    });

    FLAG_NAMES.forEach(function (name) {
      var ref = state.flagEls.get(name);
      if (!ref) return;
      var rawValue = step.flags && Object.prototype.hasOwnProperty.call(step.flags, name) ? step.flags[name] : '—';
      var numeric = Number(rawValue);
      var changed = !!(prevStep && prevStep.flags && prevStep.flags[name] !== rawValue);
      ref.el.dataset.value = String(rawValue);
      ref.el.classList.toggle('is-one', numeric === 1);
      ref.value.textContent = String(rawValue);
      ref.hint.textContent = flagHint(name, numeric);
      if (changed) {
        ref.el.classList.remove('is-changed');
        void ref.el.offsetWidth;
        ref.el.classList.add('is-changed');
      } else {
        ref.el.classList.remove('is-changed');
      }
    });
  }

  function renderStack(step, view) {
    var ctx = state.ctx;
    var layout = ctx.layout;
    var hints = view.hints;
    var alert = view.alert;
    var els = state.els;
    var fpInStack = hints.fpInStack;
    var syncLabels = unique(ctx.frames.filter(function (f) { return f.kind === 'sync'; }).map(function (f) { return f.label; }));

    // step strip
    els.stackStepId.textContent = step.id;
    els.stackStepTitle.textContent = step.title || '';
    els.stackRunning.textContent = 'running: ' + (step.running || '—');
    els.stackRunning.style.setProperty('--task-color', colorFor(step.running, ctx));
    els.stackActiveFrame.textContent = 'activeFrame: ' + activeFrameText(view);

    // readout
    els.readoutSp.textContent = formatAddr(step.sp);
    els.readoutSpHint.textContent = hints.spHint;
    els.readoutFp.textContent = formatAddr(step.fp);
    els.readoutFpHint.textContent = hints.fpHint + ' · ' + hints.fpRegion;
    els.readoutSb.textContent = hints.sb === null ? '—' : formatAddr(hints.sb);
    els.readoutSbHint.textContent = hints.sb === null ? '未设置（null）' : hints.sbHint;
    els.readoutHeap.textContent = view.heap.current + ' / ' + view.heap.peak + ' B';
    els.readoutHeapHint.textContent = 'used ' + ctx.heapLayout.usedBytes + ' B 块区 · final ' +
      (isNum(ctx.meta.heapFinal) ? ctx.meta.heapFinal : 0) + ' B';

    els.readoutSpRegion.textContent = 'stack';
    els.readoutSpRegion.className = 'region-tag region-tag--stack';
    els.readoutFpRegion.textContent = hints.fpRegion;
    els.readoutFpRegion.className = 'region-tag region-tag--' + hints.fpRegion;
    if (els.readoutItemSp) els.readoutItemSp.dataset.region = 'stack';
    if (els.readoutItemFp) els.readoutItemFp.dataset.region = hints.fpRegion;
    if (els.readoutItemHeap) els.readoutItemHeap.dataset.region = 'heap';

    els.readoutTcb.textContent = step.tcb || '—';
    els.readoutTcbRegion.textContent = view.tcbInfo.region;
    els.readoutTcbRegion.className = 'region-tag region-tag--' + (view.tcbInfo.region === 'none' ? 'none' : view.tcbInfo.region);
    els.readoutActiveFrame.textContent = view.activeFrame ? view.activeFrame.label : '—';
    els.readoutActiveRegion.textContent = view.activeFrame ? view.activeFrame.region : '—';
    els.readoutActiveRegion.className = 'region-tag region-tag--' + (view.activeFrame ? view.activeFrame.region : 'none');

    var readout = els.stackReadout;
    readout.classList.toggle('is-cross', hints.fpRegion === 'heap');
    readout.classList.toggle('is-helper', alert.tone === 'helper');
    readout.classList.toggle('is-separated', hints.fpInStack && hints.delta !== 0);
    readout.classList.toggle('is-split', alert.tone === 'cross' || alert.tone === 'helper');
    readout.dataset.sp = formatAddr(step.sp);
    readout.dataset.fp = formatAddr(step.fp);
    readout.dataset.sb = hints.sb === null ? '' : formatAddr(hints.sb);
    readout.dataset.fpRegion = hints.fpRegion;
    readout.dataset.spRegion = 'stack';
    readout.dataset.tone = alert.tone;
    readout.dataset.heapCurrent = String(view.heap.current);
    readout.dataset.heapPeak = String(view.heap.peak);

    // alert
    els.spAlert.dataset.tone = alert.tone;
    els.spAlert.dataset.spRegion = 'stack';
    els.spAlert.dataset.fpRegion = hints.fpRegion;
    els.spAlert.dataset.crossRegion = hints.fpRegion === 'heap' ? 'true' : 'false';
    els.spAlertBadge.textContent = alert.badge;
    els.spAlertText.textContent = alert.text;

    // stage data attributes
    var stage = state.stack.stage;
    stage.dataset.step = step.id;
    stage.dataset.running = step.running || '';
    stage.dataset.activeFrame = step.activeFrame || '';
    stage.dataset.activeRegion = view.activeRegion;
    stage.dataset.sp = formatAddr(step.sp);
    stage.dataset.spRegion = 'stack';
    stage.dataset.fp = formatAddr(step.fp);
    stage.dataset.fpRegion = hints.fpRegion;
    stage.dataset.fpInStack = fpInStack ? 'true' : 'false';
    stage.dataset.sb = hints.sb === null ? '' : formatAddr(hints.sb);
    stage.dataset.separated = (hints.fpInStack && hints.delta !== 0) ? 'true' : 'false';
    stage.dataset.spFp = alert.tone;
    stage.dataset.frames = view.stackFrames.map(function (frame) { return frame.id; }).join(',');
    stage.dataset.heapCurrent = String(view.heap.current);
    stage.dataset.heapPeak = String(view.heap.peak);
    stage.classList.toggle('is-cross', hints.fpRegion === 'heap');
    stage.classList.toggle('is-helper', alert.tone === 'helper');
    stage.classList.toggle('is-separated', hints.fpInStack && hints.delta !== 0);
    stage.classList.toggle('is-split', alert.tone === 'cross' || alert.tone === 'helper');
    state.stack.col.dataset.step = step.id;
    state.stack.col.dataset.frames = view.stackFrames.map(function (frame) { return frame.id; }).join(',');
    state.stack.col.dataset.activeFrame = (view.activeFrame && view.activeFrame.region === 'stack') ? step.activeFrame : '';

    // free / reclaimed region (stack only)
    var freeHeight = view.freeHeight;
    if (freeHeight > 1) {
      var hasReclaimed = view.stackExitedTasks.length > 0 || view.helperRetired;
      var compactFree = freeHeight < 64;
      var freeParts = ['<span class="free-region__title">空闲栈区</span>'];
      if (!compactFree) {
        freeParts.push('<span class="free-region__meta">' + (hasReclaimed ? '未使用 / 已回收' : '未使用') + '</span>');
      }
      var reclaimedParts = [];
      if (view.stackExitedTasks.length) {
        var exitedLabels = view.stackExitedTasks.map(function (key) { return taskLabel(key, ctx); });
        var exitedWrappers = view.stackExitedTasks.map(function (key) { return wrapperNameForTask(key, ctx); });
        reclaimedParts.push(exitedLabels.length === 1
          ? exitedLabels[0] + ' 帧 + ' + exitedWrappers[0] + '（栈 TCB）'
          : exitedLabels.join('、') + ' 帧 + ' + exitedWrappers.join('/') + '（栈 TCB）');
      }
      if (view.helperRetired) reclaimedParts.push((syncLabels[0] || 'helper') + ' 帧（已返回）');
      if (reclaimedParts.length) {
        freeParts.push('<span class="free-region__reclaimed">已回收：' + escapeHtml(reclaimedParts.join('；')) + '</span>');
      }
      if (hints.belowBase > 0 && hints.sb !== null) {
        freeParts.push('<span class="free-region__below">SP 低于 stack_base ' + escapeHtml(formatHexValue(hints.belowBase)) +
          '（' + hints.belowBase + ' B）</span>');
      }
      state.stack.freeRegion.hidden = false;
      state.stack.freeRegion.style.top = view.freeTop + 'px';
      state.stack.freeRegion.style.height = Math.max(1, freeHeight) + 'px';
      state.stack.freeInner.innerHTML = freeParts.join('');
    } else {
      state.stack.freeRegion.hidden = true;
      state.stack.freeInner.innerHTML = '';
    }

    // frames (stack only)
    renderFrameLayer(step, view);

    // markers
    var ySp = layout.yOf(step.sp);
    var same = fpInStack && step.sp === step.fp;
    applyMarker(state.stack.markerSp, same ? ySp - 1.5 : ySp, step.sp, false);
    if (hints.sb === null) {
      applyMarker(state.stack.markerSb, 0, 0, true);
      state.stack.markerSb.dataset.region = 'stack';
    } else {
      var ySb = layout.yOf(hints.sb);
      var sbLineY = ySb;
      if (hints.sb === step.sp) sbLineY = same ? ySp - 4 : ySp - 3;
      else if (fpInStack && hints.sb === step.fp) sbLineY = layout.yOf(step.fp) + 3;
      applyMarker(state.stack.markerSb, sbLineY, hints.sb, false);
      state.stack.markerSb.dataset.region = 'stack';
    }

    // SP / FP pointer anchors (FP only when it lives on the stack)
    var ptrSp = state.stack.ptrSp;
    var ptrFp = state.stack.ptrFp;
    if (fpInStack) {
      var yFp = layout.yOf(step.fp);
      applyMarker(state.stack.markerFp, same ? yFp + 1.5 : yFp, step.fp, false);
      state.stack.markerFp.dataset.region = 'stack';
      ptrSp.hidden = false;
      ptrFp.hidden = false;
      ptrSp.style.top = ySp + 'px';
      ptrFp.style.top = yFp + 'px';
      ptrSp.dataset.addr = formatAddr(step.sp);
      ptrSp.dataset.region = 'stack';
      ptrFp.dataset.addr = formatAddr(step.fp);
      ptrFp.dataset.region = 'stack';
      ptrSp.dataset.y = ySp.toFixed(1);
      ptrFp.dataset.y = yFp.toFixed(1);
      var offsets = computePointerOffsets(ySp, yFp, layout.plotHeight);
      state.stack.ptrSpLabel.style.top = offsets.sp + 'px';
      state.stack.ptrFpLabel.style.top = offsets.fp + 'px';
      setLeader(state.stack.ptrSpLeader, offsets.sp);
      setLeader(state.stack.ptrFpLeader, offsets.fp);
      state.stack.ptrSpAddr.textContent = formatAddr(step.sp);
      state.stack.ptrFpAddr.textContent = formatAddr(step.fp);
      state.stack.ptrSpHint.textContent = hints.spHint;
      state.stack.ptrFpHint.textContent = hints.fpHint;
      var gap = Math.abs(yFp - ySp);
      if (hints.delta !== 0 && gap >= 90) {
        state.stack.bracket.hidden = false;
        state.stack.bracket.style.top = Math.min(ySp, yFp) + 'px';
        state.stack.bracket.style.height = gap + 'px';
        state.stack.bracketHex.textContent = formatDeltaHex(hints.delta);
        state.stack.bracketBytes.textContent = Math.abs(hints.delta) + ' B';
      } else {
        state.stack.bracket.hidden = true;
      }
    } else {
      // FP lives in heap: never draw it in the stack map.
      applyMarker(state.stack.markerFp, 0, 0, true);
      state.stack.markerFp.dataset.region = 'heap';
      ptrFp.hidden = true;
      ptrFp.dataset.addr = formatAddr(step.fp);
      ptrFp.dataset.region = 'heap';
      delete ptrFp.dataset.y;
      ptrSp.hidden = false;
      ptrSp.style.top = ySp + 'px';
      ptrSp.dataset.addr = formatAddr(step.sp);
      ptrSp.dataset.region = 'stack';
      ptrSp.dataset.y = ySp.toFixed(1);
      state.stack.ptrSpLabel.style.top = '0px';
      setLeader(state.stack.ptrSpLeader, 0);
      setLeader(state.stack.ptrFpLeader, 0);
      state.stack.ptrSpAddr.textContent = formatAddr(step.sp);
      state.stack.ptrFpAddr.textContent = formatAddr(step.fp);
      state.stack.ptrSpHint.textContent = hints.spHint;
      state.stack.ptrFpHint.textContent = hints.fpHint;
      state.stack.bracket.hidden = true;
    }

    // caller arrows (wrapper_B→B + cross-region A→sync_helper), right gutter, caller list
    renderCallerArrows(step, view);
    renderRightGutter(step, view);
    renderCallerList(step, view);

    // present stack frame chips
    var chips = ['<span class="present-frames__label">当前栈帧（' + view.stackFrames.length + '）</span>'];
    view.stackFrames.forEach(function (frame) {
      var chipClasses = ['frame-chip'];
      if (frame.id === step.activeFrame) chipClasses.push('frame-chip--active');
      if (frame.id === view.stackCurrentTcbFrameId) chipClasses.push('frame-chip--tcb');
      var color = frame.task ? colorFor(frame.task, ctx) : FALLBACK_COLOR;
      chips.push('<span class="' + chipClasses.join(' ') + '" data-frame-chip="' + escapeHtml(frame.id) + '" style="--task-color:' +
        escapeHtml(color) + '" title="' + escapeHtml(frame.label) + ' · ' + escapeHtml(formatAddr(frame.low)) + '–' +
        escapeHtml(formatAddr(frame.high)) + '">' + escapeHtml(frame.label) + '</span>');
    });
    els.presentFrames.innerHTML = chips.join('');
    els.presentFrames.dataset.frames = view.stackFrames.map(function (frame) { return frame.id; }).join(',');
  }

  function renderTimeline(step, index) {
    state.timelineEls.forEach(function (node, nodeIndex) {
      node.classList.remove('is-current', 'is-past', 'is-future');
      var cls = nodeIndex === index ? 'is-current' : (nodeIndex < index ? 'is-past' : 'is-future');
      node.classList.add(cls);
      node.dataset.state = cls.replace('is-', '');
      if (nodeIndex === index) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
    });
  }

  function scrollTimelineTo(index) {
    var node = state.timelineEls[index];
    var scroller = state.els.timelineScroll;
    if (!node || !scroller) return;
    var scrollerRect = scroller.getBoundingClientRect();
    var nodeRect = node.getBoundingClientRect();
    var margin = 16;
    if (nodeRect.left < scrollerRect.left + margin || nodeRect.right > scrollerRect.right - margin) {
      var delta = (nodeRect.left + nodeRect.width / 2) - (scrollerRect.left + scrollerRect.width / 2);
      if (typeof scroller.scrollBy === 'function') {
        scroller.scrollBy({ left: delta, behavior: state.reducedMotion ? 'auto' : 'smooth' });
      } else {
        scroller.scrollLeft += delta;
      }
    }
  }

  function renderTableSelection(step) {
    state.tableRows.forEach(function (row, id) {
      var current = id === step.id;
      row.classList.toggle('is-current', current);
      if (current) row.setAttribute('aria-current', 'true');
      else row.removeAttribute('aria-current');
    });
  }

  function renderEvent(step, view) {
    var ctx = state.ctx;
    var keyHtml = step.key
      ? '<div class="key-callout" data-key="true"><span class="key-callout__label">KEY · 关键点</span><p class="key-callout__text">' + escapeHtml(step.key) + '</p></div>'
      : '';
    var notifyHtml = step.notify
      ? '<p class="event-card__notify"><b>Notify：</b>' + escapeHtml(step.notify) + '</p>'
      : '';
    state.els.eventCard.innerHTML =
      '<div class="event-card__head">' +
        '<span class="step-badge">' + escapeHtml(step.id) + '</span>' +
        '<h3 class="event-card__title">' + escapeHtml(step.title || '') + '</h3>' +
        '<span class="running-chip" style="--task-color:' + escapeHtml(colorFor(step.running, ctx)) + '">running: ' + escapeHtml(step.running || '—') + '</span>' +
        '<span class="active-chip">activeFrame: ' + escapeHtml(activeFrameText(view)) + '</span>' +
        '<span class="region-tag region-tag--heap">heap ' + view.heap.current + ' / ' + view.heap.peak + ' B</span>' +
      '</div>' +
      '<p class="event-card__event">' + escapeHtml(step.event || '') + '</p>' +
      '<p class="event-card__detail">' + escapeHtml(step.detail || '') + '</p>' +
      keyHtml +
      notifyHtml;
    state.els.eventCard.dataset.step = step.id;
    state.els.eventCard.dataset.hasKey = step.key ? 'true' : 'false';
    state.els.eventCard.dataset.notify = step.notify ? 'true' : 'false';
  }

  function renderAnnouncer(step, view) {
    if (!state.els.stepAnnouncer) return;
    var sbText = view.hints.sb === null ? '未设置' : formatAddr(view.hints.sb);
    var parts = [
      '当前步骤 ' + step.id + '：' + (step.title || ''),
      '运行 ' + (step.running || '—'),
      '活跃帧 ' + (view.activeFrame ? view.activeFrame.label : '—') + '（' + view.activeRegion + '）',
      'SP ' + formatAddr(step.sp) + '（stack）',
      'FP ' + formatAddr(step.fp) + '（' + view.hints.fpRegion + '）',
      'sb ' + sbText,
      'heap current ' + view.heap.current + ' B / peak ' + view.heap.peak + ' B'
    ];
    if (step.notify) parts.push('Notify：' + step.notify);
    state.els.stepAnnouncer.textContent = parts.join('；') + '。';
  }

  function renderControls() {
    var ctx = state.ctx;
    if (!ctx || !ctx.steps.length) return;
    var els = state.els;
    var total = ctx.steps.length;
    var last = total - 1;
    var step = ctx.steps[state.index];
    var atEnd = state.index >= last;

    els.stepCounter.textContent = step.id + ' · ' + (state.index + 1) + ' / ' + total;
    els.stepProgress.setAttribute('aria-valuenow', String(state.index + 1));
    els.stepProgress.setAttribute('aria-valuemax', String(total));
    els.stepProgress.setAttribute('aria-valuetext', step.id + ' · 第 ' + (state.index + 1) + ' 步 / 共 ' + total + ' 步');
    els.progressFill.style.width = (((state.index + 1) / total) * 100) + '%';
    els.btnPrev.disabled = state.index <= 0;
    els.btnNext.disabled = atEnd;
    els.btnPlay.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
    els.btnPlay.classList.toggle('is-playing', state.playing);

    if (state.playing) {
      els.playIcon.textContent = '⏸';
      els.playLabel.textContent = '暂停';
      els.btnPlay.setAttribute('aria-label', '暂停播放');
      els.btnPlay.title = '暂停（Space）';
      els.playbackState.textContent = '播放中 · ' + state.speed + '×';
      els.playbackState.classList.add('is-playing');
    } else {
      els.playIcon.textContent = '▶';
      els.playLabel.textContent = atEnd ? '重播' : '播放';
      els.btnPlay.setAttribute('aria-label', atEnd ? '从头播放' : '播放');
      els.btnPlay.title = atEnd ? '从头播放（Space）' : '播放（Space）';
      els.playbackState.textContent = atEnd ? '已到末尾' : '已暂停';
      els.playbackState.classList.remove('is-playing');
    }
    SPEED_BUTTONS.forEach(function (btn) {
      var speed = Number(btn.dataset.speed);
      btn.setAttribute('aria-pressed', speed === state.speed ? 'true' : 'false');
    });
    els.chkLoop.checked = state.loop;
  }

  function updateScrollHints() {
    var hint = $('stack-scroll-hint');
    var scroller = state.els.stackScroll;
    if (!hint || !scroller) return;
    hint.hidden = !(scroller.scrollWidth > scroller.clientWidth + 2);
  }

  function showStep(nextIndex, options) {
    options = options || {};
    var ctx = state.ctx;
    var total = ctx.steps.length;
    var index = clamp(Math.round(Number(nextIndex) || 0), 0, total - 1);
    var prevStep = options.initial ? null : state.prevStep;
    var step = ctx.steps[index];
    var view = buildViewModel(step, ctx);

    state.index = index;
    state.prevStep = step;

    var app = state.els.app;
    app.dataset.step = step.id;
    app.dataset.stepIndex = String(index);
    app.dataset.running = step.running || '';
    app.dataset.sp = formatAddr(step.sp);
    app.dataset.fp = formatAddr(step.fp);
    app.dataset.sb = step.sb == null ? '' : formatAddr(step.sb);
    app.dataset.activeFrame = step.activeFrame || '';
    app.dataset.activeRegion = view.activeRegion;
    app.dataset.fpRegion = view.hints.fpRegion;
    app.dataset.spFp = view.alert.tone;
    app.dataset.heapCurrent = String(view.heap.current);
    app.dataset.heapPeak = String(view.heap.peak);

    renderTaskCards(step, view, prevStep);
    renderReadyQueues(step);
    renderStack(step, view);
    renderHeapMap(step, view);
    renderHeapLedger(step, view);
    renderStaticPanel(step, view, prevStep);
    renderWaitables(step, view, prevStep);
    renderTimeline(step, index);
    renderEvent(step, view);
    renderTableSelection(step);
    renderControls();
    renderAnnouncer(step, view);

    if (!options.noScroll) scrollTimelineTo(index);

    if (!state.initialized) {
      state.initialized = true;
      var stage = state.stack.stage;
      if (stage) {
        var raf = typeof global.requestAnimationFrame === 'function'
          ? global.requestAnimationFrame.bind(global)
          : function (cb) { return setTimeout(cb, 16); };
        raf(function () {
          stage.classList.remove('is-initializing');
          stage.classList.add('is-ready');
          updateScrollHints();
        });
      }
    }
  }

  /* ------------------------------------------------------------------------
   * 5. Playback, events, boot
   * ---------------------------------------------------------------------- */

  function clearTimer() {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (!state.playing) return;
    var last = state.ctx.steps.length - 1;
    if (state.index >= last && !state.loop) return;
    var dwell = BASE_DWELL_MS / state.speed;
    state.timer = setTimeout(advanceAuto, dwell);
  }

  function advanceAuto() {
    state.timer = null;
    if (!state.playing) return;
    var last = state.ctx.steps.length - 1;
    if (state.index >= last) {
      if (state.loop) {
        showStep(0, { fromAuto: true });
        scheduleNext();
      } else {
        pause();
      }
      return;
    }
    showStep(state.index + 1, { fromAuto: true });
    if (state.index >= last && !state.loop) {
      pause();
      return;
    }
    scheduleNext();
  }

  function play() {
    if (state.playing) return;
    var last = state.ctx.steps.length - 1;
    if (state.index >= last) {
      showStep(0, { fromAuto: true });
    }
    state.playing = true;
    renderControls();
    scheduleNext();
  }

  function pause() {
    clearTimer();
    if (!state.playing) {
      renderControls();
      return;
    }
    state.playing = false;
    renderControls();
  }

  function togglePlay() {
    if (state.playing) pause();
    else play();
  }

  function manualStep(delta) {
    pause();
    var next = clamp(state.index + delta, 0, state.ctx.steps.length - 1);
    if (next !== state.index) showStep(next);
    else renderControls();
  }

  function goToIndex(index) {
    pause();
    var count = state.ctx.steps.length;
    var next = clamp(Math.round(Number(index) || 0), 0, count - 1);
    if (next !== state.index) showStep(next);
    else renderControls();
  }

  function resetAll() {
    pause();
    if (state.index !== 0) showStep(0);
    else renderControls();
  }

  function setSpeed(value) {
    var speed = SPEEDS.indexOf(value) !== -1 ? value : 1;
    state.speed = speed;
    if (state.playing) scheduleNext();
    renderControls();
  }

  function setLoop(checked) {
    state.loop = !!checked;
    if (state.playing && state.index >= state.ctx.steps.length - 1 && state.loop) scheduleNext();
    renderControls();
  }

  function isEditableTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest('textarea, select, [contenteditable="true"], ' +
      'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"])');
  }

  function isActivatableTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return !!target.closest('button, a, input, select, textarea, [role="button"], [role="tab"]');
  }

  function onKeydown(event) {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    var target = event.target;
    if (isEditableTarget(target)) return;
    var key = event.key;

    if (key === 'ArrowLeft') {
      event.preventDefault();
      manualStep(-1);
    } else if (key === 'ArrowRight') {
      event.preventDefault();
      manualStep(1);
    } else if (key === ' ' || key === 'Spacebar' || key === 'Space') {
      if (event.repeat) return;
      if (isActivatableTarget(target)) return; // native button activation
      event.preventDefault();
      togglePlay();
    } else if (key === 'r' || key === 'R') {
      if (event.repeat) return;
      event.preventDefault();
      resetAll();
    }
  }

  function bindEvents() {
    var els = state.els;

    els.btnReset.addEventListener('click', resetAll);
    els.btnPrev.addEventListener('click', function () { manualStep(-1); });
    els.btnNext.addEventListener('click', function () { manualStep(1); });
    els.btnPlay.addEventListener('click', togglePlay);

    SPEED_BUTTONS.forEach(function (btn) {
      btn.addEventListener('click', function () { setSpeed(Number(btn.dataset.speed)); });
    });

    els.chkLoop.addEventListener('change', function () { setLoop(els.chkLoop.checked); });

    state.els.timeline.addEventListener('click', function (event) {
      var node = event.target && event.target.closest ? event.target.closest('[data-step-index]') : null;
      if (!node || !state.els.timeline.contains(node)) return;
      goToIndex(Number(node.dataset.stepIndex));
    });

    state.els.tableWrap.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest ? event.target.closest('.table-jump') : null;
      if (!btn || !state.els.tableWrap.contains(btn)) return;
      goToIndex(Number(btn.dataset.stepIndex));
    });

    document.addEventListener('keydown', onKeydown);
    if (typeof global.addEventListener === 'function') {
      global.addEventListener('resize', updateScrollHints);
    }

    if (global.matchMedia) {
      var mq = global.matchMedia('(prefers-reduced-motion: reduce)');
      state.reducedMotion = !!mq.matches;
      var onMotionChange = function (event) { state.reducedMotion = !!event.matches; };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotionChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onMotionChange);
    }
  }

  function boot() {
    var scenario = global.HEAP_STACK_SCENARIO;
    if (!scenario || !Array.isArray(scenario.steps) || !scenario.steps.length) {
      showFatal('未找到 <code>window.HEAP_STACK_SCENARIO</code>。请确认 <code>scenario-heap.js</code> 与本页位于同一目录并在 <code>heap-stack-app.js</code> 之前加载。');
      return;
    }

    var ctx = buildIndex(scenario);
    state.scenario = scenario;
    state.ctx = ctx;
    state.reducedMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

    var validation = validateScenario(ctx);
    if (validation.issues.length) {
      if (global.console && console.warn) {
        console.warn('[heap-stack-viz] scenario validation:', validation.issues);
      }
    }

    cacheEls();
    SPEED_BUTTONS = Array.prototype.slice.call(document.querySelectorAll('.speed-btn'));

    initHeader();
    initTaskCards();
    initStackStage();
    initHeapMap();
    initHeapLedger();
    initStaticPanel();
    initWaitables();
    initTimeline();
    initTable();
    initLegend();
    bindEvents();

    showStep(0, { initial: true });
  }

  /* ------------------------------------------------------------------------
   * Export helpers for tests / future extensions
   * ---------------------------------------------------------------------- */

  var HeapStackApp = {
    version: '1.0.0',
    boot: boot,
    getState: function () { return state; },
    helpers: {
      escapeHtml: escapeHtml,
      isNum: isNum,
      formatAddr: formatAddr,
      formatBytes: formatBytes,
      formatDeltaBytes: formatDeltaBytes,
      formatDeltaHex: formatDeltaHex,
      hexToRgba: hexToRgba,
      stateClass: stateClass,
      waitClass: waitClass,
      buildIndex: buildIndex,
      colorFor: colorFor,
      taskLabel: taskLabel,
      taskMode: taskMode,
      taskAllocInfo: taskAllocInfo,
      getStepFrames: getStepFrames,
      getStackFrames: getStackFrames,
      getHeapFrames: getHeapFrames,
      wrapperFrameForTask: wrapperFrameForTask,
      wrapperNameForTask: wrapperNameForTask,
      heapFrameForTask: heapFrameForTask,
      blocksForTask: blocksForTask,
      activeFastTask: activeFastTask,
      heapBlockState: heapBlockState,
      parseWaitState: parseWaitState,
      parseNotify: parseNotify,
      currentTcbInfo: currentTcbInfo,
      tcbLocation: tcbLocation,
      creatorOf: creatorOf,
      buildCreationPairs: buildCreationPairs,
      buildCallerLinkStates: buildCallerLinkStates,
      callerLinks: callerLinks,
      helperState: helperState,
      describeHeapState: describeHeapState,
      describeBStackState: describeBStackState,
      describeHelperState: describeHelperState,
      buildAddressHints: buildAddressHints,
      buildSpFpAlert: buildSpFpAlert,
      staticStateKind: staticStateKind,
      mutableBootTasks: mutableBootTasks,
      computeMigrationEvents: computeMigrationEvents,
      staticTaskForItem: staticTaskForItem,
      staticRowState: staticRowState,
      buildStaticsView: buildStaticsView,
      stepSummary: stepSummary,
      buildViewModel: buildViewModel,
      getStepView: getStepView,
      buildTableRows: buildTableRows,
      computePointerOffsets: computePointerOffsets,
      validateScenario: validateScenario
    }
  };

  global.HeapStackApp = HeapStackApp;
  // Convenience alias so generic tooling can use the same accessor name as the pure page.
  global.PureStackApp = HeapStackApp;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
