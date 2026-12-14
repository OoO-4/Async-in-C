/*
 * link_ram_dtcm.ld - STM32H750 RAM-only layout with static data/heap in DTCM.
 *
 * AXI SRAM: 0x24000000 .. 0x2407FFFF (512 KiB): vector/code/result.
 * DTCM:     0x20000000 .. 0x2001FFFF (128 KiB): .data/.bss/static heap; stack top 0x20020000.
 * Flash is NOT touched.
 */
ENTRY(Reset_Handler)

MEMORY
{
    RAM  (rwx) : ORIGIN = 0x24000000, LENGTH = 0x80000
    DTCM (rwx) : ORIGIN = 0x20000000, LENGTH = 0x20000
}

_estack = ORIGIN(DTCM) + LENGTH(DTCM);

SECTIONS
{
    .isr_vector : ALIGN(4) { KEEP(*(.isr_vector)) } > RAM
    .text : ALIGN(4)
    {
        *(.text)
        *(.text.*)
        *(.rodata)
        *(.rodata.*)
        . = ALIGN(4);
    } > RAM

    _sidata = LOADADDR(.data);
    .data : ALIGN(4)
    {
        _sdata = .;
        *(.data)
        *(.data.*)
        . = ALIGN(4);
        _edata = .;
    } > DTCM

    .bss (NOLOAD) : ALIGN(4)
    {
        _sbss = .;
        *(.bss)
        *(.bss.*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > DTCM

    /* Fixed result block read by the debugger (AXI). */
    .result 0x24040000 (NOLOAD) : { KEEP(*(.result)) }

    /DISCARD/ : { *(.comment) *(.ARM.exidx*) *(.ARM.extab*) *(.eh_frame*) }
}
