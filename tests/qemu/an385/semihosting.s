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
	.file	"semihosting.c"
	.globl	sh_puts                         @ -- Begin function sh_puts
	.p2align	1
	.type	sh_puts,%function
	.code	16                              @ @sh_puts
	.thumb_func
sh_puts:
	.fnstart
@ %bb.0:
	cbz	r0, .LBB0_2
@ %bb.1:
	mov	r1, r0
	movs	r0, #4
	@APP
	bkpt	#171
	@NO_APP
.LBB0_2:
	bx	lr
.Lfunc_end0:
	.size	sh_puts, .Lfunc_end0-sh_puts
	.fnend
                                        @ -- End function
	.globl	sh_exit                         @ -- Begin function sh_exit
	.p2align	1
	.type	sh_exit,%function
	.code	16                              @ @sh_exit
	.thumb_func
sh_exit:
	.fnstart
@ %bb.0:
	cmp	r0, #0
	itt	eq
	moveq	r0, #38
	movteq	r0, #2
	mov	r1, r0
	movs	r0, #24
	@APP
	bkpt	#171
	@NO_APP
	.p2align	2
.LBB1_1:                                @ =>This Inner Loop Header: Depth=1
	@APP
	nop
	@NO_APP
	b	.LBB1_1
.Lfunc_end1:
	.size	sh_exit, .Lfunc_end1-sh_exit
	.fnend
                                        @ -- End function
	.ident	"clang version 19.1.0 (https://github.com/ziglang/zig-bootstrap 46b9e66db90230fe62404b27b85a378ccf2c82c2)"
	.section	".note.GNU-stack","",%progbits
	.addrsig
	.eabi_attribute	30, 3	@ Tag_ABI_optimization_goals
