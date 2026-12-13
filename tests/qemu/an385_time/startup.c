/*
 * startup.c - Cortex-M3 startup for the timestamp/race test (QEMU MPS2-AN385).
 * SysTick -> SysTick_Handler (in main.c), HardFault -> HardFault_Handler.
 */
#include <stdint.h>

extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;
int main(void);
void SysTick_Handler(void);
void HardFault_Handler(void);
void Reset_Handler(void) __attribute__((noreturn));
void Default_Handler(void) __attribute__((noreturn));

__attribute__((section(".isr_vector"), used, aligned(4)))
const uint32_t g_interrupt_vectors[] = {
    (uint32_t)&_estack,
    (uint32_t)&Reset_Handler,
    (uint32_t)&Default_Handler,
    (uint32_t)&HardFault_Handler,
    (uint32_t)&Default_Handler,
    (uint32_t)&Default_Handler,
    (uint32_t)&Default_Handler,
    0u, 0u, 0u, 0u,
    (uint32_t)&Default_Handler,
    (uint32_t)&Default_Handler,
    0u,
    (uint32_t)&Default_Handler,
    (uint32_t)&SysTick_Handler,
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
