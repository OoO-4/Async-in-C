set pagination off
set confirm off
target remote 127.0.0.1:1234
break AsyncScheduler_YieldCurrent
commands
silent
printf "YIELD running=%p self.sp=%08x self.frame=%08x self.pc=%08x cur_sp=%08x\n", async_kernel.running, async_kernel.running->sp, async_kernel.running->frame, async_kernel.running->pc, $sp
continue
end
break AsyncScheduler_BlockCurrent
commands
silent
printf "BLOCK running=%p self.sp=%08x self.frame=%08x self.pc=%08x cur_sp=%08x\n", async_kernel.running, async_kernel.running->sp, async_kernel.running->frame, async_kernel.running->pc, $sp
continue
end
break HardFault_Handler
continue
printf "FAULT\n"
quit
