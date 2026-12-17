/* Heap + stack mixed scenario (same 14-step structure as pure-stack).
 *
 * Measured on STM32H750 (64 MHz, RAM load): examples/bench/h750_pingpong_heap
 * entry (Async, heap TCB 0x240017C8 + 80 B heap frame), A (Async, heap TCB 0x24001850 + 112 B heap frame),
 * B (AsyncFast/FastStatic, static g_boot_b 0x240015F8 -> wrapper_B 0x2407FFA0 + 112 B stack frame).
 * A/B ping-pong and sync_helper after S7 are identical in structure to the pure-stack scenario.
 *
 * S7: SP=stack_base=B stack low 0x2407FF30 (stack), FP=A heap frame 0x24001880 (heap); B stack frames kept.
 * S8: helper stack frame 0x2407FF08..0x2407FF30 (40 B) below B stack frame; SP=FP=0x2407FF08; sb=0x2407FF30.
 * S11: B exits -> stack_base back to 0x2407FFC8; A SP=stack_base (0x2407FFC8), FP=A heap frame; heap still 304 B.
 * S12: A exits -> A heap block (128 B) + TCB (40 B) freed; heap 304 -> 136 B.
 * S13: entry exits -> entry heap block (96 B) + TCB (40 B) freed; heap 136 -> 0 B; system static TCB.
 * Alloc events (8): entry TCB seq0, entry frame seq1, A TCB seq2, A frame seq3;
 *   free A frame/A TCB seq11 (before S12); free entry frame/TCB seq12 (before S13).
 * GDB S8: [0x2407FF28]=0x24001880 (helper saved r7 = A heap FP); [0x2407FF2C]=0x2400067D
 *   (saved lr/thumb; returns to task_a 0x2400067C after bl sync_helper at 0x24000678).
 */
window.HEAP_STACK_SCENARIO = {
  "meta": {
    "mode": "heap-stack",
    "title": "共享栈多任务运行时 · 堆+栈版",
    "subtitle": "Async entry/A（heap TCB+帧）+ FastStatic B（栈 TCB/帧）：同结构 14 步 ping-pong、条件等待与同步调用/返回",
    "measured": "H750 64 MHz · RAM 加载 · examples/bench/h750_pingpong_heap",
    "heapBytes": 304,
    "heapPeak": 304,
    "heapFinal": 0,
    "heapArena": {
      "base": 0x240017C0,
      "end": 0x240117C0,
      "size": 65536,
      "usedStart": 0x240017C0,
      "usedEnd": 0x240018F0,
      "usedBytes": 304
    },
    "stackTop": 0x24080000,
    "stackBase": 0x2407FFC8,
    "stackLow": 0x2407FF08,
    "stackUsedMax": 248,
    "taskColors": {
      "main": "#64748b",
      "system": "#7c3aed",
      "entry": "#2563eb",
      "A": "#16a34a",
      "B": "#d97706"
    },
    "waitNote": "waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒；S4 的 wait_a 在 SNAP(4) 之后才安装，故 S4 标 —；B 的 PASS 在 SNAP(6) 之后发生；S8/S9 A 为 GO（已唤醒、运行中）。",
    "syncNote": "S7 后 A 在 B 挂起时调用普通 C 函数 sync_helper；helper 帧 40 B 位于共享栈 0x2407FF08..0x2407FF30（B 栈帧下方）；A/entry 帧在 heap；返回后 SP 回 stack_base 0x2407FF30、FP 仍为 A heap 帧 0x24001880；B 栈帧保留。",
    "heapNote": "heap 只放 Async 的 entry/A：TCB 块 40 B×2 + 帧块 96 B + 128 B = 峰值 304 B；B 是 FastStatic（g_boot_b→wrapper_B 栈 TCB + 栈帧）；g_heap 为 64 KiB 静态堆区；system/g_boot_b/g_sink 在静态区。",
    "callerNote": "创建关系 ≠ caller：main 创建 entry，entry 创建 A，A 创建 B；entry/A 的 caller 是各自帧块高地址端的 8 B AsyncTaskStartup caller 帧（entry 0x24001840..0x24001848 / A 0x240018E8..0x240018F0，heap root），B 的 caller 是 wrapper_B（栈 root），helper 的 caller 是 A（跨区普通 C 调用）。",
    "roots": [
      "AsyncTaskStartup（entry/A 的 8 B heap caller 帧）",
      "wrapper_B（B 的栈 TCB/wrapper 根）"
    ],
    "helperGdb": {
      "fp": 0x2407FF08,
      "savedR7": 0x24001880,
      "savedLr": 0x2400067D,
      "returnAddr": 0x2400067C,
      "savedR7Slot": 0x2407FF28,
      "savedLrSlot": 0x2407FF2C
    }
  },
  "tasks": {
    "main": {
      "label": "main",
      "role": "主机",
      "desc": "调用 Async_Start(entry)；之后阻塞在调度循环；main/start 帧留在栈顶。",
      "boot": null,
      "wrapper": null,
      "frame": "main 24 B @ 0x2407FFE8..0x24080000（S0）；之后 main/start 56 B @ 0x2407FFC8..0x24080000",
      "caller": "—（启动者）",
      "waitCond": null,
      "mode": "host",
      "tcb": "—"
    },
    "system": {
      "label": "system",
      "role": "调度器系统任务",
      "desc": "LoopHook / 唤醒 / 就绪调度；静态 TCB 0x24011810；无 wrapper；S1/S13 运行时占共享栈 24 B。",
      "boot": "静态 TCB 0x24011810",
      "wrapper": null,
      "frame": "system 24 B @ 0x2407FFB0..0x2407FFC8（S1/S13）",
      "caller": "—（调度器根）",
      "waitCond": null,
      "mode": "static",
      "tcb": "0x24011810"
    },
    "entry": {
      "label": "entry",
      "role": "Async 入口任务（heap）",
      "desc": "Async_Start(entry) 用 heap TCB 0x240017C8；入口把 80 B 帧 + 8 B caller 帧放进 heap；等待 A 完成。",
      "boot": null,
      "wrapper": null,
      "frame": "heap 帧 80 B @ 0x240017F0..0x24001840（FP=0x240017F8；帧块 0x240017E8..0x24001848；8 B caller 在帧块高地址端 0x24001840..0x24001848）",
      "caller": "AsyncTaskStartup（heap caller 帧 8 B，帧块高地址端；root）",
      "waitCond": "g_a_done != 0",
      "mode": "async-heap",
      "tcb": "0x240017C8"
    },
    "A": {
      "label": "A",
      "role": "Async 任务（heap）",
      "desc": "entry 用 Async_TaskCreate(task_a) 创建；heap TCB 0x24001850；帧 112 B + caller 8 B 在 heap；创建 B 后与 B 交替；S7 后同步调用 sync_helper。",
      "boot": null,
      "wrapper": null,
      "frame": "heap 帧 112 B @ 0x24001878..0x240018E8（FP=0x24001880；帧块 0x24001870..0x240018F0；8 B caller 在帧块高地址端 0x240018E8..0x240018F0）",
      "caller": "AsyncTaskStartup（heap caller 帧 8 B，帧块高地址端；root）",
      "waitCond": "g_b_done || g_turn == 0",
      "mode": "async-heap",
      "tcb": "0x24001850"
    },
    "B": {
      "label": "B",
      "role": "AsyncFast 任务（栈）",
      "desc": "A 用 Async_TaskCreateFastStatic(&g_boot_b, task_b) 创建；静态 g_boot_b 0x240015F8 → wrapper_B 栈 TCB 0x2407FFA0；帧 112 B 在共享栈；等待 g_turn==1。",
      "boot": "g_boot_b 0x240015F8（静态）",
      "wrapper": "wrapper_B 0x2407FFA0（栈 TCB）",
      "frame": "B 112 B @ 0x2407FF30..0x2407FFA0；FP=0x2407FF38，SP=0x2407FF30",
      "caller": "wrapper_B（栈 TCB 根）",
      "waitCond": "g_turn == 1",
      "mode": "fast-static",
      "tcb": "0x2407FFA0"
    }
  },
  "frames": [
    {
      "id": "main",
      "region": "stack",
      "task": "main",
      "kind": "main",
      "label": "main",
      "size": 24,
      "low": 0x2407FFE8,
      "high": 0x24080000,
      "fp": 0x2407FFE8,
      "caller": null
    },
    {
      "id": "mainbase",
      "region": "stack",
      "task": null,
      "kind": "base",
      "label": "main/start",
      "size": 56,
      "low": 0x2407FFC8,
      "high": 0x24080000
    },
    {
      "id": "system",
      "region": "stack",
      "task": "system",
      "kind": "system",
      "label": "system",
      "size": 24,
      "low": 0x2407FFB0,
      "high": 0x2407FFC8,
      "fp": 0x2407FFB0,
      "caller": null
    },
    {
      "id": "wb",
      "region": "stack",
      "task": "B",
      "kind": "wrapper",
      "label": "wrapper_B + TCB",
      "size": 40,
      "low": 0x2407FFA0,
      "high": 0x2407FFC8,
      "fp": 0x2407FFA0,
      "root": true,
      "tcb": true
    },
    {
      "id": "B",
      "region": "stack",
      "task": "B",
      "kind": "fast",
      "label": "B",
      "size": 112,
      "low": 0x2407FF30,
      "high": 0x2407FFA0,
      "fp": 0x2407FF38,
      "sp": 0x2407FF30,
      "caller": "wb"
    },
    {
      "id": "sync",
      "region": "stack",
      "task": "A",
      "kind": "sync",
      "label": "sync_helper",
      "size": 40,
      "low": 0x2407FF08,
      "high": 0x2407FF30,
      "fp": 0x2407FF08,
      "sp": 0x2407FF08,
      "caller": "A",
      "callerLabel": "A（heap 帧 0x24001880）",
      "crossRegion": true
    },
    {
      "id": "entry",
      "region": "heap",
      "task": "entry",
      "kind": "heapframe",
      "label": "entry（heap 帧）",
      "size": 80,
      "low": 0x240017F0,
      "high": 0x24001840,
      "fp": 0x240017F8,
      "caller": null,
      "callerLabel": "AsyncTaskStartup（heap caller 8 B）",
      "blockId": "entry_frame"
    },
    {
      "id": "A",
      "region": "heap",
      "task": "A",
      "kind": "heapframe",
      "label": "A（heap 帧）",
      "size": 112,
      "low": 0x24001878,
      "high": 0x240018E8,
      "fp": 0x24001880,
      "caller": null,
      "callerLabel": "AsyncTaskStartup（heap caller 8 B）",
      "blockId": "a_frame"
    }
  ],
  "heapBlocks": [
    {
      "id": "entry_tcb",
      "kind": "tcb",
      "task": "entry",
      "label": "entry TCB",
      "size": 32,
      "blockLow": 0x240017C0,
      "blockHigh": 0x240017E8,
      "blockSize": 40,
      "payloadLow": 0x240017C8,
      "payloadHigh": 0x240017E8,
      "tcbAddr": 0x240017C8,
      "allocSeq": 0,
      "freeSeq": 12,
      "present": [
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12
      ]
    },
    {
      "id": "entry_frame",
      "kind": "frame",
      "task": "entry",
      "label": "entry 帧块",
      "size": 80,
      "blockLow": 0x240017E8,
      "blockHigh": 0x24001848,
      "blockSize": 96,
      "payloadLow": 0x240017F0,
      "payloadHigh": 0x24001848,
      "callerLow": 0x24001840,
      "callerHigh": 0x24001848,
      "callerSize": 8,
      "frameLow": 0x240017F0,
      "frameHigh": 0x24001840,
      "frameSize": 80,
      "fp": 0x240017F8,
      "allocSeq": 1,
      "freeSeq": 12,
      "present": [
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11,
        12
      ]
    },
    {
      "id": "a_tcb",
      "kind": "tcb",
      "task": "A",
      "label": "A TCB",
      "size": 32,
      "blockLow": 0x24001848,
      "blockHigh": 0x24001870,
      "blockSize": 40,
      "payloadLow": 0x24001850,
      "payloadHigh": 0x24001870,
      "tcbAddr": 0x24001850,
      "allocSeq": 2,
      "freeSeq": 11,
      "present": [
        3,
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11
      ]
    },
    {
      "id": "a_frame",
      "kind": "frame",
      "task": "A",
      "label": "A 帧块",
      "size": 112,
      "blockLow": 0x24001870,
      "blockHigh": 0x240018F0,
      "blockSize": 128,
      "payloadLow": 0x24001878,
      "payloadHigh": 0x240018F0,
      "callerLow": 0x240018E8,
      "callerHigh": 0x240018F0,
      "callerSize": 8,
      "frameLow": 0x24001878,
      "frameHigh": 0x240018E8,
      "frameSize": 112,
      "fp": 0x24001880,
      "allocSeq": 3,
      "freeSeq": 11,
      "present": [
        4,
        5,
        6,
        7,
        8,
        9,
        10,
        11
      ]
    }
  ],
  "statics": [
    {
      "name": "system TCB",
      "addr": "0x24011810",
      "note": "调度器静态 TCB（async_kernel.system）；S1/S13 运行"
    },
    {
      "name": "g_boot_b",
      "addr": "0x240015F8",
      "note": "B 初始静态 bootstrap；S5 READY 使用；S6 迁到 wrapper_B 后 stale"
    },
    {
      "name": "g_sink",
      "addr": "0x24001628",
      "note": "sync_helper 写回用静态变量（非 TCB）"
    },
    {
      "name": "g_heap",
      "addr": "0x240017C0",
      "note": "64 KiB 堆区 0x240017C0..0x240117C0；本场景峰值 304 B"
    }
  ],
  "allocEvents": [
    {
      "seq": 0,
      "op": "alloc",
      "addr": 0x240017C8,
      "block": 40,
      "req": 32,
      "label": "entry TCB",
      "blockId": "entry_tcb",
      "step": "S1"
    },
    {
      "seq": 1,
      "op": "alloc",
      "addr": 0x240017F0,
      "block": 96,
      "req": 88,
      "label": "entry 帧块（8 头 + 80 帧 + 8 caller）",
      "blockId": "entry_frame",
      "step": "S2"
    },
    {
      "seq": 2,
      "op": "alloc",
      "addr": 0x24001850,
      "block": 40,
      "req": 32,
      "label": "A TCB",
      "blockId": "a_tcb",
      "step": "S3"
    },
    {
      "seq": 3,
      "op": "alloc",
      "addr": 0x24001878,
      "block": 128,
      "req": 120,
      "label": "A 帧块（8 头 + 112 帧 + 8 caller）",
      "blockId": "a_frame",
      "step": "S4"
    },
    {
      "seq": 11,
      "op": "free",
      "addr": 0x24001878,
      "block": 128,
      "req": 0,
      "label": "释放 A 帧块",
      "blockId": "a_frame",
      "step": "S12"
    },
    {
      "seq": 11,
      "op": "free",
      "addr": 0x24001850,
      "block": 40,
      "req": 0,
      "label": "释放 A TCB",
      "blockId": "a_tcb",
      "step": "S12"
    },
    {
      "seq": 12,
      "op": "free",
      "addr": 0x240017F0,
      "block": 96,
      "req": 0,
      "label": "释放 entry 帧块",
      "blockId": "entry_frame",
      "step": "S13"
    },
    {
      "seq": 12,
      "op": "free",
      "addr": 0x240017C8,
      "block": 40,
      "req": 0,
      "label": "释放 entry TCB",
      "blockId": "entry_tcb",
      "step": "S13"
    }
  ],
  "callers": [
    {
      "id": "startup_entry",
      "kind": "startup",
      "label": "AsyncTaskStartup",
      "fromRegion": "heap",
      "fromAddr": 0x24001840,
      "fromSize": 8,
      "to": "entry",
      "toRegion": "heap",
      "note": "entry 的 8 B caller 帧（帧块高地址端 0x24001840..0x24001848，root）"
    },
    {
      "id": "startup_a",
      "kind": "startup",
      "label": "AsyncTaskStartup",
      "fromRegion": "heap",
      "fromAddr": 0x240018E8,
      "fromSize": 8,
      "to": "A",
      "toRegion": "heap",
      "note": "A 的 8 B caller 帧（帧块高地址端 0x240018E8..0x240018F0，root）"
    },
    {
      "id": "wb_B",
      "kind": "wrapper-root",
      "label": "wrapper_B",
      "fromRegion": "stack",
      "fromAddr": 0x2407FFA0,
      "fromSize": 40,
      "to": "B",
      "toRegion": "stack",
      "note": "B 的栈 TCB 根（wrapper 帧 40 B）"
    },
    {
      "id": "A_sync",
      "kind": "ordinary-c",
      "label": "A",
      "fromRegion": "heap",
      "fromAddr": 0x24001880,
      "fromSize": 112,
      "to": "sync",
      "toRegion": "stack",
      "note": "A 调用普通 C 函数 sync_helper（跨区：heap FP → 栈 helper 帧）"
    }
  ],
  "steps": [
    {
      "id": "S0",
      "short": "启动",
      "title": "main 启动",
      "running": "main",
      "activeFrame": "main",
      "frames": [
        "main"
      ],
      "sp": 0x2407FFE8,
      "fp": 0x2407FFE8,
      "sb": null,
      "tcb": "—",
      "states": {
        "main": "RUN",
        "system": "IDLE",
        "entry": "—",
        "A": "—",
        "B": "—"
      },
      "waits": {
        "entry": "—",
        "A": "—",
        "B": "—"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 0,
        "peak": 0,
        "live": [],
        "freed": []
      },
      "staticState": {
        "B": "—"
      },
      "notify": null,
      "event": "main 运行；heap=0 B；尚未调用 Async_Start(entry)。",
      "detail": "此时只有 main/start 栈区域；任务尚未创建；g_heap 64 KiB 空闲（0x240017C0..0x240117C0）。"
    },
    {
      "id": "S1",
      "short": "调度器",
      "title": "system LoopHook；entry READY（heap TCB）",
      "running": "system",
      "activeFrame": "system",
      "frames": [
        "mainbase",
        "system"
      ],
      "sp": 0x2407FFB0,
      "fp": 0x2407FFB0,
      "sb": 0x2407FFC8,
      "tcb": "system 0x24011810（static）",
      "states": {
        "main": "BLOCKED",
        "system": "RUN",
        "entry": "READY",
        "A": "—",
        "B": "—"
      },
      "waits": {
        "entry": "—",
        "A": "—",
        "B": "—"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [
        "entry"
      ],
      "heap": {
        "current": 40,
        "peak": 40,
        "live": [
          "entry_tcb"
        ],
        "freed": []
      },
      "staticState": {
        "B": "—"
      },
      "notify": null,
      "event": "Async_Start(entry) 为 entry 分配 heap TCB 0x240017C8（40 B 块）→ entry READY；system 首次 LoopHook；heap=40 B；stack 仍为 mainbase+system。",
      "detail": "entry 尚未运行：只有 heap TCB，尚无 entry 帧；system 使用静态 TCB 0x24011810；g_boot_b 静态 bootstrap 尚未使用。"
    },
    {
      "id": "S2",
      "short": "entry 入口",
      "title": "entry 入口：Async 把 80 B 帧 + caller 帧放进 heap",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "entry"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x240017F8,
      "sb": 0x2407FFC8,
      "tcb": "entry 0x240017C8（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "RUN",
        "A": "—",
        "B": "—"
      },
      "waits": {
        "entry": "ARMED",
        "A": "—",
        "B": "—"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 136,
        "peak": 136,
        "live": [
          "entry_tcb",
          "entry_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "—"
      },
      "notify": null,
      "event": "调度 entry：Async 入口为 entry 分配 80 B 帧 + 8 B AsyncTaskStartup caller 帧（帧块 0x240017E8..0x24001848）；SP=stack_base=0x2407FFC8（stack），FP=0x240017F8（heap）；stack 仅 mainbase。",
      "detail": "entry TCB 0x240017C8、帧 [0x240017F0,0x24001840)、caller 帧 [0x24001840,0x24001848)；heap=136 B；此时 SP 在 stack、FP 在 heap（跨区）。"
    },
    {
      "id": "S3",
      "short": "创建 A",
      "title": "entry 创建 A（Async heap TCB）",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "entry"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x240017F8,
      "sb": 0x2407FFC8,
      "tcb": "entry 0x240017C8（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "RUN",
        "A": "READY",
        "B": "—"
      },
      "waits": {
        "entry": "ARMED",
        "A": "—",
        "B": "—"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [
        "A"
      ],
      "heap": {
        "current": 176,
        "peak": 176,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb"
        ],
        "freed": []
      },
      "staticState": {
        "B": "—"
      },
      "notify": null,
      "event": "entry 调用 Async_TaskCreate(task_a)：A 得到 heap TCB 0x24001850（40 B 块）→ READY；A 尚未运行（尚无 A 帧）；heap=176 B；entry 仍运行（FP=0x240017F8 heap）。",
      "detail": "A 的 TCB 在 heap 0x24001850；entry/A 的 caller 是各自 heap 内的 8 B AsyncTaskStartup caller 帧（root），不是任务；B 尚未创建。"
    },
    {
      "id": "S4",
      "short": "A 运行",
      "title": "entry 等待；A 运行（Async heap 帧）",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "entry",
        "A"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x24001880,
      "sb": 0x2407FFC8,
      "tcb": "A 0x24001850（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "—"
      },
      "waits": {
        "entry": "WAIT",
        "A": "—",
        "B": "—"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "—"
      },
      "notify": null,
      "event": "entry 调用 Async_Wait 等 g_a_done，挂起（entry 帧留 heap）；调度 A：Async 入口为 A 分配 112 B 帧 + 8 B caller 帧（帧块 0x24001870..0x240018F0）；SP=stack_base=0x2407FFC8（stack），FP=0x24001880（heap）；heap=304 B；B 尚未创建。",
      "detail": "entry/A 均为 Async（heap TCB+帧）；A 帧 [0x24001878,0x240018E8)、caller 帧 [0x240018E8,0x240018F0)；stack 仅 mainbase；A/entry 的 caller 是各自 8 B AsyncTaskStartup caller 帧（帧块高地址端，heap root）；SP 在 stack、FP 在 heap。"
    },
    {
      "id": "S5",
      "short": "创建 B",
      "title": "A 创建 B（FastStatic 栈 bootstrap）",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "entry",
        "A"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x24001880,
      "sb": 0x2407FFC8,
      "tcb": "A 0x24001850（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "READY"
      },
      "waits": {
        "entry": "WAIT",
        "A": "ARMED",
        "B": "—"
      },
      "flags": {
        "turn": 1,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [
        "B"
      ],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "g_boot_b（B READY）"
      },
      "notify": "A: g_turn = 1 → Async_Notify（B 尚未安装等待；entry 条件 false）",
      "event": "A 调用 Async_TaskCreateFastStatic(&g_boot_b, task_b)：B 初始 TCB 为静态 g_boot_b 0x240015F8（READY，不占 heap）；A 设 g_turn=1 + Notify；A 仍运行（heap FP 0x24001880）；heap=304 B；entry/A 在 heap，B 尚无栈 wrapper/帧。",
      "detail": "B 是 FastStatic 栈任务：首次调度时 wrapper_B 把静态 bootstrap 迁到共享栈 TCB；A→B 是创建关系，不是 caller；B 的 caller 将是 wrapper_B（栈根）。"
    },
    {
      "id": "S6",
      "short": "B 运行",
      "title": "B 入口：wrapper_B 迁栈 TCB；B 运行",
      "running": "B",
      "activeFrame": "B",
      "frames": [
        "mainbase",
        "wb",
        "B",
        "entry",
        "A"
      ],
      "sp": 0x2407FF30,
      "fp": 0x2407FF38,
      "sb": 0x2407FF30,
      "tcb": "wrapper_B 0x2407FFA0",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "WAIT",
        "B": "RUN"
      },
      "waits": {
        "entry": "WAIT",
        "A": "WAIT",
        "B": "PASS"
      },
      "flags": {
        "turn": 1,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "已迁到 wrapper_B（stale）"
      },
      "notify": null,
      "event": "A 调用 Async_Wait 挂起（A heap 帧保留）；调度 B：wrapper_B 把 g_boot_b 迁到栈 TCB 0x2407FFA0；B 栈帧 0x2407FF30..0x2407FFA0；SP=0x2407FF30、FP=0x2407FF38、sb=0x2407FF30；B 初始条件 turn==1 成立，开始第 1 轮；stack 出现 wrapper_B+B；A/entry 在 heap WAIT。",
      "detail": "wrapper_B 40 B（TCB32+保存8）在 0x2407FFA0..0x2407FFC8；B 栈帧 112 B 在 0x2407FF30..0x2407FFA0；B FP=SP+8；stack_base=B 帧底 0x2407FF30；A/entry 帧+TCB 在 heap（304 B）；B 不占 heap。"
    },
    {
      "id": "S7",
      "short": "A 恢复 · 跨区",
      "title": "B 挂起；A 恢复（SP 在栈、FP 在 heap）",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "wb",
        "B",
        "entry",
        "A"
      ],
      "sp": 0x2407FF30,
      "fp": 0x24001880,
      "sb": 0x2407FF30,
      "tcb": "A 0x24001850（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "WAIT"
      },
      "waits": {
        "entry": "WAIT",
        "A": "GO",
        "B": "WAIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "stale"
      },
      "notify": "B: g_turn = 0 → Async_Notify（唤醒 A）；B 随后挂起",
      "event": "B 第 1 轮：g_turn=0 + Notify；B 挂起（B 栈帧/wrapper_B 保留）；A 恢复运行：SP=stack_base=B 边界 0x2407FF30（stack），FP=A heap 帧 0x24001880（heap）；B 栈帧保留在 0x2407FF30..0x2407FFA0。",
      "detail": "A 的局部变量在 heap 帧（FP=0x24001880）；普通 C helper 若被调用，将用共享栈向下增长（S8），不会覆盖 B 的栈帧；A/entry 帧在 heap，B 帧/wrapper 在 stack——SP 与 FP 跨区分离。",
      "key": "S7 跨区分离：SP=stack_base=B 栈帧底 0x2407FF30（stack）；FP=A heap 帧 0x24001880（heap）；B 的 wrapper_B/B 栈帧保留在 0x2407FFA0..0x2407FFC8 / 0x2407FF30..0x2407FFA0；A/entry 的 heap 帧与 TCB 保留在 heap（304 B）。"
    },
    {
      "id": "S8",
      "short": "同步调用",
      "title": "A 同步调用 sync_helper（共享栈）",
      "running": "A",
      "activeFrame": "sync",
      "frames": [
        "mainbase",
        "wb",
        "B",
        "sync",
        "entry",
        "A"
      ],
      "sp": 0x2407FF08,
      "fp": 0x2407FF08,
      "sb": 0x2407FF30,
      "tcb": "A 0x24001850（heap；helper 为普通 C，无 TCB）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "WAIT"
      },
      "waits": {
        "entry": "WAIT",
        "A": "GO",
        "B": "WAIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "stale"
      },
      "notify": null,
      "event": "A 在 B 挂起时调用普通 C 函数 sync_helper：helper 帧 0x2407FF08..0x2407FF30（40 B）位于 B 栈帧下方；SP=FP=0x2407FF08；stack_base 仍为 B 边界 0x2407FF30；B 栈帧保留；A/entry 帧在 heap；caller=A（heap FP 0x24001880）。",
      "detail": "helper 帧 40 B（push {r7,lr}+sub 32）；B 栈帧 [0x2407FF30,0x2407FFA0) 在 helper 上方；A heap 帧 [0x24001878,0x240018E8) 仍保留；GDB 读 [0x2407FF28]=0x24001880（A FP）、[0x2407FF2C]=0x2400067D（saved lr/thumb；返回 task_a 的 0x2400067C）。",
      "key": "同步调用在共享栈：helper 帧 0x2407FF08..0x2407FF30（40 B）位于 B 栈帧下方；SP=FP=0x2407FF08；stack_base 仍为 0x2407FF30；B 栈帧保留；A 的 FP 仍在 heap 0x24001880；caller=A（普通 C 调用）。"
    },
    {
      "id": "S9",
      "short": "同步返回",
      "title": "sync_helper 返回：SP 回 stack_base；A heap FP 不变",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "wb",
        "B",
        "entry",
        "A"
      ],
      "sp": 0x2407FF30,
      "fp": 0x24001880,
      "sb": 0x2407FF30,
      "tcb": "A 0x24001850（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "WAIT"
      },
      "waits": {
        "entry": "WAIT",
        "A": "GO",
        "B": "WAIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "stale"
      },
      "notify": null,
      "event": "sync_helper 返回：helper 帧释放；SP 回 0x2407FF30（stack_base=B 边界）；FP 仍为 A heap 帧 0x24001880；B 栈帧仍保留；A 继续第 1 轮（随后设 g_turn=1 + Notify 并等待，进入 S10）。",
      "detail": "helper 帧回收；A 恢复为“SP 在 stack、FP 在 heap”的跨区运行状态；stack_base=0x2407FF30；entry/A heap 帧与 TCB 保留（heap 304 B）。",
      "key": "同步返回：helper 帧释放；SP 回 0x2407FF30（=stack_base=B 边界）；FP 仍为 A heap 帧 0x24001880；B 栈帧保留；stack_base 仍为 0x2407FF30。"
    },
    {
      "id": "S10",
      "short": "B 恢复",
      "title": "A 挂起；B 恢复（第 2 轮）",
      "running": "B",
      "activeFrame": "B",
      "frames": [
        "mainbase",
        "wb",
        "B",
        "entry",
        "A"
      ],
      "sp": 0x2407FF30,
      "fp": 0x2407FF38,
      "sb": 0x2407FF30,
      "tcb": "wrapper_B 0x2407FFA0",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "WAIT",
        "B": "RUN"
      },
      "waits": {
        "entry": "WAIT",
        "A": "WAIT",
        "B": "GO"
      },
      "flags": {
        "turn": 1,
        "b_done": 0,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "stale"
      },
      "notify": "A: g_turn = 1 → Async_Notify（唤醒 B）；A 随后挂起",
      "event": "A 完成第 1 轮（含 sync_helper 同步调用/返回）后设 g_turn=1 + Notify；A 挂起（heap 帧保留）；B 恢复运行：SP=0x2407FF30、FP=0x2407FF38（B 栈帧，stack_base=B 帧底）；A/entry 在 heap WAIT。",
      "detail": "B 是当前栈顶 Fast 任务；stack 仍为 mainbase+wrapper_B+B；A/entry 在 heap WAIT；B FP=SP+8；stack_base=B 帧底 0x2407FF30。"
    },
    {
      "id": "S11",
      "short": "B 退出 → A",
      "title": "B 完成退出；A 恢复（SP 回 stack_base）",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "entry",
        "A"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x24001880,
      "sb": 0x2407FFC8,
      "tcb": "A 0x24001850（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "WAIT",
        "A": "RUN",
        "B": "EXIT"
      },
      "waits": {
        "entry": "WAIT",
        "A": "GO",
        "B": "EXIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 1,
        "a_done": 0
      },
      "ready": [],
      "heap": {
        "current": 304,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ],
        "freed": []
      },
      "staticState": {
        "B": "stale（B 已退出）"
      },
      "notify": "B: g_b_done=1, g_turn=0 → Async_Notify（唤醒 A）；B 返回退出",
      "event": "B 第 2 轮完成：g_b_done=1、g_turn=0 + Notify，返回退出；wrapper_B/B 栈帧与栈 TCB 回收；A 恢复运行：SP=stack_base=0x2407FFC8（不再停在旧 B 边界），FP=A heap 帧 0x24001880；heap 仍 304 B（A/entry 帧+TCB）。",
      "detail": "B 退出后 stack 仅 mainbase；A 的 SP 被调度器设为 stack_base 0x2407FFC8，FP 仍为 heap 帧 0x24001880；这与纯栈版 S11 不同（纯栈 A 的 SP 停在旧 B 边界 0x2407FE20，sb=0x2407FEB8）。",
      "key": "B 退出：wrapper_B/B 栈帧与栈 TCB 回收；stack_base 回到 0x2407FFC8；A 的 SP=stack_base=0x2407FFC8（跨区运行：SP 在 stack、FP 在 heap 0x24001880）；A/entry 的 heap 帧与 TCB 仍保留（heap 304 B）。"
    },
    {
      "id": "S12",
      "short": "A 退出 → entry",
      "title": "A 退出：释放 heap 帧/TCB；entry 恢复",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "entry"
      ],
      "sp": 0x2407FFC8,
      "fp": 0x240017F8,
      "sb": 0x2407FFC8,
      "tcb": "entry 0x240017C8（heap）",
      "states": {
        "main": "BLOCKED",
        "system": "IDLE",
        "entry": "RUN",
        "A": "EXIT",
        "B": "EXIT"
      },
      "waits": {
        "entry": "GO",
        "A": "EXIT",
        "B": "EXIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 1,
        "a_done": 1
      },
      "ready": [],
      "heap": {
        "current": 136,
        "peak": 304,
        "live": [
          "entry_tcb",
          "entry_frame"
        ],
        "freed": [
          "a_tcb",
          "a_frame"
        ]
      },
      "staticState": {
        "B": "stale"
      },
      "notify": "A: g_a_done=1 → Async_Notify（唤醒 entry）；A 返回退出",
      "event": "A 置 g_a_done=1 + Notify，返回退出：A 的 heap 帧块（128 B）与 TCB（40 B）释放；heap 304→136 B；调度 entry 恢复：SP=stack_base=0x2407FFC8，FP=entry heap 帧 0x240017F8；stack 仍仅 mainbase。",
      "detail": "A TCB 0x24001850 与帧块 0x24001870..0x240018F0 释放；entry TCB 0x240017C8、帧块 0x240017E8..0x24001848 保留（heap 136 B）；entry 的 caller AsyncTaskStartup 8 B 仍在 entry 帧块内。",
      "key": "A 退出：A heap 帧块 128 B + TCB 40 B 释放；heap 304→136 B；entry 恢复，SP=stack_base=0x2407FFC8、FP=entry heap 帧 0x240017F8；stack 仅 mainbase。"
    },
    {
      "id": "S13",
      "short": "退出 → system",
      "title": "entry 退出：heap 清空；system",
      "running": "system",
      "activeFrame": "system",
      "frames": [
        "mainbase",
        "system"
      ],
      "sp": 0x2407FFB0,
      "fp": 0x2407FFB0,
      "sb": 0x2407FFC8,
      "tcb": "system 0x24011810（static）",
      "states": {
        "main": "BLOCKED",
        "system": "RUN",
        "entry": "EXIT",
        "A": "EXIT",
        "B": "EXIT"
      },
      "waits": {
        "entry": "EXIT",
        "A": "EXIT",
        "B": "EXIT"
      },
      "flags": {
        "turn": 0,
        "b_done": 1,
        "a_done": 1
      },
      "ready": [],
      "heap": {
        "current": 0,
        "peak": 304,
        "live": [],
        "freed": [
          "entry_tcb",
          "entry_frame",
          "a_tcb",
          "a_frame"
        ]
      },
      "staticState": {
        "B": "stale"
      },
      "notify": null,
      "event": "entry 返回；任务结束：entry heap 帧块（96 B）与 TCB（40 B）释放；heap 136→0 B（峰值 304 B 保留记录）；system 回到 LoopHook（静态 TCB 0x24011810）；stack 只剩 mainbase+system；静态区保留 g_boot_b/g_sink/g_heap。",
      "detail": "所有任务 TCB/帧回收；system 使用静态 TCB；B 的静态 bootstrap g_boot_b 0x240015F8 与 g_sink 0x24001628 保留在 .bss；heap 当前 0 B、峰值 304 B；SP=FP=0x2407FFB0、sb=0x2407FFC8。",
      "key": "entry 退出：heap 136→0 B（峰值 304 B）；entry/A/B 的 TCB/帧全部回收；system 用静态 TCB 0x24011810；stack 仅 mainbase+system；g_boot_b/g_sink/g_heap 静态区保留。"
    }
  ]
};
