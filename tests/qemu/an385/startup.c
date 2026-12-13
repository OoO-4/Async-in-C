/*
 * startup.c - minimal Cortex-M3 startup for the QEMU MPS2-AN385 machine.
 *
 * - The vector table lives at 0x00000000 (ZBT SSRAM1) and is kept by
 *   link.ld via KEEP(), so --gc-sections cannot drop it.
 * - Entry 0 is the initial main-stack-pointer (top of SRAM), entry 1 is
 *   Reset_Handler.  Every other exception is wired to Default_Handler,
 *   which simply traps in an infinite loop.
 * - Reset_Handler copies .data from its LMA in FLASH to SRAM, zeroes .bss
 *   and calls main().
 *
 * This file intentionally uses no libc and no CMSIS.
 */

#include <stdint.h>

/* Symbols provided by link.ld */
extern uint32_t _estack;   /* top of SRAM, used as initial MSP          */
extern uint32_t _sidata;   /* .data load address (in FLASH)            */
extern uint32_t _sdata;    /* .data start (in SRAM)                    */
extern uint32_t _edata;    /* .data end   (in SRAM)                    */
extern uint32_t _sbss;     /* .bss start  (in SRAM)                    */
extern uint32_t _ebss;     /* .bss end    (in SRAM)                    */

int main(void);

void Reset_Handler(void) __attribute__((noreturn));
void Default_Handler(void) __attribute__((noreturn));

/*
 * Cortex-M3 system exception vector table (16 entries).
 * The first entry is the initial stack pointer, not a handler address.
 */
__attribute__((section(".isr_vector"), used, aligned(4)))
const uint32_t g_interrupt_vectors[] = {
    (uint32_t)&_estack,               /*  0: initial MSP                  */
    (uint32_t)&Reset_Handler,         /*  1: Reset                        */
    (uint32_t)&Default_Handler,       /*  2: NMI                          */
    (uint32_t)&Default_Handler,       /*  3: HardFault                    */
    (uint32_t)&Default_Handler,       /*  4: MemManage                    */
    (uint32_t)&Default_Handler,       /*  5: BusFault                     */
    (uint32_t)&Default_Handler,       /*  6: UsageFault                   */
    0u,                               /*  7: reserved                     */
    0u,                               /*  8: reserved                     */
    0u,                               /*  9: reserved                     */
    0u,                               /* 10: reserved                     */
    (uint32_t)&Default_Handler,       /* 11: SVCall                       */
    (uint32_t)&Default_Handler,       /* 12: DebugMonitor                 */
    0u,                               /* 13: reserved                     */
    (uint32_t)&Default_Handler,       /* 14: PendSV                       */
    (uint32_t)&Default_Handler,       /* 15: SysTick                      */
};

void Reset_Handler(void)
{
    uint32_t *src = &_sidata;
    uint32_t *dst = &_sdata;

    /* Relocate the .data section from FLASH to SRAM. */
    while (dst < &_edata) {
        *dst++ = *src++;
    }

    /* Zero-initialise .bss. */
    for (dst = &_sbss; dst < &_ebss; ++dst) {
        *dst = 0u;
    }

    (void)main();

    /* main() is not expected to return (it exits via semihosting). */
    for (;;) {
        __asm__ volatile("nop");
    }
}

void Default_Handler(void)
{
    for (;;) {
        __asm__ volatile("nop");
    }
}
