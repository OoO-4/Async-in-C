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


def memory_snapshots():
    s = Svg(1700, 1200, "实测内存快照：outer → inner → 普通 helper（Async vs AsyncFast）",
            "H750 64 MHz · RAM 加载 · 同一函数体分别编译为 Async / AsyncFast；地址为实测值；颜色=heap/stack/TCB")
    # top: scheduler / new flow
    s.text(35, 104, "调度器入口 / 新执行流（S0→S2，实测）", size=14, weight="700")
    s.box(35, 116, 500, 86, "S0  main 启动前",
          ["SP=0x2407FFE8  FP=0x2407FFE8", "heap=0 B；stack_top=0x24080000", "尚未创建任务；stack_base 未建立"],
          fill="#f8fafc", stroke="#94a3b8", title_size=13)
    s.box(555, 116, 525, 86, "S1  调度器 system 首次 LoopHook",
          ["SP=0x2407FFC4  sb=0x2407FFC8", "heap=40 B（仅 control TCB 40 B）", "system TCB 在静态 BSS：0x24010E78 / 0x24010F48"],
          fill="#f8fafc", stroke="#94a3b8", title_size=13)
    s.box(1100, 116, 565, 86, "S2  control 入口",
          ["SP=0x2407FFC8（=stack_base）  FP=0x24000E58 / 0x24000F28", "heap=120 B = control TCB 40 + 帧 72（块 80）", "control 是 Async，两种模式共用同一基线"],
          fill="#f8fafc", stroke="#94a3b8", title_size=13)

    # ---------------- Async panel ----------------
    s.panel(35, 218, 815, 760, "Async：帧/TCB 在 Heap（S7/S8 峰值）", fill="#f8fbff", stroke="#93c5fd",
            sub="控制/outer/inner 的帧与 TCB 全部在 AXI SRAM heap；共享栈只被普通 helper 临时占用")
    s.text(55, 288, "Heap（实测地址；块高不按比例）", size=13, weight="700", fill="#9a3412")
    bx, by, bw, bh = 55, 300, 520, 66
    total = 440.0
    scale = bw / total
    blocks = [
        ("TCB 40", 40, TCB_BG, TCB_BD, "0x24000E28", False),
        ("ctl 帧 72(+8)", 80, AFRAME_BG, AFRAME_BD, "0x24000E50", False),
        ("TCB 40", 40, TCB_BG, TCB_BD, "0x24000EA0", False),
        ("outer 帧 120(+8)", 128, AFRAME_BG, AFRAME_BD, "0x24000EC8", False),
        ("inner 帧 144(+8)", 152, AFRAME_BG, AFRAME_BD, "0x24000F48", False),
    ]
    x = bx
    for i, (lab, size, fill, stroke, addr, dash) in enumerate(blocks):
        w = size * scale
        s.rect(x, by, w, bh, fill=fill, stroke=stroke, rx=4, dash="4 2" if dash else None)
        s.text(x + w / 2, by + 24, lab, size=10.5, weight="700", anchor="middle")
        s.text(x + w / 2, by + 42, f"{size} B", size=9.5, fill=MUTED, anchor="middle")
        s.text(x + w / 2, by + 82, addr[2:], size=8.5, mono=True, fill=MUTED, anchor="middle")
        x += w
    s.text(bx, by + 98, "base 0x24000E28", size=9.5, mono=True, fill=MUTED)
    s.text(bx + bw, by + 98, "end 0x24000FE0", size=9.5, mono=True, fill=MUTED, anchor="end")
    s.text(55, by + 112, "heap current=peak=440 B；S12 释放 outer/inner 后 current=120 B", size=11, fill="#b91c1c")
    s.text(55, by + 132, "TCB：control 0x24000E30；outer 0x24000EA8（inner 共用）", size=11, fill=MUTED)

    # stack (Async)
    sx, sy, sw = 615, 300, 70
    s.text(610, 288, "共享栈（MSP）", size=13, weight="700", fill="#1e40af")
    s.rect(sx, sy, sw, 130, fill="#e2e8f0", stroke="#94a3b8", rx=4)
    s.text(sx + sw / 2, sy + 25, "main/", size=10, anchor="middle", weight="700")
    s.text(sx + sw / 2, sy + 41, "start", size=10, anchor="middle", weight="700")
    s.text(sx + sw / 2, sy + 58, "56 B", size=9.5, anchor="middle", fill=MUTED)
    s.text(sx + sw / 2, sy + 76, "0x24080000", size=8, mono=True, anchor="middle", fill=MUTED)
    s.text(sx + sw / 2, sy + 90, "…0x2407FFC8", size=8, mono=True, anchor="middle", fill=MUTED)
    s.rect(sx, sy + 130, sw, 80, fill="#dbeafe", stroke=BLUE_BD, rx=4)
    s.text(sx + sw / 2, sy + 158, "helper", size=11, anchor="middle", weight="700")
    s.text(sx + sw / 2, sy + 174, "40 B", size=9.5, anchor="middle", fill=MUTED)
    s.text(sx + sw / 2, sy + 190, "0x2407FFA0", size=8, mono=True, anchor="middle", fill=MUTED)
    s.text(sx + sw + 8, sy + 126, "stack_base 0x2407FFC8", size=9.5, mono=True, fill="#1e40af")
    s.text(sx + sw + 8, sy + 150, "control/outer/inner", size=10.5, fill="#1e40af", weight="700")
    s.text(sx + sw + 8, sy + 166, "SP=stack_base", size=10.5, fill="#1e40af")
    s.text(sx + sw + 8, sy + 182, "帧在 heap", size=10, fill=MUTED)
    s.text(sx + sw + 8, sy + 220, "helper（普通函数）", size=10.5, fill="#1d4ed8", weight="700")
    s.text(sx + sw + 8, sy + 236, "SP=0x2407FFA0", size=10, mono=True, fill="#1d4ed8")
    s.text(sx + sw + 8, sy + 252, "仅活跃 40 B", size=10, fill=MUTED)

    # static + notes
    s.rect(55, 510, 520, 102, fill=STATIC_BG, stroke=STATIC_BD, rx=9)
    s.text(68, 532, "静态区（.bss）", size=13, weight="700", fill="#5b21b6")
    s.lines(68, 552, ["async_kernel + system TCB：0x24010E78（Async）",
                      "control/outer/inner 的 TCB/帧不在静态区；无堆时 static 见无堆图",
                      "g_result / stack_top / 结果块：固定地址或链接布局"], size=10.5, lh=15)
    s.rect(55, 625, 770, 330, fill="#ffffff", stroke="#cbd5e1", rx=9)
    s.text(68, 648, "按实际运行前后（Async）", size=14, weight="700")
    s.lines(68, 672, [
        "S3 创建前：heap 120（control TCB40 + 帧72/块80），SP=stack_base",
        "S4 创建 outer 后：heap 160（+outer TCB40），outer 尚未运行",
        "S5 outer 入口：heap 288（+outer 帧 120/块128）；帧 120 B 先在栈上测量/拷贝，随后 SP 回 stack_base",
        "S7 inner 入口（嵌套直接调用，不是新任务）：heap 440（+inner 帧 144/块152）；无新 TCB",
        "S8 helper（普通 C 函数）：SP 从 stack_base 降到 0x2407FFA0，栈帧 40 B；heap 不变；返回即释放",
        "S10 inner 挂起前：outer/inner 帧保持 heap 440；S11 恢复后仍 440",
        "S12 outer 退出：outer 帧/TCB 与 inner 帧释放，heap 120；SP=stack_base",
    ], size=11.0, lh=20)

    # ---------------- AsyncFast panel ----------------
    s.panel(870, 218, 800, 760, "AsyncFast：帧 + TCB 在 Shared Stack（S7/S8 峰值）", fill="#f7fef9", stroke="#86efac",
            sub="普通 AXI heap 只保留 control；outer 临时 TCB 在 S4，S5 释放；TCB 在入口 wrapper 栈帧")
    s.text(890, 288, "Heap（实测地址；块高不按比例）", size=13, weight="700", fill="#9a3412")
    hx, hy, hw, hh = 890, 300, 470, 66
    total_f = 160.0
    sc = hw / total_f
    fblocks = [
        ("ctl TCB 40", 40, TCB_BG, TCB_BD, "0x24000EF8", False),
        ("ctl 帧 72(+8)", 80, AFRAME_BG, AFRAME_BD, "0x24000F20", False),
        ("临时 TCB 40（S4）", 40, TCB_BG, TCB_BD, "0x24000F70", True),
    ]
    x = hx
    for lab, size, fill, stroke, addr, dash in fblocks:
        w = size * sc
        s.rect(x, hy, w, hh, fill=fill, stroke=stroke, rx=4, dash="4 2" if dash else None)
        s.text(x + w / 2, hy + 22, lab, size=10, weight="700", anchor="middle")
        s.text(x + w / 2, hy + 38, f"{size} B", size=9.5, fill=MUTED, anchor="middle")
        s.text(x + w / 2, hy + 82, addr[2:], size=8.5, mono=True, fill=MUTED, anchor="middle")
        x += w
    s.text(hx, hy + 98, "base 0x24000EF8", size=9.5, mono=True, fill=MUTED)
    s.text(hx + hw, hy + 98, "end 0x24000F98", size=9.5, mono=True, fill=MUTED, anchor="end")
    s.text(890, hy + 112, "S4 heap=160（+临时TCB40）→ S5 释放，heap=120；peak=160", size=11, fill="#b91c1c")
    s.text(890, hy + 132, "外层 TCB 在入口 wrapper 栈帧 0x2407FFA0（32 B）；inner 共用", size=11, fill=MUTED)

    # stack Fast
    fsx, fsy, fsw = 1425, 300, 72
    s.text(1420, 288, "共享栈（MSP）", size=13, weight="700", fill="#1e40af")
    # scale 1.1 px/B
    segs = [
        ("main/start", 56, "#e2e8f0", "#94a3b8", "0x24080000", "56 B"),
        ("wrapper + TCB 32", 40, "#bfdbfe", BLUE_BD, "0x2407FFA0", "TCB 32 + 8"),
        ("outer 帧", 112, FFRAME_BG, FFRAME_BD, "0x2407FF30", "112 B"),
        ("inner 帧", 144, "#93c5fd", FFRAME_BD, "0x2407FEA0", "144 B"),
        ("helper", 40, "#c7d2fe", "#4f46e5", "0x2407FE78", "40 B"),
    ]
    yy = fsy
    for i, (lab, size, fill, stroke, addr, sz) in enumerate(segs):
        h = size * 1.08
        s.rect(fsx, yy, fsw, h, fill=fill, stroke=stroke, rx=3)
        s.text(fsx + fsw / 2, yy + h / 2 + 3, lab.split(" ")[0] if i == 0 else ("TCB" if i == 1 else ("outer" if i == 2 else ("inner" if i == 3 else "helper"))), size=9.5, weight="700", anchor="middle")
        s.text(fsx + fsw + 6, yy + h / 2 + 3, f"{lab}: {sz}", size=9.5, fill=INK)
        s.text(fsx + fsw + 6, yy + h / 2 + 16, addr, size=8.5, mono=True, fill=MUTED)
        yy += h
    # move markers left? They overlap bar; draw above? use small boxes? skip overlap: put to left of bar at x=1340? heap ends1360; maybe.
    s.text(890, 700, "栈帧顺序：main/start → wrapper+TCB → outer → inner → helper（向下增长）", size=10.5, fill="#1e40af", weight="700")
    s.text(890, 718, "helper 在 0x2407FE78..0x2407FEA0；返回后逐层回到 0x2407FFC8", size=10.5, fill=MUTED)

    # static + notes Fast
    s.rect(890, 510, 470, 102, fill=STATIC_BG, stroke=STATIC_BD, rx=9)
    s.text(903, 532, "静态区（.bss）", size=13, weight="700", fill="#5b21b6")
    s.lines(903, 552, ["async_kernel + system TCB：0x24010F48",
                       "外层临时 TCB 在 heap（S4），入口 wrapper 后 TCB 在栈 0x2407FFA0",
                       "无持久堆 TCB/帧；无堆时另见静态 bootstrap 图"], size=10.5, lh=15)
    s.rect(890, 625, 760, 330, fill="#ffffff", stroke="#cbd5e1", rx=9)
    s.text(903, 648, "按实际运行前后（AsyncFast）", size=14, weight="700")
    s.lines(903, 672, [
        "S3 创建前：heap 120（control TCB40 + 帧72/块80），SP=stack_base",
        "S4 创建 outer 后：heap 160（+临时 outer TCB 40），outer 尚未运行",
        "S5 outer 入口：临时 TCB 释放（heap 120）；栈 TCB 在 0x2407FFA0；",
        "          SP 0x2407FFC8→0x2407FF30（152 B = wrapper/TCB 40 + outer 帧 112）",
        "S7 inner 入口（嵌套直接调用）：SP 0x2407FF30→0x2407FEA0（inner 帧 144 B）；",
        "          heap 不变；同一 TCB",
        "S8 helper（普通 C 函数）：SP 0x2407FEA0→0x2407FE78（40 B）；返回 0x2407FEA0；heap 不变",
        "S10 inner 挂起前：outer/inner 帧留在栈；S11 恢复后 SP 仍 0x2407FEA0",
        "S12 outer 退出：SP 回 0x2407FFC8；帧/TCB 回收；heap 120；TCB 回 heap control 0x24000F00",
    ], size=11.0, lh=20)

    # bottom before/after strip
    s.rect(35, 995, 1635, 154, fill="#ffffff", stroke="#94a3b8", rx=12)
    s.text(50, 1020, "一图看前后（S3 → S12，实测）", size=14, weight="700")
    steps = [
        ("S3 创建前", ["heap 120 B", "SP=stack_base"]),
        ("S4 创建 outer 后", ["heap 160 B", "Async: +TCB 40", "Fast: +临时 TCB 40"]),
        ("S5 outer 入口", ["Async: heap 288, SP=base", "Fast: heap 120, SP=FF30"]),
        ("S7 inner 入口", ["Async: heap 440, SP=base", "Fast: heap 120, SP=FEA0"]),
        ("S8 helper 内部", ["Async: SP=FFA0（40B）", "Fast: SP=FE78（40B）", "heap 不变"]),
        ("S10 挂起前", ["Async: heap 440 保持", "Fast: 栈帧保持"]),
        ("S12 退出后", ["heap 120 B", "SP=stack_base；帧/TCB 释放"]),
    ]
    xx = 50
    for i, (title, body) in enumerate(steps):
        w = 218
        s.rect(xx, 1036, w, 100, fill="#f8fafc", stroke="#cbd5e1", rx=8)
        s.text(xx + 10, 1058, title, size=11.5, weight="700")
        s.lines(xx + 10, 1078, body, size=10, lh=14)
        if i:
            s.arrow(xx - 8, 1086, xx, 1086, color="#475569", marker="ar", sw=1.5)
        xx += w + 10
    s.finish(OUT / "memory-snapshots.svg")




def heap_less():
    s = Svg(1380, 820, "完全无堆：静态 bootstrap + 入口 wrapper 栈 TCB",
            "ASYNC_ENABLE_HEAP=0；QEMU -NoHeap: NOHEAP-PASS done=4 yields=15；malloc/free 桩调用即失败")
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


def task_timeline():
    s = Svg(1720, 1140, "任务模型时间轴：创建 / 调度 / 等待 / 恢复 / 退出（实测 SP、heap、调用链）",
            "同一 outer→inner→普通 helper 示例；左=Async，右=AsyncFast；S10 为 inner 即将挂起前的快照；S12 已回到 control")
    # table geometry
    x0, wtime, wa, wf = 25, 185, 735, 735
    xa = x0 + wtime + 5
    xf = xa + wa + 10
    y0, hhdr, rh = 88, 38, 66
    s.rect(x0, y0, wtime, hhdr, fill="#e2e8f0", stroke="#94a3b8", rx=6)
    s.text(x0 + 12, y0 + 24, "时间 / 动作", size=13, weight="700")
    s.rect(xa, y0, wa, hhdr, fill="#dbeafe", stroke="#1d4ed8", rx=6)
    s.text(xa + 12, y0 + 24, "Async（帧/TCB 在 heap；共享栈仅 helper 临时使用）", size=13, weight="700", fill="#1e3a8a")
    s.rect(xf, y0, wf, hhdr, fill="#dcfce7", stroke="#15803d", rx=6)
    s.text(xf + 12, y0 + 24, "AsyncFast（帧/TCB 在共享栈；heap 仅 control + S4 临时 TCB）", size=13, weight="700", fill="#166534")
    rows = [
        ("S0", "启动前", "main 运行；无任务",
         ["运行: main；无任务", "链: —", "heap: 0 B；peak 0", "栈: SP=0x2407FFE8；top=0x24080000"],
         ["运行: main；无任务", "链: —", "heap: 0 B；peak 0", "栈: SP=0x2407FFE8；top=0x24080000"]),
        ("S1", "调度器入口", "system 首次 LoopHook",
         ["运行: system；LoopHook", "链: —", "heap: 40 B（control TCB）", "栈: SP=0x2407FFC4；sb=0x2407FFC8；static TCB"],
         ["运行: system；LoopHook", "链: —", "heap: 40 B（control TCB）", "栈: SP=0x2407FFC4；sb=0x2407FFC8；static TCB"]),
        ("S2", "control 入口", "control 已迁移帧",
         ["运行: control[heap]", "链: control", "heap: 120 B = TCB40+帧80", "栈: SP=sb=0x2407FFC8"],
         ["运行: control[heap]", "链: control", "heap: 120 B = TCB40+帧80", "栈: SP=sb=0x2407FFC8；TCB=0x24000F00"]),
        ("S3", "创建前", "准备创建 outer",
         ["运行: control", "链: control", "heap: 120 B", "栈: SP=sb"],
         ["运行: control", "链: control", "heap: 120 B", "栈: SP=sb"]),
        ("S4", "创建 outer 后", "outer READY，尚未运行",
         ["运行: control；outer READY", "链: control", "heap: 160 B（+outer TCB40）", "栈: SP=sb"],
         ["运行: control；outer READY", "链: control", "heap: 160 B（+临时 outer TCB40）", "栈: SP=sb"]),
        ("S5", "outer 入口", "调度运行 outer；入口迁移/任务开始",
         ["运行: outer[heap]；control WAIT", "链: outer（control 挂起）", "heap: 288 B（+outer 帧块128）", "栈: SP=sb；outer 帧在 heap"],
         ["运行: outer[stack]；control WAIT", "链: outer", "heap: 120 B（临时 TCB 已释放）", "栈: SP=sb=0x2407FF30；TCB=0x2407FFA0"]),
        ("S6", "调用 inner 前", "outer 即将直接调用 inner",
         ["运行: outer", "链: outer", "heap: 288 B", "栈: SP=sb；帧 heap"],
         ["运行: outer", "链: outer", "heap: 120 B", "栈: SP=0x2407FF30；outer 帧栈上"]),
        ("S7", "inner 入口", "嵌套协程直接调用（不是新任务）",
         ["运行: inner[heap]", "链: outer → inner", "heap: 440 B（+inner 帧块152）", "栈: SP=sb；两层帧在 heap"],
         ["运行: inner[stack]", "链: outer → inner", "heap: 120 B（无新帧分配）", "栈: SP=0x2407FEA0；inner 帧144 B"]),
        ("S8", "普通 helper", "inner 调用普通 C 函数",
         ["运行: helper（普通函数）", "链: outer → inner → helper", "heap: 440 B（helper 不分配）", "栈: SP=0x2407FFA0（helper 40 B）"],
         ["运行: helper（普通函数）", "链: outer → inner → helper", "heap: 120 B（helper 不分配）", "栈: SP=0x2407FE78（helper 40 B）"]),
        ("S9", "helper 返回", "回到 inner；helper 帧释放",
         ["运行: inner", "链: outer → inner", "heap: 440 B", "栈: SP=sb；helper 帧已回弹"],
         ["运行: inner", "链: outer → inner", "heap: 120 B", "栈: SP=0x2407FEA0；helper 帧已回弹"]),
        ("S10", "inner 挂起前", "即将 Async_Yield/wait；control READY",
         ["运行: inner（挂起前）", "链: outer → inner；帧保持", "heap: 440 B", "栈: SP=sb；phase=1"],
         ["运行: inner（挂起前）", "链: outer → inner；栈帧保持", "heap: 120 B", "栈: SP=0x2407FEA0；TCB 仍 0x2407FFA0"]),
        ("S11", "inner 恢复", "yield 返回；继续执行",
         ["运行: inner（恢复后）", "链: outer → inner", "heap: 440 B", "栈: SP=sb；phase=2"],
         ["运行: inner（恢复后）", "链: outer → inner", "heap: 120 B", "栈: SP=0x2407FEA0；phase=2"]),
        ("S12", "outer 退出", "inner/outer 退出；control 恢复",
         ["运行: control", "链: control（outer 已退出）", "heap: 120 B；帧/TCB 释放", "栈: SP=sb=0x2407FFC8"],
         ["运行: control", "链: control（outer 已退出）", "heap: 120 B；栈帧/TCB 回收", "栈: SP=sb=0x2407FFC8"]),
    ]
    yy = y0 + hhdr
    for idx, (tag, action, sub, ac, fc) in enumerate(rows):
        bg = "#ffffff" if idx % 2 == 0 else "#f8fafc"
        s.rect(x0, yy, wtime, rh, fill=bg, stroke="#e2e8f0")
        s.text(x0 + 8, yy + 22, tag, size=13, weight="700")
        s.text(x0 + 38, yy + 22, action, size=12, weight="700")
        s.text(x0 + 8, yy + 42, sub, size=9.5, fill=MUTED)
        s.rect(xa, yy, wa, rh, fill="#f8fbff" if idx % 2 == 0 else "#f1f7ff", stroke="#e2e8f0")
        s.rect(xf, yy, wf, rh, fill="#f8fef9" if idx % 2 == 0 else "#f0fdf4", stroke="#e2e8f0")
        for j, line in enumerate(ac):
            s.text(xa + 10, yy + 17 + j * 13, line, size=10.5, fill="#1e293b")
        for j, line in enumerate(fc):
            s.text(xf + 10, yy + 17 + j * 13, line, size=10.5, fill="#1e293b")
        yy += rh
    # notes
    s.rect(x0, yy + 12, 1670, 84, fill="#ffffff", stroke="#cbd5e1", rx=10)
    s.text(x0 + 14, yy + 34, "读图要点", size=13, weight="700")
    s.text(x0 + 14, yy + 54, "1) 粗体运行者即当前活跃调用链；挂起帧在 heap（Async）或共享栈（AsyncFast）中保持，不随运行者切换而释放。", size=11.5)
    s.text(x0 + 14, yy + 72, "2) S10 是 inner 即将挂起前的快照；yield 后 control 短暂运行，仅执行 Async_Yield（无 C 调用），外层/内层帧保持不变；S12 才恢复 SP=stack_base。", size=11.5)
    s.text(x0 + 14, yy + 90, "3) S4→S5：Async 在 S5 才把 outer 帧放入 heap；Fast 在 S4 分配临时 TCB，S5 由入口 wrapper 迁到栈并释放。S7 是嵌套直接调用，不创建新任务/TCB。", size=11.5)
    s.finish(OUT / "task-timeline.svg")


def api_decision():
    s = Svg(1320, 930, "API 选择：Async / AsyncFast / 静态 / 无堆",
            "v0.2.10 实测口径；先看能否用堆，再看是否需要任意挂起/退出；AsyncFast 必须满足 LIFO")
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
    s.text(46, 884, "2) AsyncFast 必须后进先出；外层可在内层存活时运行/挂起但不能返回；嵌套 fast 直接调用内层退出只返回外层（实测）。需要独立挂起/任意退出选 Async。", size=12.5)
    s.finish(OUT / "api-decision.svg")


if __name__ == "__main__":
    memory_snapshots()
    task_timeline()
    heap_less()
    api_decision()
