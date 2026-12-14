/*
 * link_ram_itcm_dtcm.ld - H750 layout: code/vector in ITCM, data/bss/heap in DTCM.
 * ITCM: 0x00000000 (64 KiB); DTCM: 0x20000000 (128 KiB), stack top 0x20020000.
 */
ENTRY(Reset_Handler)

MEMORY
{
    ITCM (rx)  : ORIGIN = 0x00000000, LENGTH = 0x10000
    DTCM (rwx) : ORIGIN = 0x20000000, LENGTH = 0x20000
}

_estack = ORIGIN(DTCM) + LENGTH(DTCM);

SECTIONS
{
    .isr_vector : ALIGN(4) { KEEP(*(.isr_vector)) } > ITCM
    .text : ALIGN(4)
    {
        *(.text)
        *(.text.*)
        *(.rodata)
        *(.rodata.*)
        . = ALIGN(4);
    } > ITCM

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

    .result 0x24040000 (NOLOAD) : { KEEP(*(.result)) }

    /DISCARD/ : { *(.comment) *(.ARM.exidx*) *(.ARM.extab*) *(.eh_frame*) }
}
