/*
 * link_ram.ld - STM32H750 RAM-only layout for GDB-loaded benchmarks.
 *
 * AXI SRAM: 0x24000000 .. 0x2407FFFF (512 KiB), stack top 0x24080000.
 * Flash is NOT touched; everything (vector table / code / data / bss) lives in RAM.
 * Results are placed at a fixed address so the debugger can read them without symbols.
 */
ENTRY(Reset_Handler)

MEMORY
{
    RAM (rwx) : ORIGIN = 0x24000000, LENGTH = 0x80000
}

_estack = ORIGIN(RAM) + LENGTH(RAM);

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

    /* Fixed result block read by the debugger (0x24040000). */
    .result 0x24040000 (NOLOAD) : { KEEP(*(.result)) }

    /DISCARD/ : { *(.comment) *(.ARM.exidx*) *(.ARM.extab*) *(.eh_frame*) }
}
