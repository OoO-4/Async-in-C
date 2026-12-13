set pagination off
set confirm off
target remote 127.0.0.1:1234
break Async_CoroutineEnter
commands
silent
printf "ENTER scope=%p sp=%08x stack_base=%08x\n", $r0, $sp, async_kernel.stack_base
continue
end
break AsyncCoroutine_EnterHelper
commands
silent
printf "HELPER scope=%p sp=%08x\n", $r0, $r1
finish
continue
end
break HardFault_Handler
continue
printf "FAULT pc=%08x sp=%08x lr=%08x\n", $pc, $sp, $lr
bt
quit
