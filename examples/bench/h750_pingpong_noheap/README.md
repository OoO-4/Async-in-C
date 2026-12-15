# 纯栈（无堆）多任务：创建 / 交替执行 / 条件等待

`ASYNC_ENABLE_HEAP=0`；`Async_Start(entry)` 用内部静态 `entry_bootstrap`；`entry` 创建
Task A、A 创建 Task B（均 `Async_TaskCreateFastStatic`），A/B 通过条件等待 + `Async_Notify`
两轮 ping-pong 交替执行；所有任务帧 / wrapper TCB 都在共享栈上，heap 全程为 0。

## 运行

```powershell
.\examples\bench\h750_pingpong_noheap\run.ps1
```

期望：`local_ok=3`、`mismatch=0`、`CFSR=0`；`turn=0`、`b_done=1`、`a_done=1`、
`a_rounds=1`、`b_rounds=2`；heap=0。

## 交互式图解

纯栈版 HTML 可视化见 [docs/visualizer/index.html](../../../docs/visualizer/index.html)
（说明：[docs/visualizer/README.md](../../../docs/visualizer/README.md)）。
页面以本示例的 S0–S11 实测为数据源，动画展示多任务创建、A/B 交替、条件等待，以及
**S7 的 SP≠FP 分离**（A 在其外层帧运行、B 帧保留）和 S9 的帧/TCB 回收。

## 关键结果

| 点 | 运行 | SP | FP | stack_base | 当前 TCB |
| --- | --- | --- | --- | --- | --- |
| S1 system | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001440 |
| S2 entry | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 |
| S4 A 入口 | A | 0x2407FEB8 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 |
| S6 B 入口 | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 |
| **S7 A 恢复（B 挂起）** | A | **0x2407FE20** | **0x2407FEC0** | **0x2407FE20** | wrapper_A 0x2407FF28 |
| S8 B 恢复（A 挂起） | B | 0x2407FE20 | 0x2407FE28 | 0x2407FE20 | wrapper_B 0x2407FE90 |
| S9 A（B 退出） | A | 0x2407FE20 | 0x2407FEC0 | 0x2407FEB8 | wrapper_A 0x2407FF28 |
| S10 entry（A 退出） | entry | 0x2407FF50 | 0x2407FF58 | 0x2407FF50 | wrapper_entry 0x2407FFA0 |
| S11 退出后 | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | system 0x24001440 |

- **S7 关键**：A 在 B 挂起时运行，`SP=stack_base=B 边界 0x2407FE20`，`FP=A 帧 0x2407FEC0`；
  B 的 112 B 帧 + wrapper_B 保留在 SP 上方，A 的调用栈从 SP 向下增长；FP/SP 分离保护 B 帧。
- **caller**：entry→wrapper_entry、A→wrapper_A、B→wrapper_B；wrapper 是各自的新执行流根；
  entry 创建 A 但不是 A 的 caller；A 创建 B 但不是 B 的 caller。
- 静态 bootstrap：`entry_bootstrap` → `g_boot_a` → `g_boot_b`；调度后迁到 wrapper 栈 TCB；
  S9/S10/S11 逐层回收；heap=0，无临时 TCB/free。
- 完整 S0–S11、帧地址表与 GDB FP 链验证见 [RESULT.md](RESULT.md)。
