/*
 * link_ram_itcm.ld - H750 layout: code/vector in ITCM, data/bss in AXI SRAM.
 * ITCM: 0x00000000 .. 0x0000FFFF (64 KiB); AXI: 0x24000000 (512 KiB).
 * Stack is selected by GDB (AXI or DTCM); result stays at AXI 0x24040000.
 */
ENTRY(Reset_Handler)

MEMORY
{
    ITCM (rx)  : ORIGIN = 0x00000000, LENGTH = 0x10000
    RAM  (rwx) : ORIGIN = 0x24000000, LENGTH = 0x80000
}

_estack = ORIGIN(RAM) + LENGTH(RAM);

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
    } > RAM

    .bss (NOLOAD) : ALIGN(4)
    {
        _sbss = .;
        *(.bss)
        *(.bss.*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > RAM

    .result 0x24040000 (NOLOAD) : { KEEP(*(.result)) }

    /DISCARD/ : { *(.comment) *(.ARM.exidx*) *(.ARM.extab*) *(.eh_frame*) }
}
