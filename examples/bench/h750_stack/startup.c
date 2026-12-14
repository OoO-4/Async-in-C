/*
 * startup.c - STM32H750 (Cortex-M7) startup for the RAM-loaded DWT benchmark.
 *
 * The benchmark is loaded into AXI SRAM (0x24000000) through GDB; flash is not
 * touched. Vector table is loaded as part of the ELF. IRQ 28 (TIM2) is wired to
 * TIM2_IRQHandler defined in main.c.
 */
#include <stdint.h>

extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;
extern const uint32_t g_interrupt_vectors[];

int main(void);
void Reset_Handler(void) __attribute__((noreturn));
void Default_Handler(void) __attribute__((noreturn));
void TIM2_IRQHandler(void);
void HardFault_Handler(void);

/* 16 system exceptions + 29 IRQ lines (TIM2 = IRQ 28 -> table index 44). */
__attribute__((section(".isr_vector"), used, aligned(4)))
const uint32_t g_interrupt_vectors[45] = {
    [0] = (uint32_t)&_estack,
    [1] = (uint32_t)&Reset_Handler,
    [2] = (uint32_t)&Default_Handler,   /* NMI */
    [3] = (uint32_t)&HardFault_Handler, /* HardFault */
    [4] = (uint32_t)&Default_Handler,   /* MemManage */
    [5] = (uint32_t)&Default_Handler,   /* BusFault */
    [6] = (uint32_t)&Default_Handler,   /* UsageFault */
    [11] = (uint32_t)&Default_Handler,  /* SVCall */
    [12] = (uint32_t)&Default_Handler,  /* DebugMonitor */
    [14] = (uint32_t)&Default_Handler,  /* PendSV */
    [15] = (uint32_t)&Default_Handler,  /* SysTick */
    [16 + 28] = (uint32_t)&TIM2_IRQHandler,
};

void Reset_Handler(void)
{
    /* Point VTOR to wherever the linker placed the vector table (AXI or ITCM). */
    *(volatile uint32_t *)0xE000ED08u = (uint32_t)g_interrupt_vectors;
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
