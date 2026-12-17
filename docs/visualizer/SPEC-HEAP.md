# 堆+栈版可视化 — 实现规格

## 目标

在纯栈版（`docs/visualizer/index.html`）的**同一结构**下，补齐已预留的“堆+栈版”：

- 同样 14 步 S0–S13、同样 entry→A→B、A/B 两轮 ping-pong、同样的条件等待/Notify、S7 后
  `sync_helper` 同步调用/返回、S11 B 退出、S12 A 退出、S13 system；
- 分配方式改为混合：
  - **entry、A = Async**：TCB 与任务帧在 **heap**（entry TCB 0x240017C8 / 帧 0x240017F0..0x24001840（FP=0x240017F8）；
    A TCB 0x24001850 / 帧 0x24001878..0x240018E8（FP=0x24001880）；帧块高地址端各含 8 B `AsyncTaskStartup` caller 帧）；
  - **B = AsyncFast + FastStatic**：静态 `g_boot_b` 0x240015F8 → `wrapper_B` 栈 TCB 0x2407FFA0，
    栈帧 0x2407FF30..0x2407FFA0（FP=0x2407FF38，SP=0x2407FF30）；
  - **system** 静态 TCB 0x24011810；`sync_helper` 普通 C 栈帧（S8：0x2407FF08..0x2407FF30）。
- 同时展示 **heap 块（TCB/帧/alloc/free 事件）** 与 **共享栈帧**、SP/FP/stack_base、caller、
  活跃/挂起/回收状态；**heap 峰值 304 B**、最终 0 B。

数据唯一来源：`docs/visualizer/scenario-heap.js`（`window.HEAP_STACK_SCENARIO`，已由 H750 实测生成并
通过 `tools/validate-heap-stack-scenario.mjs`）。**不得修改该数据文件**，页面不硬编码地址/步骤状态。

## 交付文件

只写以下三个文件（其余由 Lead 维护）：

- `docs/visualizer/heap-stack.html`
- `docs/visualizer/heap-stack.css`
- `docs/visualizer/heap-stack-app.js`

复用 `docs/visualizer/styles.css`（可读纯栈版 `index.html` / `app.js` 作为结构与样式参考，但不要修改它们）。
`heap-stack.html` 依次加载 `scenario-heap.js`、`heap-stack-app.js`，并加载 `styles.css` + `heap-stack.css`。
零外部依赖、离线可打开、无 CDN/字体/网络请求。

## 页面结构（与纯栈版同一结构）

### 顶部

- 标题：`共享栈多任务运行时 · 堆+栈版`；标签：`Async heap TCB/帧` · `AsyncFast B 栈 TCB/帧` ·
  `ASYNC_ENABLE_HEAP=1` · `heap peak 304 B` · `H750 实测`。
- 模式 tabs：`纯栈版` → `index.html`（普通链接）；`堆+栈版（当前）` 激活。
- 播放控制：重置 / 上一步 / 播放暂停 / 下一步、0.5×/1×/2×、进度 `S0 · 1 / 14`、循环、键盘提示；
  `←/→` 步进、`Space` 播放/暂停、`R` 重置；自动播放到 S13 停止；手动操作暂停；`prefers-reduced-motion`。

### 左栏：任务与调度状态

- 5 张卡片 `main/system/entry/A/B`：
  - 状态 chip（RUN/READY/WAIT/EXIT/IDLE/BLOCKED/—）；
  - 分配模式：entry/A = **Async / heap TCB + heap 帧**；B = **FastStatic / 静态 bootstrap → wrapper 栈 TCB + 栈帧**；
    system = 静态 TCB；main = 宿主；
  - 当前 TCB 位置：如 `entry 0x240017C8（heap）`、`A 0x24001850（heap）`、`wrapper_B 0x2407FFA0（stack）`、
    `system 0x24011810（static）`；就绪时 B 为 `g_boot_b 0x240015F8（static bootstrap）`；
  - caller：entry/A = `AsyncTaskStartup（heap caller 帧 8 B；root）`；B = `wrapper_B（栈 TCB 根）`；
    helper 的 caller 是 A（普通 C 调用、跨区）；
  - 等待条件与 waits 状态（`g_a_done`、`g_b_done || g_turn == 0`、`g_turn == 1`）；
  - desc。
- 就绪队列；**创建 ≠ caller** 说明（main→entry→A→B 是创建；caller 是 startup 8B / wrapper_B / A→helper，
  不画 entry→A / A→B 的 caller 箭头）。

### 中栏：堆 + 栈内存图（主视觉）

两个真实地址图（上下排列）：

1. **Heap 块图**（推荐按 `heapArena.usedStart..usedEnd` = 0x240017C0..0x240018F0，304 B 定标；
   同时显示 64 KiB arena 的已用/空闲摘要）：
   - 块来自 `heapBlocks`：entry TCB（0x240017C0..0x240017E8，40 B）、entry 帧块
     （0x240017E8..0x24001848，96 B = 8 B 头 + 80 B 帧 0x240017F0..0x24001840 + 8 B caller 0x24001840..0x24001848）、
     A TCB（0x24001848..0x24001870，40 B）、A 帧块（0x24001870..0x240018F0，128 B = 8 B 头 + 112 B 帧 0x24001878..0x240018E8 + 8 B caller 0x240018E8..0x240018F0）；
     caller 8 B 在帧块高地址端，FP=frameLow+8；
   - 显示块地址/大小/名称、TCB 徽标、caller 8 B 段（高地址端）、FP（entry 0x240017F8 / A 0x24001880）；
   - 活动 heap 帧（`activeFrame` 为 entry/A 时）红色高亮；挂起 heap 帧保留但非活跃；
   - S12：A TCB/帧块标“已回收”（`step.heap.freed`）；S13：全部回收、当前 0 B；
   - 显示 heap current / peak 进度（峰值 304 B）；**FP 在 heap 时**在 heap 图标 FP；SP 不在 heap；
   - 不要显示已释放块为活跃；不要画 B 的 heap 块（B 无 heap）。
2. **共享栈图**（真实地址 0x24080000..0x2407FF08，248 B；或按帧实际范围）：
   - 只显示 `frames` 中 `region:"stack"` 的帧：main/main/start/system/wrapper_B/B/sync_helper；
     高地址在上、向下增长；只显示当前步 `step.frames`；
   - wrapper_B 含 TCB/ROOT；活跃栈帧红框；B/sync 的 FP/SP/大小/范围；`stack_base` 绿色；
   - **SP 永远画在 stack**（包括 S2–S5、S7/S9/S11/S12 这些 SP=stack_base 的跨区步）；
   - **FP 在 stack 时**（B/S8 helper/system/main）画 FP 在 stack；FP 在 heap 时不把 FP 画在 stack；
   - caller 箭头：`wrapper_B → B`；`A（heap）→ sync_helper（stack）` 是跨区普通 C 调用，用明显的
     “跨区 caller”标注/连线或 caller 列表表示，不要伪造 stack 内的 A 帧；
   - S7：B/wrapper_B 栈帧保留；SP=0x2407FF30（=sb=B 帧底）；FP 在 heap（A 0x24001880）；
   - S8：helper 帧 0x2407FF08..0x2407FF30 在 B 帧下方；SP=FP=0x2407FF08；sb=0x2407FF30；
   - S11：B/wrapper 消失；stack 只剩 mainbase；SP=0x2407FFC8；FP=A heap；stack_base=0x2407FFC8；
   - S13：只剩 mainbase+system；SP=FP=0x2407FFB0。
3. **指针/告警区**：
   - 分别显示 SP 地址+区域（stack）、FP 地址+区域（heap 或 stack）、stack_base、heap current/peak、
     running、activeFrame、当前 TCB；
   - 告警/说明按情形区分：
     * **跨区**（S2–S5、S7、S9、S11、S12）：SP=stack（stack_base/边界），FP=heap（entry/A 帧）；
       说明 B 栈帧是否保留、heap 帧是否保留；
     * **同栈**（S6/S10 B；S8 helper；S0/S1/S13 system/main）：给 SP/FP 关系（如 B FP=SP+8；
       helper SP=FP；S8 同时说明 A FP 在 heap、B 栈帧保留、caller=A）；
     * S7 重点：SP 在 stack、FP 在 heap，B 栈帧保留在 stack，A/entry 帧在 heap；
     * S11 对比纯栈：SP 回 stack_base 0x2407FFC8（纯栈是旧 B 边界 0x2407FE20），B 栈帧回收、A heap 帧保留；
     * S12：A heap 帧/TCB 释放，heap 304→136；S13：heap 136→0。
4. **caller 链接**：
   - 列出 4 条 caller：`AsyncTaskStartup → entry`（heap，8 B caller，root）、
     `AsyncTaskStartup → A`（heap，8 B caller，root）、`wrapper_B → B`（stack，wrapper 40 B，root）、
     `A（heap）→ sync_helper（stack）`（S8，普通 C 调用）；
   - 随步骤过滤（entry 帧存在→startup_entry；A 帧存在→startup_a；wb/B 存在→wb_B；sync 存在→A_sync）；
   - 不画 entry→A / A→B 创建箭头；不画跨任务 caller。

### 右栏：Heap 账本 / 静态区 / 条件等待

- **Heap 账本**：arena（0x240017C0..0x240117C0，64 KiB）、current/peak（S0–S13 曲线或当前值）、
  8 条 alloc/free 事件（entry TCB/帧、A TCB/帧；A 释放于 S12、entry 释放于 S13），
  当前 live/freed 列表；峰值 304 B、最终 0 B。
- **静态区**：`system TCB 0x24011810`、`g_boot_b 0x240015F8`（S5 B READY → S6 迁到 wrapper_B 后 stale）、
  `g_sink 0x24001628`、`g_heap 0x240017C0`；强调 B bootstrap 只在首次调度前使用。
- **条件与等待**：三个 waitable、`g_turn/g_b_done/g_a_done`、Notify 高亮/唤醒说明、`meta.waitNote`、
  `meta.syncNote`、`meta.heapNote`。

### 底部

- 时间轴 S0–S13（short/title）；当前事件 event/detail/key；全流程静态表 14 行
  （步骤、运行/活跃、任务状态、SP/FP/sb、heap current/peak、帧列表、flags/waits、事件）；图例；口径说明。
- 静态表必须由数据生成，可静态阅读/打印；S7/S8/S9/S11/S12/S13 关键行清楚。

## 关键正确性（验收）

- S7：running=A，activeFrame=A（heap）；SP=0x2407FF30（=sb，stack）；FP=0x24001880（heap）；
  B/wrapper_B 存在且 B WAIT；entry WAIT；heap current=304；不显示 helper；不把 FP 画到 stack。
- S8：activeFrame=sync_helper；running=A；SP=FP=0x2407FF08；sb=0x2407FF30；B/wrapper_B 保留；
  A/entry heap 帧保留；sync 帧 0x2407FF08..0x2407FF30；heap=304；显示 caller=A→sync_helper（跨区）。
- S9：activeFrame=A；SP=0x2407FF30；FP=0x24001880；sb=0x2407FF30；helper 消失；B 保留。
- S11：activeFrame=A；SP=0x2407FFC8；FP=0x24001880；sb=0x2407FFC8；B/wrapper 消失；heap=304；
  stack 仅 mainbase。
- S12：activeFrame=entry；SP=0x2407FFC8；FP=0x240017F8；heap=136；A TCB/帧块已回收；entry 帧保留。
- S13：activeFrame=system；SP=FP=0x2407FFB0；sb=0x2407FFC8；heap=0；所有任务帧/TCB 回收；
  stack 仅 mainbase+system。
- S0–S13 状态/waits/flags/ready/notify 与纯栈版同结构（`scenario-heap.js` 已通过同结构校验）；
  所有数值/状态/帧/块/事件从数据驱动；无硬编码地址。
- 跨区时 SP 只在 stack、FP 只在 heap；同栈时 FP/SP 都在 stack；不得把 FP 同时画在两处。
- 无 heap 负值；freed 块不显示为活跃；`heap.current/peak` 与数据一致（0→40→136→176→304→…→136→0；峰值 304）。
- 顶部“纯栈版”链接回 `index.html`；纯栈版 tab 会链接到本页（Lead 负责改 `index.html`）。
- 离线可用；无外部资源；控制台无错误。

## 验证

- `node --check docs/visualizer/heap-stack-app.js`
- 用 linkedom/临时脚本加载 `heap-stack.html`，点击每一步检查：S7/S8/S9/S11/S12/S13 的 SP/FP/sb/heap/active/
  frames/caller/alert；heap 曲线；时间轴 14；表格 14；控制/键盘/自动播放；无运行时错误。
- 静态检查：无硬编码地址/步骤文案；无外部请求；HTML 无重复 ID；CSS 解析。
- 本环境无真实浏览器/截图；用 DOM/CSS 几何自检；最终目检由 Lead/用户完成。
