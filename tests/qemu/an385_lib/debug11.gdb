set pagination off
set confirm off
target remote 127.0.0.1:1234
break *0x192
commands
silent
printf "BODY task=%p sp=%08x r7=%08x\n", async_kernel.running, $sp, $r7
continue
end
break *0x1b0
commands
silent
printf "YIELD task=%p sp=%08x r7=%08x\n", async_kernel.running, $sp, $r7
continue
end
continue
