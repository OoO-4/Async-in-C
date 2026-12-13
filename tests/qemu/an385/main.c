/*
 * main.c - QEMU bare-metal harness smoke test.
 *
 * Prints a fixed marker over ARM semihosting and terminates the emulated
 * machine with semihosting SYS_EXIT (exit code 0).  The output marker is
 * asserted by run.ps1.
 */

#include "semihosting.h"

#ifndef HARNESS_EXIT_CODE
#define HARNESS_EXIT_CODE 0
#endif

int main(void)
{
    sh_puts("QEMU-HARNESS-OK\n");
    sh_exit(HARNESS_EXIT_CODE);

    /* Unreachable: sh_exit() does not return. */
    return 0;
}
