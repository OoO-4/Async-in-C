/*
 * stdlib.h - minimal freestanding shim for the QEMU library tests.
 * The test firmware provides malloc/free (bump allocator).
 */
#ifndef ASYNC_QEMU_STDLIB_SHIM_H
#define ASYNC_QEMU_STDLIB_SHIM_H

#include <stddef.h>

void *malloc(size_t size);
void free(void *ptr);

#endif
