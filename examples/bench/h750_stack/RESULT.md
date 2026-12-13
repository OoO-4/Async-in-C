# H750 共享栈 DTCM vs D-Cache 对比

`examples/bench/h750_stack` 验证同一 `asyncFast`/共享栈运行时在两种栈内存上的行为：

- **AXI SRAM 共享栈**：栈顶 `0x24080000`，受 D-Cache 影响；
- **DTCM 共享栈**：栈顶 `0x20020000`（DTCM 128 KiB），不经过 D-Cache。

同一 ELF，通过 GDB 设置初始 SP 选择栈；固件内部再跑 Cache 关/开两遍。
`async` 的自动堆帧仍从 AXI SRAM 的 heap 分配，只有共享栈位置变化。

## 运行

```powershell
.\examples\bench\h750_stack\run.ps1 -Stack axi
.\examples\bench\h750_stack\run.ps1 -Stack dtcm
```

## 实测（2026-12-13，HSI 64 MHz，DWT CYCCNT，RAM 加载）

| 项目 | AXI 栈 Cache 关 | AXI 栈 Cache 开 | DTCM 栈 Cache 关 | DTCM 栈 Cache 开 |
| --- | --- | --- | --- | --- |
| 快速任务 Yield（每切换） | 249 | 73 | 239 | 75 |
| `async` 入口+出口（每调用） | 400 | 129 | 317 | 127 |
| 内嵌函数跳板等待路径 | 2043 | 822 | 1836 | 821 |
| 跳板 D-Cache 维护 | 0 | **91** | 0 | **0** |
| 跳板回调命中 / 完成 | 1 / 9 | 1 / 9 | 1 / 9 | 1 / 9 |
| TIM2 ISR min/max | 44 / 150 | 44 / 150 | 44 / 139 | 44 / 139 |

（周期数；Cache 开时 AXI 跳板总成本 ≈ 822 + 91 = 913 cycles，DTCM ≈ 821 cycles。）

## 内嵌函数跳板结论

- GCC 内嵌函数（nested function）的跳板代码生成在共享栈帧上；
- **AXI 栈 + D-Cache 开**时，直接执行栈上的跳板曾触发 `CFSR=0x00010000`（UNALIGNED）；
- 因此 AXI 栈需要 **clean D-Cache + invalidate I-Cache** 后再安装/调用回调（约 91 cycles）；
- **DTCM 栈不受 D-Cache 影响，无需维护**，跳板可直接执行，回调命中/完成均正常；
- DTCM 上 `trampoline maintain = 0`，跳板等待路径比 AXI Cache 开（含维护）少约 92 cycles；
- 该测试同时证明 `asyncFast` 共享栈可以放在 DTCM，`async` 自动堆帧位于 AXI heap，两者可共存。

## 备注

- 运行脚本通过 GDB 设置 SP；结果块 `0x24040000`，`run.ps1` 在 `bench_done` 断点读取；
- 不写 Flash，结束后恢复原 Flash 复位向量；
- 若目标板 DTCM 配置/启动方式不同，需相应调整栈顶地址。
