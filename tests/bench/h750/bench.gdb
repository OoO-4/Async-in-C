set pagination off
set confirm off
set remotetimeout 120
target remote 127.0.0.1:61234

# Save reset vector of the original flash firmware (restored at the end)
set $orig_sp = *(unsigned int *)0x08000000
set $orig_pc = *(unsigned int *)0x08000004
printf "ORIG_SP=%08x ORIG_PC=%08x\n", $orig_sp, $orig_pc

# Load benchmark into AXI SRAM (flash untouched)
load
set $sp = 0x24080000
set $pc = (unsigned int)Reset_Handler | 1
printf "BENCH_PC=%08x\n", $pc

# Run until the benchmark signals completion (bench_done breakpoint)
break bench_done
continue

printf "MAGIC=%08x\n", *(unsigned int *)0x24040000
x/16xw 0x24040000
printf "RES magic=%08x cfsr=%08x cpu_khz=%u now_min=%u now_avg=%u isr_min=%u isr_max=%u reads=%u rollbacks=%u max_back=%u retries=%u fallbacks=%u ticks=%u orig_pc=%08x\n", *(unsigned int *)0x24040000, *(unsigned int *)0x24040004, *(unsigned int *)0x24040008, *(unsigned int *)0x2404000c, *(unsigned int *)0x24040010, *(unsigned int *)0x24040014, *(unsigned int *)0x24040018, *(unsigned int *)0x2404001c, *(unsigned int *)0x24040020, *(unsigned int *)0x24040024, *(unsigned int *)0x24040028, *(unsigned int *)0x2404002c, *(unsigned int *)0x24040030, *(unsigned int *)0x24040034

# Restore original flash firmware reset vector, then detach so it runs again
set $sp = $orig_sp
set $pc = $orig_pc
detach
quit
