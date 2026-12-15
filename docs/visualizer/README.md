# 纯栈版多任务运行时可视化

一个零依赖、可离线打开的单页 HTML 动画，用来解释 **纯栈方案（AsyncFast / `ASYNC_ENABLE_HEAP=0`）**下：

- **多任务创建**：`entry` 用静态 `entry_bootstrap` 启动；`entry` 通过 `Async_TaskCreateFastStatic`
  创建 A，A 再创建 B；静态 bootstrap → READY → 首次调度时迁到 wrapper 栈 TCB；
- **交替执行**：A/B 通过条件等待 + `Async_Notify` 做两轮 ping-pong；A 在 B 挂起时恢复运行；
- **同步调用与返回**：S7 后 A 在 B 挂起时同步调用普通 C 函数 `sync_helper`（helper 40 B 帧在 B 帧下方），
  S9 返回后 helper 帧释放、SP/FP 回 A；B 帧全程保留；
- **条件等待**：`g_a_done`、`g_b_done`、`g_turn` 条件、waitable 状态和 Notify 唤醒；
- **堆 / 栈分配与活跃情况**：heap 始终为 0；静态 `.bss` bootstrap/TCB；共享栈上同时保留多个
  活跃/挂起帧；SP / FP / stack_base 的真实地址与分离关系。

页面顶部保留“堆+栈版（下一版）”禁用入口，当前只实现**纯栈版**接口。

## 打开方式

直接双击打开：

```
docs/visualizer/index.html
```

或起本地静态服务器（任选其一）：

```powershell
python -m http.server 8000
# 浏览器打开 http://127.0.0.1:8000/docs/visualizer/
```

无需构建、无外部依赖、不加载 CDN/网络字体；`index.html` 顺序加载 `scenario.js`、`app.js` 和 `styles.css`。

## 页面内容

| 区域 | 内容 |
| --- | --- |
| 顶部 | 标题、模式标签（纯栈版当前 / 堆+栈版下一版）、播放控制、速度、步骤进度 |
| 任务与状态 | `main/system/entry/A/B` 状态（RUN/READY/WAIT/EXIT/…）、TCB 位置（静态/栈 wrapper）、caller、等待条件；就绪队列 |
| 共享栈 | 真实地址栈图：main/start、system、wrapper+TCB、entry/A/B 帧、**sync_helper 同步调用帧**；红框=活跃 FP 帧；SP/FP 指针；`stack_base`；同任务 caller 箭头（含 `A→sync_helper`） |
| 堆 / 静态区 | Heap 0 B；`entry_bootstrap`、`g_boot_a`、`g_boot_b`、system TCB 静态区及其迁移/失效状态 |
| 条件与等待 | `wait_entry` / `wait_a` / `wait_b` 条件与状态；`g_turn`、`g_b_done`、`g_a_done`；Notify 高亮 |
| 时间轴 | S0–S13 十四步；点击跳转 |
| 事件与关键点 | 当前 event/detail；S7/S8/S9/S11 关键提示 |
| 全流程表 | 由数据自动生成的静态表，供静态阅读/打印 |

## 控制

- `重置 / 上一步 / 播放或暂停 / 下一步`；速度 `0.5× / 1× / 2×`；
- 时间轴节点点击跳转；`←/→` 步进；`Space` 播放/暂停；`R` 重置；
- 自动播放到 S13 停止；手动操作会暂停自动播放；`prefers-reduced-motion` 下关闭动画。

## 为什么重点看 S7、S8、S9、S11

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

## 数据来源与口径

- S0–S13 的 SP/FP/stack_base、帧地址、TCB/静态地址均来自 H750 实测（新增 helper 后重新测量）：
  [examples/bench/h750_pingpong_noheap](../../examples/bench/h750_pingpong_noheap/README.md) /
  [RESULT.md](../../examples/bench/h750_pingpong_noheap/RESULT.md)；
- 场景数据：[scenario.js](scenario.js)；实现规格：[SPEC.md](SPEC.md)；
- 本版为 **纯栈版**；`scenario.js` 的结构（task/frames/steps/flags/waitables/staticState）
  为后续“堆+栈版”扩展预留；
- 动效只用于帮助理解顺序和 FP/SP 关系，数值与状态以 `scenario.js` 为准。

## 校验

```powershell
node tools\validate-pure-stack-scenario.mjs    # 14 步数据自洽 + S7/S8/S9/S11 断言
node tools\validate-pure-stack-visualizer.mjs  # 视图/alert/caller/TCB/table/pointer 几何
node --check docs\visualizer\scenario.js
node --check docs\visualizer\app.js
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

## 已知限制

- 无浏览器环境时只能做数据/语法/静态 DOM 检查；视觉细节以实际打开为准。
- 本版只做单场景（两轮 ping-pong + 一次同步调用/返回的纯栈多任务）；堆+栈混合场景与更多等待类型在下一版接口中扩展。
- 动画是解释性呈现，不是指令周期级模拟；地址/帧大小/状态来自 `RESULT.md` 的实测快照。
