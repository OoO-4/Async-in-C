/* Pure-stack (AsyncFast / ASYNC_ENABLE_HEAP=0) multi-task scenario.
 *
 * Measured on STM32H750 (64 MHz, RAM load):
 *   examples/bench/h750_pingpong_noheap
 * 14 steps S0-S13:
 *   entry (static entry_bootstrap) creates A (g_boot_a); A creates B (g_boot_b);
 *   A/B ping-pong via conditional Async_Wait + Async_Notify (two rounds);
 *   S7: A resumes while B is suspended -> SP = stack_base = B boundary 0x2407FE20,
 *       FP = A frame 0x2407FEC0; B frame/wrapper_B preserved above SP.
 *   S8: A makes an ordinary C synchronous call sync_helper(); helper frame
 *       0x2407FDF8..0x2407FE20 (40 B) grows below stack_base/B frame; SP=FP=0x2407FDF8;
 *       caller=A; B frame stays above; no heap/migration.
 *   S9: helper returns -> helper frame freed; SP=0x2407FE20, FP=0x2407FEC0; B frame retained.
 *   S10: B resumes (SP=0x2407FE20, FP=0x2407FE28); S11: B exits -> A resumes
 *       (SP=0x2407FE20, stack_base=0x2407FEB8, FP=0x2407FEC0);
 *   S12: A exits -> entry (SP=0x2407FF50, FP=0x2407FF58);
 *   S13: entry exits -> system (SP=FP=0x2407FFB0, sb=0x2407FFC8); main/start + system frames remain.
 * Addresses/SP/FP/frame sizes are from that run. heap = 0 throughout.
 * Static bootstraps were remeasured after adding sync_helper/g_sink:
 *   system TCB 0x24001490, entry_bootstrap 0x24001410, g_boot_a 0x24001258,
 *   g_boot_b 0x24001228, g_sink 0x24001288 (not a TCB).
 * helper saved r7/lr (GDB, S8): [0x2407FE18]=0x2407FEC0 (A FP),
 *   [0x2407FE1C]=0x24000509 (return address in task_a after bl sync_helper).
 * Caller links stay within a task: entry->wrapper_entry, A->wrapper_A,
 *   B->wrapper_B, and A->sync_helper (ordinary C call); wrappers are roots.
 * FP = SP + 8 for entry/A/B when they run at their own frame; helper FP=SP.
 */
window.PURE_STACK_SCENARIO = {
  "meta": {
    "mode": "pure-stack",
    "title": "共享栈多任务运行时 · 纯栈版",
    "subtitle": "AsyncFast / ASYNC_ENABLE_HEAP=0：多任务创建、交替执行、条件等待与同步调用；heap 全程为 0",
    "measured": "H750 64 MHz · RAM 加载 · examples/bench/h750_pingpong_noheap",
    "waitNote": "waits 为步骤级状态：ARMED=已安装未阻塞，WAIT=挂起，PASS/GO=本步内初始条件通过/被唤醒；S4 的 wait_a 在 SNAP(4) 之后才安装，故 S4 标 —；B 的 PASS 在 SNAP(6) 之后发生；S8/S9 A 为 GO（已唤醒、运行中）。",
    "heapBytes": 0,
    "stackTop": 0x24080000,
    "stackBase": 0x2407FFC8,
    "stackLow": 0x2407FDF8,
    "stackUsedMax": 520,
    "taskColors": {
      "main": "#64748b",
      "system": "#7c3aed",
      "entry": "#2563eb",
      "A": "#16a34a",
      "B": "#d97706"
    },
    "syncNote": "S7 后 A 调用普通 C 函数 sync_helper（非协程、无迁移、无堆）；helper 帧 40 B 位于 stack_base（B 帧底 0x2407FE20）下方 0x2407FDF8..0x2407FE20；B 帧保留在 sb 上方；返回后 helper 帧释放、SP/FP 回 A。"
  },
  "tasks": {
    "main": {
      "label": "main",
      "role": "主机",
      "desc": "调用 Async_Start(entry)；之后阻塞在调度循环中，main/start 帧留在栈顶。",
      "boot": null,
      "wrapper": null,
      "frame": "main 24 B @ 0x2407FFE8..0x24080000（S0）；之后 main/start 56 B @ 0x2407FFC8..0x24080000",
      "caller": "—（启动者）",
      "waitCond": null
    },
    "system": {
      "label": "system",
      "role": "调度器系统任务",
      "desc": "LoopHook / 唤醒 / 就绪调度；静态 TCB 0x24001490；无 wrapper/TCB 栈帧；S1/S13 运行时 LoopHook 占共享栈 24 B。",
      "boot": "静态 TCB 0x24001490",
      "wrapper": null,
      "frame": "system 24 B @ 0x2407FFB0..0x2407FFC8（S1/S13）",
      "caller": "—（调度器根）",
      "waitCond": null
    },
    "entry": {
      "label": "entry",
      "role": "AsyncFast 入口任务",
      "desc": "Async_Start(entry) 用内部静态 entry_bootstrap 创建；入口 wrapper 迁 TCB 到栈；等待 A 完成。",
      "boot": "entry_bootstrap 0x24001410（静态）",
      "wrapper": "wrapper_entry 0x2407FFA0（栈 TCB）",
      "frame": "entry 80 B @ 0x2407FF50..0x2407FFA0；SP=0x2407FF50，FP=0x2407FF58",
      "caller": "wrapper_entry（根）",
      "waitCond": "g_a_done != 0"
    },
    "A": {
      "label": "A",
      "role": "FastStatic 任务 · 外层",
      "desc": "entry 通过 Async_TaskCreateFastStatic(&g_boot_a, task_a) 创建；创建 B 后与 B 交替；S7 恢复后先同步调用普通 C 函数 sync_helper（无迁移/无堆）再交回回合。",
      "boot": "g_boot_a 0x24001258（静态）",
      "wrapper": "wrapper_A 0x2407FF28（栈 TCB）",
      "frame": "A 112 B @ 0x2407FEB8..0x2407FF28；SP=0x2407FEB8，FP=0x2407FEC0",
      "caller": "wrapper_A（根）",
      "waitCond": "g_b_done || g_turn == 0"
    },
    "B": {
      "label": "B",
      "role": "FastStatic 任务 · 内层",
      "desc": "A 通过 Async_TaskCreateFastStatic(&g_boot_b, task_b) 创建；与 A 交替两轮后先退出。",
      "boot": "g_boot_b 0x24001228（静态）",
      "wrapper": "wrapper_B 0x2407FE90（栈 TCB）",
      "frame": "B 112 B @ 0x2407FE20..0x2407FE90；SP=0x2407FE20，FP=0x2407FE28",
      "caller": "wrapper_B（根）",
      "waitCond": "g_turn == 1"
    }
  },
  "frames": [
    {
      "id": "main",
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
      "task": null,
      "kind": "base",
      "label": "main/start",
      "size": 56,
      "low": 0x2407FFC8,
      "high": 0x24080000
    },
    {
      "id": "system",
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
      "id": "we",
      "task": "entry",
      "kind": "wrapper",
      "label": "wrapper_entry + TCB",
      "size": 40,
      "low": 0x2407FFA0,
      "high": 0x2407FFC8,
      "fp": 0x2407FFA0,
      "root": true,
      "tcb": true
    },
    {
      "id": "entry",
      "task": "entry",
      "kind": "fast",
      "label": "entry",
      "size": 80,
      "low": 0x2407FF50,
      "high": 0x2407FFA0,
      "fp": 0x2407FF58,
      "sp": 0x2407FF50,
      "caller": "we"
    },
    {
      "id": "wa",
      "task": "A",
      "kind": "wrapper",
      "label": "wrapper_A + TCB",
      "size": 40,
      "low": 0x2407FF28,
      "high": 0x2407FF50,
      "fp": 0x2407FF28,
      "root": true,
      "tcb": true
    },
    {
      "id": "A",
      "task": "A",
      "kind": "fast",
      "label": "A",
      "size": 112,
      "low": 0x2407FEB8,
      "high": 0x2407FF28,
      "fp": 0x2407FEC0,
      "sp": 0x2407FEB8,
      "caller": "wa"
    },
    {
      "id": "wb",
      "task": "B",
      "kind": "wrapper",
      "label": "wrapper_B + TCB",
      "size": 40,
      "low": 0x2407FE90,
      "high": 0x2407FEB8,
      "fp": 0x2407FE90,
      "root": true,
      "tcb": true
    },
    {
      "id": "B",
      "task": "B",
      "kind": "fast",
      "label": "B",
      "size": 112,
      "low": 0x2407FE20,
      "high": 0x2407FE90,
      "fp": 0x2407FE28,
      "sp": 0x2407FE20,
      "caller": "wb"
    },
    {
      "id": "sync",
      "task": "A",
      "kind": "sync",
      "label": "sync_helper",
      "size": 40,
      "low": 0x2407FDF8,
      "high": 0x2407FE20,
      "fp": 0x2407FDF8,
      "sp": 0x2407FDF8,
      "caller": "A",
      "callerLabel": "A"
    }
  ],
  "waitables": [
    {
      "id": "wait_entry",
      "task": "entry",
      "condition": "g_a_done != 0",
      "desc": "entry 等待 A 完成；A 置 g_a_done=1 并 Notify 后唤醒。"
    },
    {
      "id": "wait_a",
      "task": "A",
      "condition": "g_b_done || g_turn == 0",
      "desc": "A 等 B 交回回合（turn==0）或完成（g_b_done）；S7 恢复后先同步调用 sync_helper 再交回；可重复使用。"
    },
    {
      "id": "wait_b",
      "task": "B",
      "condition": "g_turn == 1",
      "desc": "B 等 A 交回回合（turn==1）；初始进入时条件已成立，不阻塞。"
    }
  ],
  "statics": [
    {
      "name": "system TCB",
      "addr": "0x24001490",
      "note": "调度器静态 TCB"
    },
    {
      "name": "entry_bootstrap",
      "addr": "0x24001410",
      "note": "entry 初始静态 TCB；S2 迁到 wrapper_entry 后不再引用"
    },
    {
      "name": "g_boot_a",
      "addr": "0x24001258",
      "note": "A 初始静态 TCB；S4 迁到 wrapper_A 后不再引用"
    },
    {
      "name": "g_boot_b",
      "addr": "0x24001228",
      "note": "B 初始静态 TCB；S6 迁到 wrapper_B 后不再引用"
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
      "staticState": {
        "entry": "—",
        "A": "—",
        "B": "—"
      },
      "notify": null,
      "event": "main 运行；尚未调用 Async_Start(entry)。heap=0。",
      "detail": "此时只有 main/start 栈区域；所有任务尚未创建。"
    },
    {
      "id": "S1",
      "short": "调度器",
      "title": "system LoopHook；entry READY",
      "running": "system",
      "activeFrame": "system",
      "frames": [
        "mainbase",
        "system"
      ],
      "sp": 0x2407FFB0,
      "fp": 0x2407FFB0,
      "sb": 0x2407FFC8,
      "tcb": "system 0x24001490（static）",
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
      "staticState": {
        "entry": "entry_bootstrap（entry READY）",
        "A": "—",
        "B": "—"
      },
      "notify": null,
      "event": "Async_Start 用内部静态 entry_bootstrap 创建 entry（READY）；system 首次 LoopHook；heap=0。",
      "detail": "entry 尚未运行：没有 wrapper/entry 栈帧，只有静态 TCB。"
    },
    {
      "id": "S2",
      "short": "entry 入口",
      "title": "entry 入口：静态 TCB → wrapper 栈 TCB",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "we",
        "entry"
      ],
      "sp": 0x2407FF50,
      "fp": 0x2407FF58,
      "sb": 0x2407FF50,
      "tcb": "wrapper_entry 0x2407FFA0（栈 TCB）",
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
      "staticState": {
        "entry": "已迁到 wrapper_entry（bootstrap stale）",
        "A": "—",
        "B": "—"
      },
      "notify": null,
      "event": "调度 entry：入口 wrapper 把静态 bootstrap TCB 迁到栈 0x2407FFA0；entry 开始运行。",
      "detail": "wrapper_entry 40 B = TCB32 + saved r7/lr8，是 entry 的 caller（新执行流根）。entry 帧 80 B：SP=0x2407FF50，FP=0x2407FF58。"
    },
    {
      "id": "S3",
      "short": "创建 A",
      "title": "entry 创建 Task A",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "we",
        "entry"
      ],
      "sp": 0x2407FF50,
      "fp": 0x2407FF58,
      "sb": 0x2407FF50,
      "tcb": "wrapper_entry 0x2407FFA0",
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
      "staticState": {
        "entry": "stale",
        "A": "g_boot_a（A READY）",
        "B": "—"
      },
      "notify": null,
      "event": "entry 调用 Async_TaskCreateFastStatic(&g_boot_a, task_a)：A 变 READY；A 尚未运行，所以还没有 A 的 wrapper/帧。",
      "detail": "纯栈 + 无堆：A 的初始 TCB 是静态 g_boot_a；不分配 heap。"
    },
    {
      "id": "S4",
      "short": "A 运行",
      "title": "entry 等待；A 运行",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A"
      ],
      "sp": 0x2407FEB8,
      "fp": 0x2407FEC0,
      "sb": 0x2407FEB8,
      "tcb": "wrapper_A 0x2407FF28（栈 TCB）",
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
      "staticState": {
        "entry": "stale",
        "A": "已迁到 wrapper_A（g_boot_a stale）",
        "B": "—"
      },
      "notify": null,
      "event": "entry 调用 Async_Wait 等 g_a_done，挂起；调度 A：wrapper_A 把 g_boot_a 迁到栈 TCB 0x2407FF28，A 开始运行。",
      "detail": "A 帧 112 B：SP=0x2407FEB8，FP=0x2407FEC0（FP=SP+8）。A 的 caller 是 wrapper_A，不是 entry；entry 是创建者/独立任务。A 在 S4 快照之后安装 wait_a，再创建 B（S5）。"
    },
    {
      "id": "S5",
      "short": "创建 B",
      "title": "A 创建 Task B；设置 turn=1",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A"
      ],
      "sp": 0x2407FEB8,
      "fp": 0x2407FEC0,
      "sb": 0x2407FEB8,
      "tcb": "wrapper_A 0x2407FF28",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "g_boot_b（B READY）"
      },
      "notify": "A: g_turn = 1 → Async_Notify（B 尚未安装等待；entry 条件 false）",
      "event": "A 调用 Async_TaskCreateFastStatic(&g_boot_b, task_b)：B 变 READY；A 设 g_turn=1 并 Notify；A 尚未挂起。",
      "detail": "B 的初始 TCB 为静态 g_boot_b；没有 heap。A 已安装 wait_a；设 turn=1 后，B 的初始等待条件（turn==1）将在 B 首次运行时成立。"
    },
    {
      "id": "S6",
      "short": "B 运行",
      "title": "A 挂起；B 首次运行",
      "running": "B",
      "activeFrame": "B",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A",
        "wb",
        "B"
      ],
      "sp": 0x2407FE20,
      "fp": 0x2407FE28,
      "sb": 0x2407FE20,
      "tcb": "wrapper_B 0x2407FE90（栈 TCB）",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "已迁到 wrapper_B（g_boot_b stale）"
      },
      "notify": null,
      "event": "A 调用 Async_Wait 等 turn==0/g_b_done，挂起；调度 B：wrapper_B 把 g_boot_b 迁到栈 TCB 0x2407FE90；B 初始条件 turn==1 成立，不阻塞，开始第 1 轮。",
      "detail": "B 帧 112 B：SP=0x2407FE20，FP=0x2407FE28（FP=SP+8）。B 的 caller 是 wrapper_B，不是 A。PASS = 本步内 B 安装 wait_b 后首次 Async_Wait 的初始条件成立（SNAP(6) 之后发生）；B 不阻塞，直接进入第 1 轮。"
    },
    {
      "id": "S7",
      "short": "A 恢复 · SP≠FP",
      "title": "B 挂起；A 恢复（关键：SP 与 FP 分离）",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A",
        "wb",
        "B"
      ],
      "sp": 0x2407FE20,
      "fp": 0x2407FEC0,
      "sb": 0x2407FE20,
      "tcb": "wrapper_A 0x2407FF28",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": "B: g_turn = 0 → Async_Notify（唤醒 A）；B 随后挂起",
      "event": "B 第 1 轮：g_turn=0 + Notify；B 挂起；A 恢复运行。此时 SP=stack_base=0x2407FE20（B 帧底/边界），FP=0x2407FEC0（A 帧）——SP≠FP！下一步 A 将同步调用 sync_helper。",
      "detail": "A 在 B 挂起时运行：SP 停在 stack_base（B 边界），FP 仍指向 A 帧；A 的局部变量经 FP 访问，B 的 112 B 帧完整保留在 SP 上方。随后 A 调用普通 C 函数 sync_helper（S8），其 40 B 帧在 B 帧下方继续向下增长。",
      "key": "SP 与 FP 分离：SP=stack_base=B 帧底 0x2407FE20；FP=A 帧 0x2407FEC0。A 的调用栈向下增长，不会覆盖 B 的挂起帧；下一步的同步调用 helper 帧也位于 B 帧下方。"
    },
    {
      "id": "S8",
      "short": "同步调用",
      "title": "A 同步调用 sync_helper（普通 C，非协程）",
      "running": "A",
      "activeFrame": "sync",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A",
        "wb",
        "B",
        "sync"
      ],
      "sp": 0x2407FDF8,
      "fp": 0x2407FDF8,
      "sb": 0x2407FE20,
      "tcb": "wrapper_A 0x2407FF28",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": null,
      "event": "A 在 B 挂起时调用普通 C 函数 sync_helper（同步调用，非协程/无迁移/无堆）：SP 从 0x2407FE20 下移到 0x2407FDF8；FP=helper 帧；stack_base 仍为 B 边界 0x2407FE20；B 帧 0x2407FE20..0x2407FE90 完整保留在 helper 上方；caller=A。",
      "detail": "helper 帧 40 B：0x2407FDF8..0x2407FE20（push {r7,lr} + sub 32）；SP=FP=0x2407FDF8；A 的 FP=0x2407FEC0 不变；B 帧/wrapper_B 仍在 stack_base 上方；helper 是 A 内的普通 C 调用（caller=A），不入堆、不迁移 TCB。GDB 读 [0x2407FE18]=0x2407FEC0（A FP）、[0x2407FE1C]=0x24000509（返回 task_a 的地址）。",
      "key": "同步调用：helper 帧位于 B 帧下方 40 B（0x2407FDF8..0x2407FE20），SP=FP=helper 底 0x2407FDF8；stack_base 仍为 B 帧底 0x2407FE20；B 帧完整保留在 sb 上方；返回后 SP/FP 回 A。"
    },
    {
      "id": "S9",
      "short": "同步返回",
      "title": "sync_helper 返回：helper 帧释放，SP/FP 回 A",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A",
        "wb",
        "B"
      ],
      "sp": 0x2407FE20,
      "fp": 0x2407FEC0,
      "sb": 0x2407FE20,
      "tcb": "wrapper_A 0x2407FF28",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": null,
      "event": "sync_helper 返回：helper 帧释放；A 恢复 SP=0x2407FE20、FP=0x2407FEC0；B 帧仍保留；A 继续第 1 轮（随后设 g_turn=1 + Notify 并等待，进入 S10）。",
      "detail": "0x2407FDF8..0x2407FE20 的 helper 帧已回收；A 的 SP 回到 0x2407FE20（B 帧底/stack_base），FP=0x2407FEC0（A 帧）；B 仍 WAIT；同步调用不改变任务 TCB/static bootstrap。",
      "key": "同步返回：helper 帧消失；SP/FP 回 A（SP=0x2407FE20、FP=0x2407FEC0）；B 帧仍完整在 stack_base 上方；stack_base 仍为 0x2407FE20。"
    },
    {
      "id": "S10",
      "short": "B 恢复",
      "title": "A 挂起；B 恢复（第 2 轮）",
      "running": "B",
      "activeFrame": "B",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A",
        "wb",
        "B"
      ],
      "sp": 0x2407FE20,
      "fp": 0x2407FE28,
      "sb": 0x2407FE20,
      "tcb": "wrapper_B 0x2407FE90",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": "A: g_turn = 1 → Async_Notify（唤醒 B）；A 随后挂起",
      "event": "A 完成第 1 轮（含 sync_helper 同步调用/返回）后设 g_turn=1 + Notify；A 挂起；B 恢复运行（第 2 轮）。SP=0x2407FE20，FP=0x2407FE28（B 为栈顶 Fast）。",
      "detail": "B 是当前最内层 Fast 任务：stack_base=B 帧底 0x2407FE20，B 恢复时 SP=0x2407FE20，FP=0x2407FE28。"
    },
    {
      "id": "S11",
      "short": "B 退出 → A",
      "title": "B 完成退出；A 恢复",
      "running": "A",
      "activeFrame": "A",
      "frames": [
        "mainbase",
        "we",
        "entry",
        "wa",
        "A"
      ],
      "sp": 0x2407FE20,
      "fp": 0x2407FEC0,
      "sb": 0x2407FEB8,
      "tcb": "wrapper_A 0x2407FF28",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": "B: g_b_done=1, g_turn=0 → Async_Notify（唤醒 A）；B 返回退出",
      "event": "B 第 2 轮完成：g_b_done=1、g_turn=0 + Notify，返回退出；A 恢复；B 的 wrapper/帧/栈 TCB 回收。",
      "detail": "A 恢复后 SP 仍为 0x2407FE20（挂起时的旧 B 边界），stack_base 已回到 A 作用域 0x2407FEB8，FP=0x2407FEC0。B 帧已回收，SP 下方为空闲栈。",
      "key": "B 退出后：wrapper_B/B 帧与栈 TCB 回收；A 恢复，stack_base 回 A 的 0x2407FEB8；SP 仍为 0x2407FE20（低于 sb，空闲区）。"
    },
    {
      "id": "S12",
      "short": "A 退出 → entry",
      "title": "A 完成退出；entry 恢复",
      "running": "entry",
      "activeFrame": "entry",
      "frames": [
        "mainbase",
        "we",
        "entry"
      ],
      "sp": 0x2407FF50,
      "fp": 0x2407FF58,
      "sb": 0x2407FF50,
      "tcb": "wrapper_entry 0x2407FFA0",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": "A: g_a_done=1 → Async_Notify（唤醒 entry）；A 返回退出",
      "event": "A 置 g_a_done=1 + Notify，返回退出；调度 entry 恢复；A 的 wrapper/帧/栈 TCB 回收。",
      "detail": "entry 恢复时 SP=0x2407FF50，FP=0x2407FF58，stack_base=0x2407FF50；只剩 wrapper_entry/entry 帧。"
    },
    {
      "id": "S13",
      "short": "退出 → system",
      "title": "entry 返回；wrapper 退出；system 回到 LoopHook",
      "running": "system",
      "activeFrame": "system",
      "frames": [
        "mainbase",
        "system"
      ],
      "sp": 0x2407FFB0,
      "fp": 0x2407FFB0,
      "sb": 0x2407FFC8,
      "tcb": "system 0x24001490（static）",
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
      "staticState": {
        "entry": "stale",
        "A": "stale",
        "B": "stale"
      },
      "notify": null,
      "event": "entry 返回；wrapper_entry 退出并回收栈 TCB；system 回到 LoopHook（main/start 56 B + system 24 B 保留；静态 TCB 保留）；heap=0。",
      "detail": "entry/A/B 的 wrapper、栈帧、栈 TCB 全部回收；stack_base 回到 0x2407FFC8；system 任务继续使用静态 TCB 0x24001490；main/start 帧保留。"
    }
  ]
};
