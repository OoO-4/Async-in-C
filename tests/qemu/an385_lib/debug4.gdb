set pagination off
set confirm off
target remote 127.0.0.1:1234
break HardFault_Handler
continue
printf "PC=%08x SP=%08x\n", $pc, $sp
p/x async_kernel.stack_base
p/x async_kernel.running
p/x async_kernel.running->frame
p/x async_kernel.running->pc
p/x async_kernel.running->next
p/x async_kernel.running->prev
p/x async_kernel.system.frame
p/x async_kernel.system.pc
p/x async_kernel.exit
p/x async_kernel.wake.tail
p/x async_kernel.wait_head
p/x g_heap_used
bt
quit
