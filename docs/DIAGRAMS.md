# 图解（HTML 交互版）：纯栈版 / 堆+栈版

仓库只保留 HTML 交互式图解。两种模式**同一结构**（14 步 S0–S13、entry→A→B、A/B 两轮 ping-pong、
条件等待/Notify、S7 后 `sync_helper` 同步调用/返回、S11 B 退出、S12 A 退出、S13 system），
区别是分配方式：

| 模式 | 任务分配 | 页面 | 实测 |
| --- | --- | --- | --- |
| **纯栈版** | entry/A/B 全部 FastStatic（栈 TCB/帧）；heap=0 | [index.html](visualizer/index.html) | [h750_pingpong_noheap](../examples/bench/h750_pingpong_noheap/RESULT.md) |
| **堆+栈版** | entry/A = Async（heap TCB+帧）；B = FastStatic（栈 TCB/帧）；heap 峰值 304 B | [heap-stack.html](visualizer/heap-stack.html) | [h750_pingpong_heap](../examples/bench/h750_pingpong_heap/RESULT.md) |

说明文档：[docs/visualizer/README.md](visualizer/README.md)；实现规格：
[SPEC.md](visualizer/SPEC.md)（纯栈）、[SPEC-HEAP.md](visualizer/SPEC-HEAP.md)（堆+栈）。
原有静态 SVG（`docs/images/*.svg`）、`tools/gen_diagrams.py` 与 drawio 参考已移除；
本文件是两种 HTML 图解的 Markdown 入口和嵌入预览。

## ▶ 打开交互式图解

- **纯栈版**：[点击打开纯栈多任务 HTML 图解](visualizer/index.html)
- **堆+栈版**：[点击打开堆+栈多任务 HTML 图解](visualizer/heap-stack.html)

两页顶部都有模式 tabs，可直接互相切换。支持步进、自动播放、速度、循环、键盘 `←/→/Space/R`；
页面零外部依赖，可直接双击或用 `python -m http.server` 打开（先打开 `docs/visualizer/` 下的页面）。

## 内嵌预览（本地 Markdown 查看器）

下面的 iframe 在本地 Markdown 预览器中可直接显示；GitHub 出于安全策略会过滤 `iframe`，
在 GitHub 上请使用上面的链接打开 HTML 页面。

### 纯栈版

<iframe src="visualizer/index.html" title="纯栈多任务运行时 · HTML 交互式图解" style="width:100%;height:900px;border:1px solid #cbd5e1;border-radius:12px;background:#fff"></iframe>

### 堆+栈版

<iframe src="visualizer/heap-stack.html" title="堆+栈多任务运行时 · HTML 交互式图解" style="width:100%;height:900px;border:1px solid #cbd5e1;border-radius:12px;background:#fff"></iframe>

## 同一 14 步结构

| 步骤 | 内容 | 纯栈版 | 堆+栈版 |
| --- | --- | --- | --- |
| S0–S3 | main → system → entry；entry 创建 A | 全栈；heap=0 | entry/A 为 Async：heap TCB+帧；B 尚未创建 |
| S4–S6 | A 运行并创建 B；B 进入共享栈 | A/B wrapper 栈 TCB；S6 B 栈帧 | A heap 帧；S5 B 静态 bootstrap READY；S6 wrapper_B 迁栈 TCB + B 栈帧 |
| S7 | B 挂起，A 恢复 | SP=0x2407FE20（stack=B 边界）、FP=0x2407FEC0（stack=A 帧）；B 帧保留 | **SP=0x2407FF30（stack=B 边界）、FP=0x24001880（heap=A 帧）**；B 栈帧保留；跨区 SP/FP |
| **S8** | **A 同步调用 `sync_helper`** | helper 0x2407FDF8..0x2407FE20；SB=0x2407FE20；A FP=stack | helper 0x2407FF08..0x2407FF30；SB=0x2407FF30；A FP=heap 0x24001880；B 栈帧保留 |
| **S9** | **`sync_helper` 返回** | SP=0x2407FE20；FP=0x2407FEC0；B 帧保留 | SP=0x2407FF30；FP=A heap 0x24001880；B 栈帧保留 |
| S10 | B 恢复（第 2 轮） | B 栈帧 | B 栈帧；A/entry heap |
| S11 | B 退出，A 恢复 | B 帧/TCB 回收；SP=0x2407FE20（旧 B 边界）、sb=0x2407FEB8 | B 栈帧/TCB 回收；**SP=stack_base=0x2407FFC8**；FP=A heap；heap 仍 304 B |
| S12 | A 退出，entry 恢复 | A 帧/TCB 回收 | A heap 帧块 128 B+TCB 40 B 释放；heap 304→136 B；entry heap 帧保留 |
| S13 | entry 退出，system | 仅 mainbase+system；静态 TCB | entry heap 帧块 96 B+TCB 40 B 释放；heap 136→0 B；仅 mainbase+system；system 静态 TCB |

## 页面内容

两种模式都包含：

- **共享栈**：真实地址帧布局、活跃帧红框、SP/FP/stack_base 指针、caller、空闲/已回收区；
- **任务与状态**：`main/system/entry/A/B` 状态、TCB 位置、caller、等待条件、就绪队列；
- **条件等待**：`g_a_done`、`g_b_done`、`g_turn`、Notify 唤醒、`waitNote`；
- **静态表**：14 步全流程表，可静态阅读/打印；**图例**：口径说明。

堆+栈版额外包含：

- **Heap 块图**：entry TCB 40 B、entry 帧块 96 B（8 头 + 80 帧 0x240017F0..0x24001840 + 8 caller 0x24001840..0x24001848）、
  A TCB 40 B、A 帧块 128 B（8 头 + 112 帧 0x24001878..0x240018E8 + 8 caller 0x240018E8..0x240018F0）；
  caller 在帧块高地址端、FP=frameLow+8；活动 heap 帧红框；挂起 heap 帧保留；S12 A 块回收、S13 全部回收；
- **双区指针**：SP 始终在 stack；FP 在 heap（entry/A 运行或被挂起）或 stack（B/helper/system/main）；
  跨区时告警说明“SP 在 stack、FP 在 heap”；不把 FP 画到错误区域；
- **caller**：`AsyncTaskStartup → entry/A`（heap 8 B caller root）、`wrapper_B → B`（栈根）、
  `A(heap) → sync_helper(stack)`（S8 普通 C 跨区调用）；
- **Heap 账本**：arena 0x240017C0..0x240117C0（64 KiB）、current/peak 曲线（0→40→136→176→304→…→136→0）、
  8 条 alloc/free 事件、live/freed 块；
- **静态区**：system TCB 0x24011810、g_boot_b 0x240015F8（S5→S6 迁移）、g_sink 0x24001628、
  g_heap 0x240017C0。

## 数据与校验

```powershell
# 纯栈版
node tools\validate-pure-stack-scenario.mjs
node tools\validate-pure-stack-visualizer.mjs
# 堆+栈版
node tools\validate-heap-stack-scenario.mjs
node tools\validate-heap-stack-visualizer.mjs
# 语法
node --check docs\visualizer\scenario.js
node --check docs\visualizer\app.js
node --check docs\visualizer\scenario-heap.js
node --check docs\visualizer\heap-stack-app.js
```

堆+栈页独立审查见 [HEAP_SCENARIO_REVIEW.md](visualizer/HEAP_SCENARIO_REVIEW.md) / [HEAP_UI_REVIEW.md](visualizer/HEAP_UI_REVIEW.md)。

数据均来自 H750 实测：

- 纯栈：`examples/bench/h750_pingpong_noheap`（S0–S13，heap=0）；
- 堆+栈：`examples/bench/h750_pingpong_heap`（S0–S13，heap 峰值 304 B/最终 0 B，
  S8 helper saved r7=0x24001880、saved lr=0x2400067D）。

独立审查记录：纯栈版 [SCENARIO_REVIEW.md](visualizer/SCENARIO_REVIEW.md)、[UI_REVIEW.md](visualizer/UI_REVIEW.md)；
堆+栈版 [HEAP_SCENARIO_REVIEW.md](visualizer/HEAP_SCENARIO_REVIEW.md)、[HEAP_UI_REVIEW.md](visualizer/HEAP_UI_REVIEW.md)。

## 已知限制

- 这是解释性交互呈现，不是指令周期级模拟；数值/状态以 `scenario.js` / `scenario-heap.js` 为准。
- 目前两种模式都只覆盖该 ping-pong + 同步调用/返回场景；更多等待类型/任务图可在同一数据接口扩展。
- 本环境未进行真实浏览器/打印预览；页面已通过数据校验、linkedom DOM 冒烟与独立审查（纯栈版）。
