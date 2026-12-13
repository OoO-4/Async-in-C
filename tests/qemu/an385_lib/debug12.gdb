set pagination off
set confirm off
target remote 127.0.0.1:1234
break *0xc48
commands
silent
printf "POP hp=%08x sp=%08x scope.r0=%08x\n", $r2, $sp, $r0
x/3xw $r2
continue
end
continue
