set pagination off
set confirm off
target remote 127.0.0.1:1234
break *0xb9e
continue
printf "at b9e: r0=%08x r4=%08x r7=%08x sp=%08x\n", $r0, $r4, $r7, $sp
printf "scope: sp=%08x hp=%08x size=%08x flags=%08x\n", *(unsigned int*)$r4, *(unsigned int*)($r4+4), *(unsigned int*)($r4+8), *(unsigned int*)($r4+12)
x/8xw $r4
quit
