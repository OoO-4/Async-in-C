set pagination off
set confirm off
target remote 127.0.0.1:1234
break HardFault_Handler
continue
printf "PC=%08x LR=%08x SP=%08x\n", $pc, $lr, $sp
printf "CFSR=%08x HFSR=%08x BFAR=%08x\n", *(unsigned int*)0xE000ED28, *(unsigned int*)0xE000ED2C, *(unsigned int*)0xE000ED38
info registers
bt
quit
