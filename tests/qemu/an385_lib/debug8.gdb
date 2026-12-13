set pagination off
set confirm off
target remote 127.0.0.1:1234
break AsyncScheduler_BlockCurrent
commands
silent
printf "BLOCK running=%p sp=%08x\n", async_kernel.running, $sp
continue
end
break AsyncScheduler_TaskExit
commands
silent
printf "EXIT running=%p sp=%08x\n", async_kernel.running, $sp
continue
end
break Async_LoopHook
commands
silent
printf "LOOP tick=%d sp=%08x\n", g_tick_count, $sp
continue
end
break HardFault_Handler
continue
printf "FAULT pc=%08x sp=%08x\n", $pc, $sp
bt
quit
