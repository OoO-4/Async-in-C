# 无堆共享栈多活跃帧实测（H750，`ASYNC_ENABLE_HEAP=0`）

目的：在**完全无堆**条件下，用同一任务内直接嵌套的 AsyncFast 调用，观察共享栈上多个活跃帧的
SP/FP、stack_base、FP 链（saved r7）与 caller 链（saved lr），解释“共享栈如何容纳多个活跃帧”。

流程：

```
Async_Start(entry)                    // 无堆：内部静态 entry_bootstrap
  AsyncFastTaskStartup                // wrapper：TCB 32 + 保存 r7/lr 8，共 40 B；新执行流根
    entry (AsyncFast)                 // 48 B
      outer (AsyncFast)               // 112 B
        inner (AsyncFast)             // 144 B
          normal_helper               // 40 B；普通 C 函数，在 stack_base 之下
```

S0–S11：main → system LoopHook → entry → outer → inner → helper → helper 返回 → inner 挂起前 →
inner 恢复 → inner 返回 outer → outer 返回 entry → entry 返回/wrapper 退出 → system。

## 运行

```powershell
.\examples\bench\h750_shared_noheap\run.ps1
```

构建带 `-DASYNC_ENABLE_HEAP=0`；`malloc/free` 为失败桩；不链接/不调用堆 TCB。

## 实测摘要（H750 64 MHz；S0–S11 完整表见 RESULT.md）

| 点 | 含义 | SP=FP | stack_base | 当前 TCB |
| --- | --- | --- | --- | --- |
| S0 | main 启动前 | 0x2407FFE8 | — | — |
| S1 | system 首次 LoopHook | 0x2407FFB8 | 0x2407FFC8 | system 0x24000D58（static） |
| S2 | entry 入口 | 0x2407FF70 | 0x2407FF70 | wrapper 栈 0x2407FFA0 |
| S3 | outer 入口 | 0x2407FF00 | 0x2407FF00 | wrapper 栈 0x2407FFA0 |
| S4 | inner 入口 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S5 | helper 内部 | 0x2407FE48 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S6 | helper 返回（inner） | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S7 | inner 挂起前 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S8 | inner 恢复 | 0x2407FE70 | 0x2407FE70 | wrapper 栈 0x2407FFA0 |
| S9 | inner 返回→outer | 0x2407FF00 | 0x2407FF00 | wrapper 栈 0x2407FFA0 |
| S10 | outer 返回→entry | 0x2407FF70 | 0x2407FF70 | wrapper 栈 0x2407FFA0 |
| S11 | 退出后 system | 0x2407FFB8 | 0x2407FFC8 | system 0x24000D58（static） |

- 结果：`local_ok=3`、`mismatch=0`、`CFSR=0`；heap=0，无 malloc/free。
- 帧大小：main/start 56、wrapper 40、entry 48、outer 112、inner 144、helper 40、system 16。
- S5 峰值：wrapper → entry → outer → inner 在 `stack_base=0x2407FE70` 之上；helper 40 B 在
  `0x2407FE48..0x2407FE70`（低于 sb 40 B）；当前 SP=FP=0x2407FE48。
- S5 FP 链：`helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 →
  wrapper 0x2407FFA0`；caller 链同序（wrapper 为根）。
- 无堆静态：`entry_bootstrap` 0x24000CD4（S1 前入口静态 TCB）→ S2 wrapper 栈 TCB 0x2407FFA0；
  S11 退出后 wrapper/entry 帧与栈 TCB 回收；system TCB 0x24000D58。

数据推导与 FP/caller 验证见 [RESULT.md](RESULT.md)；仓库图解仅保留纯栈多任务 HTML：
[docs/visualizer/index.html](../../../docs/visualizer/index.html)（[DIAGRAMS.md](../../../docs/DIAGRAMS.md)）；本示例无单独静态图。
