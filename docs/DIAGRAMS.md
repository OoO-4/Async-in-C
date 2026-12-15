# 图解（仅 HTML 交互版）

仓库现在**只保留 HTML 交互式图解**这一种图解格式：

- 交互页面：[docs/visualizer/index.html](visualizer/index.html)
- 说明文档：[docs/visualizer/README.md](visualizer/README.md)
- 实测数据：[examples/bench/h750_pingpong_noheap/RESULT.md](../examples/bench/h750_pingpong_noheap/RESULT.md)

原有的静态 SVG 图解（`docs/images/*.svg`）、`tools/gen_diagrams.py` 生成器与 drawio 参考文件已移除；
本 Markdown 文件是 HTML 图解的入口和嵌入预览页（“加入 md”）。

## ▶ 打开交互式图解

**[点击打开纯栈多任务运行时 · HTML 交互式图解](visualizer/index.html)**

支持步进、自动播放、速度、循环、键盘 `←/→/Space/R`；显示真实地址栈帧、SP/FP/stack_base、
任务状态、TCB 迁移、条件等待/Notify、S8 同步调用/返回以及全流程静态表。
页面零外部依赖，可直接双击或用 `python -m http.server` 打开。

## 内嵌预览（本地 Markdown 查看器）

下面的 iframe 在本地 Markdown 预览器中可直接显示；GitHub 出于安全策略会过滤 `iframe`，
在 GitHub 上请使用上面的链接打开 HTML 页面。

<iframe src="visualizer/index.html" title="纯栈多任务运行时 · HTML 交互式图解" style="width:100%;height:900px;border:1px solid #cbd5e1;border-radius:12px;background:#fff"></iframe>

## 页面内容（14 步 S0–S13）

| 步骤 | 内容 | 关键点 |
| --- | --- | --- |
| S0–S3 | main → system → entry；entry 创建 A | 静态 bootstrap → READY；heap=0 |
| S4–S6 | A 运行并创建 B；A/B 进入共享栈 | wrapper 迁 TCB 到栈；B 初始等待通过 |
| S7 | B 挂起，A 恢复 | `SP=stack_base=0x2407FE20`，`FP=0x2407FEC0`；SP≠FP |
| **S8** | **A 同步调用普通 C 函数 `sync_helper`** | helper 帧 `0x2407FDF8..0x2407FE20` 在 B 帧下方；`SP=FP=0x2407FDF8`；B 帧保留；`A→sync_helper` |
| **S9** | **`sync_helper` 返回** | helper 帧释放；`SP=0x2407FE20`、`FP=0x2407FEC0`；B 帧仍保留 |
| S10 | B 恢复（第 2 轮） | `SP=0x2407FE20`、`FP=0x2407FE28` |
| S11 | B 退出，A 恢复 | B 帧/wrapper/栈 TCB 回收；`sb=0x2407FEB8`；`SP` 低于 sb 152 B |
| S12–S13 | A 退出 → entry → system | entry/A/B 回收；仅剩 `main/start` + `system`；system 用静态 TCB |

交互页面还包含：

- **共享栈**：真实地址帧布局、活跃帧红框、SP/FP/stack_base 指针、caller 箭头、空闲/已回收区；
- **任务与状态**：`main/system/entry/A/B` 状态、TCB 位置、caller、等待条件、就绪队列；
- **堆与静态区**：heap=0；`entry_bootstrap`/`g_boot_a`/`g_boot_b`/system TCB 静态区与迁移；
- **条件等待**：`g_a_done`、`g_b_done`、`g_turn`、Notify 唤醒、`waitNote`；
- **静态表**：14 步全流程表（SP/FP/sb、任务状态、flags、帧列表、事件、Notify/detail），可打印；
- **图例**：FP/SP、stack_base、caller/wrapper 根、同步调用例外、纯栈/无堆口径。

## 数据与校验

场景数据来自 H750 实测（`examples/bench/h750_pingpong_noheap`，S0–S13，heap=0）：
`S7` 分离、`S8` 同步调用、`S9` 返回、`S11` B 退出、`S13` system。
[RESULT.md](../examples/bench/h750_pingpong_noheap/RESULT.md) 记录 SP/FP、helper 帧、
GDB saved r7/lr 与静态地址重测。

```powershell
node tools\validate-pure-stack-scenario.mjs    # 14 步数据/帧/SP/FP/helper 断言
node tools\validate-pure-stack-visualizer.mjs  # 视图/alert/caller/table/pointer 几何
node --check docs\visualizer\scenario.js
node --check docs\visualizer\app.js
```

独立审查记录：[SCENARIO_REVIEW.md](visualizer/SCENARIO_REVIEW.md)、[UI_REVIEW.md](visualizer/UI_REVIEW.md)。

## 已知限制

- 这是解释性交互呈现，不是指令周期级模拟；数值/状态以 `scenario.js` 为准。
- 目前只包含纯栈多任务场景（含 S8/S9 同步调用/返回）；“堆+栈版”入口在页面中保留但禁用。
- 本环境未进行真实浏览器/打印预览；页面已通过数据校验、linkedom DOM 冒烟与独立 UI 审查。
