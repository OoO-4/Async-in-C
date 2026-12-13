/*
 * semihosting.h - minimal ARM semihosting helpers for the QEMU test harness.
 */

#ifndef QEMU_AN385_SEMIHOSTING_H
#define QEMU_AN385_SEMIHOSTING_H

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Write a NUL-terminated string to the semihosting host console
 * (SYS_WRITE0, semihosting operation 0x04).
 */
void sh_puts(const char *s);

/*
 * Terminate the target program through the semihosting host
 * (SYS_EXIT, semihosting operation 0x18).  Does not return.
 * status == 0 reports ADP_Stopped_ApplicationExit (success).
 */
__attribute__((noreturn)) void sh_exit(int status);

#ifdef __cplusplus
}
#endif

#endif /* QEMU_AN385_SEMIHOSTING_H */
