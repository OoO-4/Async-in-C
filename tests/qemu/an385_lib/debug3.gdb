set pagination off
set confirm off
target remote 127.0.0.1:1234
break HardFault_Handler
continue
printf "handler pc=%08x sp=%08x\n", $pc, $sp
x/8xw $sp
set $f = (unsigned int *)$sp
printf "stacked pc=%08x lr=%08x r0=%08x r1=%08x r2=%08x r3=%08x\n", $f[6], $f[5], $f[0], $f[1], $f[2], $f[3]
x/16i $f[6]-16
x/8xw 0x20000000
quit
