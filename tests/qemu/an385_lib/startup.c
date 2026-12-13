/*
 * startup.c - Cortex-M3 startup for the v2 library runtime test (QEMU MPS2-AN385).
 *
 * SysTick and HardFault are wired to handlers in lib_main.c.
 */
#include <stdint.h>

extern uint32_t _estack;
extern uint32_t _sidata;
extern uint32_t _sdata;
extern uint32_t _edata;
extern uint32_t _sbss;
extern uint32_t _ebss;

int main(void);
void SysTick_Handler(void);
void HardFault_Handler(void);
void Reset_Handler(void) __attribute__((noreturn));
void Default_Handler(void) __attribute__((noreturn));

__attribute__((section(".isr_vector"), used, aligned(4)))
const uint32_t g_interrupt_vectors[] = {
    (uint32_t)&_estack,           /*  0: initial MSP */
    (uint32_t)&Reset_Handler,     /*  1: Reset */
    (uint32_t)&Default_Handler,   /*  2: NMI */
    (uint32_t)&HardFault_Handler, /*  3: HardFault */
    (uint32_t)&Default_Handler,   /*  4: MemManage */
    (uint32_t)&Default_Handler,   /*  5: BusFault */
    (uint32_t)&Default_Handler,   /*  6: UsageFault */
    0u, 0u, 0u, 0u,               /*  7-10: reserved */
    (uint32_t)&Default_Handler,   /* 11: SVCall */
    (uint32_t)&Default_Handler,   /* 12: DebugMonitor */
    0u,                           /* 13: reserved */
    (uint32_t)&Default_Handler,   /* 14: PendSV */
    (uint32_t)&SysTick_Handler,   /* 15: SysTick */
};

void Reset_Handler(void)
{
    uint32_t *src = &_sidata;
    uint32_t *dst = &_sdata;
    while (dst < &_edata) {
        *dst++ = *src++;
    }
    for (dst = &_sbss; dst < &_ebss; ++dst) {
        *dst = 0u;
    }
    (void)main();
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
