/**
 * @file fp_probe.c
 * @brief 帧指针寻址探针（编译期检查用，不参与库构建）。
 *
 * 用于验证编译器在 -fno-omit-frame-pointer 下是否真的用 r7 访问局部变量：
 * 编译为汇编后统计 `[r7, #...]` 与 `[sp, #...]` 的内存访问条数。
 * 结论见 docs/TOOLS.md "帧指针约束实测"。
 */
#include <stddef.h>

typedef struct {
    int a;
    int b;
    int c;
} ProbeCtx;

extern void probe_use(void *p, void *q);

int probe_frame_pointer(const ProbeCtx *ctx, int seed)
{
    int local1 = ctx->a + seed;
    int local2 = ctx->b - seed;
    char buffer[32];

    for (int i = 0; i < 32; ++i) {
        buffer[i] = (char)(i + local1);
    }
    /* 不可内联的调用：局部变量必须活过调用点 */
    probe_use(&local1, buffer);
    probe_use(&local2, &buffer[3]);
    probe_use(&buffer[7], &local1);

    return local1 + local2 + ctx->c + buffer[5];
}
