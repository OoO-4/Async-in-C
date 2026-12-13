set pagination off
set confirm off
set remotetimeout 120
target remote 127.0.0.1:61234

set $orig_sp = *(unsigned int *)0x08000000
set $orig_pc = *(unsigned int *)0x08000004
printf "ORIG_SP=%08x ORIG_PC=%08x\n", $orig_sp, $orig_pc

load
set $sp = 0x24080000
set $pc = (unsigned int)Reset_Handler | 1
printf "BENCH_PC=%08x\n", $pc

break bench_done
continue

printf "MAGIC=%08x\n", *(unsigned int *)0x24040000
x/56xw 0x24040000
printf "RES magic=%08x cfsr=%08x cpu=%u isr_min=%u isr_max=%u now_min0=%u now_min1=%u now_avg0=%u now_avg1=%u yield0=%u yield1=%u notify0=%u notify1=%u timeout0=%u timeout1=%u combo0=%u combo1=%u cc0=%08x cc1=%08x ticks=%u reads=%u rollbacks=%u max_back=%u retries=%u fallbacks=%u orig_pc=%08x\n", *(unsigned int*)0x24040000, *(unsigned int*)0x24040004, *(unsigned int*)0x24040008, *(unsigned int*)0x2404000c, *(unsigned int*)0x24040010, *(unsigned int*)0x24040014, *(unsigned int*)0x24040018, *(unsigned int*)0x2404001c, *(unsigned int*)0x24040020, *(unsigned int*)0x24040024, *(unsigned int*)0x24040028, *(unsigned int*)0x2404002c, *(unsigned int*)0x24040030, *(unsigned int*)0x24040034, *(unsigned int*)0x24040038, *(unsigned int*)0x2404003c, *(unsigned int*)0x24040040, *(unsigned int*)0x24040044, *(unsigned int*)0x24040048, *(unsigned int*)0x2404004c, *(unsigned int*)0x24040050, *(unsigned int*)0x24040054, *(unsigned int*)0x24040058, *(unsigned int*)0x2404005c, *(unsigned int*)0x24040060, *(unsigned int*)0x24040064

printf "YN %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u\n", *(unsigned int*)0x24040068, *(unsigned int*)0x2404006c, *(unsigned int*)0x24040070, *(unsigned int*)0x24040074, *(unsigned int*)0x24040078, *(unsigned int*)0x2404007c, *(unsigned int*)0x24040080, *(unsigned int*)0x24040084, *(unsigned int*)0x24040088, *(unsigned int*)0x2404008c, *(unsigned int*)0x24040090, *(unsigned int*)0x24040094, *(unsigned int*)0x24040098, *(unsigned int*)0x2404009c, *(unsigned int*)0x240400a0, *(unsigned int*)0x240400a4, *(unsigned int*)0x240400a8, *(unsigned int*)0x240400ac

printf "YN %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u %u\n", *(unsigned int*)0x24040068, *(unsigned int*)0x2404006c, *(unsigned int*)0x24040070, *(unsigned int*)0x24040074, *(unsigned int*)0x24040078, *(unsigned int*)0x2404007c, *(unsigned int*)0x24040080, *(unsigned int*)0x24040084, *(unsigned int*)0x24040088, *(unsigned int*)0x2404008c, *(unsigned int*)0x24040090, *(unsigned int*)0x24040094, *(unsigned int*)0x24040098, *(unsigned int*)0x2404009c, *(unsigned int*)0x240400a0, *(unsigned int*)0x240400a4, *(unsigned int*)0x240400a8, *(unsigned int*)0x240400ac

printf "TIMER %u %u %u %u %u %u %u %u\n", *(unsigned int*)0x240400b0, *(unsigned int*)0x240400b4, *(unsigned int*)0x240400b8, *(unsigned int*)0x240400bc, *(unsigned int*)0x240400c0, *(unsigned int*)0x240400c4, *(unsigned int*)0x240400c8, *(unsigned int*)0x240400cc

printf "JIT %u %u %u %u\n", *(unsigned int*)0x240400d0, *(unsigned int*)0x240400d4, *(unsigned int*)0x240400d8, *(unsigned int*)0x240400dc

set $sp = $orig_sp
set $pc = $orig_pc
detach
quit
