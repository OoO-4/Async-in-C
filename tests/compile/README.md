# tests/compile â€” Thumb multi-core compile matrix

Compile-only test harness for Async-in-C: every given C source file is compiled
once per Cortex-M target with the bundled Zig clang. Nothing is linked and
nothing is executed.

## Files

| Path | Purpose |
| --- | --- |
| `matrix.ps1` | Parameterized matrix runner |
| `selftest.c` | Feature self-test source (GNU C extensions + Thumb attributes) |
| `README.md` | This file |
| `.gitignore` | Ignores generated `out/` |

## Requirements

- Windows PowerShell 5.1+ (also works in PowerShell 7).
- Zig `0.14.0-dev.2456+a68119f8f` bundled at
  `.tools\zig\node_modules\@ryoppippi\zig-win32-x64\zig.exe`.
- `.tools\env.ps1` is dot-sourced automatically when present.
- No installation or network access needed.

## Usage

Run from the repository root:

```powershell
# Script self-test: expect 5/5 OK and exit code 0
.\tests\compile\matrix.ps1 -Sources selftest.c

# Default: all library sources (src\*.c) with auto-detected include dirs
.\tests\compile\matrix.ps1

# Explicit sources / includes, reuse the Zig caches
.\tests\compile\matrix.ps1 -Sources 'src\*.c' -IncludeDirs 'include','include\async' -NoClean
```

Parameters:

| Parameter | Type | Default | Meaning |
| --- | --- | --- | --- |
| `-Sources` | `string[]` | `src\*.c` | C files or wildcard patterns. Relative entries resolve against the repo root, then `tests\compile`, then the current directory. Absolute paths are accepted. |
| `-IncludeDirs` | `string[]` | `inc`, `inc\async`, `include`, `include\async` | `-I` directories (same resolution order). Missing entries are skipped. `.tools\tmp\shim` is appended automatically when it exists (minimal freestanding `stdlib.h`). |
| `-NoClean` | `switch` | off | Keep `out\` (and the warm Zig caches) from a previous run. Without it `out\` is deleted first. |

## Target matrix

Unified flags for every target: `-Os -fno-omit-frame-pointer -Wall -Wextra`
plus `-c` (object only, no link).

| Target | `-target` | `-mcpu` | Architecture | Float ABI |
| --- | --- | --- | --- | --- |
| `cortex-m0` | `arm-freestanding-eabi` | `cortex_m0` | ARMv6-M | soft |
| `cortex-m0plus` | `arm-freestanding-eabi` | `cortex_m0plus` | ARMv6-M | soft |
| `cortex-m3` | `arm-freestanding-eabi` | `cortex_m3` | ARMv7-M | soft |
| `cortex-m4` | `arm-freestanding-eabihf` | `cortex_m4` | ARMv7E-M | hard |
| `cortex-m7` | `arm-freestanding-eabihf` | `cortex_m7` | ARMv7E-M | hard |

The `-mcpu` value must keep its underscore spelling and must be one single argv
element. `zig cc` parses `-mcpu` with Zig's CPU syntax, where `-` starts feature
subtraction, so `-mcpu=cortex-m0` is rejected as `unknown CPU: 'cortex'`, while
`-mcpu=cortex_m0` is correct.

## Output and exit codes

```
tests/compile/out/
  <target>/<name>.o                 compiled object per target x source
  logs/<target>/<name>.stdout.txt   raw compiler stdout
  logs/<target>/<name>.stderr.txt   raw compiler stderr
  zig-cache-global/ zig-cache-local/  redirected Zig caches
```

Every combination prints `OK <target> <name>.o` or `FAIL ...` followed by up to
ten `error:` lines (full output stays in the log). Exit codes:

- `0` â€” every combination compiled
- `1` â€” at least one combination failed
- `2` â€” usage / configuration error (missing source, missing Zig, ...)

## selftest.c coverage

- GNU `typeof`, GNU statement expressions
- `__attribute__((cleanup))`
- `__attribute__((naked))` with Thumb-1 compatible inline asm (`movs`, `bx`)
- `__attribute__((aligned(4)))` plus `_Static_assert`
- freestanding `<stdint.h>` / `<stddef.h>` / `<stdbool.h>` / `<stdatomic.h>`
- optional shimmed `<stdlib.h>` (malloc/free) via `.tools\tmp\shim`
- hard checks: `__thumb__`, `__ARM_ARCH >= 6`, `__STDC_HOSTED__ == 0`,
  32-bit pointers, `atomic_uint` size

## Verified results

Environment: Windows, PowerShell 5.1, Zig `0.14.0-dev.2456+a68119f8f`,
2026-12-13.

```text
.\tests\compile\matrix.ps1 -Sources selftest.c
...
[cortex-m0] arm-freestanding-eabi -mcpu=cortex_m0 -mthumb
  OK   cortex-m0      selftest.o
[cortex-m0plus] arm-freestanding-eabi -mcpu=cortex_m0plus -mthumb
  OK   cortex-m0plus  selftest.o
[cortex-m3] arm-freestanding-eabi -mcpu=cortex_m3 -mthumb
  OK   cortex-m3      selftest.o
[cortex-m4] arm-freestanding-eabihf -mcpu=cortex_m4 -mthumb
  OK   cortex-m4      selftest.o
[cortex-m7] arm-freestanding-eabihf -mcpu=cortex_m7 -mthumb
  OK   cortex-m7      selftest.o

RESULT: PASS - 5 of 5 combinations compiled (5 targets x 1 sources)
```

Object sanity check (ELF headers of the five `selftest.o` files): ELF32,
little-endian, `ET_REL`, `EM_ARM` (40), EABI v5; `e_flags` is `0x05000200`
(soft-float) for m0/m0plus/m3 and `0x05000400` (hard-float) for m4/m7. All five
selftest runs are warning-free under `-Wall -Wextra`.

Informational default run (`.\tests\compile\matrix.ps1`, no arguments) while the
`refactor/v2` branch was in flux: 28/30 combinations OK. `cortex-m0` and
`cortex-m0plus` failed on library code in `src/async_context.c:63` because the
inline asm uses `ldr r2, [r1, #132]` (Thumb-2-only offset > 124 for Thumb-1);
m3/m4/m7 accept it. That is a library ARMv6-M portability finding, not a harness
defect â€” the matrix correctly reported it and exited 1.


---

## ±¸×¢£¨2026-12-13 Ö÷ agent ÊÕÎ²£©

- README ÖÐ¼ÇÂ¼µÄ cortex-m0/cortex-m0plus Ê§°Ü£¨`ldr r2, [r1, #132]` ³¬ Thumb-1 Á¢¼´Êý·¶Î§£©ÒÑÓÉÖ÷ agent ÐÞ¸´£º
  ÄÚºË `AsyncKernel` ×Ö¶ÎÖØÅÅ£¬°Ñ»ã±à·ÃÎÊµÄ `running`/`stack_base`/`flags` ÒÆµ½Ç° 124 ×Ö½ÚÄÚ¡£
- ÐÞ¸´ºóÈ«Á¿¾ØÕó½á¹û£º**30 / 30 ×éºÏÍ¨¹ý**£¨5 Ä¿±ê ¡Á 6 Ô´ÎÄ¼þ£©¡£

