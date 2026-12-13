/*
 * link.ld - linker script for QEMU MPS2-AN385 (Cortex-M3).
 *
 * MPS2-AN385 memory map used here:
 *   0x00000000 - 0x003FFFFF : ZBT SSRAM1 (4 MiB), code + vector table + .data LMA
 *   0x20000000 - 0x203FFFFF : SRAM       (4 MiB), .data / .bss / stack
 *
 * The initial stack pointer is the top of SRAM (0x20400000); it is emitted
 * as word 0 of the vector table by startup.c.
 * The entry point is Reset_Handler, which is also vector table word 1.
 */

ENTRY(Reset_Handler)

MEMORY
{
    FLASH (rx)  : ORIGIN = 0x00000000, LENGTH = 4M
    SRAM  (rwx) : ORIGIN = 0x20000000, LENGTH = 4M
}

/* Main stack pointer initial value (full-descending stack, top = end). */
_estack = ORIGIN(SRAM) + LENGTH(SRAM);

SECTIONS
{
    /* Vector table must be the very first thing in FLASH (address 0). */
    .isr_vector : ALIGN(4)
    {
        KEEP(*(.isr_vector))
    } > FLASH

    .text : ALIGN(4)
    {
        *(.text)
        *(.text.*)
        *(.rodata)
        *(.rodata.*)
        *(.glue_7)
        *(.glue_7t)
        *(.vfp11_veneer)
        *(.v4_bx)
        . = ALIGN(4);
    } > FLASH

    /* ARM exception unwind tables (usually unused, kept for safety). */
    .ARM.extab : ALIGN(4)
    {
        *(.ARM.extab* .gnu.linkonce.armextab.*)
    } > FLASH

    .ARM.exidx : ALIGN(4)
    {
        *(.ARM.exidx* .gnu.linkonce.armexidx.*)
    } > FLASH

    /* _sidata = address in FLASH where .data is stored. */
    _sidata = LOADADDR(.data);

    .data : ALIGN(4)
    {
        _sdata = .;
        *(.data)
        *(.data.*)
        . = ALIGN(4);
        _edata = .;
    } > SRAM AT > FLASH

    .bss (NOLOAD) : ALIGN(4)
    {
        _sbss = .;
        *(.bss)
        *(.bss.*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > SRAM

    /* End of SRAM used for static data (heap would start here). */
    _end = ALIGN(8);

    /DISCARD/ :
    {
        *(.comment)
        *(.eh_frame)
        *(.eh_frame_hdr)
    }
}
