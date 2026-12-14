#!/usr/bin/env python3
"""Generate the SVG diagrams in docs/images/ (no external dependencies).

Usage: python tools/gen_diagrams.py
The diagrams are plain SVG so they render in GitHub, VS Code and browsers.
"""
from __future__ import annotations

import html
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "docs" / "images"
OUT.mkdir(parents=True, exist_ok=True)

FONT = "'Microsoft YaHei','Segoe UI','Noto Sans CJK SC',Arial,sans-serif"
MONO = "'Cascadia Code','Consolas','DejaVu Sans Mono',monospace"
INK = "#1f2937"
MUTED = "#6b7280"
WHITE = "#ffffff"

# palette
HEAP_BG, HEAP_BD = "#fff7ed", "#fb923c"
STACK_BG, STACK_BD = "#eff6ff", "#3b82f6"
STATIC_BG, STATIC_BD = "#f5f3ff", "#8b5cf6"
TCB_BG, TCB_BD = "#fde68a", "#d97706"
AFRAME_BG, AFRAME_BD = "#bbf7d0", "#16a34a"
FFRAME_BG, FFRAME_BD = "#93c5fd", "#2563eb"
RTOS_BG, RTOS_BD = "#fce7f3", "#db2777"
NOHEAP_BG, NOHEAP_BD = "#f0fdf4", "#15803d"
BLUE_BG, BLUE_BD = "#dbeafe", "#1d4ed8"
GREEN_BG, GREEN_BD = "#dcfce7", "#15803d"


class Svg:
    def __init__(self, w: int, h: int, title: str, subtitle: str = ""):
        self.w, self.h = w, h
        self.parts: list[str] = []
        self.parts.append(
            f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" '
            f'viewBox="0 0 {w} {h}" role="img" aria-label="{html.escape(title, quote=True)}">'
        )
        self.parts.append(
            f'<defs>'
            f'<marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 0 1 L 10 5 L 0 9 z" fill="#475569"/></marker>'
            f'<marker id="arb" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 0 1 L 10 5 L 0 9 z" fill="#1d4ed8"/></marker>'
            f'<marker id="arg" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 0 1 L 10 5 L 0 9 z" fill="#15803d"/></marker>'
            f'<marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 0 1 L 10 5 L 0 9 z" fill="#be123c"/></marker>'
            f'<style>text{{font-family:{FONT};fill:{INK}}} .mono{{font-family:{MONO}}} .small{{font-size:12px;fill:{MUTED}}}</style>'
            f'</defs>'
        )
        self.rect(0, 0, w, h, fill="#f8fafc", stroke="none", rx=0)
        self.text(28, 38, title, size=25, weight="700")
        if subtitle:
            self.text(28, 63, subtitle, size=13, fill=MUTED)

    def raw(self, s: str):
        self.parts.append(s)

    def rect(self, x, y, w, h, fill=WHITE, stroke="#cbd5e1", rx=10, sw=1.5, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.raw(
            f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" '
            f'stroke="{stroke}" stroke-width="{sw}"{d}/>'
        )

    def text(self, x, y, s, size=14, fill=INK, weight="400", anchor="start", mono=False, cls=""):
        c = f' class="{cls}"' if cls else ""
        f = FONT if not mono else MONO
        self.raw(
            f'<text x="{x}" y="{y}" font-family="{f}" font-size="{size}" fill="{fill}" '
            f'font-weight="{weight}" text-anchor="{anchor}"{c}>{html.escape(str(s))}</text>'
        )

    def lines(self, x, y, lines, size=13, fill=INK, lh=18, weight="400", mono=False, anchor="start"):
        for i, s in enumerate(lines):
            self.text(x, y + i * lh, s, size=size, fill=fill, weight=weight, anchor=anchor, mono=mono)

    def box(self, x, y, w, h, title, body=(), fill=WHITE, stroke="#cbd5e1", title_size=13,
            body_size=12, mono_body=False, dash=None, tcolor=INK):
        self.rect(x, y, w, h, fill=fill, stroke=stroke, rx=9, dash=dash)
        if title:
            self.text(x + 10, y + 20, title, size=title_size, weight="700", fill=tcolor)
        if body:
            self.lines(x + 10, y + 39, body, size=body_size, fill=INK, lh=16, mono=mono_body)

    def panel(self, x, y, w, h, title, fill=WHITE, stroke="#cbd5e1", sub=""):
        self.rect(x, y, w, h, fill=fill, stroke=stroke, rx=14)
        self.text(x + 16, y + 28, title, size=17, weight="700")
        if sub:
            self.text(x + 16, y + 48, sub, size=12, fill=MUTED)

    def arrow(self, x1, y1, x2, y2, color="#475569", marker="ar", dash=None, sw=2, label=None, lx=None, ly=None, lsize=11):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        self.raw(
            f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{color}" stroke-width="{sw}" '
            f'marker-end="url(#{marker})"{d}/>'
        )
        if label:
            self.text(lx if lx is not None else (x1 + x2) / 2, ly if ly is not None else (y1 + y2) / 2 - 6,
                      label, size=lsize, fill=color, anchor="middle")

    def path(self, d, color="#475569", marker="ar", dash=None, sw=2):
        da = f' stroke-dasharray="{dash}"' if dash else ""
        self.raw(
            f'<path d="{d}" fill="none" stroke="{color}" stroke-width="{sw}" marker-end="url(#{marker})"{da}/>'
        )

    def diamond(self, cx, cy, w, h, lines, fill="#fef9c3", stroke="#ca8a04"):
        pts = f"{cx},{cy-h/2} {cx+w/2},{cy} {cx},{cy+h/2} {cx-w/2},{cy}"
        self.raw(f'<polygon points="{pts}" fill="{fill}" stroke="{stroke}" stroke-width="1.5"/>')
        start = cy - (len(lines) - 1) * 9
        for i, s in enumerate(lines):
            self.text(cx, start + i * 18, s, size=12, weight="600", anchor="middle")

    def finish(self, path: pathlib.Path):
        self.parts.append("</svg>")
        path.write_text("\n".join(self.parts), encoding="utf-8")
        print(f"wrote {path.relative_to(ROOT)} ({path.stat().st_size} bytes)")


def mem_layout():
    s = Svg(1540, 1000, "Async-in-C 内存模型：帧与 TCB 放在哪里",
            "v0.2.10 · STM32H750 64 MHz · N=4 / size64 / depth1（同功能链式 A/B 数据）")
    y0, h = 88, 820
    # ---------------- Async ----------------
    s.panel(24, y0, 476, h, "Async（任意挂起：帧在 Heap）", fill="#f8fbff", stroke="#93c5fd",
            sub="Async_TaskCreate · TCB 40 B + 每层帧在 AXI heap")
    hx, sx = 44, 286
    s.rect(hx, y0 + 68, 218, 610, fill=HEAP_BG, stroke=HEAP_BD, rx=10)
    s.text(hx + 12, y0 + 88, "AXI SRAM Heap", size=13, weight="700", fill="#9a3412")
    s.box(hx + 14, y0 + 100, 190, 46, "控制任务 TCB + 帧", ["基线 B = 152 B（N≥2）"], fill=TCB_BG, stroke=TCB_BD)
    by = y0 + 162
    for i in range(4):
        s.box(hx + 14, by, 190, 28, f"A{i} TCB 40 B", [], fill=TCB_BG, stroke=TCB_BD, title_size=12)
        s.box(hx + 14, by + 32, 190, 34, f"A{i} 帧 160 B + 8 B 头", [], fill=AFRAME_BG, stroke=AFRAME_BD, title_size=12)
        by += 78
    s.text(hx + 12, by + 22, "heap peak = 984 B", size=14, weight="700", fill="#b91c1c")
    s.text(hx + 12, by + 42, "结束后 current = 152 B", size=12, fill=MUTED)

    s.rect(sx, y0 + 68, 196, 610, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.text(sx + 12, y0 + 88, "共享栈（MSP）", size=13, weight="700", fill="#1e40af")
    s.text(sx + 12, y0 + 106, "stack_base 0x2407FFD0", size=11, mono=True, fill=MUTED)
    s.box(sx + 14, y0 + 124, 168, 74, "控制/入口临时帧", ["Async 入口用栈", "随后 SP 回 stack_base"], fill="#dbeafe", stroke=BLUE_BD, title_size=12)
    s.box(sx + 14, y0 + 214, 168, 86, "运行中调用 / ISR", ["共享栈只承载当前", "运行任务与中断"], fill="#e0f2fe", stroke="#0284c7", title_size=12)
    s.text(sx + 12, y0 + 350, "水位 = 176 B", size=14, weight="700", fill="#1d4ed8")
    s.text(sx + 12, y0 + 370, "不随 N 增长", size=12, fill=MUTED)
    s.text(sx + 12, y0 + 410, "每任务:", size=12, weight="700")
    s.lines(sx + 12, y0 + 430, ["TCB 40", "+ 帧 168", "= 208 B"], size=12, lh=18)
    s.text(sx + 12, y0 + 520, "退出顺序任意", size=12, fill=MUTED)
    s.text(sx + 12, y0 + 538, "（等待/唤醒等）", size=12, fill=MUTED)

    # ---------------- AsyncFast ----------------
    s.panel(512, y0, 500, h, "AsyncFast + Async_TaskCreateFast（帧/TCB 在 Stack）", fill="#f7fef9", stroke="#86efac",
            sub="入口 wrapper 定义 TCB；协程宏只定义每层 scope/帧")
    hx2, sx2 = 532, 752
    s.rect(hx2, y0 + 68, 200, 610, fill=HEAP_BG, stroke=HEAP_BD, rx=10)
    s.text(hx2 + 12, y0 + 88, "AXI SRAM Heap", size=13, weight="700", fill="#9a3412")
    s.box(hx2 + 14, y0 + 104, 172, 58, "临时 bootstrap TCB", ["40 B；任务开始时", "迁移并释放"], fill=TCB_BG, stroke=TCB_BD, title_size=12)
    s.text(hx2 + 12, y0 + 190, "稳态 heap = B", size=14, weight="700", fill="#b91c1c")
    s.text(hx2 + 12, y0 + 210, "链式 peak = B+40 = 192 B", size=12, fill=MUTED)
    s.text(hx2 + 12, y0 + 248, "若一次性创建 N 个", size=12, weight="700")
    s.lines(hx2 + 12, y0 + 268, ["任务再运行，peak", "仍含 N 个临时 TCB", "（B+N×40）"], size=12, lh=18)
    s.text(hx2 + 12, y0 + 350, "无 Async 帧", size=12, fill=MUTED)
    s.text(hx2 + 12, y0 + 368, "无持久堆 TCB", size=12, fill=MUTED)

    s.rect(sx2, y0 + 68, 240, 610, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.text(sx2 + 12, y0 + 88, "共享栈（MSP）", size=13, weight="700", fill="#1e40af")
    s.text(sx2 + 12, y0 + 106, "stack_base 0x2407FFD0", size=11, mono=True, fill=MUTED)
    # nested frames, F0 outermost top, F3 innermost bottom
    fy = y0 + 124
    for i in range(4):
        s.box(sx2 + 14, fy, 212, 58, f"F{i} 入口 wrapper 帧 + 帧", ["TCB 32 B + 任务帧 160 B"], fill=FFRAME_BG if i else "#bfdbfe", stroke=FFRAME_BD, title_size=12)
        fy += 66
    s.text(sx2 + 12, y0 + 420, "stack 水位 = 872 B", size=14, weight="700", fill="#1d4ed8")
    s.text(sx2 + 12, y0 + 440, "每任务 ≈ +192 B", size=12, fill=MUTED)
    s.text(sx2 + 12, y0 + 480, "进入顺序 F0→F3", size=12)
    s.text(sx2 + 12, y0 + 498, "退出顺序 F3→F0（LIFO）", size=12)
    s.text(sx2 + 12, y0 + 540, "外层可在内层存活时运行/挂起，", size=12, fill=MUTED)
    s.text(sx2 + 12, y0 + 558, "但不得提前返回", size=12, fill=MUTED)
    s.text(sx2 + 12, y0 + 596, "heap 差 792 B（4 帧+TCB）", size=11, fill="#b91c1c")

    # ---------------- FreeRTOS ----------------
    s.panel(1028, y0, 488, h, "FreeRTOS 对照（私有栈 Heap，MSP 另计）", fill="#fffafc", stroke="#f9a8d4",
            sub="heap_4；worker 用 PSP 私有栈；本机 N=4 实测")
    hx3, sx3 = 1048, 1276
    s.rect(hx3, y0 + 68, 212, 610, fill=HEAP_BG, stroke=HEAP_BD, rx=10)
    s.text(hx3 + 12, y0 + 88, "Heap（heap_4）", size=13, weight="700", fill="#9a3412")
    s.box(hx3 + 14, y0 + 102, 184, 54, "控制 / idle / boot", ["TCB + 私有栈"], fill=RTOS_BG, stroke=RTOS_BD, title_size=12)
    by = y0 + 170
    for i in range(4):
        s.box(hx3 + 14, by, 184, 46, f"W{i} TCB + 私有栈", ["约 792 B / 任务"], fill=RTOS_BG, stroke=RTOS_BD, title_size=12)
        by += 54
    s.text(hx3 + 12, by + 20, "heap used = 5400 B", size=14, weight="700", fill="#b91c1c")
    s.text(hx3 + 12, by + 40, "含 worker 栈/TCB/idle", size=12, fill=MUTED)
    s.text(hx3 + 12, by + 70, "worker 栈分配 176 words", size=12)
    s.text(hx3 + 12, by + 88, "high-water 134 words（剩余）", size=12)

    s.rect(sx3, y0 + 68, 216, 610, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.text(sx3 + 12, y0 + 88, "主栈 MSP", size=13, weight="700", fill="#1e40af")
    s.box(sx3 + 14, y0 + 110, 188, 82, "ISR / 异常", ["稳态水位 = 88 B", "所有配置相同"], fill="#dbeafe", stroke=BLUE_BD, title_size=12)
    s.text(sx3 + 12, y0 + 222, "worker 不在 MSP 上运行", size=12, weight="700")
    s.lines(sx3 + 12, y0 + 244, ["worker 使用 PSP", "栈内存来自 heap", "因此不能把 88 B", "与 Async 共享栈 176 B", "直接当作同类 stack 比较"], size=12, lh=18)
    s.text(sx3 + 12, y0 + 360, "合计口径：", size=12, weight="700")
    s.lines(sx3 + 12, y0 + 380, ["heap 5400", "+ MSP 88", "= 5488 B"], size=12, lh=18)
    s.text(sx3 + 12, y0 + 470, "Async 合计 1160 B", size=12, fill="#1d4ed8")
    s.text(sx3 + 12, y0 + 490, "AsyncFast 合计 1064 B", size=12, fill="#15803d")

    # bottom notes
    s.rect(24, 924, 1492, 58, fill="#ffffff", stroke="#cbd5e1", rx=10)
    s.text(40, 948, "关键：Async 的共享栈是任务运行栈（含 ISR），AsyncFast 的 TCB 也在入口 wrapper 栈帧；FreeRTOS 的 worker 栈在 heap。", size=13, weight="700")
    s.text(40, 969, "Async：heap 984 / stack 176；AsyncFast：heap 192 / stack 872；FreeRTOS：heap 5400（含 worker 栈）+ MSP 88；无堆模式见下一张图。", size=12, fill=MUTED)
    s.finish(OUT / "memory-layout.svg")


def heap_less():
    s = Svg(1380, 820, "完全无堆内存模型（ASYNC_ENABLE_HEAP=0）",
            "AsyncFast + 静态 bootstrap + 入口 wrapper 栈 TCB；malloc/free 从不调用")
    y0 = 88
    cols = [
        (24, "入口任务：Async_Start(entry)",
         "Async_Start 使用内部静态入口 bootstrap",
         ["静态 BSS：", "entry_bootstrap", "（AsyncTcbStorage）"],
         "入口 wrapper 帧：", "AsyncFastTaskStartup", "TCB 32 B + entry 帧"),
        (466, "子任务：Async_TaskCreateFastStatic(&boot, fn)",
         "静态 bootstrap 只用于启动前，任务开始后可复用",
         ["静态 BSS：", "g_boot[0..n]", "（AsyncTcbStorage）"],
         "入口 wrapper 帧：", "TCB 32 B + worker 帧", "Fast LIFO 管理"),
        (908, "静态/裸入口：Async_TaskCreateStatic(&tcb, fn)",
         "静态 TCB 直接驻留；裸汇编任务入口允许无 C 帧",
         ["静态 BSS：", "g_boot[2]", "（TCB 长期驻留）"],
         "共享栈：", "worker 帧 / naked 帧", "无入口 wrapper TCB"),
    ]
    for i, (x, title, sub, sb, st1, st2, st3) in enumerate(cols):
        s.panel(x, y0, 420, 600, title, fill="#f8fafc", stroke="#cbd5e1", sub=sub)
        # static block
        s.rect(x + 18, y0 + 72, 384, 132, fill=STATIC_BG, stroke=STATIC_BD, rx=10)
        s.text(x + 32, y0 + 94, "静态 BSS（不调用 malloc）", size=13, weight="700", fill="#5b21b6")
        s.lines(x + 32, y0 + 118, sb, size=13, lh=20, mono=True)
        # arrow static -> stack
        s.arrow(x + 210, y0 + 206, x + 210, y0 + 252, color="#7c3aed", marker="ar")
        s.text(x + 222, y0 + 234, "启动前 bootstrap → 入口栈 TCB" if i != 2 else "静态 TCB 直接使用", size=11, fill="#6d28d9")
        # stack block
        s.rect(x + 18, y0 + 256, 384, 224, fill=STACK_BG, stroke=STACK_BD, rx=10)
        s.text(x + 32, y0 + 278, "共享栈（MSP）", size=13, weight="700", fill="#1e40af")
        s.box(x + 36, y0 + 294, 348, 70, st1, [st2, st3], fill=FFRAME_BG if i != 2 else "#e0e7ff", stroke=FFRAME_BD, title_size=13)
        if i == 0:
            s.box(x + 36, y0 + 380, 348, 68, "entry 任务帧", ["AsyncFast + 等待/创建子任务"], fill=AFRAME_BG, stroke=AFRAME_BD, title_size=13)
        elif i == 1:
            s.box(x + 36, y0 + 380, 348, 68, "worker 帧（逐个创建/等待）", ["Async_Yield ×5；LIFO 退出"], fill=AFRAME_BG, stroke=AFRAME_BD, title_size=13)
        else:
            s.box(x + 36, y0 + 380, 348, 68, "naked_task / worker 帧", ["裸汇编入口返回即退出；无 C 帧"], fill="#e0e7ff", stroke="#4f46e5", title_size=13)
        # heap block
        s.rect(x + 18, y0 + 496, 384, 82, fill=NOHEAP_BG, stroke=NOHEAP_BD, rx=10)
        s.text(x + 32, y0 + 522, "Heap：0 B", size=15, weight="700", fill="#166534")
        s.text(x + 32, y0 + 546, "malloc/free 若被调用立即失败；无 Async 帧", size=12, fill="#166534")

    s.rect(24, 708, 1332, 86, fill="#ffffff", stroke="#cbd5e1", rx=10)
    s.text(40, 734, "无堆回归：tests\\qemu\\an385_lib\\run.ps1 -NoHeap", size=14, weight="700", mono=True)
    s.text(40, 758, "NOHEAP-PASS done=4 yields=15：入口 FastStatic + 2 个 FastStatic worker + 1 个静态 TCB worker + 1 个裸汇编入口（naked_task）；malloc/free 从未调用。", size=12.5)
    s.text(40, 779, "限制：Async 帧迁移不可用；AsyncFast 仍要求 LIFO，不能同时挂起多个同级 fast 任务；FastStatic 的 bootstrap 存储需覆盖到任务开始执行（之后可复用）。", size=12, fill=MUTED)
    s.finish(OUT / "heap-less-memory.svg")


def lifecycle():
    s = Svg(1580, 940, "任务生命周期与内存动作：Async vs AsyncFast",
            "从创建到回收；颜色：橙色=Heap/TCB，绿色=Async 帧，蓝色=AsyncFast/共享栈")
    # lane headers
    s.rect(24, 88, 1532, 356, fill="#f8fbff", stroke="#bfdbfe", rx=14)
    s.text(42, 112, "Async（任意挂起 / 任意退出顺序）", size=17, weight="700", fill="#1d4ed8")
    s.rect(24, 468, 1532, 420, fill="#f7fef9", stroke="#bbf7d0", rx=14)
    s.text(42, 492, "AsyncFast（共享栈；进入/退出 LIFO）", size=17, weight="700", fill="#15803d")

    def state(x, y, w, title, body, fill, stroke, num):
        s.rect(x, y, w, 126, fill=fill, stroke=stroke, rx=12)
        s.raw(f'<circle cx="{x+18}" cy="{y+20}" r="12" fill="{stroke}"/>')
        s.text(x + 18, y + 25, str(num), size=12, fill="#fff", weight="700", anchor="middle")
        s.text(x + 38, y + 26, title, size=14, weight="700")
        s.lines(x + 12, y + 52, body, size=12, lh=17)

    # Async row
    y = 140
    xs = [42, 348, 654, 960, 1266]
    w = 270
    states = [
        ("Async_TaskCreate(fn)", ["malloc TCB 40 B（heap）", "插入就绪队列 READY", "TSK: heap=1"], "#fef3c7", TCB_BD),
        ("Async 宏入口", ["测当前 SP；malloc 精确帧", "payload 160 B + 8 B 头", "拷贝后 SP = stack_base"], "#dcfce7", AFRAME_BD),
        ("运行 / Yield / Wait", ["帧留在 heap（持久）", "共享栈只承载当前调用", "多任务可任意挂起/退出"], "#dbeafe", BLUE_BD),
        ("Async 宏退出", ["帧拷回原栈位置", "free 堆帧；恢复 FP/SP", "局部变量/RET 正常"], "#dcfce7", AFRAME_BD),
        ("TaskExit", ["free 堆 TCB", "current 回到基线", "stack_base 不变"], "#fef3c7", TCB_BD),
    ]
    for i, (t, b, f, st) in enumerate(states):
        state(xs[i], y, w, t, b, f, st, i + 1)
        if i:
            s.arrow(xs[i - 1] + w, y + 63, xs[i], y + 63, color="#1d4ed8", marker="arb")
    s.text(42, 310, "每层 Async 嵌套：宏定义 AsyncCoroutineScope；帧各自独立分配；TCB 仍每任务一个（heap）。", size=13, weight="600", fill="#1e3a8a")
    s.text(42, 336, "释放顺序不受限制；等待/唤醒由调度器管理；栈水位不随任务数增长（帧已迁出）。", size=12, fill=MUTED)
    s.text(42, 378, "TCB 位置：Heap", size=12, weight="700", fill="#9a3412")
    s.text(250, 378, "每层帧：Heap（独立 malloc）", size=12, weight="700", fill="#166534")
    s.text(600, 378, "共享栈：仅运行中调用 / ISR", size=12, weight="700", fill="#1e40af")

    # Fast row
    y2 = 520
    states2 = [
        ("Async_TaskCreateFast(fn)", ["临时 heap TCB 40 B", "或 FastStatic：static bootstrap", "TSK: stack=0；READY"], "#fef3c7", TCB_BD),
        ("AsyncFastTaskStartup", ["入口 wrapper 栈帧定义 TCB 32 B", "迁移 bootstrap；释放旧堆 TCB", "naked task entry 也可用"], "#dbeafe", FFRAME_BD),
        ("AsyncFast 宏 / 运行", ["宏只定义每层 scope；帧留栈", "TCB 在入口 wrapper，嵌套层共享", "外层可运行/挂起，不可提前返回"], "#dbeafe", FFRAME_BD),
        ("ExitFast", ["检查 fast_top == scope", "恢复 stack_base / fast_top", "栈 TCB 在帧回收前仍有效"], "#dcfce7", AFRAME_BD),
        ("ExitCurrentFastTask", ["切换到下一任务", "不 free 栈 TCB", "入口 wrapper/TCB 随栈回收"], "#dcfce7", AFRAME_BD),
    ]
    for i, (t, b, f, st) in enumerate(states2):
        state(xs[i], y2, w, t, b, f, st, i + 1)
        if i:
            s.arrow(xs[i - 1] + w, y2 + 63, xs[i], y2 + 63, color="#15803d", marker="arg")
    s.text(42, 690, "TCB 位置：入口 wrapper 栈帧（每任务一次，32 B）", size=12, weight="700", fill="#1e40af")
    s.text(500, 690, "每层帧：共享栈（AsyncFast 宏只定义 scope）", size=12, weight="700", fill="#1e40af")
    s.text(950, 690, "Heap：仅创建瞬间临时 TCB；稳态 0", size=12, weight="700", fill="#9a3412")
    s.text(42, 716, "Fast LIFO：后进入先退出；退出检查 fast_top；多个同级 fast 任务不能同时挂起（需链式嵌套或逐个创建/等待）。", size=12.5, fill="#7f1d1d")
    s.text(42, 742, "无堆（ASYNC_ENABLE_HEAP=0）：Async_TaskCreateFastStatic(&boot, fn) 用静态 bootstrap → 入口 wrapper TCB；Async_Start 用内部静态入口 bootstrap。", size=12.5, fill="#166534")
    s.text(42, 768, "裸汇编入口：fn 可以是 naked 函数（无 C 帧）；wrapper 调用后返回即退出任务；需要 Yield/Wait 时使用 AsyncFast C 函数。", size=12.5, fill="#166534")
    s.text(42, 800, "本地/无堆实测：NOHEAP-PASS done=4 yields=15；同功能链式 N=4：Async heap 984 / stack 176；AsyncFast heap 192 / stack 872。", size=12, fill=MUTED)
    s.finish(OUT / "task-lifecycle.svg")


def task_flow():
    s = Svg(1540, 920, "任务流程：同功能链式 A/B 与 2N 同时挂起交替",
            "N=4、size64、depth1；mismatch=0、stack_base 前/后一致、两轮栈水位相同")
    # left panel: chain A/B
    s.panel(24, 88, 742, 800, "A. 同功能链式 A/B：唯一差别是帧/TCB 在 heap 还是 stack",
            fill="#f8fbff", stroke="#93c5fd", sub="task(i) 创建 task(i+1) 后等待；全部 N 个同时挂起，再 LIFO 退出")
    # fast chain stack ladder
    s.text(44, 164, "AsyncFast（Async_TaskCreateFast）", size=14, weight="700", fill="#15803d")
    s.rect(44, 176, 320, 262, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.text(56, 198, "共享栈：F0 → F3 嵌套帧", size=12, weight="700", fill="#1e40af")
    for i in range(4):
        yy = 210 + i * 54
        s.box(58, yy, 292, 46, f"F{i} frame 160 B + TCB 32 B", [], fill=FFRAME_BG if i else "#bfdbfe", stroke=FFRAME_BD, title_size=12)
    s.text(56, 430, "stack 水位 872 B", size=12, weight="700", fill="#1d4ed8")
    # arrows create/free
    s.arrow(380, 230, 380, 350, color="#15803d", marker="arg")
    s.text(390, 260, "创建顺序", size=11, fill="#15803d")
    s.text(390, 276, "F0→F1→F2→F3", size=11, fill="#15803d")
    s.arrow(450, 350, 450, 230, color="#be123c", marker="arr")
    s.text(460, 278, "退出顺序", size=11, fill="#be123c")
    s.text(460, 294, "F3→F2→F1→F0", size=11, fill="#be123c")
    s.box(530, 176, 214, 100, "AsyncFast Heap", ["临时 TCB 40 B", "peak = B+40 = 192 B", "结束 current = 152 B"], fill=HEAP_BG, stroke=HEAP_BD, title_size=13)
    s.text(530, 300, "4 个 TCB 全在栈", size=12, fill="#166534")
    s.text(530, 320, "帧 160 B ×4 在栈", size=12, fill="#166534")

    # Async chain
    s.text(44, 486, "Async（Async_TaskCreate）", size=14, weight="700", fill="#1d4ed8")
    s.rect(44, 498, 320, 130, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.text(56, 520, "共享栈：仅控制/入口临时帧", size=12, weight="700", fill="#1e40af")
    s.box(58, 532, 292, 42, "控制/入口帧 176 B（不随 N 增长）", [], fill="#dbeafe", stroke=BLUE_BD, title_size=12)
    s.rect(44, 646, 320, 160, fill=HEAP_BG, stroke=HEAP_BD, rx=10)
    s.text(56, 668, "Heap：A0..A3 各 TCB 40 B + 帧 160+8 B", size=12, weight="700", fill="#9a3412")
    for i in range(4):
        s.box(58 + (i % 2) * 150, 680 + (i // 2) * 52, 140, 46, f"A{i} TCB+frame", ["40 + 168 B"], fill=AFRAME_BG, stroke=AFRAME_BD, title_size=12)
    s.text(56, 792, "heap peak 984 B；stack 176 B", size=12, weight="700", fill="#b91c1c")
    s.arrow(380, 720, 380, 780, color="#1d4ed8", marker="arb")
    s.text(390, 740, "全部挂起", size=11, fill="#1d4ed8")
    s.text(390, 756, "帧在 heap", size=11, fill="#1d4ed8")

    # comparison table right side
    s.box(530, 498, 214, 200, "实测对比（N=4）", ["Async:", "  heap 984 / stack 176", "AsyncFast:", "  heap 192 / stack 872", "heap 差 792 B", "stack 差 696 B"], fill="#ffffff", stroke="#94a3b8", title_size=13)
    s.text(530, 730, "F0 退出前 F1..F3 必须已退出；", size=11.5, fill=MUTED)
    s.text(530, 748, "否则 ExitFast panic。", size=11.5, fill=MUTED)
    s.text(530, 774, "F0 可在内层存活时先运行/挂起，", size=11.5, fill=MUTED)
    s.text(530, 792, "但不能提前返回。", size=11.5, fill=MUTED)

    # right panel: alternate
    s.panel(786, 88, 730, 800, "B. 2N 同时挂起 + 交替退出（-Alternate）",
            fill="#fffafc", stroke="#f9a8d4", sub="先建 Fast 嵌套链 F0..F3，再在边界下建 Async A0..A3；全部同时挂起")
    s.text(806, 164, "1) 建立 Fast 链（逐个进入并挂起）", size=13, weight="700", fill="#15803d")
    s.rect(806, 176, 330, 130, fill=STACK_BG, stroke=STACK_BD, rx=10)
    s.box(820, 190, 302, 40, "F0 frame + TCB 32 B", [], fill=FFRAME_BG, stroke=FFRAME_BD, title_size=12)
    s.box(820, 236, 302, 40, "F1 frame + TCB 32 B", [], fill=FFRAME_BG, stroke=FFRAME_BD, title_size=12)
    s.text(820, 296, "… F2、F3 依次嵌套在下方", size=11.5, fill="#1e40af")
    s.text(1156, 190, "F0", size=13, weight="700")
    s.text(1156, 236, "F1", size=13, weight="700")
    s.text(1156, 280, "F2", size=13, weight="700")
    s.text(1156, 300, "F3", size=13, weight="700")

    s.text(806, 350, "2) 在 Fast 边界下创建 Async（帧 heap）", size=13, weight="700", fill="#1d4ed8")
    s.rect(806, 362, 330, 118, fill=HEAP_BG, stroke=HEAP_BD, rx=10)
    for i in range(4):
        s.box(820 + (i % 2) * 152, 374 + (i // 2) * 48, 142, 46, f"A{i} TCB+frame", ["40 + 168 B"], fill=AFRAME_BG, stroke=AFRAME_BD, title_size=12)
    s.text(820, 472, "A0..A3 全部挂起；Fast 帧在上、Async 帧在 heap", size=11, fill="#9a3412")

    s.text(806, 520, "3) 非 FIFO：F0 先运行再挂起（不退出）", size=13, weight="700", fill="#7c2d12")
    s.box(806, 532, 330, 64, "Notify F0", ["F0 运行 → 重新挂起；fast_early 计数", "不能返回（内层 F1..F3 仍存活）"], fill="#fff7ed", stroke="#fdba74", title_size=13)

    s.text(806, 634, "4) 交替退出（每轮）", size=13, weight="700", fill="#be123c")
    seq = ["A0", "F3", "A1", "F2", "A2", "F1", "A3", "F0"]
    for i, name in enumerate(seq):
        xx = 806 + i * 82
        col = "#dcfce7" if name.startswith("A") else "#dbeafe"
        bd = AFRAME_BD if name.startswith("A") else FFRAME_BD
        s.box(xx, 648, 68, 38, name, [], fill=col, stroke=bd, title_size=13)
        if i:
            s.arrow(xx - 14, 667, xx, 667, color="#475569", marker="ar", sw=1.5)
    s.text(806, 714, "Async 与 Fast 交替退出；Fast 必须 F3→F2→F1→F0", size=11.5, fill=MUTED)

    s.box(806, 742, 330, 112, "实测（N=4）", ["baseline/current = 192 B", "peak 992 B（理论 B+N×(136+S)）", "stack 904 B（r1=r2）", "mismatch 0；2 轮分配 26 次"], fill="#ffffff", stroke="#94a3b8", title_size=13)
    s.box(1156, 742, 330, 112, "N=1/2/4/8", ["peak 384/592/992/1792", "stack 352/536/904/1640", "Fast TCB 在入口 wrapper 栈帧", "heap 仅瞬时 40 B 临时 TCB"], fill="#ffffff", stroke="#94a3b8", title_size=13)
    s.finish(OUT / "task-flow.svg")


def api_decision():
    s = Svg(1320, 930, "API 选择：Async / AsyncFast / 静态 / 无堆",
            "先看能否用堆，再看是否需要任意挂起/退出；AsyncFast 必须满足 LIFO")
    s.box(520, 82, 280, 52, "需要创建任务", ["按下面的判断选 API"], fill="#e0f2fe", stroke="#0284c7", title_size=15)
    s.arrow(660, 134, 660, 160, marker="ar")
    s.diamond(660, 205, 360, 96, ["允许 malloc / free？", "ASYNC_ENABLE_HEAP=1 ?"], fill="#fef9c3", stroke="#ca8a04")
    # no -> heap-less (left)
    s.arrow(480, 205, 330, 205, color="#15803d", marker="arg")
    s.text(405, 191, "否 / 无堆", size=12, fill="#15803d", anchor="middle")
    s.box(30, 138, 300, 172, "无堆路径（ASYNC_ENABLE_HEAP=0）",
          ["AsyncFast + FastStatic/Static", "Async_TaskCreateFastStatic(&boot, fn)", "Async_TaskCreateStatic(&tcb, fn)",
           "Async_Start 用静态入口 bootstrap", "不可用 Async 帧；入口可裸汇编"],
          fill=NOHEAP_BG, stroke=NOHEAP_BD, title_size=14)
    s.box(30, 326, 300, 86, "无堆验证", ["run.ps1 -NoHeap → NOHEAP-PASS", "malloc/free 调用即失败", "Fast LIFO；逐个创建/等待"],
          fill="#ffffff", stroke="#94a3b8", title_size=13)
    # yes -> diamond2
    s.arrow(660, 253, 660, 290, marker="ar")
    s.text(674, 276, "是", size=12)
    s.diamond(660, 345, 430, 110, ["需要多个任务同时任意挂起、", "任意顺序退出/长时间等待？"], fill="#e0f2fe", stroke="#0284c7")
    # yes -> Async (left, then down into box)
    s.path("M 445 345 L 360 345 L 360 430 L 330 430", color="#1d4ed8", marker="arb")
    s.text(388, 331, "是", size=12, fill="#1d4ed8", anchor="middle")
    s.box(30, 430, 300, 170, "Async", ["Async_TaskCreate(fn)", "Async 函数：每层独立 malloc 帧",
          "TCB 40 B + 帧在 heap", "共享栈仅当前调用/ISR", "任意挂起/任意退出顺序"],
          fill="#f8fbff", stroke=BLUE_BD, title_size=15)
    s.box(30, 620, 300, 96, "实测（N=4 size64）", ["heap 984 / stack 176", "合计 1160 B", "链式/乱序退出均稳定"],
          fill="#ffffff", stroke="#94a3b8", title_size=13)
    # no -> diamond3
    s.arrow(660, 400, 660, 450, marker="ar")
    s.text(674, 428, "否（短小 / 嵌套 LIFO）", size=12)
    s.diamond(660, 510, 390, 100, ["TCB 也放栈？", "（无持久堆 TCB）"], fill="#f0fdf4", stroke="#15803d")
    # yes -> Fast (down to Fast box at x470)
    s.arrow(685, 560, 685, 630, color="#15803d", marker="arg")
    s.text(697, 600, "是", size=12, fill="#15803d")
    s.box(470, 630, 430, 160, "AsyncFast + Async_TaskCreateFast", ["Async_TaskCreateFast(fn) → 入口 wrapper 栈 TCB",
          "AsyncFast 宏只定义每层 scope；帧留共享栈", "heap：仅创建瞬间临时 TCB；稳态 0",
          "必须 LIFO；不能同时挂起多个同级 fast", "N=4：heap 192 / stack 872"],
          fill="#f7fef9", stroke="#15803d", title_size=15)
    # no -> Static (right)
    s.arrow(855, 510, 930, 510, color="#475569", marker="ar")
    s.text(892, 496, "否", size=12)
    s.box(930, 430, 360, 170, "堆 / 静态 TCB + AsyncFast", ["Async_TaskCreate(fn) → 堆 TCB",
          "或 Async_TaskCreateStatic(&tcb, fn)", "AsyncFast 帧仍在共享栈", "仍须 LIFO；无入口 wrapper TCB",
          "静态 TCB 也可用于 Async 任务"], fill="#f8fafc", stroke="#94a3b8", title_size=15)
    s.box(930, 620, 360, 96, "注意", ["入口 wrapper TCB 只在 FastStatic/Fast 路径", "普通创建 AsyncFast 也能跑，但 TCB 在 heap",
          "需要 TCB 栈上 → 用 Fast 创建接口"], fill="#ffffff", stroke="#94a3b8", title_size=13)
    s.rect(30, 816, 1260, 82, fill="#ffffff", stroke="#cbd5e1", rx=10)
    s.text(46, 842, "三条规则：", size=14, weight="700")
    s.text(46, 864, "1) Async 帧在 heap，共享栈水位不随 N 增长；AsyncFast 帧/TCB 在共享栈，heap 只留瞬时 TCB。", size=12.5)
    s.text(46, 884, "2) AsyncFast 必须后进先出；外层可在内层存活时运行/挂起但不能返回。需要独立挂起/任意退出选 Async。", size=12.5)
    s.finish(OUT / "api-decision.svg")


if __name__ == "__main__":
    mem_layout()
    heap_less()
    lifecycle()
    task_flow()
    api_decision()
