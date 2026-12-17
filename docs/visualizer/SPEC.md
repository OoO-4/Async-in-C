# 纯栈版多任务可视化 — 实现规格

## 目标

用 HTML + CSS + 原生 JS 重画**纯栈（AsyncFast / `ASYNC_ENABLE_HEAP=0`）**版本下：

1. **多任务创建**：`entry` 创建 `A`，`A` 创建 `B`；`FastStatic` 静态 bootstrap → READY → 调度后 wrapper 栈 TCB。
   （同步调用扩展后：S7 后 A 同步调用普通 C 函数 `sync_helper`，新增 S8/S9；共 14 步 S0–S13。）
2. **交替执行**：`A` / `B` 通过条件等待 + `Async_Notify` 两轮 ping-pong 交替运行。
3. **条件等待**：`g_a_done`、`g_b_done`、`g_turn` 条件与等待队列、Notify 唤醒。
4. **堆 / 栈分配与活跃情况**：heap 全程 0；静态 TCB/bootstrap；共享栈上多个活跃帧、SP/FP 分离、stack_base、caller 链。

数据来源：`docs/visualizer/scenario.js`（由 `examples/bench/h750_pingpong_noheap` 实测得到）。
**严格以 `scenario.js` 为唯一数据源**，不要修改其中的数值、状态或文字语义。
本规格针对纯栈版；堆+栈版已由 [SPEC-HEAP.md](SPEC-HEAP.md) 实现，纯栈页“堆+栈版”tab 链接到 `heap-stack.html`。

## 交付文件

只允许写以下文件（其余文件由 Lead 维护）：

- `docs/visualizer/index.html`
- `docs/visualizer/styles.css`
- `docs/visualizer/app.js`

要求：**零外部依赖**、离线可打开（`file://` 也可）、不使用 CDN/网络字体/构建工具、不引入第三方库。
`index.html` 依次加载 `scenario.js`、`app.js`，加载 `styles.css`。

## 页面结构（建议，可合理优化）

### 顶部

- 标题：`共享栈多任务运行时 · 纯栈版`
- 副标题/标签：`AsyncFast` · `ASYNC_ENABLE_HEAP=0` · `heap = 0` · 数据源 H750 实测
- 模式切换（tabs）：`纯栈版（当前）` 选中；`堆+栈版` 链接到 `heap-stack.html`（已实现，见 [SPEC-HEAP.md](SPEC-HEAP.md)）。
- 播放控制：`重置`、`上一步`、`播放/暂停`、`下一步`、速度（0.5×/1×/2×）、步骤进度（如 `8 / 14`）。
- 可选：循环播放开关；键盘 `←/→` 步进、`Space` 播放/暂停、`R` 重置。

### 主区域（桌面三栏，窄屏堆叠）

1. **任务与状态**（左）
   - `main`、`system`、`entry`、`A`、`B` 卡片：
     - 状态 chip：`RUN`（高亮/脉冲）、`READY`、`WAIT`、`EXIT`、`IDLE`、`BLOCKED`、`—`
     - 当前 TCB 位置：静态 bootstrap / 栈 wrapper TCB（如 `wrapper_A 0x2407FF28`）/ 已回收
     - caller（每个任务独立：entry→wrapper_entry；A→wrapper_A；B→wrapper_B；不是 entry→A→B）
     - 等待条件（entry: `g_a_done != 0`；A: `g_b_done || g_turn == 0`；B: `g_turn == 1`）
   - 就绪队列：`ready` 列表；空时显示 `—`。
   - 重要提示：**entry 创建 A 但不是 A 的 caller；A 创建 B 但不是 B 的 caller**；每个 FastStatic 任务是自己的 wrapper 根。

2. **共享栈**（中，主视觉）
   - 依据 `meta.stackTop/stackLow`、`frames.low/high` 和 `steps[].frames` 用**真实地址**绘制栈（高地址在上、向下增长）。
   - 帧：`main` / `main/start` / `system` / `wrapper_entry+A/B + TCB` / `entry` / `A` / `B` / `sync_helper`（普通 C 同步调用帧）；标出名称、大小、地址范围、`FP=0x...`；`wrapper` 标 TCB。
   - 当前 Frames：
     - 活跃帧（`activeFrame`）红色高亮、清晰描边；其他已存在帧按任务色（`meta.taskColors`）区分；`WAIT` 任务帧保留但非活跃。
     - 帧出现/消失/激活有动画，但不要遮挡文字/地址。
   - **SP / FP 指针**：
     - 蓝色 `SP → 0x...`、红色 `FP → 0x...` 分别指向真实地址位置（不是简单文字列表）。
     - 当 `SP !== FP` 时必须显著区分（尤其 S7/S9/S11：SP=0x2407FE20，FP=0x2407FEC0）；S8 helper 为 `SP=FP=0x2407FDF8`、低于 `sb=0x2407FE20` 40 B。
     - `stack_base` 用绿色虚线/标记标出（`sb=0x...`，null 时隐藏）。
   - caller 箭头：只在同一任务内：entry→wrapper_entry、A→wrapper_A、B→wrapper_B，以及普通 C 同步调用 A→sync_helper（S8）；wrapper 为根（无 caller）。**不要画 entry→A 或 A→B 的 caller 箭头。**
   - FP 链/根：可在帧标签或图例说明 wrapper 是根；帧内保存 caller FP/LR。
   - 地址刻度：顶部 `0x24080000`、base `0x2407FFC8`、底部 `0x2407FDF8`（helper 帧底）；帧边界至少显示关键地址（或帧标签含范围）。
   - 当前步骤标题、SP/FP/sb/TCB 数值同步显示。

3. **堆 / 静态区 & 条件等待**（右）
   - **Heap**：`0 B`（全程）；`malloc/free` 失败桩未调用；没有堆 TCB/堆帧。
   - **静态区 .bss**（同步调用扩展后重新测量）：`system TCB 0x24001490`、`entry_bootstrap 0x24001410`、`g_boot_a 0x24001258`、`g_boot_b 0x24001228`（`g_sink 0x24001288` 为普通静态变量）；显示当前状态（如 `entry READY / 已迁到 wrapper_entry → stale`）；强调“静态 bootstrap 只在任务首次调度前使用，随后 TCB 在 wrapper 栈帧”。
   - **条件与等待**：
     - 三个 waitable：`entry` (`g_a_done != 0`)、`A` (`g_b_done || g_turn == 0`)、`B` (`g_turn == 1`)；显示当前状态（ARMED/WAIT/PASS/GO/EXIT）。
     - 标志：`g_turn`、`g_b_done`、`g_a_done`；Notify 事件在对应步骤高亮/脉冲，并说明唤醒谁。
     - `waitables[].desc` 与场景内条件说明。
   - 可选：当前步骤 `notify` 提示、`key` 关键点卡片。

### 底部

- **时间轴**：S0–S13 十四个节点（short 标题）；可点击跳转；当前高亮；已播放/未播放区分；显示节点状态摘要（如 `A RUN · B WAIT`）。
- **当前事件**：`event` + `detail`；S7/S8/S9/S11 显示 `key` 卡片（SP/FP 分离 / 同步调用与返回 / B 退出后状态）。
- **全流程静态表（始终可读，便于静态说明/打印）**：列：步骤、运行、entry/A/B 状态、SP、FP、sb、g_turn/b_done/a_done、事件；使用 `scenario.js` 生成，不手写重复。
- **图例与口径说明**：颜色=任务/活跃/静态/堆；红色活跃=FP 帧；SP/FP 可不同；纯栈无堆；caller 不跨任务；FP 指向当前帧（entry/A/B 的 FP=SP+8；wrapper/root FP=TCB 底；helper FP=SP）；`stack_base` 随最内层 AsyncFast 作用域移动；S7/S8/S9 关键说明。
- 可折叠说明/表格（可选），但不要隐藏关键图例。

## 动画与交互

- 自动播放：每步停留约 1.6–2.2s（按速度缩放）；到 S13 停止；再次播放可从头或循环（若提供循环开关）。
- 步骤切换用 CSS transition（帧淡入/缩放、指针滑动、状态 chip）；`prefers-reduced-motion: reduce` 时关闭动画。
- S7/S8/S9/S11 关键点：S7/S9/S11 显示 `SP≠FP`，S8 显示 `SP=FP` 同步调用（helper 帧在 stack_base 下方）；SP/FP 同时高亮/连线，不遮挡帧标签。
- Notify 步骤（S5/S7/S10/S11/S12）：等待面板/条件标志短暂脉冲。
- 任务创建（S3/S5）与 wrapper 迁移（S2/S4/S6）：任务卡/静态区/栈图 TCB 变化高亮。
- 当前步骤切换时，**只显示 `steps[].frames` 中的帧**；不要显示未来/已回收帧（可保留幽灵位，但不得误导为活跃）。
- 播放中手动步进/重置应立即暂停或按预期继续（明确实现）。
- 深色模式可选；优先浅色专业工程风格、清晰对比、合理间距、响应式。

## 数据接口（只读 `scenario.js`）

- `meta`：标题、stackTop/stackLow/stackBase、taskColors、heapBytes。
- `tasks`：任务元数据、boot/wrapper/frame/caller/waitCond。
- `frames`：`id, task, kind (main|base|system|wrapper|fast|sync), label, size, low, high, fp, sp?, caller?, callerLabel?, tcb?`。
- `waitables`：id/task/condition/desc。
- `statics`：静态 TCB 列表。
- `steps`：见下。
  ```
  id, short, title, running, activeFrame, frames[], sp, fp, sb|null, tcb,
  states{main,system,entry,A,B}, waits{entry,A,B}, flags{turn,b_done,a_done},
  ready[], staticState{entry,A,B}, notify|null, event, detail, key?
  ```
- 地址均为 JS number（0x...）；显示为 `0x` + 8 位大写十六进制。
- task 状态：`RUN/READY/WAIT/EXIT/IDLE/BLOCKED/—`；wait：`ARMED/WAIT/PASS/GO/EXIT/—`。

## 正确性/验收

- 14 步与 `scenario.js` 完全一致；所有数值/状态从数据驱动（不硬编码步骤内容）。
- S7 必须显示：`running=A`，`SP=0x2407FE20`，`FP=0x2407FEC0`，`sb=0x2407FE20`，B 帧仍存在并标 `WAIT`，entry WAIT；并解释 SP/FP 分离。
- S8 必须显示：A RUN、activeFrame=sync_helper、SP=FP=0x2407FDF8、sb=0x2407FE20、B 帧保留且 B WAIT、entry WAIT、caller A→sync_helper、helper 帧 40 B 位于 B 帧下方。
- S9 必须显示：helper 帧消失，A RUN，SP=0x2407FE20、FP=0x2407FEC0、sb=0x2407FE20，B 帧保留。
- S11 必须显示：B 帧/`wrapper_B` 消失，`SP=0x2407FE20`，`FP=0x2407FEC0`，`sb=0x2407FEB8`，A RUN；S13 只剩 mainbase+system。
- 任何步骤不能出现 heap 非 0；不能出现 `entry→A`/`A→B` caller 箭头；允许同任务的普通 C 调用 `A→sync_helper`。
- 浏览器控制台无错误；离线可运行；不请求外部资源。
- 静态表/打印仍可读懂（动画只是增强）。
- 文件可被 `python -m http.server` 或直接双击打开。

## 验证方式

- `node --check docs/visualizer/app.js`、`node --check docs/visualizer/scenario.js`。
- 用脚本/浏览器验证 14 步、S7/S8/S9/S11 数值与帧列表；HTML 结构检查。
- 如需截图/自动化，环境无浏览器工具时至少保证 DOM/CSS 自洽；不要引入外部依赖。
