# H750 Flash 简单可运行测试

- 代码/向量表在内部 Flash `0x08000000`（128 KiB），data/bss/栈/结果在 AXI SRAM；
- 测试：counter 任务 10 次 Yield、waiter 等待 Subject、notifier 通知；
- 运行：`.\examples\bench\h750_flash\run.ps1`
  - GDB `load` 编程 Flash、运行并读取结果；
  - 按用户要求**不还原 Flash**，测试镜像保留；不操作选项字节。

## 实测结果

```
magic=0x464C4153 ("FLAS")  cfsr=0
yields=10  waiter_done=1  notify_done=1  ticks=2
```

测试镜像保留在 Flash 中；未操作选项字节。该测试验证了 Flash 向量表/VTOR、Flash 代码执行和
异步任务调度/等待在 Flash 镜像下可运行；未做 Flash 擦写性能/写保护测试。
