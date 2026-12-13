# H750 Flash 简单可运行测试

- 代码/向量表在内部 Flash `0x08000000`（128 KiB），data/bss/栈/结果在 AXI SRAM；
- 测试：counter 任务 10 次 Yield、waiter 等待 Subject、notifier 通知；
- 运行：`.\examples\bench\h750_flash\run.ps1`
  - 首次运行自动备份当前 Flash 到 `out/h750_flash_backup.bin`；
  - GDB `load` 编程 Flash、运行并读取结果；
  - 结束后用 STM32CubeProgrammer 写回备份并 verify（`-KeepFlash` 可跳过恢复）。

## 实测结果

```
magic=0x464C4153 ("FLAS")  cfsr=0
yields=10  waiter_done=1  notify_done=1  ticks=2
```

原 Flash 已恢复并 verify 成功。该测试验证了 Flash 向量表/VTOR、Flash 代码执行和
异步任务调度/等待在 Flash 镜像下可运行；未做 Flash 擦写性能/写保护测试。
