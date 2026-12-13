/*
 * semihosting.c - ARM semihosting calls for Cortex-M3 (Thumb) under QEMU.
 *
 * On Cortex-M the ARM semihosting "SVC" convention is replaced by the
 * breakpoint instruction `bkpt 0xAB`.  The operation number goes in r0 and
 * its first argument in r1; the result is returned in r0.  QEMU traps the
 * breakpoint when started with -semihosting (and exits the VM on SYS_EXIT).
 */

#include <stdint.h>

#include "semihosting.h"

/* Semihosting operation numbers (ARM semihosting specification). */
#define SYS_WRITE0 0x04u /* write a NUL-terminated string                  */
#define SYS_EXIT   0x18u /* terminate the program                          */

/* Reason code for a clean application exit (ADP_Stopped_ApplicationExit). */
#define ADP_STOPPED_APPLICATION_EXIT 0x0020026u

/*
 * Issue one semihosting call.  Both registers are explicitly constrained to
 * r0/r1 because that is what the ARM semihosting ABI requires.
 */
static uint32_t semihosting_call(uint32_t op, uint32_t arg)
{
    register uint32_t r0 __asm__("r0") = op;
    register uint32_t r1 __asm__("r1") = arg;

    __asm__ volatile("bkpt 0xAB" : "+r"(r0) : "r"(r1) : "memory");

    return r0;
}

void sh_puts(const char *s)
{
    if (s == 0) {
        return;
    }
    (void)semihosting_call(SYS_WRITE0, (uint32_t)(uintptr_t)s);
}

__attribute__((noreturn)) void sh_exit(int status)
{
    /*
     * SYS_EXIT expects a reason code in r1.  For a successful run we must
     * pass ADP_Stopped_ApplicationExit, upon which QEMU terminates with
     * process exit code 0.  For a failure, pass the status through so QEMU
     * reports that value as the process exit code.
     */
    uint32_t reason = (status == 0) ? ADP_STOPPED_APPLICATION_EXIT
                                    : (uint32_t)status;

    (void)semihosting_call(SYS_EXIT, reason);

    /* Should never be reached: QEMU exits the VM on SYS_EXIT. */
    for (;;) {
        __asm__ volatile("nop");
    }
}
