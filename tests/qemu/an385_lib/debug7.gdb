set pagination off
set confirm off
target remote 127.0.0.1:1234
break Async_LoopHook
commands
silent
printf "LOOP tick=%d ct=%08x%08x timers=%p runnext=%p\n", g_tick_count, (unsigned int)(async_kernel.current_time >> 32), (unsigned int)async_kernel.current_time, async_kernel.timers->ord_head, async_kernel.system.next
continue
end
continue
