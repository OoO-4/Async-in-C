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
            f'<marker id="arc" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
            f'<path d="M 0 1 L 10 5 L 0 9 z" fill="#7c3aed"/></marker>'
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
    """Reference-style snake of frame/TCB snapshots: red=active FP frame, dashed arrow=caller (lr target)."""
    s = Svg(1820, 1600, "内存模型说明：新执行流的 caller 与 FP 快照（Async vs AsyncFast 实测）",
            "按参考示例的蛇形快照重绘；上排进入/调用→，下排返回/退出←；红=当前活跃帧(FP)；紫虚线箭头=caller（本帧 lr 指向的调用者帧）；数据来自 h750_memflow 实测")
    s.text(30, 82, "红框=当前活跃帧(FP)；橙=TCB 块(对象32+头8)　绿=Async 堆帧　蓝=Fast 栈帧　紫=helper/静态　灰=main/start；紫虚线箭头=caller（lr 指向的调用者帧）；entry=AsyncTaskStartup 8B；wrapper=AsyncFastTaskStartup(TCB32+保存8)；Heap 低→高、Stack 高→低；未按比例",
           size=9.8, fill=MUTED)

    colw, step, x0 = 232, 256, 30
    col_y_top, col_y_bot, col_h = 206, 502, 224

    H = {
        "ctl_tcb": 15, "outer_tcb": 15, "temp_tcb": 15,
        "ctl": 17, "entry_ctl": 10, "outer": 19, "entry_outer": 10,
        "inner": 22, "helper": 16, "main": 16, "system": 11, "wrapper": 18,
    }
    LABEL = {
        "ctl_tcb": "ctl TCB 40", "outer_tcb": "outer TCB 40", "temp_tcb": "temp TCB 40",
        "ctl": "ctl 64", "entry_ctl": "entry 8", "outer": "outer 112",
        "entry_outer": "entry 8", "inner": "inner 144", "helper": "helper 40",
        "main": "main/start 56", "system": "system 4", "wrapper": "wrapper+TCB 40",
    }
    KIND = {
        "ctl_tcb": "tcb", "outer_tcb": "tcb", "temp_tcb": "temp",
        "ctl": "af", "entry_ctl": "entry", "outer": "af", "entry_outer": "entry",
        "inner": "af", "helper": "helper", "main": "main", "system": "sys", "wrapper": "wrap",
    }
    STYLE = {
        "tcb": (TCB_BG, TCB_BD, None),
        "temp": (TCB_BG, TCB_BD, "4 2"),
        "wrap": ("#fde68a", "#d97706", None),
        "entry": ("#e2e8f0", "#64748b", None),
        "af": (AFRAME_BG, AFRAME_BD, None),
        "ff": (FFRAME_BG, FFRAME_BD, None),
        "helper": ("#e0e7ff", "#4f46e5", None),
        "main": ("#e2e8f0", "#94a3b8", None),
        "sys": ("#ede9fe", "#7c3aed", None),
        "red": ("#f8cecc", "#b85450", None),
    }

    ACTIVE = {
        "S0": "main", "S1": "system", "S2": "ctl", "S3": "ctl", "S4": "ctl",
        "S5": "outer", "S6": "outer", "S7": "inner", "S8": "helper",
        "S9": "inner", "S10": "inner", "S11": "inner", "S12": "ctl",
    }
    A_CALLER = {"ctl": "entry_ctl", "outer": "entry_outer", "inner": "outer", "helper": "inner"}
    F_CALLER = {"ctl": "entry_ctl", "outer": "wrapper", "inner": "outer", "helper": "inner"}

    a_heap = {
        "S0": [],
        "S1": ["ctl_tcb"],
        "S2": ["ctl_tcb", "ctl", "entry_ctl"],
        "S4": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb"],
        "S5": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer"],
        "S7": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer", "inner"],
        "S8": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer", "inner"],
        "S9": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer", "inner"],
        "S10": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer", "inner"],
        "S11": ["ctl_tcb", "ctl", "entry_ctl", "outer_tcb", "outer", "entry_outer", "inner"],
        "S12": ["ctl_tcb", "ctl", "entry_ctl"],
    }
    a_stack = {
        "S0": ["main"], "S1": ["main", "system"], "S2": ["main"], "S4": ["main"],
        "S5": ["main"], "S7": ["main"], "S8": ["main", "helper"], "S9": ["main"],
        "S10": ["main"], "S11": ["main"], "S12": ["main"],
    }
    f_heap = {
        "S0": [], "S1": ["ctl_tcb"],
        "S2": ["ctl_tcb", "ctl", "entry_ctl"],
        "S4": ["ctl_tcb", "ctl", "entry_ctl", "temp_tcb"],
        "S5": ["ctl_tcb", "ctl", "entry_ctl"],
        "S7": ["ctl_tcb", "ctl", "entry_ctl"],
        "S8": ["ctl_tcb", "ctl", "entry_ctl"],
        "S9": ["ctl_tcb", "ctl", "entry_ctl"],
        "S10": ["ctl_tcb", "ctl", "entry_ctl"],
        "S11": ["ctl_tcb", "ctl", "entry_ctl"],
        "S12": ["ctl_tcb", "ctl", "entry_ctl"],
    }
    f_stack = {
        "S0": ["main"], "S1": ["main", "system"], "S2": ["main"], "S4": ["main"],
        "S5": ["main", "wrapper", "outer"], "S7": ["main", "wrapper", "outer", "inner"],
        "S8": ["main", "wrapper", "outer", "inner", "helper"],
        "S9": ["main", "wrapper", "outer", "inner"],
        "S10": ["main", "wrapper", "outer", "inner"],
        "S11": ["main", "wrapper", "outer", "inner"],
        "S12": ["main"],
    }
    a_foot = {
        "S0": ["heap 0; FP 0x2407FFE8", "SP=0x2407FFE8; TCB —", "root: main"],
        "S1": ["heap 40; FP 0x2407FFC4", "SP=0x2407FFC4; TCB system(static)", "root: system"],
        "S2": ["heap 120; FP 0x24000E58", "SP=0x2407FFC8; TCB 0x24000E30", "caller: entry 8B"],
        "S4": ["heap 160; FP 0x24000E58", "SP=0x2407FFC8; TCB 0x24000E30", "caller: entry 8B; outer READY"],
        "S5": ["heap 288; FP 0x24000ED0", "SP=0x2407FFC8; TCB 0x24000EA8", "caller: entry 8B（不是 control）"],
        "S7": ["heap 440; FP 0x24000F50", "SP=0x2407FFC8; TCB 0x24000EA8", "caller: outer→entry"],
        "S8": ["heap 440; FP 0x2407FFA0", "SP=0x2407FFA0; TCB 0x24000EA8", "caller: inner→outer→entry"],
        "S9": ["heap 440; FP 0x24000F50", "SP=0x2407FFC8; TCB 0x24000EA8", "caller: outer→entry"],
        "S10": ["heap 440; FP 0x24000F50", "SP=0x2407FFC8; TCB 0x24000EA8", "caller: outer→entry; wait"],
        "S11": ["heap 440; FP 0x24000F50", "SP=0x2407FFC8; TCB 0x24000EA8", "caller: outer→entry; resume"],
        "S12": ["heap 120; FP 0x24000E58", "SP=0x2407FFC8; TCB 0x24000E30", "caller: entry 8B"],
    }
    f_foot = {
        "S0": ["heap 0; FP 0x2407FFE8", "SP=0x2407FFE8; TCB —", "root: main"],
        "S1": ["heap 40; FP 0x2407FFC4", "SP=0x2407FFC4; TCB system(static)", "root: system"],
        "S2": ["heap 120; FP 0x24000F28", "SP=0x2407FFC8; TCB 0x24000F00", "caller: entry 8B"],
        "S4": ["heap 160; FP 0x24000F28", "SP=0x2407FFC8; TCB 0x24000F00", "caller: entry 8B; outer READY"],
        "S5": ["heap 120; FP 0x2407FF30", "SP=0x2407FF30; TCB 0x2407FFA0", "caller: wrapper（根）"],
        "S7": ["heap 120; FP 0x2407FEA0", "SP=0x2407FEA0; TCB 0x2407FFA0", "caller: outer→wrapper"],
        "S8": ["heap 120; FP 0x2407FE78", "SP=0x2407FE78; TCB 0x2407FFA0", "caller: inner→outer→wrapper"],
        "S9": ["heap 120; FP 0x2407FEA0", "SP=0x2407FEA0; TCB 0x2407FFA0", "caller: outer→wrapper"],
        "S10": ["heap 120; FP 0x2407FEA0", "SP=0x2407FEA0; TCB 0x2407FFA0", "caller: outer→wrapper; wait"],
        "S11": ["heap 120; FP 0x2407FEA0", "SP=0x2407FEA0; TCB 0x2407FFA0", "caller: outer→wrapper; resume"],
        "S12": ["heap 120; FP 0x24000F28", "SP=0x2407FFC8; TCB 0x24000F00", "caller: entry 8B"],
    }

    groups = [
        {
            "title": "Async：新执行流在 Heap（outer 的 caller 是 entry 8B，不是 control）",
            "sub": "control/outer 由 AsyncTaskStartup 调用，其 8B caller 帧随任务帧一起拷入 heap；inner 直接嵌套，helper 为普通栈帧",
            "ay": 112, "panel": 96,
            "heap": a_heap, "stack": a_stack, "foot": a_foot, "caller": A_CALLER,
            "summary": [
                "heap：control 120（TCB40 + ctl64 + entry8 + 头8）；outer 168（TCB40 + outer112 + entry8 + 头8）",
                "       inner 152（144 + 头8）；红=当前 FP 帧；紫虚线=caller（lr 指向的帧）",
                "共享栈：S2–S7 仅 main/start 56 B；S8 helper 临时 40 B（SP=0x2407FFA0）",
                "caller：control/outer → entry（AsyncTaskStartup 8B，heap）；inner → outer；helper → inner",
                "control 是独立任务，不是 outer 的 caller；outer 的新执行流入口 caller 是 entry 8B",
                "S12：释放 outer TCB/帧与 inner 帧，heap 回 120 B；SP=0x2407FFC8",
            ],
        },
        {
            "title": "AsyncFast（heap 模式对照）：新执行流在 Shared Stack（wrapper 是 caller；TCB 在 wrapper）",
            "sub": "AsyncFastTaskStartup 是共享栈新执行流根：wrapper 40B（TCB32+保存8）→ outer 112 → inner 144 → helper 40；红=当前 FP 帧",
            "ay": 822, "panel": 806,
            "heap": f_heap, "stack": f_stack, "foot": f_foot, "caller": F_CALLER,
            "summary": [
                "heap：control 120（TCB40 + ctl64 + entry8 + 头8）；S4 临时 TCB40 → heap160；S5 释放回 120",
                "共享栈：main/start 56 + wrapper40 + outer112 + inner144 + helper40；wrapper 含 TCB32 + 保存 r7/lr 8",
                "wrapper = AsyncFastTaskStartup：新执行流根（无 caller 帧）；outer 的 caller 就是它",
                "caller：outer → wrapper；inner → outer；helper → inner；control → entry（AsyncTaskStartup 8B）",
                "SP：outer 0x2407FF30 → inner 0x2407FEA0 → helper 0x2407FE78；TCB 0x2407FFA0",
                "S12：栈帧/TCB 回收，SP=0x2407FFC8；TCB 回 control 0x24000F00；heap 120 B",
            ],
        },
    ]

    top = [
        ("S0", "S0 main"), ("S1", "S1 system"), ("S2", "S2 control"),
        ("S4", "S4 创建 outer"), ("S5", "S5 outer 入口"), ("S7", "S7 inner 入口"), ("S8", "S8 helper"),
    ]
    top_events = ["启动调度 / 首个 LoopHook", "进入 control", "创建 outer（READY）", "调度 outer / 入口迁移", "直接调用 inner", "调用普通 helper"]
    bot = [("S9", "S9 helper 返回", 6), ("S10", "S10 挂起前", 5), ("S11", "S11 恢复", 4), ("S12", "S12 outer 退出", 3)]
    bot_events = ["Async_Yield 前（wait）", "恢复（resume）", "outer 退出 / control 恢复"]

    def draw_column(x, y, title, heap_ids, stack_ids, foot, callers, is_s0=False):
        s.rect(x, y, colw, col_h, fill="#ffffff", stroke="#94a3b8", rx=8)
        s.text(x + 10, y + 18, title, size=11.8, weight="700")
        s.text(x + 8, y + 36, "Heap", size=9.5, weight="700", fill="#9a3412")
        s.text(x + 118, y + 36, "Stack", size=9.5, weight="700", fill="#1e40af")
        s.rect(x + 6, y + 40, 104, 1, fill="#e2e8f0", stroke="none", rx=0)
        s.rect(x + 118, y + 40, 104, 1, fill="#e2e8f0", stroke="none", rx=0)
        pos = {}

        def draw_lane(ids, lane_x, lane):
            by = y + 46
            for bid in ids:
                h = H[bid]
                lab = LABEL[bid]
                if bid == "main" and is_s0:
                    lab = "main 24"
                fill, stroke, dash = STYLE[KIND[bid]]
                sw = 1.2
                if bid == ACTIVE.get(title.split()[0]):
                    fill, stroke, dash = STYLE["red"]
                    sw = 2.0
                s.rect(lane_x, by, 104, h, fill=fill, stroke=stroke, rx=3, dash=dash, sw=sw)
                s.text(lane_x + 52, by + h / 2 + 3, lab, size=8.3 if h >= 15 else 7.4,
                       weight="700", anchor="middle")
                pos[bid] = (lane_x, by, 104, h, lane)
                by += h + 2

        draw_lane(heap_ids, x + 6, "heap")
        draw_lane(stack_ids, x + 118, "stack")

        # caller arrows (dashed purple): from a frame to the frame of its caller (lr target)
        for src, dst in callers.items():
            if src not in pos or dst not in pos:
                continue
            sx0, sy0, sw0, sh0, lane0 = pos[src]
            dx0, dy0, dw0, dh0, lane1 = pos[dst]
            if lane0 == lane1:
                ax = (x + 14) if lane0 == "heap" else (x + 126)
                s.arrow(ax, sy0 + sh0 / 2, ax, dy0 + dh0 / 2, color="#7c3aed", marker="arc", dash="3 2", sw=1.3)
            else:
                # helper (stack) -> inner (heap)
                s.arrow(x + 118, sy0 + sh0 / 2, x + 110, dy0 + dh0 / 2,
                        color="#7c3aed", marker="arc", dash="3 2", sw=1.3)

        yy = y + 174
        for i, line in enumerate(foot):
            s.text(x + 8, yy + i * 14, line, size=8.6, fill=MUTED if i < 2 else "#334155")

    for g in groups:
        ay = g["ay"]
        s.rect(20, g["panel"], 1780, 690, fill="#ffffff", stroke="#cbd5e1", rx=14)
        s.text(36, ay + 22, g["title"], size=18, weight="700")
        s.text(36, ay + 44, g["sub"], size=11, fill=MUTED)
        # top row
        for i, (key, title) in enumerate(top):
            x = x0 + i * step
            if i < len(top) - 1:
                s.arrow(x + colw + 3, ay + 82, x + step - 3, ay + 82, color="#475569", marker="ar", sw=1.8)
                s.text(x + colw + 12, ay + 70, top_events[i], size=10, fill="#334155", anchor="middle")
            draw_column(x, col_y_top + (ay - 112), title, g["heap"][key], g["stack"][key],
                        g["foot"][key], g["caller"], is_s0=(key == "S0"))
        # down arrow S8 -> S9
        last_x = x0 + 6 * step
        dcx = last_x + colw / 2
        top_bottom = col_y_top + (ay - 112) + col_h
        bot_top = col_y_bot + (ay - 112)
        s.arrow(dcx, top_bottom + 3, dcx, bot_top - 3, color="#475569", marker="ar", sw=1.8)
        s.text(dcx + 10, (top_bottom + bot_top) / 2 + 2, "helper 返回", size=10.5, fill="#334155")
        # bottom row (right -> left)
        for key, title, idx in bot:
            x = x0 + idx * step
            draw_column(x, col_y_bot + (ay - 112), title, g["heap"][key], g["stack"][key],
                        g["foot"][key], g["caller"])
            if idx > 3:
                xc1 = x + colw / 2
                xc2 = x - step + colw / 2
                s.arrow(xc1 - 8, col_y_bot + (ay - 112) + col_h + 18, xc2 + 8,
                        col_y_bot + (ay - 112) + col_h + 18,
                        color="#475569", marker="ar", sw=1.8)
                s.text((xc1 + xc2) / 2, col_y_bot + (ay - 112) + col_h + 34,
                       bot_events[6 - idx], size=10, fill="#334155", anchor="middle")
        # summary box bottom-left
        sy = col_y_bot + (ay - 112) + 8
        s.rect(30, sy, 740, 186, fill="#f8fafc", stroke="#cbd5e1", rx=9)
        s.text(46, sy + 26, g["title"].split("：")[0] + " 实测要点", size=13, weight="700")
        s.lines(46, sy + 46, g["summary"], size=10.4, lh=17)
        s.text(46, sy + 170, "S3 同 S2、S6 同 S5（仅调用前）未重复；S10 为 inner 即将挂起前快照；红框=当前 FP 帧。",
               size=9.4, fill=MUTED)

    # legend
    ly = 1528
    s.rect(30, ly, 1760, 54, fill="#ffffff", stroke="#cbd5e1", rx=9)
    sw = [("TCB 块 40", "tcb"), ("Async 堆帧", "af"), ("Fast 栈帧", "ff"), ("helper", "helper"),
          ("活跃帧 FP", "red"), ("main/start", "main"), ("临时 TCB", "temp")]
    lx = 46
    for lab, kind in sw:
        fill, stroke, dash = STYLE[kind]
        s.rect(lx, ly + 18, 20, 14, fill=fill, stroke=stroke, rx=3, dash=dash, sw=1.2)
        s.text(lx + 26, ly + 29, lab, size=9.8)
        lx += 126 if len(lab) <= 8 else 142
    s.text(1050, ly + 22, "静态 BSS：async_kernel + system TCB 0x24010E78 / 0x24010F48", size=10, weight="700", fill="#5b21b6")
    s.text(1050, ly + 38, "entry=AsyncTaskStartup 8B；wrapper=AsyncFastTaskStartup(TCB32+保存8)；无堆见 heap-less", size=9.2, fill=MUTED)
    s.finish(OUT / "memory-snapshots.svg")


def shared_stack_noheap():
    """No-heap shared-stack multi-frame flow with explicit SP/FP/stack_base and FP/caller chains."""
    s = Svg(1880, 1540, "共享栈多活跃帧：无堆方案（wrapper → entry → outer → inner → helper，S0–S11 实测）",
            "地址真实；上排进入/调用→，下排返回/退出←；红框=当前 FP 帧；紫虚线=caller；帧右侧 FP=该帧底部；当前 SP/FP 指向当前帧底（r7=sp）；stack_base=最内层 AsyncFast 边界；heap=0")
    x0, colw, step = 30, 290, 306
    top_y, bot_y, col_h = 112, 690, 520
    stack_top = top_y + 52
    scale = 0.85
    TOP_ADDR = 0x24080000
    BASE_ADDR = 0x2407FFC8

    FRAMES = {
        "main": (0x2407FFE8, 0x24080000, "main 24", 0x2407FFE8, "main"),
        "mainbase": (0x2407FFC8, 0x24080000, "main/start 56", None, "main"),
        "system": (0x2407FFB8, 0x2407FFC8, "system 16", 0x2407FFB8, "sys"),
        "wrapper": (0x2407FFA0, 0x2407FFC8, "wrapper+TCB 40", 0x2407FFA0, "wrap"),
        "entry": (0x2407FF70, 0x2407FFA0, "entry 48", 0x2407FF70, "ff"),
        "outer": (0x2407FF00, 0x2407FF70, "outer 112", 0x2407FF00, "ff"),
        "inner": (0x2407FE70, 0x2407FF00, "inner 144", 0x2407FE70, "ff"),
        "helper": (0x2407FE48, 0x2407FE70, "helper 40", 0x2407FE48, "helper"),
    }
    STYLE = {
        "main": ("#e2e8f0", "#94a3b8", None),
        "sys": ("#ede9fe", "#7c3aed", None),
        "wrap": ("#fde68a", "#d97706", None),
        "ff": (FFRAME_BG, FFRAME_BD, None),
        "helper": ("#e0e7ff", "#4f46e5", None),
        "red": ("#f8cecc", "#b85450", None),
    }
    VISIBLE = {
        "S0": ["main"],
        "S1": ["mainbase", "system"],
        "S2": ["mainbase", "wrapper", "entry"],
        "S3": ["mainbase", "wrapper", "entry", "outer"],
        "S4": ["mainbase", "wrapper", "entry", "outer", "inner"],
        "S5": ["mainbase", "wrapper", "entry", "outer", "inner", "helper"],
        "S6": ["mainbase", "wrapper", "entry", "outer", "inner"],
        "S7": ["mainbase", "wrapper", "entry", "outer", "inner"],
        "S8": ["mainbase", "wrapper", "entry", "outer", "inner"],
        "S9": ["mainbase", "wrapper", "entry", "outer"],
        "S10": ["mainbase", "wrapper", "entry"],
        "S11": ["mainbase", "system"],
    }
    ACTIVE = {"S0": "main", "S1": "system", "S2": "entry", "S3": "outer", "S4": "inner",
              "S5": "helper", "S6": "inner", "S7": "inner", "S8": "inner",
              "S9": "outer", "S10": "entry", "S11": "system"}
    DATA = {
        "S0":  (0x2407FFE8, 0x2407FFE8, 0,          0,           "root: main；heap 0"),
        "S1":  (0x2407FFB8, 0x2407FFB8, 0x2407FFC8, 0x24000D58,  "root: system；entry_bootstrap 静态"),
        "S2":  (0x2407FF70, 0x2407FF70, 0x2407FF70, 0x2407FFA0,  "链: entry→wrapper (root)"),
        "S3":  (0x2407FF00, 0x2407FF00, 0x2407FF00, 0x2407FFA0,  "链: outer→entry→wrapper"),
        "S4":  (0x2407FE70, 0x2407FE70, 0x2407FE70, 0x2407FFA0,  "链: inner→outer→entry→wrapper"),
        "S5":  (0x2407FE48, 0x2407FE48, 0x2407FE70, 0x2407FFA0,  "链: helper→inner→outer→entry→wrapper"),
        "S6":  (0x2407FE70, 0x2407FE70, 0x2407FE70, 0x2407FFA0,  "链: inner→outer→entry→wrapper"),
        "S7":  (0x2407FE70, 0x2407FE70, 0x2407FE70, 0x2407FFA0,  "链: inner→outer→entry→wrapper; wait"),
        "S8":  (0x2407FE70, 0x2407FE70, 0x2407FE70, 0x2407FFA0,  "链: inner→outer→entry→wrapper; resume"),
        "S9":  (0x2407FF00, 0x2407FF00, 0x2407FF00, 0x2407FFA0,  "链: outer→entry→wrapper"),
        "S10": (0x2407FF70, 0x2407FF70, 0x2407FF70, 0x2407FFA0,  "链: entry→wrapper"),
        "S11": (0x2407FFB8, 0x2407FFB8, 0x2407FFC8, 0x24000D58,  "root: system；wrapper/TCB 已回收"),
    }
    CALLER = {"entry": "wrapper", "outer": "entry", "inner": "outer", "helper": "inner"}

    def y_of(addr):
        return stack_top + (TOP_ADDR - addr) * scale

    def draw_col(x, y, key, title):
        sp, fp, sb, tcb, chain = DATA[key]
        s.rect(x, y, colw, col_h, fill="#ffffff", stroke="#94a3b8", rx=8)
        s.text(x + 10, y + 18, title, size=11.6, weight="700")
        # address axis top
        s.text(x + 4, stack_top + (y - top_y) - 1, "24080000", size=7.5, mono=True, fill=MUTED)
        pos = {}
        for fid in VISIBLE[key]:
            low, high, name, faddr, kind = FRAMES[fid]
            fy = y_of(high) + (y - top_y)
            fh = (y_of(low) - y_of(high))
            fill, stroke, dash = STYLE[kind]
            sw = 1.2
            if fid == ACTIVE[key]:
                fill, stroke, dash = STYLE["red"]
                sw = 2.0
            s.rect(x + 104, fy, 76, fh, fill=fill, stroke=stroke, rx=3, dash=dash, sw=sw)
            s.text(x + 188, fy + fh / 2 - 1, name, size=8.0, weight="700")
            if faddr is not None:
                s.text(x + 188, fy + fh / 2 + 9, "FP 0x%08X" % faddr, size=7.4, mono=True, fill=MUTED)
            elif fid == "mainbase":
                s.text(x + 188, fy + fh / 2 + 9, "base 0x2407FFC8", size=7.4, mono=True, fill=MUTED)
            pos[fid] = (fy, fh)

        # caller arrows (all point upward here: caller frames are above callee frames)
        for src, dst in CALLER.items():
            if src not in pos or dst not in pos:
                continue
            sy0, sh0 = pos[src]
            dy0, dh0 = pos[dst]
            ax = x + 112
            s.arrow(ax, sy0 + sh0 / 2, ax, dy0 + dh0 / 2, color="#7c3aed", marker="arc", dash="3 2", sw=1.3)

        # stack_base line (green dashed) when it differs from current SP/FP; label it
        if sb:
            ysb = y_of(sb) + (y - top_y)
            s.raw(f'<line x1="{x + 100}" y1="{ysb:.1f}" x2="{x + 184}" y2="{ysb:.1f}" stroke="#15803d" stroke-width="1.6" stroke-dasharray="4 2"/>')
            if sb != sp:
                s.text(x + 4, ysb + 3, "%08X" % sb, size=7.2, mono=True, fill="#15803d")
                s.text(x + 62, ysb - 2, "sb", size=7.6, weight="700", fill="#15803d")

        # current SP and FP markers (in this build r7 == sp at snapshots, both point to the same address)
        ysp, yfp = y_of(sp) + (y - top_y), y_of(fp) + (y - top_y)
        s.text(x + 4, ysp + 3, "%08X" % sp, size=7.6, mono=True, fill="#1d4ed8")
        s.text(x + 60, ysp - 3, "SP", size=7.4, weight="700", fill="#1d4ed8")
        s.text(x + 60, ysp + 9, "FP", size=7.4, weight="700", fill="#b91c1c")
        s.arrow(x + 84, ysp - 2, x + 102, ysp, color="#1d4ed8", marker="arb", sw=1.2)
        s.arrow(x + 84, ysp + 8, x + 102, ysp, color="#b91c1c", marker="arr", sw=1.2)
        s.raw(f'<line x1="{x + 102}" y1="{yfp:.1f}" x2="{x + 182}" y2="{yfp:.1f}" stroke="#b91c1c" stroke-width="1.2"/>')

        # footer
        yy = y + 450
        s.text(x + 8, yy, "SP=0x%08X  FP=0x%08X" % (sp, fp), size=8.3)
        s.text(x + 8, yy + 16, "sb=0x%08X  TCB=0x%08X" % (sb, tcb) if sb and tcb else
               ("sb=0x%08X  TCB=system" % sb if sb else "sb=—  TCB=—"), size=8.1, fill=MUTED)
        s.text(x + 8, yy + 32, chain, size=8.0, fill="#334155")

    top = [("S0", "S0 main 启动前"), ("S1", "S1 system LoopHook"), ("S2", "S2 entry 入口"),
           ("S3", "S3 outer 入口"), ("S4", "S4 inner 入口"), ("S5", "S5 helper 内部")]
    top_events = ["启动调度 / LoopHook", "bootstrap→wrapper TCB", "entry 调用 outer", "outer 调用 inner", "inner 调用 helper"]
    bot = [("S6", "S6 helper 返回", 5), ("S7", "S7 inner 挂起前", 4), ("S8", "S8 inner 恢复", 3),
           ("S9", "S9 inner 返回→outer", 2), ("S10", "S10 outer 返回→entry", 1), ("S11", "S11 退出后 system", 0)]
    bot_events = ["inner 挂起前", "Async_Yield / 恢复", "inner 返回", "outer 返回", "entry 返回 / wrapper 退出"]

    s.rect(18, 96, 1844, 1166, fill="#ffffff", stroke="#cbd5e1", rx=14)
    for i, (key, title) in enumerate(top):
        x = x0 + i * step
        if i < len(top) - 1:
            s.arrow(x + colw + 2, 100, x + step - 2, 100, color="#475569", marker="ar", sw=1.7)
            s.text(x + colw + 10, 88, top_events[i], size=9.4, fill="#334155", anchor="middle")
        draw_col(x, top_y, key, title)

    # down arrow S5 -> S6
    lx = x0 + 5 * step
    dcx = lx + colw / 2
    s.arrow(dcx, top_y + col_h + 3, dcx, bot_y - 3, color="#475569", marker="ar", sw=1.7)
    s.text(dcx + 10, (top_y + col_h + bot_y) / 2 + 2, "helper 返回", size=10.2, fill="#334155")

    for key, title, idx in bot:
        x = x0 + idx * step
        draw_col(x, bot_y, key, title)
        if idx > 0:
            xc1 = x + colw / 2
            xc2 = x - step + colw / 2
            s.arrow(xc1 - 8, bot_y + col_h + 20, xc2 + 8, bot_y + col_h + 20, color="#475569", marker="ar", sw=1.7)
            s.text((xc1 + xc2) / 2, bot_y + col_h + 37, bot_events[5 - idx], size=9.4, fill="#334155", anchor="middle")

    # explanation panel
    sy = 1274
    s.rect(30, sy, 1820, 188, fill="#f8fafc", stroke="#cbd5e1", rx=9)
    s.text(46, sy + 26, "共享栈如何容纳多个活跃帧（无堆方案实测）", size=13, weight="700")
    s.lines(46, sy + 48, [
        "FP/SP：每个函数序言把 r7 指向本帧底部；快照处 SP=FP=当前帧底（r7=sp）；调用时 SP 向下增长，返回时逐层回弹。",
        "帧连续：main/start 56 → wrapper 40（TCB32+保存8）→ entry 48 → outer 112 → inner 144；helper 40 在 stack_base 之下。",
        "S5 FP 链：helper 0x2407FE48 → inner 0x2407FE70 → outer 0x2407FF00 → entry 0x2407FF70 → wrapper 0x2407FFA0（每帧 saved r7 指向 caller 帧底）。",
        "stack_base：entry 0x2407FF70 → outer 0x2407FF00 → inner 0x2407FE70；helper 期间保持 0x2407FE70，SP/FP=0x2407FE48（低于 sb 40 B）；返回后恢复。",
        "无堆：heap=0；S1 静态 entry_bootstrap 0x24000CD4 → S2 wrapper 栈 TCB 0x2407FFA0；S11 退出回 system；system TCB 0x24000D58；无临时 TCB/free。",
    ], size=10.6, lh=20)

    # legend
    ly = 1472
    s.rect(30, ly, 1820, 48, fill="#ffffff", stroke="#cbd5e1", rx=9)
    items = [("main/start", "main"), ("system", "sys"), ("wrapper+TCB", "wrap"), ("Fast 帧", "ff"),
             ("helper", "helper"), ("活跃 FP", "red")]
    lx = 46
    for lab, kind in items:
        fill, stroke, dash = STYLE[kind]
        s.rect(lx, ly + 17, 20, 14, fill=fill, stroke=stroke, rx=3, dash=dash, sw=1.2)
        s.text(lx + 26, ly + 28, lab, size=9.4)
        lx += 142 if len(lab) > 8 else 120
    # sb line sample
    s.raw(f'<line x1="{lx}" y1="{ly + 24}" x2="{lx + 26}" y2="{ly + 24}" stroke="#15803d" stroke-width="1.6" stroke-dasharray="4 2"/>')
    s.text(lx + 32, ly + 28, "stack_base", size=9.4)
    lx += 120
    s.arrow(lx, ly + 24, lx + 28, ly + 24, color="#7c3aed", marker="arc", dash="3 2", sw=1.3)
    s.text(lx + 34, ly + 28, "caller (lr)", size=9.4)
    s.text(1100, ly + 21, "heap=0（malloc/free 桩调用即失败）", size=9.6, weight="700", fill="#166534")
    s.text(1100, ly + 37, "静态 .bss：entry_bootstrap 0x24000CD4（S2 前）+ system TCB 0x24000D58", size=8.8, fill=MUTED)
    s.finish(OUT / "shared-stack-noheap.svg")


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
    shared_stack_noheap()
    task_timeline()
    heap_less()
    api_decision()
