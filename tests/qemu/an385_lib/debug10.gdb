set pagination off
set confirm off
target remote 127.0.0.1:1234
break *0x17c
commands
silent
printf "AFTER_ENTER task=%p sp=%08x r7=%08x\n", async_kernel.running, $sp, $r7
continue
end
break *0x1b0
commands
silent
printf "BEFORE_YIELD task=%p sp=%08x r7=%08x\n", async_kernel.running, $sp, $r7
continue
end
break HardFault_Handler
continue
quit
