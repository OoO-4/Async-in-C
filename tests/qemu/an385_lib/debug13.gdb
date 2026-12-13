set pagination off
set confirm off
target remote 127.0.0.1:1234
break *0xc48
commands
silent
printf "BEFORE_POP hp=%08x r7=%08x\n", $r2, $r7
stepi
printf "AFTER_POP pc=%08x sp=%08x r7=%08x\n", $pc, $sp, $r7
continue
end
continue
