set pagination off
set confirm off
set remotetimeout 120
target remote 127.0.0.1:61234
set $orig_sp = *(unsigned int *)0x08000000
set $orig_pc = *(unsigned int *)0x08000004
load
set $sp = 0x20020000
set $pc = (unsigned int)Reset_Handler | 1
printf "STACK_TOP=%08x\n", $sp
break bench_done
commands
silent
printf "MAGIC=%08x\n", *(unsigned int*)0x24040000
x/20xw 0x24040000
printf "RES magic=%08x cfsr=%08x cpu=%u isr_min=%u isr_max=%u stack=%08x cc0=%08x cc1=%08x fast0=%u fast1=%u frame0=%u frame1=%u tramp0=%u tramp1=%u hits0=%u hits1=%u status0=%u status1=%u ticks=%u orig_pc=%08x maint0=%u maint1=%u\n", *(unsigned int*)0x24040000, *(unsigned int*)0x24040004, *(unsigned int*)0x24040008, *(unsigned int*)0x2404000c, *(unsigned int*)0x24040010, *(unsigned int*)0x24040014, *(unsigned int*)0x24040018, *(unsigned int*)0x2404001c, *(unsigned int*)0x24040020, *(unsigned int*)0x24040024, *(unsigned int*)0x24040028, *(unsigned int*)0x2404002c, *(unsigned int*)0x24040030, *(unsigned int*)0x24040034, *(unsigned int*)0x24040038, *(unsigned int*)0x2404003c, *(unsigned int*)0x24040040, *(unsigned int*)0x24040044, *(unsigned int*)0x24040048, *(unsigned int*)0x2404004c, *(unsigned int*)0x24040050, *(unsigned int*)0x24040054
set $sp = $orig_sp
set $pc = $orig_pc
detach
quit
end
break HardFault_Handler
commands
silent
printf "FAULT CFSR=%08x magic=%08x\n", *(unsigned int*)0xE000ED28, *(unsigned int*)0x24040000
info registers
x/8xw 
bt
x/20xw 0x24040000
quit
end
continue
printf "TIMEOUT magic=%08x\n", *(unsigned int*)0x24040000
quit