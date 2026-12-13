/*
 * startup.c - STM32H750 startup for the FreeRTOS DWT benchmark (RAM loaded, no flash writes).
 */
#include <stdint.h>

extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;

int main(void);
void Reset_Handler(void) __attribute__((noreturn));
void Default_Handler(void) __attribute__((noreturn));
void HardFault_Handler(void);
void SVC_Handler(void);
void PendSV_Handler(void);
void SysTick_Handler(void);

__attribute__((section(".isr_vector"), used, aligned(4)))
const uint32_t g_interrupt_vectors[45] = {
    [0] = (uint32_t)&_estack,
    [1] = (uint32_t)&Reset_Handler,
    [2] = (uint32_t)&Default_Handler,
    [3] = (uint32_t)&HardFault_Handler,
    [4] = (uint32_t)&Default_Handler,
    [5] = (uint32_t)&Default_Handler,
    [6] = (uint32_t)&Default_Handler,
    [11] = (uint32_t)&SVC_Handler,
    [12] = (uint32_t)&Default_Handler,
    [14] = (uint32_t)&PendSV_Handler,
    [15] = (uint32_t)&SysTick_Handler,
};

void Reset_Handler(void)
{
    *(volatile uint32_t *)0xE000ED08u = 0x24000000u;
    __asm__ volatile("dsb\n\tisb" ::: "memory");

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
