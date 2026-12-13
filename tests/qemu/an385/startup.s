	.text
	.syntax unified
	.eabi_attribute	67, "2.09"	@ Tag_conformance
	.cpu	cortex-m3
	.eabi_attribute	6, 10	@ Tag_CPU_arch
	.eabi_attribute	7, 77	@ Tag_CPU_arch_profile
	.eabi_attribute	8, 0	@ Tag_ARM_ISA_use
	.eabi_attribute	9, 2	@ Tag_THUMB_ISA_use
	.eabi_attribute	34, 1	@ Tag_CPU_unaligned_access
	.eabi_attribute	17, 1	@ Tag_ABI_PCS_GOT_use
	.eabi_attribute	20, 1	@ Tag_ABI_FP_denormal
	.eabi_attribute	21, 0	@ Tag_ABI_FP_exceptions
	.eabi_attribute	23, 3	@ Tag_ABI_FP_number_model
	.eabi_attribute	24, 1	@ Tag_ABI_align_needed
	.eabi_attribute	25, 1	@ Tag_ABI_align_preserved
	.eabi_attribute	38, 1	@ Tag_ABI_FP_16bit_format
	.eabi_attribute	18, 4	@ Tag_ABI_PCS_wchar_t
	.eabi_attribute	26, 2	@ Tag_ABI_enum_size
	.eabi_attribute	14, 0	@ Tag_ABI_PCS_R9_use
	.file	"startup.c"
	.globl	Reset_Handler                   @ -- Begin function Reset_Handler
	.p2align	1
	.type	Reset_Handler,%function
	.code	16                              @ @Reset_Handler
	.thumb_func
Reset_Handler:
	.fnstart
@ %bb.0:
	.save	{r7, lr}
	push	{r7, lr}
	movw	r0, :lower16:_edata
	movw	r1, :lower16:_sdata
	movt	r0, :upper16:_edata
	movt	r1, :upper16:_sdata
	cmp	r1, r0
	bhs	.LBB0_3
@ %bb.1:
	movw	r1, :lower16:_sidata
	movw	r2, :lower16:_sdata
	movt	r1, :upper16:_sidata
	movt	r2, :upper16:_sdata
	.p2align	2
.LBB0_2:                                @ =>This Inner Loop Header: Depth=1
	ldr	r3, [r1], #4
	str	r3, [r2], #4
	cmp	r2, r0
	blo	.LBB0_2
.LBB0_3:
	movw	r0, :lower16:_ebss
	movw	r1, :lower16:_sbss
	movt	r0, :upper16:_ebss
	movt	r1, :upper16:_sbss
	cmp	r1, r0
	bhs	.LBB0_6
@ %bb.4:
	movs	r2, #0
	.p2align	2
.LBB0_5:                                @ =>This Inner Loop Header: Depth=1
	str	r2, [r1], #4
	cmp	r1, r0
	blo	.LBB0_5
.LBB0_6:
	bl	main
	.p2align	2
.LBB0_7:                                @ =>This Inner Loop Header: Depth=1
	@APP
	nop
	@NO_APP
	b	.LBB0_7
.Lfunc_end0:
	.size	Reset_Handler, .Lfunc_end0-Reset_Handler
	.fnend
                                        @ -- End function
	.globl	Default_Handler                 @ -- Begin function Default_Handler
	.p2align	1
	.type	Default_Handler,%function
	.code	16                              @ @Default_Handler
	.thumb_func
Default_Handler:
	.fnstart
@ %bb.0:
	.p2align	2
.LBB1_1:                                @ =>This Inner Loop Header: Depth=1
	@APP
	nop
	@NO_APP
	b	.LBB1_1
.Lfunc_end1:
	.size	Default_Handler, .Lfunc_end1-Default_Handler
	.fnend
                                        @ -- End function
	.type	g_interrupt_vectors,%object     @ @g_interrupt_vectors
	.section	.isr_vector,"a",%progbits
	.globl	g_interrupt_vectors
	.p2align	2, 0x0
g_interrupt_vectors:
	.long	_estack
	.long	Reset_Handler
	.long	Default_Handler
	.long	Default_Handler
	.long	Default_Handler
	.long	Default_Handler
	.long	Default_Handler
	.long	0                               @ 0x0
	.long	0                               @ 0x0
	.long	0                               @ 0x0
	.long	0                               @ 0x0
	.long	Default_Handler
	.long	Default_Handler
	.long	0                               @ 0x0
	.long	Default_Handler
	.long	Default_Handler
	.size	g_interrupt_vectors, 64

	.ident	"clang version 19.1.0 (https://github.com/ziglang/zig-bootstrap 46b9e66db90230fe62404b27b85a378ccf2c82c2)"
	.section	".note.GNU-stack","",%progbits
	.addrsig
	.addrsig_sym Reset_Handler
	.addrsig_sym Default_Handler
	.addrsig_sym _estack
	.addrsig_sym g_interrupt_vectors
	.addrsig_sym _sdata
	.addrsig_sym _edata
	.addrsig_sym _sbss
	.addrsig_sym _ebss
	.eabi_attribute	30, 3	@ Tag_ABI_optimization_goals
