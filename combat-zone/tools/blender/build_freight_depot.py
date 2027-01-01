"""Builds the Freight Depot arena from freight_depot_layout.json.

Run it inside Blender. It works in a scene of its own, then writes
apps/client/public/models/freight_depot.glb and a .blend next to the other
sources. COL_ objects are what players bump into; the rest is what they see,
and stays within a few centimetres of them so that cover never lies.

The names after COL_ choose how the mini-map draws a block: see arenaMap.ts.
Material names choose the surface in ArenaSurfaceStyler.ts, and objects called
Roof_, Marks_ or Lamps_ cast no shadow.
"""
import json
import os
import sys

import bmesh
import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "tools/blender"))
from depot_mesh import Builder, place  # noqa: E402

SCENE = "FreightDepot"
WALL = 1.0
ROOF = 7.4
#: The same spacing as the pools of light in ArenaSurfaceStyler.ts.
LAMPS_ALONG, LAMPS_ACROSS, LAMP_HEIGHT = 8.0, 10.5, 5.3

COLLISION_NAMES = {
    "floor": "COL_floor",
    "outer": "COL_outerwall",
    "wall": "COL_entry",
    "tall": "COL_crate",
    "low": "COL_barrier",
    "deck": "COL_landing",
    "ramp": "COL_ramp",
}
# part: (material, metallic, roughness)
PARTS = {
    "Structure_Floor": ("FD_Floor", 0.0, 0.8),
    "Structure_Walls": ("FD_Wall", 0.1, 0.75),
    "Props_Paint": ("FD_Paint", 0.25, 0.55),
    "Props_Metal": ("FD_Metal", 0.3, 0.5),
    "Props_Solid": ("FD_Solid", 0.0, 0.85),
    "Marks_Paint": ("FD_Mark", 0.0, 0.7),
    "Lamps_Glow": ("FD_Lamp", 0.0, 1.0),
    "Roof_Steel": ("FD_Roof", 0.3, 0.7),
}

STEEL, DARK, PALE = 0x59626F, 0x2B313B, 0xC8CDD4
CONCRETE, WOOD, WOOD_FRAME = 0x7E838A, 0x8E7A5C, 0x66553F
YELLOW, WHITE = 0xE8B21E, 0xE6E9ED
LAMP, SCREEN = 0xFFE2B0, 0x4FC3E8
#: Team 1's end is blue and team 2's is amber, so nobody gets lost.
#: Nothing red or green: those mark enemies and teammates.
ENDS = {
    -1: (0x2F6C9E, 0x2A8489, 0x45649A),
    0: (0x7D8793, 0x8B8F86),
    1: (0xC98526, 0xB98A3C, 0x9C8458),
}
COMPANIES = ("NOVA CARGO", "HELIX", "ORBIT", "TRIDENT", "POLAR LINE")


def darker(color, by=0.6):
    return sum(int(((color >> s) & 255) * by) << s for s in (16, 8, 0))


# --- Blocks -----------------------------------------------------------------
def container(b, a0, c0, a1, c1, top, color, company):
    """Ribbed sides inside a welded frame, doors at one end."""
    is_long = a1 - a0 >= c1 - c0
    frame, edge, sunk = darker(color, 0.72), 0.13, 0.04
    b.box("Props_Paint", a0 + sunk, c0 + sunk, a1 - sunk, c1 - sunk, 0, top - sunk, color, "h")
    for a in (a0, a1 - edge):
        for c in (c0, c1 - edge):
            b.box("Props_Metal", a, c, a + edge, c + edge, 0, top, frame)
    for low, high in ((0, 0.16), (top - 0.12, top)):
        for c in (c0, c1 - edge):
            b.box("Props_Metal", a0 + edge, c, a1 - edge, c + edge, low, high, frame, "aA")
        for a in (a0, a1 - edge):
            b.box("Props_Metal", a, c0 + edge, a + edge, c1 - edge, low, high, frame, "cC")
    # Two doors with locking bars, at the end that faces the middle.
    if is_long:
        at, out, low, high = (a1, 1, c0, c1) if a0 < 0 else (a0, -1, c0, c1)
    else:
        at, out, low, high = (c0, -1, a0, a1) if c0 > 0 else (c1, 1, a0, a1)

    def on_door(s0, s1, h0, h1, depth, paint):
        near, far = at - out * 0.05, at - out * (0.03 - depth)
        if is_long:
            b.box("Props_Metal", near, s0, far, s1, h0, h1, paint)
        else:
            b.box("Props_Metal", s0, near, s1, far, h0, h1, paint)

    middle = (low + high) / 2
    on_door(low + edge, middle - 0.015, 0.16, top - 0.12, 0, color)
    on_door(middle + 0.015, high - edge, 0.16, top - 0.12, 0, color)
    for share in (0.2, 0.38, 0.62, 0.8):
        bar = low + (high - low) * share
        on_door(bar - 0.02, bar + 0.02, 0.2, top - 0.16, 0.03, 0x8A929C)
        on_door(bar - 0.02, bar + 0.13, 1.05, 1.1, 0.035, 0x8A929C)
    length = max(a1 - a0, c1 - c0)
    size = min(0.75, length * 0.9 / (len(company) * 0.62))
    for side in (-1, 1):
        spot = 0.012
        if is_long:
            at_c = c0 + sunk - spot if side < 0 else c1 - sunk + spot
            where, normal = ((a0 + a1) / 2, at_c, top * 0.62), (0, side, 0)
        else:
            at_a = a0 + sunk - spot if side < 0 else a1 - sunk + spot
            where, normal = (at_a, (c0 + c1) / 2, top * 0.62), (side, 0, 0)
        b.text("Marks_Paint", company, where, normal, size, WHITE)


def crates(b, a0, c0, a1, c1, top, stacked=1):
    """Wooden boxes that fill the block: planks inside a raised frame."""
    along = a1 - a0 >= c1 - c0
    count = max(1, round(max(a1 - a0, c1 - c0) / (top / stacked * 1.15)))
    for level in range(stacked):
        h0, h1 = top * level / stacked, top * (level + 1) / stacked
        for i in range(count):
            f0, f1 = i / count, (i + 1) / count
            if along:
                x0, x1, y0, y1 = a0 + (a1 - a0) * f0, a0 + (a1 - a0) * f1, c0, c1
            else:
                x0, x1, y0, y1 = a0, a1, c0 + (c1 - c0) * f0, c0 + (c1 - c0) * f1
            tone = darker(WOOD, 0.88 + 0.12 * ((i + level) % 2))
            g, s, e = 0.012, 0.045, 0.1
            x0, x1, y0, y1 = x0 + g, x1 - g, y0 + g, y1 - g
            b.box("Props_Solid", x0 + s, y0 + s, x1 - s, y1 - s, h0, h1 - 0.02, tone, "h")
            # Gaps between the planks.
            for k in range(1, 5):
                h = h0 + (h1 - h0) * k / 5
                t = 0.004
                b.box("Props_Solid", x0 + s - t, y0 + s - t, x1 - s + t, y1 - s + t, h - 0.008, h + 0.008, 0x2E261C, "hH")
            for x in (x0, x1 - e):
                for y in (y0, y1 - e):
                    b.box("Props_Solid", x, y, x + e, y + e, h0, h1, WOOD_FRAME)
            for low, high in ((h0, h0 + e), (h1 - e, h1)):
                for y in (y0, y1 - e):
                    b.box("Props_Solid", x0 + e, y, x1 - e, y + e, low, high, WOOD_FRAME, "aA")
                for x in (x0, x1 - e):
                    b.box("Props_Solid", x, y0 + e, x + e, y1 - e, low, high, WOOD_FRAME, "cC")


def stripes(b, axis, at, normal, start, end, h0, h1, step=0.35):
    """Yellow and black warning bars on an upright face."""
    count = max(2, round((end - start) / step))
    for i in range(count):
        s0 = start + (end - start) * i / count
        s1 = start + (end - start) * (i + 1) / count
        ring = [(s0, h0), (s1, h0), (s1, h1), (s0, h1)]
        points = [(s, at, h) if axis == "along" else (at, s, h) for s, h in ring]
        b.face("Marks_Paint", points, normal, YELLOW if i % 2 else DARK)


def edge_stripes(b, a0, c0, a1, c1, h0, h1, step=0.35):
    gap = 0.012
    stripes(b, "along", c0 - gap, (0, -1, 0), a0, a1, h0, h1, step)
    stripes(b, "along", c1 + gap, (0, 1, 0), a0, a1, h0, h1, step)
    stripes(b, "across", a0 - gap, (-1, 0, 0), c0, c1, h0, h1, step)
    stripes(b, "across", a1 + gap, (1, 0, 0), c0, c1, h0, h1, step)


def concrete(b, a0, c0, a1, c1, top):
    b.box("Props_Solid", a0, c0, a1, c1, 0, top, CONCRETE)
    edge_stripes(b, a0, c0, a1, c1, top - 0.28, top - 0.08)


def screen(b, a0, c0, a1, c1, top):
    """A blast wall of concrete slabs under a steel cap."""
    b.box("Structure_Walls", a0, c0, a1, c1, 0, top - 0.15, CONCRETE, "H")
    b.box("Props_Metal", a0 - 0.02, c0 - 0.02, a1 + 0.02, c1 + 0.02, top - 0.15, top, DARK)
    edge_stripes(b, a0, c0, a1, c1, 0.02, 0.3, 0.5)


def truck(b, a0, c0, a1, c1, top):
    """A box lorry with side skirts: nothing shows or shoots underneath."""
    cab = a0 + 1.9
    body, blue = 0xD3D8DE, 0x3D6E9C
    b.box("Props_Paint", cab + 0.12, c0 + 0.03, a1 - 0.03, c1 - 0.03, 0.85, top - 0.03, body, "")
    for c in (c0, c1 - 0.1):
        for low, high in ((0.72, 0.9), (top - 0.12, top)):
            b.box("Props_Metal", cab + 0.1, c, a1, c + 0.1, low, high, STEEL)
    b.box("Props_Metal", cab + 0.12, c0 + 0.02, a1, c1 - 0.02, 0, 0.74, DARK)
    for along in (a1 - 0.1, cab + 0.1):
        for c in (c0, c1 - 0.1):
            b.box("Props_Metal", along, c, along + 0.1, c + 0.1, 0.72, top, STEEL)
    # Cab: flat front, big windows.
    b.box("Props_Metal", a0 + 0.02, c0 + 0.04, cab, c1 - 0.04, 0.3, top - 0.1, blue)
    b.box("Props_Metal", a0, c0 + 0.02, cab + 0.12, c1 - 0.02, 0, 0.42, DARK)
    glass = 0x0E1A24
    b.box("Props_Metal", a0 - 0.0, c0 + 0.2, a0 + 0.05, c1 - 0.2, 1.65, top - 0.35, glass)
    for c in (c0 + 0.03, c1 - 0.05):
        b.box("Props_Metal", a0 + 0.3, c, a0 + 1.3, c + 0.02, 1.65, top - 0.4, glass)
        b.box("Props_Metal", a0 + 1.4, c, a0 + 1.46, c + 0.02, 1.0, 1.4, PALE)
    for c in (c0 + 0.25, c1 - 0.65):
        b.box("Lamps_Glow", a0 - 0.01, c, a0 + 0.02, c + 0.4, 0.62, 0.8, LAMP)
        b.box("Lamps_Glow", a1 - 0.02, c + 0.1, a1 + 0.01, c + 0.3, 0.78, 0.86, 0xFF9A3A)
    for along in (a0 + 0.95, a1 - 1.9, a1 - 0.8):
        for c, out in ((c0, -1), (c1, 1)):
            b.disc("Props_Metal", along, c + out * 0.005, 0.5, 0.5, (0, out, 0), 0x14171C, 18)
            b.disc("Props_Metal", along, c + out * 0.012, 0.5, 0.26, (0, out, 0), PALE, 12)
    for c, out in ((c0 + 0.03, -1), (c1 - 0.03, 1)):
        b.text("Marks_Paint", "NOVA CARGO", ((cab + a1) / 2, c + out * 0.014, 2.05), (0, out, 0), 0.72, 0x2F6C9E)
    for h in (1.2, 1.8, 2.4):
        b.box("Props_Metal", a1 - 0.03, c0 + 0.15, a1, c1 - 0.15, h, h + 0.05, STEEL)


def booth(b, a0, c0, a1, c1, top):
    """The dispatch office in the middle of the hall."""
    b.box("Structure_Walls", a0, c0, a1, c1, 0, 1.0, 0x6C7888, "H")
    b.box("Props_Metal", a0 - 0.03, c0 - 0.03, a1 + 0.03, c1 + 0.03, 0.98, 1.08, DARK)
    b.box("Lamps_Glow", a0 + 0.06, c0 + 0.06, a1 - 0.06, c1 - 0.06, 1.08, 2.25, 0x1B3340, "hH")
    b.box("Props_Metal", a0 - 0.03, c0 - 0.03, a1 + 0.03, c1 + 0.03, 2.2, top, 0x39424F)
    for c in (c0, (c0 + c1) / 2 - 0.05, c1 - 0.1):
        b.box("Props_Metal", a0, c, a0 + 0.1, c + 0.1, 1.05, 2.25, DARK)
        b.box("Props_Metal", a1 - 0.1, c, a1, c + 0.1, 1.05, 2.25, DARK)
    for c in (c0, c1 - 0.1):
        b.box("Props_Metal", (a0 + a1) / 2 - 0.05, c, (a0 + a1) / 2 + 0.05, c + 0.1, 1.05, 2.25, DARK)
    for side, a in ((-1, a0), (1, a1)):
        for c, wide in ((-1.9, 0.8), (-0.95, 0.5), (0.5, 0.7), (1.5, 0.6)):
            face = a - side * 0.05
            b.box("Lamps_Glow", face, c, face + side * 0.015, c + wide, 1.3, 1.75, SCREEN)
        b.text("Lamps_Glow", "FREIGHT DEPOT", (a + side * 0.045, 0, 2.62), (side, 0, 0), 0.5, LAMP)
    edge_stripes(b, a0, c0, a1, c1, 0.02, 0.22, 0.4)


def hall_wall(b, a0, c0, a1, c1, top):
    b.box("Structure_Walls", a0, c0, a1, c1, 0, top - 0.2, 0x78818D, "H")
    b.box("Props_Metal", a0 - 0.03, c0 - 0.03, a1 + 0.03, c1 + 0.03, top - 0.2, top, DARK)


def deck(b, a0, c0, a1, c1, top):
    b.box("Props_Solid", a0, c0, a1, c1, 0, top, 0x7D838B, "HC")
    b.box("Structure_Walls", a0, c0, a1, c1, top - 0.02, top, 0x6B727C, "aAcCh")
    stripes(b, "along", c0 - 0.012, (0, -1, 0), a0, a1, top - 0.25, top - 0.03)
    for i in range(6):
        along = a0 + 0.5 + i * (a1 - a0 - 1) / 5
        b.box("Props_Metal", along - 0.14, c0 - 0.05, along + 0.14, c0, 0.5, 1.15, 0x181B20)
    lay(b, a0 + 0.05, c0 + 0.05, a1 - 0.05, c0 + 0.17, top, YELLOW)


def ramp(b, a0, c0, a1, c1, top, high):
    low = a1 if high == a0 else a0
    b.face("Props_Solid", [(low, c0, 0.01), (high, c0, top), (high, c1, top), (low, c1, 0.01)], (0, 0, 1), 0x8A8F96)
    for c, out in ((c0, -1), (c1, 1)):
        b.face("Props_Solid", [(low, c, 0), (high, c, 0), (high, c, top)], (0, out, 0), 0x6E747C)
    for i in range(1, 9):
        f0, f1 = i / 9, i / 9 + 0.02
        p = [(low + (high - low) * f, top * f + 0.014) for f in (f0, f1)]
        b.face("Marks_Paint", [(p[0][0], c0 + 0.2, p[0][1]), (p[1][0], c0 + 0.2, p[1][1]),
                               (p[1][0], c1 - 0.2, p[1][1]), (p[0][0], c1 - 0.2, p[0][1])], (0, 0, 1), YELLOW)


# --- The building -------------------------------------------------------------
def lay(b, a0, c0, a1, c1, height, color):
    """Paint on a floor."""
    h = height + 0.012
    b.face("Marks_Paint", [(a0, c0, h), (a1, c0, h), (a1, c1, h), (a0, c1, h)], (0, 0, 1), color)


def floor(b, length, width):
    b.box("Structure_Floor", -length, -width, length, width, -0.5, 0, 0x474C54, "aAcCh")
    for side in (-1, 1):
        # Lane edges, start boxes and the name of each end.
        lay(b, side * 8.5, -13.9, side * 21, -13.78, 0, YELLOW)
        lay(b, side * 9.3, 14.6, side * 17, 14.72, 0, YELLOW)
        lay(b, side * 14.6, -1.6, side * 18.6, -1.48, 0, WHITE)
        lay(b, side * 14.6, 1.48, side * 18.6, 1.6, 0, WHITE)
        for c in (-17.7, 17.7):
            a, r = side * 25, 1.5
            for s0, s1, t0, t1 in ((-r, r, -r, 0.12 - r), (-r, r, r - 0.12, r), (-r, 0.12 - r, -r, r), (r - 0.12, r, -r, r)):
                lay(b, a + s0, c + t0, a + s1, c + t1, 0, ENDS[side][0])
        name = "A" if side < 0 else "B"
        for c in (-9.5, 9.5):
            b.text("Marks_Paint", name, (side * 24.5, c, 0.014), (0, 0, 1), 3.2, ENDS[side][0], flat_up=(-side, 0, 0))


def shutter(b, along0, along1, at, inward, top, base=0.0, across=False):
    """A roll-up door, flat against an outer wall."""
    steps = 9
    for i in range(steps):
        h0 = base + (top - base) * i / steps
        h1 = base + (top - base) * (i + 1) / steps - 0.05
        depth = at + inward * 0.05
        box = (at, along0, depth, along1) if across else (along0, at, along1, depth)
        b.box("Props_Metal", *box, h0, h1, 0x9AA2AC)
    for edge in (along0 - 0.16, along1):
        depth = at + inward * 0.09
        box = (at, edge, depth, edge + 0.16) if across else (edge, at, edge + 0.16, depth)
        b.box("Props_Metal", *box, base, top + 0.16, YELLOW)
    depth = at + inward * 0.09
    box = (at, along0, depth, along1) if across else (along0, at, along1, depth)
    b.box("Props_Metal", *box, top, top + 0.16, YELLOW)


def outer_walls(b, length, width):
    for side in (-1, 1):
        end = ENDS[side]
        b.box("Structure_Walls", side * length, -width, side * (length + 0.3), width, 0, ROOF, 0x5F6873, "hH")
        b.box("Structure_Walls", -length, side * width, length, side * (width + 0.3), 0, ROOF, 0x5F6873, "hH")
        a = side * (length - 0.015)
        points = [(a, -width, 3.3), (a, width, 3.3), (a, width, 3.75), (a, -width, 3.75)]
        b.face("Marks_Paint", points, (-side, 0, 0), end[0])
        for c in (-10.2, 6.2):
            shutter(b, c, c + 4, side * length, -side, 3.1, across=True)
        b.text("Marks_Paint", "BAY A" if side < 0 else "BAY B", (a, 0, 4.75), (-side, 0, 0), 1.7, WHITE)
        for lane in (-1, 1):
            c = lane * (width - 0.015)
            points = [(0, c, 3.3), (side * length, c, 3.3), (side * length, c, 3.75), (0, c, 3.75)]
            b.face("Marks_Paint", points, (0, -lane, 0), end[0])
            b.text("Marks_Paint", "LONG LANE" if lane < 0 else "YARD", (side * 13.5, c, 4.75), (0, -lane, 0), 1.6, WHITE)
        for i in range(8):
            along = -length + i * 8
            b.box("Roof_Steel", along - 0.14, side * width, along + 0.14, side * (width - 0.1), 0, ROOF, STEEL)
    for along in (-3.6, 0.6):
        shutter(b, along, along + 3, width, -1, 4.3, base=1.5)
    for along in (-9, 5):
        shutter(b, along, along + 4, -width, 1, 3.1)
    for c, h in ((-width + 0.3, 5.75), (width - 0.3, 5.75)):
        b.box("Roof_Steel", -length, c - 0.25, length, c + 0.25, h, h + 0.5, 0x8C949E)


def roof(b, length, width):
    """Open skylights between steel sheets; the moon comes through the gaps."""
    sheet = 0x3A424E
    bands = 7
    for i in range(bands):
        a0 = -length + 2 * length * i / bands
        a1 = a0 + 2 * length / bands
        for c0, c1 in ((-width, -13.2), (-7.8, 7.8), (13.2, width)):
            b.face("Roof_Steel", [(a0, c0, ROOF), (a1, c0, ROOF), (a1, c1, ROOF), (a0, c1, ROOF)], (0, 0, -1), sheet)
        for c0, c1 in ((-13.2, -7.8), (7.8, 13.2)):
            b.face("Roof_Steel", [(a0, c0, ROOF), (a0 + 1.6, c0, ROOF), (a0 + 1.6, c1, ROOF), (a0, c1, ROOF)], (0, 0, -1), sheet)
            for c in (c0 + 1.8, c0 + 3.6):
                b.beam("Roof_Steel", (a0 + 1.6, c, ROOF), (a1, c, ROOF), 0.07, DARK)
    low = 6.15
    for i in range(8):
        along = -length + i * 8
        b.beam("Roof_Steel", (along, -width, ROOF - 0.08), (along, width, ROOF - 0.08), 0.18, STEEL)
        b.beam("Roof_Steel", (along, -width, low), (along, width, low), 0.16, STEEL)
        steps = 12
        for k in range(steps):
            c0 = -width + 2 * width * k / steps
            c1 = c0 + 2 * width / steps
            ends = (low, ROOF - 0.1) if k % 2 == 0 else (ROOF - 0.1, low)
            b.beam("Roof_Steel", (along, c0, ends[0]), (along, c1, ends[1]), 0.09, STEEL)
    for c in (-16, -5.25, 5.25, 16):
        b.beam("Roof_Steel", (-length, c, low + 0.12), (length, c, low + 0.12), 0.1, DARK)


def lamps(b, length, width):
    along = -length + LAMPS_ALONG / 2
    while along < length:
        for k in (-1.5, -0.5, 0.5, 1.5):
            c = k * LAMPS_ACROSS
            b.beam("Roof_Steel", (along, c, LAMP_HEIGHT + 0.3), (along, c, ROOF), 0.03, DARK)
            b.box("Roof_Steel", along - 0.75, c - 0.17, along + 0.75, c + 0.17, LAMP_HEIGHT + 0.03, LAMP_HEIGHT + 0.3, 0x4A525E)
            b.box("Lamps_Glow", along - 0.7, c - 0.13, along + 0.7, c + 0.13, LAMP_HEIGHT, LAMP_HEIGHT + 0.04, LAMP)
        along += LAMPS_ALONG


# --- Putting it together ------------------------------------------------------
def solid(a0, c0, a1, c1, bottom, top, low_end=None):
    """Eight corners, or a wedge whose top meets the floor at low_end."""
    corners = [
        place(a, c, bottom + 0.01 if h == top and a == low_end else h)
        for a in (a0, a1)
        for c in (c0, c1)
        for h in (bottom, top)
    ]
    faces = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return corners, faces


def add_collider(scene, name, shape):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(shape[0], [], shape[1])
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.hide_render = True
    obj.display_type = "WIRE"
    scene.collection.objects.link(obj)


def read_blocks(layout):
    for block in layout["middle"]:
        yield (*block, None)[:7]
    for block in layout["mirrored"]:
        kind, a0, c0, a1, c1, top, look = (*block, None)[:7]
        yield kind, a0, c0, a1, c1, top, look
        yield kind, -a1, c0, -a0, c1, top, look


def dress(b, blocks):
    number = 0
    for kind, a0, c0, a1, c1, top, look in blocks:
        middle = (a0 + a1) / 2
        end = 0 if abs(middle) < 1 else (1 if middle > 0 else -1)
        box = (a0, c0, a1, c1, top)
        if look in ("container", "pair"):
            halves = [(c0, c1)] if look == "container" else [(c0, (c0 + c1) / 2 - 0.02), ((c0 + c1) / 2 + 0.02, c1)]
            for low, high in halves:
                # The same number for both sides of a mirrored pair.
                company = COMPANIES[(number // 2) % len(COMPANIES)]
                container(b, a0, low, a1, high, top, ENDS[end][(number // 2) % len(ENDS[end])], company)
                number += 2 if end == 0 else 1
        elif look == "crates":
            crates(b, *box)
        elif look == "goods":
            crates(b, *box, stacked=2)
        elif look == "concrete":
            concrete(b, *box)
        elif look == "screen":
            screen(b, *box)
        elif look == "truck":
            truck(b, *box)
        elif look == "booth":
            booth(b, *box)
        elif kind == "wall":
            hall_wall(b, *box)
        elif kind == "deck":
            deck(b, *box)
        elif kind == "ramp":
            ramp(b, *box, a1 if a0 < 0 else a0)


def clear_scene():
    scene = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
    for obj in list(scene.objects):
        data, is_mesh = obj.data, obj.type == "MESH"
        bpy.data.objects.remove(obj, do_unlink=True)
        if is_mesh and data.users == 0:
            bpy.data.meshes.remove(data)
    bpy.context.window.scene = scene
    return scene


def make_materials():
    materials = {}
    for part, (name, metallic, roughness) in PARTS.items():
        result = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        result.use_nodes = True
        nodes, links = result.node_tree.nodes, result.node_tree.links
        shader = next(n for n in nodes if n.type == "BSDF_PRINCIPLED")
        shader.inputs["Metallic"].default_value = metallic
        shader.inputs["Roughness"].default_value = roughness
        paint = next((n for n in nodes if n.type == "VERTEX_COLOR"), None)
        if not paint:
            paint = nodes.new("ShaderNodeVertexColor")
            paint.layer_name = "Color"
            links.new(paint.outputs["Color"], shader.inputs["Base Color"])
        materials[part] = result
    return materials


def build():
    with open(os.path.join(ROOT, "tools/blender/freight_depot_layout.json")) as file:
        layout = json.load(file)
    length, width, high = layout["halfLength"], layout["halfWidth"], layout["wallHeight"]
    scene = clear_scene()
    blocks = list(read_blocks(layout))

    b = Builder()
    floor(b, length, width)
    outer_walls(b, length, width)
    roof(b, length, width)
    lamps(b, length, width)
    dress(b, blocks)
    b.build(scene, make_materials())

    solids = [("floor", solid(-length - WALL, -width - WALL, length + WALL, width + WALL, -1, 0))]
    for side in (-1, 1):
        a0, a1 = sorted((side * length, side * (length + WALL)))
        solids.append(("outer", solid(a0, -width - WALL, a1, width + WALL, 0, high)))
        c0, c1 = sorted((side * width, side * (width + WALL)))
        solids.append(("outer", solid(-length, c0, length, c1, 0, high)))
    for kind, a0, c0, a1, c1, top, _ in blocks:
        low_end = (a0 if a0 < 0 else a1) if kind == "ramp" else None
        solids.append((kind, solid(a0, c0, a1, c1, 0, top, low_end)))
    counts = {}
    for kind, shape in solids:
        counts[kind] = counts.get(kind, 0) + 1
        add_collider(scene, f"{COLLISION_NAMES[kind]}_{counts[kind]:03d}", shape)
    for letter, (along, across) in zip("ABCD", layout["starts"]):
        spawn = bpy.data.objects.new(f"SPAWN_{letter}_Depot", None)
        spawn.location = place(along, across, 0.12)
        scene.collection.objects.link(spawn)

    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(
        filepath=os.path.join(ROOT, "apps/client/public/models/freight_depot.glb"),
        export_format="GLB",
        use_active_scene=True,
        export_yup=True,
        export_texcoords=False,
        export_animations=False,
    )
    source = os.path.join(ROOT, "apps/client/assets-source/arena")
    os.makedirs(source, exist_ok=True)
    bpy.data.libraries.write(
        os.path.join(source, "freight_depot.blend"), {scene}, fake_user=True, compress=True
    )
    triangles = {
        name: sum(len(points) - 2 for points, _ in faces) for name, faces in b.parts.items()
    }
    return {"colliders": counts, "triangles": triangles}


if __name__ == "__main__":
    print(build())
