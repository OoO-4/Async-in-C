set pagination off
set confirm off
target remote 127.0.0.1:1234
break HardFault_Handler
continue
printf "fault pc=%08x sp=%08x lr=%08x\n", $pc, $sp, $lr
printf "CFSR=%08x BFAR=%08x\n", *(unsigned int*)0xE000ED28, *(unsigned int*)0xE000ED38
p/x async_kernel.stack_base
p/x async_kernel.running
p/x async_kernel.callee_frame
p/x async_kernel.callee_frame_size
p/x g_heap_used
x/12i 0x8c0
info registers
quit
