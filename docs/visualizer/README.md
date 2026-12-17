# 多任务运行时可视化（纯栈版 / 堆+栈版）

两个零依赖、可离线打开的 HTML 页面，**同一 14 步结构**、同一套布局/控制/时间轴/静态表：

| 模式 | 页面 | 分配 | 实测 |
| --- | --- | --- | --- |
| **纯栈版** | [index.html](index.html) | entry/A/B 全部 FastStatic；heap=0 | [h750_pingpong_noheap](../../examples/bench/h750_pingpong_noheap/RESULT.md) |
| **堆+栈版** | [heap-stack.html](heap-stack.html) | entry/A = Async（heap TCB+帧）；B = FastStatic（栈 TCB/帧） | [h750_pingpong_heap](../../examples/bench/h750_pingpong_heap/RESULT.md) |

两页顶部模式 tabs 可互相切换。下面先说明纯栈版（其余通用控制/时间轴/校验同样适用于堆+栈版），
再单列“堆+栈版”差异。堆+栈版规格见 [SPEC-HEAP.md](SPEC-HEAP.md)。

纯栈版用来解释 **纯栈方案（AsyncFast / `ASYNC_ENABLE_HEAP=0`）**下：

- **多任务创建**：`entry` 用静态 `entry_bootstrap` 启动；`entry` 通过 `Async_TaskCreateFastStatic`
  创建 A，A 再创建 B；静态 bootstrap → READY → 首次调度时迁到 wrapper 栈 TCB；
- **交替执行**：A/B 通过条件等待 + `Async_Notify` 做两轮 ping-pong；A 在 B 挂起时恢复运行；
- **同步调用与返回**：S7 后 A 在 B 挂起时同步调用普通 C 函数 `sync_helper`（helper 40 B 帧在 B 帧下方），
  S9 返回后 helper 帧释放、SP/FP 回 A；B 帧全程保留；
- **条件等待**：`g_a_done`、`g_b_done`、`g_turn` 条件、waitable 状态和 Notify 唤醒；
- **堆 / 栈分配与活跃情况**：heap 始终为 0；静态 `.bss` bootstrap/TCB；共享栈上同时保留多个
  活跃/挂起帧；SP / FP / stack_base 的真实地址与分离关系。

页面顶部的“堆+栈版”入口已启用，链接到同结构的 `heap-stack.html`。

## 打开方式

直接双击打开：

```
docs/visualizer/index.html        # 纯栈版
docs/visualizer/heap-stack.html   # 堆+栈版
```

或起本地静态服务器（任选其一）：

```powershell
python -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/docs/visualizer/
```

无需构建、无外部依赖、不加载 CDN/网络字体；纯栈页加载 `scenario.js`+`app.js`，堆+栈页加载 `scenario-heap.js`+`heap-stack-app.js`，共用 `styles.css`（堆+栈另加 `heap-stack.css`）。

## 页面内容

| 区域 | 内容 |
| --- | --- |
| 顶部 | 标题、模式标签（纯栈版 / 堆+栈版，可互跳）、播放控制、速度、步骤进度 |
| 任务与状态 | `main/system/entry/A/B` 状态（RUN/READY/WAIT/EXIT/…）、TCB 位置（静态/栈 wrapper）、caller、等待条件；就绪队列 |
| 共享栈 | 真实地址栈图：main/start、system、wrapper+TCB、entry/A/B 帧、**sync_helper 同步调用帧**；红框=活跃 FP 帧；SP/FP 指针；`stack_base`；同任务 caller 箭头（含 `A→sync_helper`） |
| 堆 / 静态区 | 纯栈：Heap 0 B + 静态 bootstrap/TCB；堆+栈：Heap 块图 + 账本（current/peak/alloc/free）+ 静态区 |
| 条件与等待 | `wait_entry` / `wait_a` / `wait_b` 条件与状态；`g_turn`、`g_b_done`、`g_a_done`；Notify 高亮 |
| 时间轴 | S0–S13 十四步；点击跳转 |
| 事件与关键点 | 当前 event/detail；S7/S8/S9/S11 关键提示 |
| 全流程表 | 由数据自动生成的静态表，供静态阅读/打印 |

## 控制

两种模式通用：

- `重置 / 上一步 / 播放或暂停 / 下一步`；速度 `0.5× / 1× / 2×`；
- 时间轴节点点击跳转；`←/→` 步进；`Space` 播放/暂停；`R` 重置；
- 自动播放到 S13 停止；手动操作会暂停自动播放；`prefers-reduced-motion` 下关闭动画。

## 纯栈版：为什么重点看 S7、S8、S9、S11

场景是 **A/B 两个 FastStatic 任务在共享栈上嵌套交替**（LIFO），并在 S7 后插入一次普通 C 同步调用：

- **S7**：B 第 1 轮结束并 `Async_Wait` 挂起；A 恢复运行。
  - `stack_base = B 帧底 = 0x2407FE20`；A 以 `SP=0x2407FE20` 运行；
  - `FP=0x2407FEC0`（A 帧）；B 帧 `0x2407FE20..0x2407FE90` + wrapper_B 保留在 SP 上方；
  - A 的局部变量经 FP 访问，A 的调用栈从 SP 向下增长，不覆盖 B 帧 → **SP 与 FP 分离**。
- **S8（同步调用）**：A 在 B 挂起时调用普通 C 函数 `sync_helper`。
  - helper 帧 `0x2407FDF8..0x2407FE20`（40 B）位于 B 帧**下方**；
  - `SP=FP=0x2407FDF8`；`stack_base` 仍为 B 边界 `0x2407FE20`；
  - B 帧、wrapper_B 及上方所有帧保留；caller=A；无 TCB/迁移/堆；
  - GDB 验证 helper saved r7=`0x2407FEC0`（A FP）、saved lr=`0x24000509`（返回 `task_a`）。
- **S9（同步返回）**：helper 返回，helper 帧释放；`SP=0x2407FE20`、`FP=0x2407FEC0`；
  B 帧仍保留；A 继续第 1 轮（随后置 turn=1 → S10 B 恢复）。
- **S11**：B 完成并退出，A 恢复。
  - B 的帧 / wrapper_B / 栈 TCB 回收；`stack_base` 回到 A 的 `0x2407FEB8`；
  - `SP` 仍是挂起时的 `0x2407FE20`（低于 sb 152 B，下方为空闲栈），`FP=0x2407FEC0`。
- **S13**：entry 退出；只剩 `main/start 56 B + system 24 B`，system 继续用静态 TCB。

其他要点：

- **caller 不跨任务**：`entry→wrapper_entry`、`A→wrapper_A`、`B→wrapper_B`；
  普通 C 调用 `A→sync_helper` 是唯一一条从任务帧出发的 caller 箭头；wrapper 仍是各自新执行流根。
  entry 创建 A，但 entry 不是 A 的 caller；A 创建 B，但 A 不是 B 的 caller。
- **FP**：entry/A/B 的 `FP=SP+8`；helper 的 `FP=SP`（帧底）；wrapper 的 FP 是 TCB 底；system/main 的 `FP=SP`。
- **heap 全程 0**：没有堆 TCB、堆帧、临时 TCB 或 `free`；任务 TCB 最终在各自 wrapper 栈帧；
  同步 helper 只占共享栈帧，`g_sink` 为静态变量。
- **waits 语义**：`waits` 是步骤级状态：`ARMED`=已安装未阻塞，`WAIT`=挂起，`PASS/GO`=本步内
  初始条件通过/被唤醒；S4 的 `wait_a` 在 SNAP(4) 之后才安装，所以 S4 标 `—`；B 的 `PASS`
  在 SNAP(6) 之后发生；S8/S9 的 A 为 `GO`（已唤醒、运行中）（`meta.waitNote`）。
- 静态 bootstrap 只在任务首次调度前使用：`entry_bootstrap → g_boot_a → g_boot_b`，
  调度时迁到 wrapper 栈 TCB，旧 bootstrap 不再引用；静态地址因新增 helper/g_sink 重新测量。

## 堆+栈版（heap-stack.html）

同一 14 步结构，但分配改为混合：

- **entry、A = Async**：heap TCB+帧（entry TCB 0x240017C8 / 帧 0x240017F0..0x24001840，FP=0x240017F8；
  A TCB 0x24001850 / 帧 0x24001878..0x240018E8，FP=0x24001880；帧块高地址端各含 8 B `AsyncTaskStartup` caller 帧）；
- **B = AsyncFast + FastStatic**：静态 `g_boot_b` 0x240015F8 → `wrapper_B` 栈 TCB 0x2407FFA0 +
  栈帧 0x2407FF30..0x2407FFA0（FP=0x2407FF38，SP=0x2407FF30）；
- **helper**：普通 C，共享栈帧（S8：0x2407FF08..0x2407FF30）；
- **heap**：峰值 304 B（entry/A TCB+帧块），最终 0 B；8 次 alloc/free。

关键步：

- **S7**：B 挂起、A 恢复；`SP=stack_base=B 栈帧底 0x2407FF30`（stack），`FP=A heap 帧 0x24001880`（heap）；
  B/wrapper_B 栈帧保留在 stack；A/entry heap 帧与 TCB 保留在 heap——**SP/FP 跨区分离**。
- **S8**：helper 帧 0x2407FF08..0x2407FF30 位于 B 栈帧下方；`SP=FP=0x2407FF08`；`sb=0x2407FF30`；
  B 栈帧保留；A FP 仍为 heap 0x24001880；caller=A（跨区普通 C 调用）；GDB saved r7=0x24001880、
  saved lr=0x2400067D（→返回 task_a 0x2400067C）。
- **S9**：返回后 SP=0x2407FF30、FP=A heap 0x24001880；B 栈帧保留。
- **S11**：B 栈帧/wrapper 回收；**A 的 SP=stack_base=0x2407FFC8**（纯栈版是旧 B 边界 0x2407FE20），
  FP=A heap；heap 仍 304 B。
- **S12**：A 的 heap 帧块 128 B+TCB 40 B 释放，heap 304→136 B；entry 恢复，SP=0x2407FFC8、FP=entry heap 0x240017F8。
- **S13**：entry 的 heap 帧块 96 B+TCB 40 B 释放，heap 136→0 B；system 静态 TCB 0x24011810；stack 仅 mainbase+system。

页面额外内容：

- **Heap 块图**：按 0x240017C0..0x240018F0（304 B）定标，显示 TCB/帧块（8 头 + 帧 + 高地址端 8 B caller 段）、FP、活跃/挂起/已回收；
- **双区指针**：SP 始终在 stack；FP 在 heap 或 stack（按步骤）；跨区告警；不把 FP 画到错误区域；
- **caller**：`AsyncTaskStartup→entry/A`（heap 8 B caller root）、`wrapper_B→B`（栈根）、
  `A(heap)→sync_helper(stack)`（S8 跨区普通 C 调用）；不画创建关系为 caller；
- **Heap 账本**：arena 0x240017C0..0x240117C0（64 KiB）、current/peak 曲线、8 条 alloc/free 事件、live/freed；
- **静态区**：system TCB 0x24011810、g_boot_b 0x240015F8（S5→S6 迁移）、g_sink 0x24001628、g_heap 0x240017C0。

## 数据来源与口径

- 纯栈版：S0–S13 SP/FP/stack_base、帧地址、TCB/静态地址来自 H750 实测：
  [h750_pingpong_noheap/RESULT.md](../../examples/bench/h750_pingpong_noheap/RESULT.md)；数据 [scenario.js](scenario.js)，规格 [SPEC.md](SPEC.md)；
- 堆+栈版：S0–S13、heap 块/地址、alloc/free 事件、helper saved r7/lr 来自 H750 实测：
  [h750_pingpong_heap/RESULT.md](../../examples/bench/h750_pingpong_heap/RESULT.md)；数据 [scenario-heap.js](scenario-heap.js)，规格 [SPEC-HEAP.md](SPEC-HEAP.md)；
- 动效只用于帮助理解顺序与 SP/FP 关系，数值与状态分别以 `scenario.js` / `scenario-heap.js` 为准。

## 校验

```powershell
node tools\validate-pure-stack-scenario.mjs    # 纯栈 14 步数据 + S7/S8/S9/S11 断言
node tools\validate-pure-stack-visualizer.mjs  # 纯栈视图/alert/caller/TCB/table/pointer 几何
node tools\validate-heap-stack-scenario.mjs    # 堆+栈 14 步与纯栈同结构 + heap 重放/S7–S13
node tools\validate-heap-stack-visualizer.mjs  # 堆+栈视图/alert/跨区 caller/heap/S7–S13
node --check docs\visualizer\scenario.js
node --check docs\visualizer\app.js
node --check docs\visualizer\scenario-heap.js
node --check docs\visualizer\heap-stack-app.js
```

数据校验覆盖：帧存在/不重叠、activeFrame 与 FP 一致、任务状态与帧存在、就绪队列、等待状态、
bootstrap 迁移、caller 不跨任务（含 A→sync_helper 普通 C 调用）、flags 单调、
S7/S8/S9/S11 的 SP/FP/sb/帧集合与 helper 调用/返回、S13 回收、pointer 标签几何。

## 独立审查

场景语义/数据经独立子代理审查，结果见 [SCENARIO_REVIEW.md](SCENARIO_REVIEW.md)：
实测值、帧几何、LIFO 退出、Notify/等待、caller/FP 链均 PASS；审查提出的 5 个文字/状态标签问题
已全部处理（见文末 Lead response）。页面 UI/交互/可访问性/打印另经独立审查，见
[UI_REVIEW.md](UI_REVIEW.md)；其中 F1（S6/S8 SP 标签底部裁切）与 F2（打印字号/分页）及若干低优先级项
已修复，重新校验记录见该文末 Lead response。

> **同步调用扩展后**（14 步 S0–S13）：新增 S8/S9 与 `sync_helper`，原 S8–S11 顺延为 S10–S13；
> 旧审查中的步骤编号对应旧 12 步版本，最新校准见两份审查文末的“Sync-call extension”附注与
> `examples/bench/h750_pingpong_noheap/RESULT.md`。
> 同步扩展复核：场景 PASS（G1–G3 已修）；UI PASS（N1–N4 已修，N5 紧凑空闲区与 caller viewBox 已修）；
> 最终 `app.js`/`styles.css`/`index.html`/`scenario.js` 校验与 linkedom 冒烟通过。
>
> **堆+栈版审查**：[HEAP_SCENARIO_REVIEW.md](HEAP_SCENARIO_REVIEW.md)（先发现 H1 frame/caller 顺序反了，修正后复核 PASS）、
> [HEAP_UI_REVIEW.md](HEAP_UI_REVIEW.md)（H1 修复后检查，S1 escaping/C1 对比度/P1 打印/W1 文案已处理，见文末 re-check）。
> 堆+栈页最终校验：`validate-heap-stack-scenario.mjs`、`validate-heap-stack-visualizer.mjs`、linkedom 冒烟、XSS 测试通过。

## 已知限制

- 无浏览器环境时只能做数据/语法/静态 DOM 检查；视觉细节以实际打开为准。
- 两种模式都只覆盖该 ping-pong + 同步调用/返回场景；更多等待类型/任务图可在同一数据接口扩展。
- 动画是解释性呈现，不是指令周期级模拟；地址/帧大小/状态来自各自 `RESULT.md` 的实测快照。
