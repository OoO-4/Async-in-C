/* ==========================================================================
 * 共享栈多任务运行时 · 纯栈版 — visualizer application
 *
 * Zero dependencies. Everything on screen is derived from
 * window.PURE_STACK_SCENARIO (docs/visualizer/scenario.js).
 *
 * Sections:
 *   1. constants & pure formatting helpers
 *   2. pure scenario helpers (views, hints, validation, table rows) — exportable
 *   3. DOM bootstrap: header, cards, stack stage, heap/statics, waitables,
 *      timeline, table, legend
 *   4. per-step renderers (keyed for transitions)
 *   5. playback controls, keyboard, events
 * ========================================================================== */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------------
   * 1. Constants & formatting helpers
   * ---------------------------------------------------------------------- */

  var BASE_DWELL_MS = 1800;          // 1× dwell per step
  var SPEEDS = [0.5, 1, 2];
  var STACK_TARGET_HEIGHT = 720;     // px; scale = 720 / (stackTop - stackLow)
  var FRAME_ENTER_MS = 320;
  var FRAME_EXIT_MS = 220;

  var FALLBACK_COLOR = '#64748b';
  var SP_COLOR = '#2563eb';
  var FP_COLOR = '#dc2626';
  var SB_COLOR = '#16a34a';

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

  /* ------------------------------------------------------------------------
   * 2. Pure scenario helpers
   * ---------------------------------------------------------------------- */

  function buildIndex(scenario) {
    var meta = (scenario && scenario.meta) || {};
    var frames = Array.isArray(scenario && scenario.frames) ? scenario.frames : [];
    var steps = Array.isArray(scenario && scenario.steps) ? scenario.steps : [];
    var tasks = (scenario && scenario.tasks) || {};
    var taskOrder = Object.keys(tasks);
    var waitables = Array.isArray(scenario && scenario.waitables) ? scenario.waitables : [];
    var statics = Array.isArray(scenario && scenario.statics) ? scenario.statics : [];
    var frameMap = new Map();
    frames.forEach(function (frame) { frameMap.set(frame.id, frame); });
    var stepMap = new Map();
    steps.forEach(function (step) { stepMap.set(step.id, step); });

    var top = isNum(meta.stackTop) ? meta.stackTop : 0;
    var low = isNum(meta.stackLow) ? meta.stackLow : 0;
    var range = Math.max(1, top - low);
    var scale = STACK_TARGET_HEIGHT / range;
    var plotHeight = range * scale;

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
      layout: {
        range: range,
        scale: scale,
        plotHeight: plotHeight,
        top: top,
        low: low,
        yOf: function (addr) { return (top - addr) * scale; }
      }
    };
  }

  function colorFor(taskKey, ctx) {
    var colors = (ctx.meta && ctx.meta.taskColors) || {};
    return colors[taskKey] || FALLBACK_COLOR;
  }

  function getStepFrames(step, ctx) {
    return (step && Array.isArray(step.frames) ? step.frames : [])
      .map(function (id) { return ctx.frameMap.get(id); })
      .filter(Boolean);
  }

  function wrapperFrameForTask(taskKey, ctx) {
    for (var i = 0; i < ctx.frames.length; i += 1) {
      var frame = ctx.frames[i];
      if (frame.task === taskKey && (frame.kind === 'wrapper' || frame.tcb)) return frame;
    }
    return null;
  }

  function taskFrameForTask(taskKey, ctx) {
    for (var i = 0; i < ctx.frames.length; i += 1) {
      var frame = ctx.frames[i];
      if (frame.task === taskKey && frame.kind === 'fast') return frame;
    }
    return null;
  }

  function wrapperNameForTask(taskKey, ctx) {
    var task = ctx.tasks[taskKey] || {};
    if (typeof task.wrapper === 'string') {
      var m = /^([^\s]+)/.exec(task.wrapper);
      if (m) return m[1];
    }
    var wf = wrapperFrameForTask(taskKey, ctx);
    return wf ? wf.label.replace(/\s*\+\s*TCB\s*$/i, '') : 'wrapper';
  }

  function wrapperDisplayName(frame, ctx) {
    if (frame && frame.kind && frame.kind !== 'wrapper' && !frame.root) {
      return frame.label || frame.id || '';
    }
    if (frame && frame.task) {
      var task = ctx.tasks[frame.task];
      if (task && typeof task.wrapper === 'string') {
        var m = /^([^\s]+)/.exec(task.wrapper);
        if (m) return m[1];
      }
    }
    return String((frame && (frame.label || frame.id)) || '').replace(/\s*\+\s*TCB\s*$/i, '');
  }

  function callerBaseName(raw) {
    return String(raw == null ? '' : raw).split(/[\s（(]/)[0] || '';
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

  function allCallerLinks(ctx) {
    var links = [];
    ctx.frames.forEach(function (frame) {
      if (!frame.caller) return;
      var callerFrame = ctx.frameMap.get(frame.caller);
      if (!callerFrame) return;
      links.push({
        from: callerFrame,
        to: frame,
        task: frame.task,
        sameTask: callerFrame.task === frame.task
      });
    });
    return links;
  }

  function callerLinks(step, ctx) {
    var present = getStepFrames(step, ctx);
    var presentIds = new Set(present.map(function (frame) { return frame.id; }));
    var links = [];
    var skipped = [];
    present.forEach(function (frame) {
      if (!frame.caller) return;
      var callerFrame = ctx.frameMap.get(frame.caller);
      if (!callerFrame || !presentIds.has(frame.caller)) {
        skipped.push({ child: frame.id, caller: frame.caller, reason: 'caller not present' });
        return;
      }
      if (callerFrame.task !== frame.task) {
        skipped.push({ child: frame.id, caller: frame.caller, reason: 'cross-task' });
        return;
      }
      links.push({ from: callerFrame, to: frame, task: frame.task });
    });
    return { links: links, skipped: skipped };
  }

  function fastDeltaInfo(ctx) {
    var fast = ctx.frames.filter(function (frame) {
      return frame.kind === 'fast' && isNum(frame.sp) && isNum(frame.fp);
    });
    if (!fast.length) return '';
    var deltas = [];
    fast.forEach(function (frame) {
      var d = frame.fp - frame.sp;
      if (deltas.indexOf(d) === -1) deltas.push(d);
    });
    var names = fast.map(function (frame) { return frame.label; }).join('/');
    if (deltas.length === 1) {
      var d = deltas[0];
      return names + ' 帧：FP = SP ' + (d >= 0 ? '+' : '−') + ' ' + Math.abs(d) + ' B（由 frames[].fp − sp 推导）';
    }
    return fast.map(function (frame) {
      var diff = frame.fp - frame.sp;
      return frame.label + '：FP = SP ' + (diff >= 0 ? '+' : '−') + ' ' + Math.abs(diff) + ' B';
    }).join('；');
  }

  function buildAddressHints(step, ctx, presentFrames) {
    var present = presentFrames || getStepFrames(step, ctx);
    var meta = ctx.meta;
    var sp = step.sp;
    var fp = step.fp;
    var sb = step.sb == null ? null : step.sb;
    var states = step.states || {};

    var spLowFrame = present.find(function (frame) { return frame.low === sp; });
    var spHint;
    if (spLowFrame) {
      spHint = spLowFrame.label + ' 底' + (sb !== null && sp === sb ? ' · = sb' : '');
    } else {
      var oldFrames = ctx.frames.filter(function (frame) {
        return frame.low === sp && frame.task && frame.kind !== 'wrapper' && states[frame.task] === 'EXIT';
      });
      var oldLabels = [];
      oldFrames.forEach(function (frame) {
        if (oldLabels.indexOf(frame.label) === -1) oldLabels.push(frame.label);
      });
      var spParts = [];
      if (sp === meta.stackLow) spParts.push('stackLow');
      else if (sp === meta.stackBase) spParts.push('stackBase');
      if (oldLabels.length) spParts.push('旧 ' + oldLabels.join('/') + ' 边界');
      if (!spParts.length) spParts.push('SP 位置');
      spHint = spParts.join(' · ');
    }

    var fpFrame = present.find(function (frame) { return isNum(frame.fp) && frame.fp === fp; });
    var fpHint;
    if (fpFrame) fpHint = fpFrame.label + ' 帧 FP';
    else if (fp === sp) fpHint = '与 SP 重合';
    else fpHint = 'FP 位置';

    var sbHint = '未设置（null）';
    if (sb !== null) {
      var sbLowFrame = present.find(function (frame) { return frame.low === sb; });
      var sbParts = [];
      if (sbLowFrame) sbParts.push(sbLowFrame.label + ' 底');
      if (sb === meta.stackLow && sbParts.indexOf('stackLow') === -1) sbParts.push('stackLow');
      if (sb === meta.stackBase && sbParts.indexOf('stackBase') === -1) sbParts.push('stackBase');
      if (sb === meta.stackTop) sbParts.push('stackTop');
      sbHint = sbParts.length ? sbParts.join(' · ') : '作用域边界';
    }

    var delta = fp - sp;
    var absDelta = Math.abs(delta);
    var tone = delta === 0 ? 'equal' : (absDelta >= 32 ? 'split' : 'minor');
    var belowBase = sb !== null && sp < sb ? sb - sp : 0;

    return {
      sp: sp,
      fp: fp,
      sb: sb,
      delta: delta,
      absDelta: absDelta,
      tone: tone,
      spHint: spHint,
      fpHint: fpHint,
      sbHint: sbHint,
      belowBase: belowBase
    };
  }

  function buildSpFpAlert(step, ctx, hints) {
    var sp = hints.sp;
    var fp = hints.fp;
    var delta = hints.delta;
    var absDelta = hints.absDelta;
    var hexDelta = formatHexValue(absDelta);

    if (hints.tone === 'equal') {
      var equalFrame = ctx.frameMap.get(step.activeFrame);
      var isSyncCall = !!(equalFrame && equalFrame.kind === 'sync' && hints.sb !== null && hints.belowBase > 0);
      var equalText = 'SP 与 FP 重合于 ' + formatAddr(sp) + '（' + hints.spHint + '）';
      var equalBadge = 'SP = FP';
      if (isSyncCall) {
        equalText += '；stack_base 仍为 ' + formatAddr(hints.sb) + '（' + hints.sbHint + '），SP 低于它 ' + hints.belowBase +
          ' B（' + formatHexValue(hints.belowBase) + '）。这是普通 C 同步调用（helper 帧）在 stack_base/B 帧下方继续向下增长；B 帧保留在 sb 上方；返回后 SP/FP 回 A。';
        equalBadge = 'SP = FP · 同步调用';
      } else {
        if (hints.sb !== null && hints.belowBase > 0) {
          equalText += '；stack_base 为 ' + formatAddr(hints.sb) + '（' + hints.sbHint + '），SP 低于它 ' + hints.belowBase +
            ' B（' + formatHexValue(hints.belowBase) + '）；该帧位于 stack_base 下方（调度帧）';
        }
        equalText += '；本步 SP 与 FP 没有分离。';
      }
      return {
        tone: 'equal',
        badge: equalBadge,
        text: equalText
      };
    }

    var direction = delta > 0
      ? 'FP 比 SP 高 ' + absDelta + ' B（' + hexDelta + '）'
      : 'FP 比 SP 低 ' + absDelta + ' B（' + hexDelta + '）';

    if (hints.tone === 'minor') {
      var info = fastDeltaInfo(ctx);
      return {
        tone: 'minor',
        badge: 'SP ≠ FP',
        text: 'SP = ' + formatAddr(sp) + '（' + hints.spHint + '），FP = ' + formatAddr(fp) + '（' +
          hints.fpHint + '）；' + direction + '。' + (info ? info + '。' : '') +
          'SP 指向帧底，FP 指向帧内位置；左侧指针已错开。'
      };
    }

    var text = 'SP = ' + formatAddr(sp) + '（' + hints.spHint + '），FP = ' + formatAddr(fp) + '（' +
      hints.fpHint + '）；' + direction + '。';
    if (hints.belowBase > 0 && hints.sb !== null) {
      // SP is below the moved-back stack_base: the old boundary belongs to frames that have exited/reclaimed.
      var retiredLabels = [];
      ctx.frames.forEach(function (frame) {
        if (frame.low === sp && frame.kind !== 'wrapper' && frame.task && step.states &&
            step.states[frame.task] === 'EXIT' && retiredLabels.indexOf(frame.label) === -1) {
          retiredLabels.push(frame.label);
        }
      });
      var retiredText = retiredLabels.length ? retiredLabels.join('/') + ' 已退出并回收：' : '';
      text += retiredText + 'SP 停在旧边界，stack_base 已回到 ' + formatAddr(hints.sb) + '（' + hints.sbHint +
        '），SP 低于它 ' + hints.belowBase + ' B（' + formatHexValue(hints.belowBase) + '）；SP 与 stack_base 之间为空闲栈，' +
        'FP 仍指向当前帧（' + hints.fpHint + '）。';
    } else {
      text += 'SP 停在挂起帧边界' + (hints.sb !== null && hints.sp === hints.sb ? '（= stack_base）' : '') +
        '，FP 仍指向当前帧，两者分离，挂起帧保留在 SP 上方，不会被覆盖。';
    }
    return {
      tone: 'split',
      badge: 'SP ≠ FP · 分离',
      text: text
    };
  }

  function currentTcbFrameId(step, ctx, presentFrames) {
    var present = presentFrames || getStepFrames(step, ctx);
    var raw = step.tcb == null ? '' : String(step.tcb);
    var hexMatch = /0x[0-9A-Fa-f]+/.exec(raw);
    if (hexMatch) {
      var addr = parseInt(hexMatch[0], 16);
      var byAddress = present.find(function (frame) {
        return frame.fp === addr || frame.low === addr;
      });
      if (byAddress) return byAddress.id;
    }
    for (var i = 0; i < ctx.taskOrder.length; i += 1) {
      var taskKey = ctx.taskOrder[i];
      if (raw === taskKey || raw.indexOf(taskKey + ' ') === 0 || raw.indexOf(taskKey + ' 0x') === 0) {
        var byTask = present.find(function (frame) { return frame.task === taskKey; });
        if (byTask) return byTask.id;
      }
    }
    return null;
  }

  function tcbLocation(taskKey, step, ctx) {
    var task = ctx.tasks[taskKey] || {};
    var present =
      step && Array.isArray(step.frames) ? step.frames : [];
    var presentSet = new Set(present);
    var stateValue = (step && step.states && step.states[taskKey]) || '—';

    var hasWrapper = typeof task.wrapper === 'string' && task.wrapper.length > 0;
    var inStaticState = !!(step && step.staticState && Object.prototype.hasOwnProperty.call(step.staticState, taskKey));

    // Host frame task (no boot TCB, no wrapper): e.g. main
    if (!hasWrapper && task.boot == null && !inStaticState) {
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

    // Resident scheduler TCB (boot TCB, never migrated): e.g. system
    if (!hasWrapper && !inStaticState) {
      var addrMatch = /0x[0-9A-Fa-f]+/.exec(String(task.boot || ''));
      return {
        kind: 'static',
        tag: '静态 TCB',
        detail: (addrMatch ? addrMatch[0] : '—') + '（常驻 .bss）',
        current: step.running === taskKey && stateValue === 'RUN'
      };
    }

    // FastStatic tasks: static bootstrap -> stack wrapper TCB -> reclaimed
    var staticRaw = inStaticState && step.staticState[taskKey] != null ? String(step.staticState[taskKey]) : '—';
    var wrapperFrame = wrapperFrameForTask(taskKey, ctx);
    var wrapperAddr = null;
    var wrapperAddrMatch = /0x[0-9A-Fa-f]+/.exec(String(task.wrapper || ''));
    if (wrapperAddrMatch) wrapperAddr = wrapperAddrMatch[0];
    else if (wrapperFrame) wrapperAddr = formatAddr(wrapperFrame.fp);
    var wrapperName = wrapperNameForTask(taskKey, ctx);

    if (stateValue === '—' && staticRaw === '—') {
      return { kind: 'none', tag: '尚未创建', detail: '—', current: false };
    }

    var migrated = /stale|已迁/.test(staticRaw);
    if (migrated) {
      var wrapperPresent = !!(wrapperFrame && presentSet.has(wrapperFrame.id));
      var tcbIsThis = !!(wrapperAddr && String(step.tcb || '').indexOf(wrapperAddr) !== -1);
      if (wrapperPresent) {
        return {
          kind: 'stack',
          tag: '栈 wrapper TCB',
          detail: task.wrapper || (wrapperName + ' ' + (wrapperAddr || '')),
          current: tcbIsThis
        };
      }
      return {
        kind: 'reclaimed',
        tag: '已回收',
        detail: wrapperName + ' / 栈帧已回收',
        current: false
      };
    }

    // Static bootstrap still in use (created / READY, not yet scheduled)
    if (task.boot || /READY|bootstrap|g_boot/.test(staticRaw)) {
      return {
        kind: 'static',
        tag: /bootstrap/.test(String(task.boot || '')) ? '静态 bootstrap' : '静态 TCB',
        detail: task.boot || staticRaw,
        current: false
      };
    }
    return { kind: 'none', tag: '—', detail: staticRaw, current: false };
  }

  function creatorOf(taskKey, ctx) {
    var target = 'task_' + String(taskKey).toLowerCase();
    var escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var createRe = new RegExp('Async_TaskCreateFastStatic\\([^,]+,\\s*' + escaped + '\\)');
    // The task's own description names its creator: "entry 通过 Async_TaskCreateFastStatic(...) 创建".
    var ownDesc = String((ctx.tasks[taskKey] && ctx.tasks[taskKey].desc) || '');
    var ownMatch = /^([A-Za-z_]\w*)\s+通过\s+Async_TaskCreateFastStatic/.exec(ownDesc);
    if (ownMatch && ctx.tasks[ownMatch[1]]) {
      return { creator: ownMatch[1], via: 'Async_TaskCreateFastStatic' };
    }
    var keys = Object.keys(ctx.tasks);
    var i;
    for (i = 0; i < keys.length; i += 1) {
      var key = keys[i];
      if (key === taskKey) continue;
      var desc = String((ctx.tasks[key] && ctx.tasks[key].desc) || '');
      if (createRe.test(desc)) {
        return { creator: key, via: 'Async_TaskCreateFastStatic' };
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
    // FastStatic creation pairs first (entry -> A, A -> B), Async_Start (main -> entry) last.
    pairs.sort(function (a, b) {
      var av = a.via === 'Async_TaskCreateFastStatic' ? 0 : 1;
      var bv = b.via === 'Async_TaskCreateFastStatic' ? 0 : 1;
      return av - bv;
    });
    return pairs;
  }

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
    var taskKey = staticTaskForItem(item, ctx);
    if (!taskKey) {
      return {
        taskKey: null,
        kind: 'resident',
        pill: '常驻',
        pillClass: 'resident',
        raw: '—',
        currentText: '—'
      };
    }
    var task = ctx.tasks[taskKey] || {};
    var inStaticState = !!(step.staticState && Object.prototype.hasOwnProperty.call(step.staticState, taskKey));
    if (!inStaticState) {
      if (task.wrapper) {
        return {
          taskKey: taskKey,
          kind: 'unused',
          pill: '未使用',
          pillClass: 'unused',
          raw: '—',
          currentText: '—（尚未使用）'
        };
      }
      return {
        taskKey: taskKey,
        kind: 'resident',
        pill: '常驻',
        pillClass: 'resident',
        raw: '静态 TCB 常驻，不参与迁移',
        currentText: '静态 TCB 常驻，不参与迁移'
      };
    }
    var raw = step.staticState[taskKey] == null ? '—' : String(step.staticState[taskKey]);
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
    var presentIds = present.map(function (frame) { return frame.id; });
    var presentSet = new Set(presentIds);
    var activeFrame = present.find(function (frame) { return frame.id === step.activeFrame; }) || null;
    var hints = buildAddressHints(step, ctx, present);
    var alert = buildSpFpAlert(step, ctx, hints);
    var caller = callerLinks(step, ctx);
    var currentTcbId = currentTcbFrameId(step, ctx, present);
    var minLow = present.length
      ? Math.min.apply(null, present.map(function (frame) { return frame.low; }))
      : ctx.meta.stackLow;
    var freeTop = ctx.layout.yOf(minLow);
    var freeHeight = Math.max(0, ctx.layout.yOf(ctx.meta.stackLow) - freeTop);
    var exitedTasks = ctx.taskOrder.filter(function (key) {
      return step.states && step.states[key] === 'EXIT';
    });
    var syncFrame = ctx.frameMap.get('sync');
    var syncStepIndex = -1;
    ctx.steps.forEach(function (st, i) { if (st.activeFrame === 'sync') syncStepIndex = i; });
    var helperRetired = !!(syncFrame && !presentSet.has('sync') && syncStepIndex >= 0 && ctx.steps.indexOf(step) > syncStepIndex);

    var tcbByTask = {};
    var creatorByTask = {};
    ctx.taskOrder.forEach(function (key) {
      tcbByTask[key] = tcbLocation(key, step, ctx);
      creatorByTask[key] = creatorOf(key, ctx);
    });

    var waitStates = {};
    ctx.waitables.forEach(function (waitable) {
      var raw = step.waits ? step.waits[waitable.task] : null;
      waitStates[waitable.id] = parseWaitState(raw == null ? '—' : raw);
    });

    return {
      step: step,
      present: present,
      presentIds: presentIds,
      presentSet: presentSet,
      activeFrame: activeFrame,
      hints: hints,
      alert: alert,
      caller: caller,
      currentTcbId: currentTcbId,
      minLow: minLow,
      freeTop: freeTop,
      freeHeight: freeHeight,
      exitedTasks: exitedTasks,
      helperRetired: helperRetired,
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
        states: step.states || {},
        waits: step.waits || {},
        flags: step.flags || {},
        sp: step.sp,
        fp: step.fp,
        sb: step.sb == null ? null : step.sb,
        tcb: step.tcb || '—',
        frames: Array.isArray(step.frames) ? step.frames.slice() : [],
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
    var top = meta.stackTop;
    var low = meta.stackLow;

    if (!isNum(top) || !isNum(low) || top <= low) issues.push('meta.stackTop / stackLow 无效');
    if (meta.heapBytes !== 0) issues.push('meta.heapBytes = ' + meta.heapBytes + '，纯栈模式应为 0 B');
    if (!ctx.steps.length) issues.push('scenario.steps 为空');

    ctx.frames.forEach(function (frame) {
      if (!isNum(frame.low) || !isNum(frame.high) || frame.high <= frame.low) {
        issues.push('frame ' + frame.id + ': low/high 无效');
      }
      if (isNum(low) && frame.low < low) issues.push('frame ' + frame.id + ': low 低于 stackLow');
      if (isNum(top) && frame.high > top) issues.push('frame ' + frame.id + ': high 高于 stackTop');
      if (frame.caller) {
        var callerFrame = ctx.frameMap.get(frame.caller);
        if (!callerFrame) {
          issues.push('frame ' + frame.id + ': caller ' + frame.caller + ' 不存在');
        } else {
          if (callerFrame.task !== frame.task) {
            issues.push('frame ' + frame.id + ': caller ' + frame.caller + ' 跨任务');
          }
          if (callerFrame.kind !== 'wrapper') {
            // Ordinary C synchronous call (e.g. A -> sync_helper) is allowed; task frames otherwise root at a wrapper.
            var isSyncCall = frame.kind === 'sync' && callerFrame.kind === 'fast' && callerFrame.task === frame.task;
            if (!isSyncCall) {
              issues.push('frame ' + frame.id + ': caller ' + frame.caller + ' 不是 wrapper 根（仅 sync 普通 C 调用可来自任务帧）');
            }
          }
        }
      }
      if (frame.kind === 'wrapper' && !frame.root) issues.push('wrapper ' + frame.id + ' 缺少 root 标记');
      if (frame.root && frame.caller) issues.push('root ' + frame.id + ' 不应有 caller');
    });

    ctx.steps.forEach(function (step) {
      if (!Array.isArray(step.frames)) {
        issues.push(step.id + ': frames 不是数组');
        return;
      }
      if (step.frames.indexOf(step.activeFrame) === -1) {
        issues.push(step.id + ': activeFrame ' + step.activeFrame + ' 不在 frames 中');
      }
      step.frames.forEach(function (id) {
        if (!ctx.frameMap.has(id)) issues.push(step.id + ': frame ' + id + ' 不存在');
      });
      if (!isNum(step.sp) || !isNum(step.fp)) {
        issues.push(step.id + ': sp/fp 无效');
      } else if (isNum(low) && isNum(top)) {
        if (step.sp < low || step.sp > top) issues.push(step.id + ': sp 超出栈范围');
        if (step.fp < low || step.fp > top) issues.push(step.id + ': fp 超出栈范围');
      }
      if (step.sb !== null && step.sb !== undefined) {
        if (!isNum(step.sb) || (isNum(low) && (step.sb < low || step.sb > top))) {
          issues.push(step.id + ': sb 无效');
        }
      }
      ctx.taskOrder.forEach(function (key) {
        if (!step.states || !(key in step.states)) issues.push(step.id + ': states 缺少 ' + key);
      });
      var links = callerLinks(step, ctx);
      links.skipped.forEach(function (skipped) {
        issues.push(step.id + ': caller 链接被跳过 ' + skipped.child + ' ← ' + skipped.caller + '（' + skipped.reason + '）');
      });
      links.links.forEach(function (link) {
        if (link.from.task !== link.to.task) {
          issues.push(step.id + ': 跨任务 caller ' + link.from.id + ' → ' + link.to.id);
        }
      });
      if (step.frames.indexOf(step.activeFrame) !== -1) {
        var active = ctx.frameMap.get(step.activeFrame);
        if (active && isNum(active.fp) && active.fp !== step.fp) {
          // Not an error: activeFrame and FP target may differ in general; recorded for review only.
        }
      }
    });

    return { issues: issues, migration: computeMigrationEvents(ctx) };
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
    callerChips: new Map(),
    staticRows: [],
    tickDefs: [],
    tickEls: {},
    laneTickEls: {},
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
      readyQueue: $('ready-queue'),
      callerNote: $('caller-note'),
      stackStepId: $('stack-step-id'),
      stackStepTitle: $('stack-step-title'),
      stackRunning: $('stack-running'),
      stackActiveFrame: $('stack-active-frame'),
      stackReadout: $('stack-readout'),
      readoutSp: $('readout-sp'),
      readoutSpHint: $('readout-sp-hint'),
      readoutFp: $('readout-fp'),
      readoutFpHint: $('readout-fp-hint'),
      readoutSb: $('readout-sb'),
      readoutSbHint: $('readout-sb-hint'),
      readoutDelta: $('readout-delta'),
      readoutDeltaHint: $('readout-delta-hint'),
      readoutTcb: $('readout-tcb'),
      readoutActiveFrame: $('readout-active-frame'),
      spAlert: $('sp-alert'),
      spAlertBadge: $('sp-alert-badge'),
      spAlertText: $('sp-alert-text'),
      stackScroll: $('stack-scroll'),
      stackStage: $('stack-stage'),
      stackScrollHint: $('stack-scroll-hint'),
      presentFrames: $('present-frames'),
      callerLegend: $('caller-legend'),
      stackNotes: $('stack-notes'),
      heapZeroPill: $('heap-zero-pill'),
      heapBody: $('heap-body'),
      migrationSummary: $('migration-summary'),
      staticList: $('static-list'),
      migrationNote: $('migration-note'),
      notifyBox: $('notify-box'),
      waitableList: $('waitable-list'),
      flagGrid: $('flag-grid'),
      readyQueueSide: $('ready-queue-side'),
      timelineScroll: $('timeline-scroll'),
      timeline: $('timeline'),
      eventCard: $('event-card'),
      tableWrap: $('table-wrap'),
      legendContent: $('legend-content'),
      footerMeasured: $('footer-measured'),
      stepAnnouncer: $('step-announcer')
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
    var title = meta.title || '共享栈多任务运行时 · 纯栈版';
    var subtitle = meta.subtitle || '';
    var measured = meta.measured || '';
    var heapBytes = isNum(meta.heapBytes) ? meta.heapBytes : 0;

    document.title = title;
    state.els.pageTitle.textContent = title;
    state.els.pageSubtitle.textContent = subtitle;
    state.els.pageMeasured.textContent = measured;
    state.els.footerMeasured.textContent = measured || 'H750 实测';
    state.els.heapZeroPill.textContent = 'heap ' + formatBytes(heapBytes);

    var tags = [
      { text: 'AsyncFast', cls: 'tag--accent' },
      { text: 'ASYNC_ENABLE_HEAP=0', cls: '' },
      { text: 'heap = ' + formatBytes(heapBytes), cls: heapBytes === 0 ? 'tag--zero' : 'tag--muted' }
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
    var html = '';
    ctx.taskOrder.forEach(function (taskKey) {
      var task = ctx.tasks[taskKey] || {};
      var color = colorFor(taskKey, ctx);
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

      html += '<article class="task-card" data-task="' + escapeHtml(taskKey) + '" data-state="—" data-tcb-kind="none" title="' +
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
      var taskKey = card.dataset.task;
      state.cardEls.set(taskKey, {
        card: card,
        chip: card.querySelector('[data-role="state-chip"]'),
        tcb: card.querySelector('[data-role="tcb"]'),
        waitPill: card.querySelector('[data-role="wait-pill"]')
      });
    });

    // Creation vs caller note
    var pairs = buildCreationPairs(ctx);
    if (pairs.length) {
      var parts = pairs.map(function (pair) {
        return '<b>' + escapeHtml(pair.creator) + '</b> 创建 <b>' + escapeHtml(pair.task) + '</b>，但不是 ' +
          escapeHtml(pair.task) + ' 的 caller（' + escapeHtml(pair.task) + ' 的 caller 是 <code>' +
          escapeHtml(pair.caller) + '</code>）';
      });
      state.els.callerNote.innerHTML = '<strong>创建 ≠ caller：</strong>' + parts.join('；') +
        '。每个 FastStatic 任务都是自己的 wrapper 根；栈上 caller 箭头默认从 wrapper 连到本任务帧；S8 的 A→sync_helper 是普通 C 同步调用（同任务），是唯一例外。';
    } else {
      state.els.callerNote.innerHTML = '<strong>创建 ≠ caller：</strong>每个 FastStatic 任务都是自己的 wrapper 根；caller 默认连接同任务内的 wrapper 与任务帧；S8 的 A→sync_helper 为普通 C 同步调用例外。';
    }
  }

  /* --------------------------- stack stage ---------------------------- */

  function initStackStage() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var layout = ctx.layout;
    var stage = state.els.stackStage;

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
        '<div class="ptr-anchor ptr-anchor--fp" id="ptr-fp" data-marker="fp" style="top:0px">' +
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
      sbLabel: $('sb-label')
    };
    state.tickEls = {};
    state.laneTickEls = {};
    state.tickDefs.forEach(function (def) {
      state.tickEls[def.key] = $('tick-' + def.key);
      var laneTick = state.stack.laneTicks.querySelector('[data-tick="' + def.key + '"]');
      if (laneTick) state.laneTickEls[def.key] = laneTick;
    });

    buildCallerLegend();
    buildStackNotes();
  }

  function buildCallerLegend() {
    var ctx = state.ctx;
    var links = allCallerLinks(ctx).filter(function (link) { return link.sameTask; });
    var roots = ctx.frames.filter(function (frame) { return frame.kind === 'wrapper' || frame.root; });

    var linkHtml = links.map(function (link) {
      var color = colorFor(link.task, ctx);
      var fromName = wrapperDisplayName(link.from, ctx);
      var toName = link.to.label;
      return '<span class="caller-chip" data-caller-from="' + escapeHtml(link.from.id) + '" data-caller-to="' + escapeHtml(link.to.id) +
        '" data-task="' + escapeHtml(link.task) + '" style="--task-color:' + escapeHtml(color) + '" title="同任务 caller：' +
        escapeHtml(fromName) + ' → ' + escapeHtml(toName) + '">' + escapeHtml(fromName) + ' → ' + escapeHtml(toName) + '</span>';
    }).join('');

    var rootHtml = roots.map(function (frame) {
      return '<span class="root-chip">' + escapeHtml(wrapperDisplayName(frame, ctx)) + '</span>';
    }).join('');

    state.els.callerLegend.innerHTML =
      '<div class="caller-legend__row"><span class="caller-legend__label">caller 箭头（仅同任务）</span>' + (linkHtml || '<span class="queue-empty">—</span>') + '</div>' +
      '<div class="caller-legend__row"><span class="caller-legend__label">根帧（wrapper，无 caller）</span>' + (rootHtml || '<span class="queue-empty">—</span>') + '</div>';

    state.callerChips.clear();
    state.els.callerLegend.querySelectorAll('.caller-chip').forEach(function (chip) {
      state.callerChips.set(chip.dataset.callerTo, chip);
    });
  }

  function buildStackNotes() {
    var ctx = state.ctx;
    var pairs = buildCreationPairs(ctx);
    var createText = pairs.map(function (pair) { return pair.creator + ' 创建 ' + pair.task; }).join('、');
    var createArrows = pairs.map(function (pair) { return pair.creator + '→' + pair.task; }).join('、');
    var info = fastDeltaInfo(ctx);
    var notes = [
      '只显示当前步骤的 <code>steps[].frames</code>；红色描边 = 活跃帧（<code>activeFrame</code>），其余帧按任务色区分；帧出现 / 回收有过渡动画。',
      '蓝色实线 = SP，红色虚线 = FP，绿色虚线 = <code>stack_base</code>；三者按真实地址定位，高地址在上、向下增长。' + (info ? ' ' + escapeHtml(info) + '。' : ''),
      'caller 箭头只用 <code>frames[].caller</code> 且仅限同任务（默认 wrapper → 任务帧；S8 的 A→sync_helper 为普通 C 同步调用）；wrapper 是根。' +
        (createText ? '创建关系（' + escapeHtml(createText) + '）不等于 caller，因此不会画 ' + escapeHtml(createArrows) + ' 的 caller 箭头。' : '')
    ];
    state.els.stackNotes.innerHTML = '<ul>' + notes.map(function (note) { return '<li>' + note + '</li>'; }).join('') + '</ul>';
  }

  /* ------------------------- heap & static ---------------------------- */

  function initHeapAndStatics() {
    var ctx = state.ctx;
    var meta = ctx.meta;
    var heapBytes = isNum(meta.heapBytes) ? meta.heapBytes : 0;
    var wrappedTasks = ctx.taskOrder.filter(function (key) {
      return !!(ctx.tasks[key] && ctx.tasks[key].wrapper);
    });
    var staticTasks = ctx.taskOrder.filter(function (key) {
      return !!(ctx.tasks[key] && ctx.tasks[key].boot && !ctx.tasks[key].wrapper);
    });
    var stackOwnerText = wrappedTasks.length
      ? wrappedTasks.map(function (key) { return (ctx.tasks[key] && ctx.tasks[key].label) || key; }).join(' / ') + ' 的任务帧与 wrapper 栈 TCB 位于共享栈'
      : '任务帧与 wrapper 栈 TCB 位于共享栈';
    var staticOwnerText = staticTasks.length
      ? '；' + staticTasks.map(function (key) {
          return ((ctx.tasks[key] && ctx.tasks[key].label) || key) + ' 使用静态 TCB（无 wrapper/TCB 栈帧）';
        }).join('，')
      : '';

    state.els.heapBody.innerHTML =
      '<div class="heap-card" data-heap-bytes="' + escapeHtml(String(heapBytes)) + '">' +
        '<div class="heap-card__head">' +
          '<span class="heap-card__title">Heap 使用量（全程）</span>' +
          '<span class="heap-card__value">' + escapeHtml(formatBytes(heapBytes)) + ' <small>meta.heapBytes</small></span>' +
        '</div>' +
        '<div class="heap-meter" role="img" aria-label="heap 使用量 ' + escapeHtml(formatBytes(heapBytes)) + '"><span class="heap-meter__fill"></span></div>' +
        '<p class="heap-card__note">' +
          (heapBytes === 0
            ? '纯栈模式：heap 全程 0 B；没有堆 TCB、没有堆帧；' + escapeHtml(stackOwnerText) + escapeHtml(staticOwnerText) +
              '；<code>malloc</code> / <code>free</code> 失败桩未被调用。'
            : '当前数据 heap = ' + escapeHtml(formatBytes(heapBytes)) + '，与纯栈模式不符，请检查 scenario.js。') +
        '</p>' +
        '<ul class="mini-list">' +
          '<li>FastStatic 初始 TCB 位于静态区 <code>.bss</code>；首次调度时迁到 wrapper 栈帧。</li>' +
          '<li>' + escapeHtml(wrappedTasks.length ? wrappedTasks.map(function (key) { return (ctx.tasks[key] && ctx.tasks[key].label) || key; }).join(' / ') : '任务') +
            ' 的 wrapper 与任务帧在退出后随栈帧回收；' +
            escapeHtml(staticTasks.length ? staticTasks.map(function (key) { return (ctx.tasks[key] && ctx.tasks[key].label) || key; }).join(' / ') + ' 的栈帧与静态 TCB' : '静态 TCB') +
            ' 不属于回收范围。</li>' +
          '<li>数据口径：<code>meta.heapBytes = ' + escapeHtml(String(heapBytes)) + '</code>；纯栈版验收要求全程 0 B。</li>' +
        '</ul>' +
      '</div>';

    var mutable = mutableBootTasks(ctx);
    var mutableNames = mutable.map(function (key) { return (ctx.tasks[key] && ctx.tasks[key].label) || key; });
    state.els.migrationSummary.innerHTML =
      '<div class="migration-summary__top">' +
        '<span>静态 bootstrap 迁移（' + escapeHtml(mutableNames.join(' / ')) + '）</span>' +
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
      var row = state.els.staticList.querySelector('[data-static="' + (global.CSS && CSS.escape ? CSS.escape(item.name) : item.name) + '"]');
      if (!row) {
        // fallback lookup by data attribute scan
        row = Array.prototype.find.call(state.els.staticList.querySelectorAll('.static-row'), function (el) {
          return el.dataset.static === item.name;
        });
      }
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

    // migration note (derived from data)
    var events = computeMigrationEvents(ctx);
    var eventText = events.length
      ? events.map(function (event) { return event.stepId + ' · ' + event.task; }).join('、')
      : '—';
    var residentNames = ctx.statics.filter(function (item) {
      var taskKey = staticTaskForItem(item, ctx);
      return !taskKey || !(ctx.tasks[taskKey] && ctx.tasks[taskKey].wrapper);
    }).map(function (item) { return item.name; });
    state.els.migrationNote.innerHTML =
      '静态 bootstrap 只在任务首次调度前使用；调度后 TCB 位于 wrapper 栈帧，bootstrap 状态变为 stale。' +
      '迁移步骤（由 <code>staticState</code> 变化推导）：<b>' + escapeHtml(eventText) + '</b>。' +
      (residentNames.length ? ' ' + escapeHtml(residentNames.join('、')) + ' 常驻静态区，不参与迁移。' : '');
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

    var waitNoteEl = $('wait-note');
    if (waitNoteEl) {
      var waitNote = ctx.meta && ctx.meta.waitNote
        ? String(ctx.meta.waitNote)
        : 'waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒，EXIT=已退出，—=未安装/未创建。';
      waitNoteEl.innerHTML = '<b>waits 口径：</b>' + escapeHtml(waitNote);
      waitNoteEl.dataset.hasWaitNote = ctx.meta && ctx.meta.waitNote ? 'true' : 'false';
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
    var firstId = ctx.steps[0] ? ctx.steps[0].id : 'S0';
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
    var stateCols = Object.keys((ctx.steps[0] && ctx.steps[0].staticState) || {});
    if (!stateCols.length) {
      stateCols = ctx.waitables.map(function (waitable) { return waitable.task; });
    }
    state.tableStateCols = stateCols;
    state.tableFlagNames = flagNames;

    var head = '<tr>' +
      '<th scope="col">步骤</th>' +
      '<th scope="col">运行</th>' +
      stateCols.map(function (taskKey) {
        var label = (ctx.tasks[taskKey] && ctx.tasks[taskKey].label) || taskKey;
        return '<th scope="col">' + escapeHtml(label) + '</th>';
      }).join('') +
      '<th scope="col">SP</th>' +
      '<th scope="col">FP</th>' +
      '<th scope="col">sb</th>' +
      '<th scope="col">' + escapeHtml(flagNames.map(function (name) { return 'g_' + name; }).join(' / ')) + '</th>' +
      '<th scope="col">事件</th>' +
    '</tr>';

    var body = rows.map(function (row) {
      var color = colorFor(row.running, ctx);
      var framesList = row.frames.map(function (id) {
        var frame = ctx.frameMap.get(id);
        return frame ? frame.label : id;
      }).join(' · ');

      var stateCells = stateCols.map(function (taskKey) {
        var value = row.states[taskKey] || '—';
        return '<td><span class="chip chip--sm chip--' + stateClass(value) + '">' + escapeHtml(value) + '</span></td>';
      }).join('');

      var flagHtml = flagNames.map(function (name) {
        var value = row.flags[name];
        var display = value == null ? '—' : value;
        return '<span class="table-flag' + (Number(value) === 1 ? ' is-one' : '') + '">g_' + escapeHtml(name) + ' <b>' + escapeHtml(display) + '</b></span>';
      }).join('');

      var notifyHtml = row.notify
        ? '<span class="table-notify"><b>Notify：</b>' + escapeHtml(row.notify) + '</span>'
        : '';
      var detailHtml = row.detail
        ? '<span class="table-detail">' + escapeHtml(row.detail) + '</span>'
        : '';

      return '<tr data-step="' + escapeHtml(row.id) + '" data-step-index="' + row.index + '">' +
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
          '</div>' +
        '</td>' +
        '<td><span class="table-running" style="--task-color:' + escapeHtml(color) + '">' + escapeHtml(row.running) + '</span></td>' +
        stateCells +
        '<td><span class="table-addr">' + escapeHtml(formatAddr(row.sp)) + '</span></td>' +
        '<td><span class="table-addr">' + escapeHtml(formatAddr(row.fp)) + '</span></td>' +
        '<td><span class="table-addr' + (row.sb === null ? ' table-addr--null' : '') + '">' + escapeHtml(row.sb === null ? '—' : formatAddr(row.sb)) + '</span></td>' +
        '<td><div class="table-flags">' + flagHtml + '</div></td>' +
        '<td><div class="table-event">' + escapeHtml(row.event) + notifyHtml + detailHtml + '</div></td>' +
      '</tr>';
    }).join('');

    state.els.tableWrap.innerHTML =
      '<table class="steps-table" id="steps-table" aria-describedby="table-caption">' +
        '<caption id="table-caption">全部 ' + rows.length + ' 步由 scenario.js 生成（列：运行 / ' +
          escapeHtml(stateCols.join(' / ')) + ' 状态 / SP / FP / sb / ' +
          escapeHtml(flagNames.map(function (name) { return 'g_' + name; }).join(' / ')) +
          ' / 事件）；“帧”列出当前 steps[].frames 的帧标签。点击 S 编号跳转到该步并暂停播放。</caption>' +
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
    var steps = ctx.steps;

    var taskSwatches = ctx.taskOrder.map(function (key) {
      var task = ctx.tasks[key] || {};
      return '<span class="legend__item"><span class="swatch swatch--round" style="background:' + escapeHtml(colorFor(key, ctx)) + '"></span>' +
        escapeHtml(task.label || key) + ' <code>' + escapeHtml(task.role || '') + '</code></span>';
    }).join('');

    // SP/FP dynamics derived from data
    var splitSteps = [];
    var minorSteps = [];
    var equalSteps = [];
    var belowBaseSteps = [];
    var belowBaseBullet = null;
    steps.forEach(function (step) {
      var hints = buildAddressHints(step, ctx, getStepFrames(step, ctx));
      if (hints.delta !== 0) {
        var item = {
          id: step.id,
          text: step.id + '：SP=' + formatAddr(step.sp) + '（' + hints.spHint + '），FP=' + formatAddr(step.fp) + '（' +
            hints.fpHint + '），相差 ' + hints.absDelta + ' B',
          belowBase: hints.belowBase
        };
        if (hints.absDelta >= 32) splitSteps.push(item);
        else minorSteps.push(item);
      } else {
        equalSteps.push(step.id);
      }
      if (hints.belowBase > 0) {
        belowBaseSteps.push({
          id: step.id,
          text: step.id + '（' + formatHexValue(hints.belowBase) + ' = ' + hints.belowBase + ' B）'
        });
      }
    });

    var splitSuspendedIds = splitSteps.filter(function (item) { return item.belowBase === 0; }).map(function (item) { return item.id; });
    var splitRetiredIds = splitSteps.filter(function (item) { return item.belowBase > 0; }).map(function (item) { return item.id; });
    var splitWhy = [];
    if (splitSuspendedIds.length) {
      splitWhy.push('SP 停在挂起帧边界（' + splitSuspendedIds.join('、') + '），挂起帧保留在 SP 上方、不会被覆盖');
    }
    if (splitRetiredIds.length) {
      splitWhy.push('SP 停在已退出帧回收后的旧边界（' + splitRetiredIds.join('、') + '），SP 与 stack_base 之间为空闲栈');
    }
    var splitBullet = splitSteps.length
      ? '<li><strong>SP ≠ FP 分离</strong>：' + splitSteps.map(function (item) { return escapeHtml(item.text); }).join('；') +
        '。' + escapeHtml(splitWhy.join('；')) + '；FP 仍指向当前帧。</li>'
      : '<li>本数据中 SP 与 FP 没有大间距分离。</li>';
    var minorBullet = minorSteps.length
      ? '<li>小间距：' + escapeHtml(minorSteps.map(function (item) { return item.id; }).join('、')) +
        ' 等步骤 FP 比 SP 高 8 B；' + escapeHtml(fastDeltaInfo(ctx)) + '。</li>'
      : '';
    var equalFrameLabels = [];
    steps.forEach(function (step) {
      if (step.sp !== step.fp) return;
      var active = ctx.frameMap.get(step.activeFrame);
      if (active && equalFrameLabels.indexOf(active.label) === -1) equalFrameLabels.push(active.label);
    });
    var equalBullet = equalSteps.length
      ? '<li>SP = FP 的步骤：' + escapeHtml(equalSteps.join('、')) +
        (equalFrameLabels.length ? '（活跃帧 ' + escapeHtml(equalFrameLabels.join(' / ')) + '，FP 与 SP 重合）' : '') + '。</li>'
      : '';

    var keySteps = steps.filter(function (step) { return !!step.key; });
    var notifySteps = steps.filter(function (step) { return !!step.notify; });
    var notifierNotRunning = [];
    var noWokenSteps = [];
    notifySteps.forEach(function (step) {
      var info = parseNotify(step.notify);
      if (!info) return;
      if (info.notifier && info.notifier !== step.running) notifierNotRunning.push(step.id);
      if (!info.woken) noWokenSteps.push(step.id);
    });
    var waitNote = (meta && meta.waitNote)
      ? String(meta.waitNote)
      : 'waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒，EXIT=已退出，—=未安装/未创建。';
    var syncNote = (meta && meta.syncNote)
      ? String(meta.syncNote)
      : '同步调用（如 S8 的 sync_helper）：普通 C 调用帧位于 stack_base 下方；FP=SP；返回时释放 helper 帧，SP/FP 回调用者；不迁移 TCB、不分配堆。';
    var notifyNote = (notifierNotRunning.length || noWokenSteps.length)
      ? '<li>Notify 只是本步事件：' +
        (notifierNotRunning.length ? '触发方 ≠ running 的步骤有 ' + escapeHtml(notifierNotRunning.join('、')) + '（触发方先挂起/退出，被唤醒者随后恢复）；' : '') +
        (noWokenSteps.length ? '未直接唤醒任务的步骤有 ' + escapeHtml(noWokenSteps.join('、')) + '（如等待尚未安装/条件 false）。' : '') +
        '这来自实测时序，不是错误。</li>'
      : '';
    var keySbBullet = keySteps.length
      ? '<li>关键步骤：' + keySteps.map(function (step) {
          var hints = buildAddressHints(step, ctx, getStepFrames(step, ctx));
          var relation = 'SP=' + formatAddr(step.sp) + '（' +
            (hints.sp === hints.sb ? '= sb' : (hints.belowBase > 0 ? '低于 sb ' + formatHexValue(hints.belowBase) + ' = ' + hints.belowBase + ' B' : '与 sb 不同')) + '）';
          return escapeHtml(step.id) + ' sb=' + escapeHtml(formatAddr(hints.sb)) + '（' + escapeHtml(hints.sbHint) + '），' + escapeHtml(relation);
        }).join('；') + '。</li>'
      : '';
    var belowBaseText = belowBaseSteps.length
      ? '<li>SP 低于 stack_base 的步骤：' + escapeHtml(belowBaseSteps.map(function (item) { return item.text; }).join('、')) +
        '；此时栈图上 SP 与空闲栈区相邻（见斜纹区）。</li>'
      : '';
    var nullSbSteps = steps.filter(function (step) { return step.sb == null; }).map(function (step) { return step.id; });

    var links = allCallerLinks(ctx).filter(function (link) { return link.sameTask; });
    var linkTexts = links.map(function (link) {
      return wrapperDisplayName(link.from, ctx) + ' → ' + link.to.label;
    });
    var roots = ctx.frames.filter(function (frame) { return frame.kind === 'wrapper' || frame.root; });
    var rootNames = roots.map(function (frame) { return wrapperDisplayName(frame, ctx); });
    var pairs = buildCreationPairs(ctx);
    var createPairsText = pairs.map(function (pair) { return pair.creator + ' 创建 ' + pair.task; }).join('、');
    var createArrowsText = pairs.map(function (pair) { return pair.creator + '→' + pair.task; }).join('、');

    var activeAllFp = steps.every(function (step) {
      var active = ctx.frameMap.get(step.activeFrame);
      return active && isNum(active.fp) && active.fp === step.fp;
    });

    var events = computeMigrationEvents(ctx);
    var migratedText = events.length
      ? events.map(function (event) { return event.stepId + ' ' + event.task; }).join('、')
      : '—';
    var residentNames = ctx.statics.filter(function (item) {
      var taskKey = staticTaskForItem(item, ctx);
      return !taskKey || !(ctx.tasks[taskKey] && ctx.tasks[taskKey].wrapper);
    }).map(function (item) { return item.name; });
    var usedMax = meta.stackUsedMax;
    var usedMaxText = isNum(usedMax)
      ? '最大使用 0x' + usedMax.toString(16).toUpperCase() + '（' + usedMax + ' B）'
      : '最大使用 —';
    var wrapperFpIsLow = roots.every(function (frame) { return !isNum(frame.fp) || frame.fp === frame.low; });

    state.els.legendContent.innerHTML =
      '<div class="legend__swatches">' +
        taskSwatches +
        '<span class="legend__item"><span class="swatch swatch--active"></span>活跃帧 activeFrame（红）</span>' +
        '<span class="legend__item"><span class="swatch swatch--sp"></span>SP 栈顶</span>' +
        '<span class="legend__item"><span class="swatch swatch--fp"></span>FP 帧指针</span>' +
        '<span class="legend__item"><span class="swatch swatch--sb"></span>stack_base</span>' +
        '<span class="legend__item"><span class="swatch swatch--caller"></span>caller（仅同任务）</span>' +
        '<span class="legend__item"><span class="swatch swatch--static"></span>静态 .bss</span>' +
        '<span class="legend__item"><span class="swatch swatch--heap"></span>Heap 0 B</span>' +
      '</div>' +
      '<div class="legend__grid">' +
        '<div class="legend__card">' +
          '<h3>帧与活跃状态</h3>' +
          '<ul>' +
            '<li>红色高亮帧 = <code>activeFrame</code>' + (activeAllFp ? '；本数据所有步骤中 activeFrame 的 FP 都等于 <code>step.fp</code>。' : '；activeFrame 与 step.fp 的对应见各步。') + '</li>' +
            '<li>其余帧按任务色（<code>meta.taskColors</code>）着色；只显示当前步骤 <code>steps[].frames</code> 中的帧，已回收帧不显示。</li>' +
            '<li>帧标签：名称 / 大小 / 地址范围 / FP；wrapper 帧含 TCB，标注 <code>TCB</code>、<code>ROOT</code>，当前 TCB 所在 wrapper 标 <code>当前</code>。</li>' +
            '<li>空闲栈区以斜纹显示；已退出任务的帧不再显示，并在空闲区标注“已回收”。</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>SP / FP 指针</h3>' +
          '<ul>' +
            '<li>蓝色实线 = <code>SP</code>（当前栈顶），红色虚线 = <code>FP</code>（帧指针，实测由 r7 记录）；标签、箭头与刻度都按真实地址定位，不遮挡帧标签。</li>' +
            splitBullet +
            minorBullet +
            equalBullet +
            '<li>SP 与 FP 可以相等（<code>SP=FP</code>）也可以不同；不同时左侧显示 Δ 标尺与分离提示，Δ 卡片显示 <code>FP − SP</code>。</li>' +
            '<li><b>同步调用/返回：</b>' + escapeHtml(syncNote) + '</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>stack_base（sb）</h3>' +
          '<ul>' +
            '<li>绿色虚线 / 标签 = <code>stack_base</code>（<code>step.sb</code>）；<code>sb = null</code> 时不显示' +
              (nullSbSteps.length ? '（' + escapeHtml(nullSbSteps.join('、')) + '）' : '') + '。</li>' +
            '<li>stack_base 随最内层 AsyncFast 作用域移动；任务退出后回到调用者作用域，而 SP 可能仍停在旧边界。</li>' +
            keySbBullet +
            belowBaseText +
          '</ul>' +
        '</div>' +
        '<div class="legend__card legend__card--caller">' +
          '<h3>caller 与 wrapper 根</h3>' +
          '<ul>' +
            '<li>caller 箭头只使用 <code>frames[].caller</code>，且仅画同任务：' + escapeHtml(linkTexts.join('；') || '—') + '。</li>' +
            '<li>wrapper 是各任务的根：' + escapeHtml(rootNames.join('、') || '—') + '（无 caller' + (wrapperFpIsLow ? '；<code>FP = TCB 底</code>' : '') + '）。</li>' +
            '<li>创建关系（' + escapeHtml(createPairsText || '—') + '）不是 caller；不会画 ' + escapeHtml(createArrowsText || '—') +
              ' 的 caller 箭头，也不画任何跨任务箭头。</li>' +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>等待状态（waits）与 Notify</h3>' +
          '<ul>' +
            '<li><code>waits</code> 是步骤级状态：<code>ARMED</code>=已安装未阻塞，<code>WAIT</code>=挂起，<code>PASS</code>=本步内初始条件通过，<code>GO</code>=本步内被唤醒，<code>EXIT</code>=已退出，<code>—</code>=未安装/未创建。条件文本见 <code>waitables[].condition</code>。</li>' +
            '<li><code>meta.waitNote</code>：' + escapeHtml(waitNote) + '</li>' +
            notifyNote +
          '</ul>' +
        '</div>' +
        '<div class="legend__card">' +
          '<h3>纯栈（heap = 0）</h3>' +
          '<ul>' +
            '<li><code>meta.heapBytes = ' + escapeHtml(String(isNum(meta.heapBytes) ? meta.heapBytes : 0)) + '</code>：heap 全程 0 B；无堆 TCB、无堆帧；<code>malloc</code> / <code>free</code> 失败桩未被调用。</li>' +
            '<li>共享栈范围 <code>' + escapeHtml(formatAddr(layout.low)) + '–' + escapeHtml(formatAddr(layout.top)) + '</code>（' + layout.range + ' B）；' + escapeHtml(usedMaxText) + '。</li>' +
            '<li>普通 C 同步调用（<code>sync_helper</code>）的 40 B 帧也在共享栈上，位于 B 帧下方；它不是任务、没有 TCB、没有迁移、没有堆分配。</li>' +
            '<li>静态 bootstrap 只在任务首次调度前使用，随后 TCB 在 wrapper 栈帧；迁移步骤：' + escapeHtml(migratedText) + '。' +
              (residentNames.length ? ' ' + escapeHtml(residentNames.join('、')) + ' 常驻静态区。' : '') + '</li>' +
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
      '<p class="legend__footer">数据来源：' + escapeHtml(meta.measured || 'scenario.js') +
        '。全部步骤、地址、帧、状态、标志、事件与 KEY 文案均读取自 <code>scenario.js</code>（<code>window.PURE_STACK_SCENARIO</code>）；页面未手写任何步骤数据。</p>';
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

      // Flash cards when state / TCB location changes (creation, migration, reclaim, wait)
      if (prevStep) {
        var prevState = prevStep.states ? prevStep.states[taskKey] : undefined;
        var prevTcb = tcbLocation(taskKey, prevStep, ctx);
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
          var label = (ctx.tasks[taskKey] && ctx.tasks[taskKey].label) || taskKey;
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
    var compact = height < 52;
    var extra = height >= 110 && frame.kind === 'fast';
    var color = frame.task ? colorFor(frame.task, ctx) : FALLBACK_COLOR;
    var el = document.createElement('div');

    el.className = 'frame frame--' + (frame.kind || 'generic') + (compact ? ' frame--compact' : '') + (extra ? ' frame--extra' : '');
    el.setAttribute('role', 'group');
    el.dataset.frameId = frame.id;
    el.dataset.task = frame.task || '';
    el.dataset.kind = frame.kind || '';
    el.dataset.caller = frame.caller || '';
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
    var isCurrentTcb = frame.id === view.currentTcbId;
    var isCurrentFp = isNum(frame.fp) && frame.fp === step.fp;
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
    } else if (frame.task && frame.kind !== 'wrapper' && stateValue && stateValue !== '—') {
      badges.push('<span class="badge badge--' + stateClass(stateValue) + '">' + escapeHtml(stateValue) + '</span>');
    }
    if (frame.kind === 'sync') badges.push('<span class="badge badge--sync">SYNC</span>');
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
    var presentIds = new Set(view.presentIds);

    view.present.forEach(function (frame) {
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
    var links = view.caller.links;
    var toY = function (frame) {
      return (layout.yOf(frame.high) + layout.yOf(frame.low)) / 2;
    };
    var groups = links.map(function (link) {
      var color = colorFor(link.task, ctx);
      var y1 = toY(link.from);
      var y2 = toY(link.to);
      // Two sub-tracks: wrapper→task at x=11, ordinary-C task→sync_helper at x=24 (avoids overlap at S8).
      var isSyncCall = link.to.kind === 'sync';
      var trackX = isSyncCall ? 24 : 11;
      var d = isSyncCall
        ? 'M ' + trackX + ' ' + y1.toFixed(1) + ' V ' + y2.toFixed(1) + ' H 9'
        : 'M 1 ' + y1.toFixed(1) + ' H ' + trackX + ' V ' + y2.toFixed(1) + ' H 9';
      var fromName = wrapperDisplayName(link.from, ctx);
      var toName = link.to.label;
      var why = isSyncCall ? '同任务；普通 C 同步调用' : '同任务；wrapper 是根';
      return '<g data-caller-from="' + escapeHtml(link.from.id) + '" data-caller-to="' + escapeHtml(link.to.id) +
        '" data-task="' + escapeHtml(link.task) + '" data-same-task="true" data-track="' + (isSyncCall ? 'sync' : 'wrapper') + '">' +
        '<title>caller 箭头：' + escapeHtml(fromName) + ' → ' + escapeHtml(toName) + '（' + escapeHtml(why) + '）</title>' +
        '<path class="caller-path-halo" d="' + d + '"></path>' +
        '<path class="caller-path" d="' + d + '" stroke="' + escapeHtml(color) + '"></path>' +
        '<polygon class="caller-arrow" points="1,' + y2.toFixed(1) + ' 10,' + (y2 - 5.5).toFixed(1) + ' 10,' + (y2 + 5.5).toFixed(1) + '" fill="' + escapeHtml(color) + '"></polygon>' +
        '<circle class="caller-origin" cx="' + (isSyncCall ? trackX : 2) + '" cy="' + y1.toFixed(1) + '" r="3" fill="' + escapeHtml(color) + '"></circle>' +
      '</g>';
    }).join('');

    var aria = links.length
      ? 'caller 箭头（仅同任务）：' + links.map(function (link) {
          return wrapperDisplayName(link.from, ctx) + ' → ' + link.to.label +
            (link.to.kind === 'sync' ? '（普通 C 同步调用）' : '');
        }).join('；')
      : '当前步骤没有同任务 caller 箭头';

    state.stack.callerArrows.innerHTML =
      '<svg class="caller-lane__svg" viewBox="0 0 36 ' + layout.plotHeight + '" preserveAspectRatio="none" role="img" aria-label="' +
      escapeHtml(aria) + '">' + groups + '</svg>';
    state.stack.stage.dataset.callerCount = String(links.length);
    state.stack.stage.dataset.callerLinks = links.map(function (link) { return link.from.id + '>' + link.to.id; }).join(',');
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
      sbLabel.innerHTML = '<span class="sb-label__row"><span class="sb-tag">sb</span><span class="sb-label__addr">' +
        escapeHtml(formatAddr(sb)) + '</span></span><span class="sb-label__hint">stack_base · ' + escapeHtml(hints.sbHint) + '</span>';
      laneSb.hidden = false;
      laneSb.style.top = layout.yOf(sb) + 'px';
    }
    state.stack.stage.dataset.sbMerged = sb === null ? 'none' : (mergedKey || 'separate');
  }

  function renderStack(step, view) {
    var ctx = state.ctx;
    var layout = ctx.layout;
    var hints = view.hints;
    var alert = view.alert;
    var els = state.els;

    // step strip
    els.stackStepId.textContent = step.id;
    els.stackStepTitle.textContent = step.title || '';
    els.stackRunning.textContent = 'running: ' + (step.running || '—');
    els.stackRunning.style.setProperty('--task-color', colorFor(step.running, ctx));
    els.stackActiveFrame.textContent = 'activeFrame: ' + (view.activeFrame ? view.activeFrame.label : (step.activeFrame || '—'));

    // readout
    els.readoutSp.textContent = formatAddr(step.sp);
    els.readoutSpHint.textContent = hints.spHint;
    els.readoutFp.textContent = formatAddr(step.fp);
    els.readoutFpHint.textContent = hints.fpHint;
    els.readoutSb.textContent = hints.sb === null ? '—' : formatAddr(hints.sb);
    els.readoutSbHint.textContent = hints.sb === null ? '未设置（null）' : hints.sbHint;
    els.readoutDelta.textContent = formatDeltaBytes(hints.delta);
    els.readoutDeltaHint.textContent = hints.delta === 0
      ? 'SP = FP'
      : formatDeltaHex(hints.delta) + ' · FP ' + (hints.delta > 0 ? '高于' : '低于') + ' SP';
    els.stackReadout.classList.toggle('is-separated', hints.delta !== 0);
    els.stackReadout.classList.toggle('is-split', alert.tone === 'split');
    els.stackReadout.dataset.sp = formatAddr(step.sp);
    els.stackReadout.dataset.fp = formatAddr(step.fp);
    els.stackReadout.dataset.sb = hints.sb === null ? '' : formatAddr(hints.sb);
    els.stackReadout.dataset.delta = String(hints.delta);

    els.readoutTcb.textContent = step.tcb || '—';
    els.readoutActiveFrame.textContent = view.activeFrame ? view.activeFrame.label : '—';

    // alert
    els.spAlert.dataset.tone = alert.tone;
    els.spAlertBadge.textContent = alert.badge;
    els.spAlertText.textContent = alert.text;

    // stage data attributes
    var stage = state.stack.stage;
    stage.dataset.step = step.id;
    stage.dataset.running = step.running || '';
    stage.dataset.activeFrame = step.activeFrame || '';
    stage.dataset.sp = formatAddr(step.sp);
    stage.dataset.fp = formatAddr(step.fp);
    stage.dataset.sb = hints.sb === null ? '' : formatAddr(hints.sb);
    stage.dataset.separated = hints.delta !== 0 ? 'true' : 'false';
    stage.dataset.spFp = alert.tone;
    stage.dataset.frames = view.presentIds.join(',');
    stage.classList.toggle('is-separated', hints.delta !== 0);
    stage.classList.toggle('is-split', alert.tone === 'split');
    state.stack.col.dataset.step = step.id;
    state.stack.col.dataset.frames = view.presentIds.join(',');
    state.stack.col.dataset.activeFrame = step.activeFrame || '';

    // free / reclaimed region
    var freeHeight = view.freeHeight;
    if (freeHeight > 1) {
      var hasReclaimed = view.exitedTasks.length > 0 || view.helperRetired;
      var compactFree = freeHeight < 64;
      var freeParts = [
        '<span class="free-region__title">空闲栈区</span>'
      ];
      if (!compactFree) {
        freeParts.push('<span class="free-region__meta">' + (hasReclaimed ? '未使用 / 已回收' : '未使用') + '</span>');
      }
      var reclaimedParts = [];
      if (view.exitedTasks.length) {
        var exitedLabels = view.exitedTasks.map(function (key) {
          return (ctx.tasks[key] && ctx.tasks[key].label) || key;
        });
        var reclaimedText;
        if (view.exitedTasks.length === 1 && !view.helperRetired) {
          reclaimedText = exitedLabels[0] + ' 帧 + ' + wrapperNameForTask(view.exitedTasks[0], ctx);
        } else {
          reclaimedText = exitedLabels.join('、') + '（含 wrapper 栈 TCB）';
        }
        reclaimedParts.push(reclaimedText);
      }
      if (view.helperRetired) reclaimedParts.push('sync_helper 帧（已返回）');
      if (reclaimedParts.length) {
        freeParts.push('<span class="free-region__reclaimed">已回收：' + escapeHtml(reclaimedParts.join('；')) + '</span>');
      }
      if (hints.belowBase > 0 && hints.sb !== null) {
        freeParts.push('<span class="free-region__below">SP 低于 stack_base ' + escapeHtml(formatHexValue(hints.belowBase)) +
          '（' + hints.belowBase + ' B）</span>');
      }
      state.stack.freeRegion.hidden = false;
      state.stack.freeRegion.classList.toggle('is-compact', compactFree);
      state.stack.freeRegion.style.top = view.freeTop + 'px';
      state.stack.freeRegion.style.height = Math.max(1, freeHeight) + 'px';
      state.stack.freeInner.innerHTML = freeParts.join('');
    } else {
      state.stack.freeRegion.hidden = true;
      state.stack.freeRegion.classList.remove('is-compact');
      state.stack.freeInner.innerHTML = '';
    }

    // frames
    renderFrameLayer(step, view);

    // markers & pointer labels
    var ySp = layout.yOf(step.sp);
    var yFp = layout.yOf(step.fp);
    var same = step.sp === step.fp;
    var spLineY = same ? ySp - 1.5 : ySp;
    var fpLineY = same ? yFp + 1.5 : yFp;
    applyMarker(state.stack.markerSp, spLineY, step.sp, false);
    applyMarker(state.stack.markerFp, fpLineY, step.fp, false);
    if (hints.sb === null) {
      applyMarker(state.stack.markerSb, 0, 0, true);
    } else {
      var ySb = layout.yOf(hints.sb);
      var sbLineY = ySb;
      if (hints.sb === step.sp) sbLineY = same ? ySp - 4 : ySp - 3;
      else if (hints.sb === step.fp) sbLineY = yFp + 3;
      applyMarker(state.stack.markerSb, sbLineY, hints.sb, false);
    }

    var offsets = computePointerOffsets(ySp, yFp, layout.plotHeight);
    var ptrSp = state.stack.ptrSp;
    var ptrFp = state.stack.ptrFp;
    ptrSp.style.top = ySp + 'px';
    ptrFp.style.top = yFp + 'px';
    ptrSp.dataset.addr = formatAddr(step.sp);
    ptrFp.dataset.addr = formatAddr(step.fp);
    ptrSp.dataset.y = ySp.toFixed(1);
    ptrFp.dataset.y = yFp.toFixed(1);
    state.stack.ptrSpLabel.style.top = offsets.sp + 'px';
    state.stack.ptrFpLabel.style.top = offsets.fp + 'px';
    setLeader(state.stack.ptrSpLeader, offsets.sp);
    setLeader(state.stack.ptrFpLeader, offsets.fp);
    state.stack.ptrSpAddr.textContent = formatAddr(step.sp);
    state.stack.ptrFpAddr.textContent = formatAddr(step.fp);
    state.stack.ptrSpHint.textContent = hints.spHint;
    state.stack.ptrFpHint.textContent = hints.fpHint;

    // SP–FP bracket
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

    // caller arrows + right gutter
    renderCallerArrows(step, view);
    renderRightGutter(step, view);

    // present frame chips
    var chips = ['<span class="present-frames__label">当前帧（' + view.present.length + '）</span>'];
    view.present.forEach(function (frame) {
      var chipClasses = ['frame-chip'];
      if (frame.id === step.activeFrame) chipClasses.push('frame-chip--active');
      if (frame.tcb && frame.id === view.currentTcbId) chipClasses.push('frame-chip--tcb');
      var color = frame.task ? colorFor(frame.task, ctx) : FALLBACK_COLOR;
      chips.push('<span class="' + chipClasses.join(' ') + '" data-frame-chip="' + escapeHtml(frame.id) + '" style="--task-color:' +
        escapeHtml(color) + '" title="' + escapeHtml(frame.label) + ' · ' + escapeHtml(formatAddr(frame.low)) + '–' +
        escapeHtml(formatAddr(frame.high)) + '">' + escapeHtml(frame.label) + '</span>');
    });
    els.presentFrames.innerHTML = chips.join('');
    els.presentFrames.dataset.frames = view.presentIds.join(',');

    // caller legend: dim links whose child frame is not present
    state.callerChips.forEach(function (chip, toId) {
      chip.classList.toggle('is-inactive', !view.presentSet.has(toId));
    });
  }

  function renderStatics(step, view, prevStep) {
    var ctx = state.ctx;
    var statics = view.statics;
    state.staticRows.forEach(function (entry) {
      var current = statics.rows.find(function (row) { return row.item === entry.item; });
      if (!current) return;
      var changed = false;
      if (prevStep) {
        var prev = staticRowState(entry.item, prevStep, ctx);
        changed = prev.kind !== current.kind || prev.raw !== current.raw;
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
          '" data-kind="' + escapeHtml(item.kind) + '">' + escapeHtml(item.task) + ' ' + escapeHtml(label) + '</span>';
      }).join('');
    }
    state.els.migrationSummary.dataset.migrated = String(statics.migratedCount);
    state.els.migrationSummary.dataset.total = String(statics.total);
  }

  function renderWaitables(step, view, prevStep) {
    var ctx = state.ctx;
    var notify = view.notify;
    var box = state.els.notifyBox;

    // Reset the attribute before reflow so the pulse animation re-triggers on
    // consecutive Notify steps (e.g. S10 → S11 → S12).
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
        '<span class="active-chip">activeFrame: ' + escapeHtml(view.activeFrame ? view.activeFrame.label : (step.activeFrame || '—')) + '</span>' +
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
      '活跃帧 ' + (view.activeFrame ? view.activeFrame.label : '—'),
      'SP ' + formatAddr(step.sp),
      'FP ' + formatAddr(step.fp),
      'sb ' + sbText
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
    app.dataset.spFp = view.alert.tone;

    renderTaskCards(step, view, prevStep);
    renderReadyQueues(step);
    renderStack(step, view);
    renderStatics(step, view, prevStep);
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

    if (global.matchMedia) {
      var mq = global.matchMedia('(prefers-reduced-motion: reduce)');
      state.reducedMotion = !!mq.matches;
      var onMotionChange = function (event) { state.reducedMotion = !!event.matches; };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onMotionChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onMotionChange);
    }
  }

  function boot() {
    var scenario = global.PURE_STACK_SCENARIO;
    if (!scenario || !Array.isArray(scenario.steps) || !scenario.steps.length) {
      showFatal('未找到 <code>window.PURE_STACK_SCENARIO</code>。请确认 <code>scenario.js</code> 与本页位于同一目录并在 <code>app.js</code> 之前加载。');
      return;
    }

    var ctx = buildIndex(scenario);
    state.scenario = scenario;
    state.ctx = ctx;
    state.reducedMotion = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);

    var validation = validateScenario(ctx);
    if (validation.issues.length) {
      // Data is expected to be consistent; surface issues without breaking the page.
      if (global.console && console.warn) {
        console.warn('[pure-stack-viz] scenario validation:', validation.issues);
      }
    }

    cacheEls();
    SPEED_BUTTONS = Array.prototype.slice.call(document.querySelectorAll('.speed-btn'));

    initHeader();
    initTaskCards();
    initStackStage();
    initHeapAndStatics();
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

  var PureStackApp = {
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
      getStepFrames: getStepFrames,
      wrapperFrameForTask: wrapperFrameForTask,
      taskFrameForTask: taskFrameForTask,
      wrapperNameForTask: wrapperNameForTask,
      wrapperDisplayName: wrapperDisplayName,
      callerBaseName: callerBaseName,
      parseWaitState: parseWaitState,
      parseNotify: parseNotify,
      allCallerLinks: allCallerLinks,
      callerLinks: callerLinks,
      fastDeltaInfo: fastDeltaInfo,
      buildAddressHints: buildAddressHints,
      buildSpFpAlert: buildSpFpAlert,
      currentTcbFrameId: currentTcbFrameId,
      tcbLocation: tcbLocation,
      creatorOf: creatorOf,
      buildCreationPairs: buildCreationPairs,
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

  global.PureStackApp = PureStackApp;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
