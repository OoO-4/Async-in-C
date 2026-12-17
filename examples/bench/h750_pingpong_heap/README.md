# 堆+栈版：Async entry/A + FastStatic B，同结构 14 步 ping-pong

`ASYNC_ENABLE_HEAP=1`。与纯栈版同一结构（entry→A→B、A/B 两轮交替、条件等待/Notify、
S7 后 `sync_helper` 同步调用/返回），分配方式改为混合：

- **entry、A = Async**：heap TCB + heap 帧（帧块 = 8 B 头 + 任务帧 + 高地址端 8 B `AsyncTaskStartup` caller）；
- **B = AsyncFast + FastStatic**：`g_boot_b` 静态 bootstrap → `wrapper_B` 栈 TCB + 共享栈帧；
- **helper**：普通 C，共享栈帧；
- heap 峰值 **304 B**、最终 **0 B**；共享栈最大 248 B。

## 运行

```powershell
.\examples\bench\h750_pingpong_heap\run.ps1
```

期望：`local_ok=3`、`mismatch=0`、`CFSR=0`；`turn=0`、`b_done=1`、`a_done=1`、
`a_rounds=1`、`b_rounds=2`；heap peak/final `304 / 0 B`；14 个快照 S0–S13；
GDB 输出 `HELPER fp=2407ff08 saved_r7=24001880 saved_lr=2400067d`。

## 交互式图解

堆+栈版 HTML 页面：[docs/visualizer/heap-stack.html](../../../docs/visualizer/heap-stack.html)
（说明：[docs/visualizer/README.md](../../../docs/visualizer/README.md)）。

HTML 使用本示例 S0–S13 实测（`docs/visualizer/scenario-heap.js`），展示：

- **S7**：B 栈帧/wrapper_B 保留在共享栈，A 恢复时 **SP 在 stack**（=stack_base=B 边界 0x2407FF30）、
  **FP 在 heap**（A 帧 0x24001880）——跨区 SP/FP 分离；
- **S8**：A 在 B 挂起时调用 `sync_helper`；A heap 帧 `0x24001878..0x240018E8`（FP=0x24001880）；helper 40 B 帧 `0x2407FF08..0x2407FF30` 在 B 栈帧下方；
  SP=FP=0x2407FF08；stack_base 仍为 0x2407FF30；B 栈帧保留；caller=A（heap）；
- **S9**：返回后 SP 回 stack_base 0x2407FF30，FP 仍为 A heap 帧；
- **S11**：B 栈帧/TCB 回收，A 的 SP 回到 stack_base 0x2407FFC8（不同于纯栈版停在旧 B 边界），
  A/entry heap 帧保留（heap 304 B）；
- **S12**：A 的 heap 帧块 128 B + TCB 40 B 释放，heap 304→136 B；entry 恢复；
- **S13**：entry heap 帧块 96 B + TCB 40 B 释放，heap 136→0 B；system 回静态 TCB。

## 关键结果

| 点 | 运行 | SP | FP | stack_base | heap cur/peak | 当前 TCB |
| --- | --- | --- | --- | --- | --- | --- |
| S1 system | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | 40/40 | system 0x24011810 |
| S2 entry | entry | 0x2407FFC8 | 0x240017F8 | 0x2407FFC8 | 136/136 | entry 0x240017C8 |
| S4 A 入口 | A | 0x2407FFC8 | 0x24001880 | 0x2407FFC8 | 304/304 | A 0x24001850 |
| S6 B 入口 | B | 0x2407FF30 | 0x2407FF38 | 0x2407FF30 | 304/304 | wrapper_B 0x2407FFA0 |
| **S7 A 恢复（B 挂起）** | A | **0x2407FF30** | **0x24001880** | **0x2407FF30** | 304/304 | A 0x24001850 |
| **S8 同步调用 helper** | A | **0x2407FF08** | **0x2407FF08** | **0x2407FF30** | 304/304 | A 0x24001850 |
| **S9 helper 返回** | A | **0x2407FF30** | **0x24001880** | **0x2407FF30** | 304/304 | A 0x24001850 |
| S10 B 恢复 | B | 0x2407FF30 | 0x2407FF38 | 0x2407FF30 | 304/304 | wrapper_B 0x2407FFA0 |
| S11 A（B 退出） | A | 0x2407FFC8 | 0x24001880 | 0x2407FFC8 | 304/304 | A 0x24001850 |
| S12 entry（A 退出） | entry | 0x2407FFC8 | 0x240017F8 | 0x2407FFC8 | 136/304 | entry 0x240017C8 |
| S13 退出后 | system | 0x2407FFB0 | 0x2407FFB0 | 0x2407FFC8 | 0/304 | system 0x24011810 |

- **heap 块**：entry TCB 40 B + entry 帧块 96 B（8 头 + 80 帧 0x240017F0..0x24001840 + 8 caller 0x24001840..0x24001848）+ A TCB 40 B + A 帧块 128 B
  （8 头 + 112 帧 0x24001878..0x240018E8 + 8 caller 0x240018E8..0x240018F0）= 304 B；起始 0x240017C0，使用到 0x240018F0。
- **caller**：entry/A = 各自帧块高地址端的 8 B `AsyncTaskStartup` caller 帧（heap 根）；B = `wrapper_B`（栈根）；
  helper = A（普通 C，跨区）；entry→A→B 只是创建关系。
- **GDB**：helper saved r7=0x24001880（A heap FP）、saved lr=0x2400067D（→ 返回 0x2400067C）。
- 完整 S0–S13、帧/块表、alloc/free 事件与纯栈版对照见 [RESULT.md](RESULT.md)。
