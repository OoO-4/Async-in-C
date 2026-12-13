/*
 * selftest.c
 *
 * Compile-only self-test source for tests/compile/matrix.ps1.
 *
 * The Async-in-C library relies on several GNU C extensions and on ARM/Thumb
 * specific attributes.  This file exercises exactly those features so that a
 * green matrix run proves the bundled Zig/clang toolchain and the include path
 * setup work for every Cortex-M target.  Nothing is linked and nothing is
 * executed: the file only has to survive compilation for each target.
 *
 * Covered features:
 *   - GNU typeof
 *   - GNU statement expressions
 *   - __attribute__((cleanup))
 *   - __attribute__((naked)) with Thumb-1 compatible inline assembly
 *   - __attribute__((aligned(4)))
 *   - freestanding C11 <stdint.h> / <stddef.h> / <stdbool.h> / <stdatomic.h>
 *   - optional <stdlib.h> shim from .tools/tmp/shim (used when present)
 */

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdatomic.h>

#if defined(__has_include)
#  if __has_include(<stdlib.h>)
#    define SELFTEST_HAS_STDLIB 1
#    include <stdlib.h>
#  endif
#endif

/* ------------------------------------------------------------------------- */
/* Target sanity checks: this source must be built for freestanding Thumb.   */
/* ------------------------------------------------------------------------- */

#if !defined(__thumb__)
#  error "matrix targets must build for Thumb"
#endif

#if !defined(__ARM_ARCH) || (__ARM_ARCH < 6)
#  error "matrix targets must be ARMv6-M or newer"
#endif

#if !defined(__STDC_HOSTED__) || (__STDC_HOSTED__ != 0)
#  error "matrix targets must be freestanding (__STDC_HOSTED__ == 0)"
#endif

_Static_assert(sizeof(void *) == 4, "32-bit ARM ABI expected");
_Static_assert(sizeof(uintptr_t) == sizeof(void *), "uintptr_t must match pointers");

/* ------------------------------------------------------------------------- */
/* GNU typeof                                                                */
/* ------------------------------------------------------------------------- */

typedef struct
{
	uint32_t Word;
	uint16_t Half;
	uint8_t  Bytes[2];
} SelftestRecord_Typedef;

static uint32_t Selftest_Typeof(void)
{
	uint32_t Seed = 0x12345678u;
	typeof(Seed) Copy = Seed ^ 0xFFFFFFFFu;
	typeof(((SelftestRecord_Typedef *)0)->Word) Word = Copy;
	typeof(*((SelftestRecord_Typedef *)0)) Record = {
		.Word = Word,
		.Half = 0x00FFu,
		.Bytes = {0x11u, 0x22u},
	};

	return Record.Word ^ (uint32_t)Record.Half
		^ (uint32_t)Record.Bytes[0] ^ (uint32_t)Record.Bytes[1]
		^ (uint32_t)sizeof(typeof(Record));
}

/* ------------------------------------------------------------------------- */
/* GNU statement expressions                                                 */
/* ------------------------------------------------------------------------- */

static int Selftest_StatementExpression(int Seed)
{
	int Result = ({
		int Base = Seed + 1;
		int Doubled = Base * 2;
		Doubled + Base;
	});

	return Result;
}

/* ------------------------------------------------------------------------- */
/* __attribute__((cleanup))                                                  */
/* ------------------------------------------------------------------------- */

#define SELFTEST_MAGIC	(0x5A5A5A5Au)

static volatile uint32_t Selftest_CleanupRuns;

static void Selftest_CleanupMark(uint32_t *Flag)
{
	Selftest_CleanupRuns += (*Flag == SELFTEST_MAGIC) ? 1u : 100u;
	*Flag = 0u;
}

static uint32_t Selftest_Cleanup(void)
{
	uint32_t Flag __attribute__((cleanup(Selftest_CleanupMark))) = SELFTEST_MAGIC;

	return Flag;
}

/* ------------------------------------------------------------------------- */
/* __attribute__((naked)) with Thumb-1 compatible assembly                   */
/* ------------------------------------------------------------------------- */

static void Selftest_NakedSpin(void) __attribute__((naked));

static void Selftest_NakedSpin(void)
{
	/* "movs" and "bx" are available on ARMv6-M (Thumb-1). r0 is scratch. */
	__asm__ volatile(
		"movs r0, #0\n\t"
		"bx   lr\n\t");
}

/* ------------------------------------------------------------------------- */
/* __attribute__((aligned(4)))                                               */
/* ------------------------------------------------------------------------- */

static uint8_t Selftest_Aligned[8] __attribute__((aligned(4)));

_Static_assert(__alignof__(Selftest_Aligned) == 4, "aligned(4) attribute must be honored");

/* ------------------------------------------------------------------------- */
/* Freestanding atomics (used by the library headers)                        */
/* ------------------------------------------------------------------------- */

_Static_assert(sizeof(atomic_uint) == 4, "atomic_uint must be 32 bits");

/* ------------------------------------------------------------------------- */
/* Single translation-unit entry point so every helper is really used.       */
/* ------------------------------------------------------------------------- */

uint32_t Selftest_Entry(void)
{
	uint32_t Result = Selftest_Typeof();

	Result += (uint32_t)Selftest_StatementExpression((int)Result);
	Result += Selftest_Cleanup();
	Result += (uint32_t)Selftest_Aligned[0];

	Selftest_NakedSpin();

#ifdef SELFTEST_HAS_STDLIB
	{
		void *Block = malloc(16);

		if (Block != NULL)
		{
			free(Block);
			Result += 1u;
		}
	}
#endif

	return Result;
}
