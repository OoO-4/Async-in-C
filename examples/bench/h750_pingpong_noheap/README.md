# 纯栈（无堆）多任务：创建 / 交替执行 / 条件等待 / 同步调用与返回

`ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 用内部静态 `entry_bootstrap`；`entry` 创建
Task A、A 创建 Task B（均 `Async_TaskCreateFastStatic`），A/B 通过条件等待 + `Async_Notify`
两轮 ping-pong 交替执行；**S7 后 A 在 B 挂起时同步调用普通 C 函数 `sync_helper` 并返回**；
所有任务帧 / 普通 C 调用帧 / wrapper TCB 都在共享栈上，heap 全程为 0。

## 运行

```powershell
.\examples\bench\h750_pingpong_noheap\run.ps1
```

期望：`local_ok=3`、`mismatch=0`、`CFSR=0`；`turn=0`、`b_done=1`、`a_done=1`、
`a_rounds=1`、`b_rounds=2`；heap=0；14 个快照 S0–S13。

## 交互式图解

纯栈版 HTML 可视化见 [docs/visualizer/index.html](../../../docs/visualizer/index.html)
（说明：[docs/visualizer/README.md](../../../docs/visualizer/README.md)）。
页面以本示例的 S0–S13 实测为数据源，动画展示多任务创建、A/B 交替、条件等待，以及：

- **S7**：SP≠FP（A 在 B 挂起时以 `SP=stack_base=B 边界` 运行、FP 仍为 A 帧）；
- **S8**：A 同步调用 `sync_helper`，helper 40 B 帧在 B 帧下方（`SP=FP=0x2407FDF8`），
  `stack_base` 仍为 B 边界 `0x2407FE20`，B 帧保留；caller=A；
- **S9**：helper 返回，helper 帧释放，`SP/FP` 回 A；B 帧仍保留；
- **S11**：B 退出，帧/TCB 回收；**S13**：entry 退出，仅剩 main/start + system。

## 关键结果

| 点 | 运行 | SP | FP | stack_base | 当前 TCB |
| --- | --- | --- | --- | --- | --- |
| S1 system | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001490 |
| S2 entry | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 |
| S4 A 入口 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 |
| S6 B 入口 | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 |
| **S7 A 恢复（B 挂起）** | A | **0x2407FE20** | **0x2407FEC0** | **0x2407FE20** | wrapper_A 0x2407FF28 |
| **S8 同步调用 helper** | A | **0x2407FDF8** | **0x2407FDF8** | **0x2407FE20** | wrapper_A 0x2407FF28 |
| **S9 helper 返回** | A | **0x2407FE20** | **0x2407FEC0** | **0x2407FE20** | wrapper_A 0x2407FF28 |
| S10 B 恢复 | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 |
| S11 A（B 退出） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 |
| S12 entry（A 退出） | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 |
| S13 退出后 | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001490 |

- **S7 关键**：A 在 B 挂起时运行，`SP=stack_base=B 边界 0x2407FE20`，`FP=A 帧 0x2407FEC0`；
  B 的 112 B 帧 + wrapper_B 保留在 SP 上方，A 的调用栈从 SP 向下增长；FP/SP 分离保护 B 帧。
- **S8 同步调用**：A 从 `SP=0x2407FE20` 调用普通 C 函数 `sync_helper`；helper 帧
  `0x2407FDF8..0x2407FE20`（40 B）位于 B 帧下方；`SP=FP=0x2407FDF8`；`stack_base` 仍为
  `0x2407FE20`；B 帧保留；helper caller=A；无 TCB/迁移/堆。GDB 验证 helper saved r7=`0x2407FEC0`
  （A FP）、saved lr=`0x24000509`（返回 task_a）。
- **S9 同步返回**：helper 帧释放；`SP=0x2407FE20`、`FP=0x2407FEC0`；B 帧仍保留。
- **caller**：entry→wrapper_entry、A→wrapper_A、B→wrapper_B、A→sync_helper（普通 C 调用）；
  wrapper 是各自新执行流根；entry 创建 A 但不是 A 的 caller；A 创建 B 但不是 B 的 caller。
- 静态 bootstrap：`entry_bootstrap` → `g_boot_a` → `g_boot_b`；调度后迁到 wrapper 栈 TCB；
  S11/S12/S13 逐层回收；heap=0，无临时 TCB/free；静态地址因新增 helper/g_sink 重新测量
  （system `0x24001490`、entry_bootstrap `0x24001410`、g_boot_a `0x24001258`、g_boot_b `0x24001228`）。
- 完整 S0–S13、帧地址表、同步调用/返回 GDB 验证见 [RESULT.md](RESULT.md)。
