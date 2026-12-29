"""P1 'live-hub' assets that runtime components request via useSprite:

  v1/textures/recipe-paper.png      64x64  opaque RGB, non-tiled parchment sheet
  v1/textures/banner-cloth.png      64x64  opaque RGB, XY-seamless cloth weave
  v1/sprites/props/recipe-board.png 128x96 RGBA  oak board + parchment backing + brass pins
  v1/sprites/props/recipe-note-1.png 24x32 RGBA  pinned parchment note (scribbles, iron tack)
  v1/sprites/props/recipe-note-2.png 24x32 RGBA  variant: amber pin, moss star + amber flask doodle
  v1/sprites/props/chest-glow.png   64x64  RGBA  soft additive coin-shine glow (radial falloff)
  v1/sprites/fx/blob-shadow.png     32x16  RGBA  soft contact shadow (#120B07, max 40 % alpha)

Notes are drawn to match DiscoveryBoard.tsx: the engine overlays a 16x16 LogoDecal at
pixels (4,3)-(20,19) of the 24x32 note, so that window is a clean parchment square framed
by a 1px shade ring; the scribbles/doodles live below it. The engine also pins a small
brass pin at the top centre, so the baked tack/amber pin sits at the same spot.
"""
from __future__ import annotations

import math

from pixlib import Canvas, hash01, hash_int, mix, rgba
from gen_props import rrect

OUT = '#241A14'
DEEP = '#3A2214'
OAK = '#6B4426'
OAK_L = '#8C5A2E'
OAK_HI = '#A97142'
GOLD = '#F2B33D'
GOLD_HI = '#FFE08A'
GOLD_SH = '#B8791A'
PARCH = '#F2DFB8'
PARCH_SH = '#D9C294'
PARCH_EDGE = '#B89B6A'


# ============================================================================
# recipe-paper.png — 64x64 opaque parchment sheet (non-tiled)
# palette: #F2DFB8 #D9C294 #B89B6A #3A2214
# ============================================================================

def build_recipe_paper():
    BASE, SH, EDGE, INK = PARCH, PARCH_SH, PARCH_EDGE, DEEP
    W = H = 64
    cv = Canvas(W, H, BASE)

    # --- soft aged mottling near the margins (kept away from the centre so
    #     dynamic ink lines drawn on top always read cleanly) ---
    blobs = [(11, 13, 6.0, 3.2), (49, 9, 4.5, 3.0), (53, 47, 6.5, 4.2), (12, 51, 4.6, 3.4),
             (45, 23, 3.2, 2.2), (22, 57, 3.4, 2.0), (57, 30, 2.6, 3.6)]
    for bi, (bx, by, brx, bry) in enumerate(blobs):
        for y in range(int(by - bry) - 1, int(by + bry) + 2):
            for x in range(int(bx - brx) - 1, int(bx + brx) + 2):
                if not (2 <= x < W - 2 and 2 <= y < H - 2):
                    continue
                dx = (x + 0.5 - bx) / brx
                dy = (y + 0.5 - by) / bry
                d = dx * dx + dy * dy
                if d <= 0.55:
                    cv.put(x, y, SH)
                elif d <= 1.0 and ((x + y) & 1 == 0):
                    cv.put(x, y, SH)
    # deeper stain cores on the two largest blotches
    for (cx, cy, pts) in ((53, 47, [(51, 46), (52, 46), (53, 47), (52, 48), (54, 48)]),
                          (11, 13, [(10, 13), (11, 13), (12, 14)])):
        for (px, py) in pts:
            cv.put(px, py, EDGE)
    # paper fibres: sparse 1-2 px flecks
    for i in range(46):
        x = hash_int(11, i, 5, W - 7)
        y = hash_int(12, i, 5, H - 7)
        col = EDGE if hash01(13, i) < 0.45 else SH
        cv.put(x, y, col)
        if hash01(14, i) < 0.35:
            cv.put(x + 1, y, col)
    # horizontal fold crease across the middle (dashed, two-tone)
    for x in range(3, W - 3):
        if x % 6 in (0, 1, 2):
            cv.put(x, 32, SH)
        if x % 6 in (3,) and hash01(15, x) < 0.5:
            cv.put(x, 32, EDGE)
        if x % 8 in (1, 2):
            cv.put(x, 33, SH)
    # --- aged border: 1px deckled EDGE line + 1px SH inner mat ---
    for x in range(W):
        for y in (0, H - 1):
            cv.put(x, y, EDGE if (x % 5 != 2) else SH)
        for y in (1, H - 2):
            cv.put(x, y, SH if (x % 7 != 3) else EDGE)
    for y in range(H):
        for x in (0, W - 1):
            cv.put(x, y, EDGE if (y % 5 != 2) else SH)
        for x in (1, W - 2):
            cv.put(x, y, SH if (y % 7 != 3) else EDGE)
    # slightly heavier corner wear
    for (cx, cy, sx, sy) in ((0, 0, 1, 1), (W - 1, 0, -1, 1), (0, H - 1, 1, -1), (W - 1, H - 1, -1, -1)):
        for k in range(4):
            cv.put(cx + sx * k, cy, EDGE)
            cv.put(cx, cy + sy * k, EDGE)
        for k in range(1, 4):
            cv.put(cx + sx * k, cy + sy * 1, SH)
            cv.put(cx + sx * 1, cy + sy * k, SH)
    # corner registration ticks (2x2 ink dots, echo the procedural note sheet);
    # the bottom-right corner carries the dog-ear fold instead of a tick
    for (tx, ty) in ((4, 4), (W - 6, 4), (4, H - 6)):
        cv.rect(tx, ty, tx + 2, ty + 2, INK)
        cv.put(tx, ty, EDGE)
    # --- turned-up dog-ear at the bottom-right corner (drawn in parchment tones) ---
    # flap face = corner triangle (a+b <= 7, a = distance from right edge, b = from bottom)
    for y in range(54, H):
        for x in range(54, W):
            a = (W - 1) - x
            b = (H - 1) - y
            s = a + b
            if s <= 7:
                cv.put(x, y, SH)                 # folded flap face (shadowed parchment)
                if s == 5 and a >= 1 and b >= 1:
                    cv.put(x, y, BASE)           # light catching the fold ridge
                if s == 0:
                    cv.put(x, y, EDGE)           # worn tip
            elif s <= 9:
                cv.put(x, y, EDGE)               # crease line
    return cv


# ============================================================================
# banner-cloth.png — 64x64 opaque, XY seamless plain-weave cloth
# palette: #F2DFB8 #E6CFA3 #C9AD7C
# ============================================================================

def build_banner_cloth():
    BASE, MID, THREAD = PARCH, '#E6CFA3', '#C9AD7C'
    W = H = 64
    cv = Canvas(W, H, BASE)
    # 2x2 basket weave (period 4 -> tiles on both axes)
    for y in range(H):
        for x in range(W):
            cell = ((x // 2) + (y // 2)) & 1
            col = MID if cell else BASE
            # broken warp/weft thread accents every 8 px (over-under)
            if x % 8 == 0 and (y // 2) % 4 == 0:
                col = THREAD
            elif y % 8 == 0 and (x // 2) % 4 == 2:
                col = THREAD
            cv.put(x, y, col)
    # hand-woven slubs: short THREAD runs (wrapped modulo 64 -> seamless)
    slubs = [
        (6, 3, 5, True), (22, 11, 4, True), (40, 6, 6, True), (54, 20, 4, True),
        (12, 24, 5, True), (34, 29, 4, True), (50, 37, 5, True), (8, 43, 6, True),
        (28, 47, 4, True), (44, 52, 5, True), (58, 58, 4, True), (18, 59, 5, True),
        (5, 14, 4, False), (13, 34, 5, False), (27, 8, 4, False), (37, 20, 5, False),
        (45, 42, 4, False), (57, 12, 5, False), (61, 30, 4, False), (21, 52, 4, False),
        (33, 58, 4, False), (51, 2, 4, False),
    ]
    for (sx, sy, ln, horiz) in slubs:
        for k in range(ln):
            x = (sx + (k if horiz else 0)) % W
            y = (sy + (0 if horiz else k)) % H
            cv.put(x, y, THREAD)
    return cv


# ============================================================================
# recipe-board.png — 128x96 RGBA oak board, parchment backing, brass pins
# ============================================================================

def _pin(cv, cx, cy, r=2.6):
    """Brass pin head: dark rim, brass body, coin-highlight glint."""
    for y in range(int(cy - r) - 2, int(cy + r) + 3):
        for x in range(int(cx - r) - 2, int(cx + r) + 3):
            d = math.hypot(x + 0.5 - cx, y + 0.5 - cy)
            if d <= r + 1.05:
                cv.put(x, y, DEEP)                      # 1px walnut rim
            if d <= r:
                col = GOLD
                if d > r - 1.1 and (x + 0.5 - cx) + (y + 0.5 - cy) > 0.8:
                    col = GOLD_SH                        # lower-right shade
                cv.put(x, y, col)
            if d <= r - 1.9:
                cv.put(x, y, GOLD_HI)                    # glint core
    cv.put(int(cx - 1.0), int(cy - 1.0), '#FFF3B0')


def _brass_corner(cv, x0, y0, sx, sy, size=11, thick=3):
    """L-shaped brass corner bracket; (x0,y0) is the outer corner, sx/sy = +/-1 inward."""
    for a in range(size):
        for t in range(thick):
            # horizontal arm
            x = x0 + sx * a
            y = y0 + sy * t
            col = GOLD
            if t == 0:
                col = GOLD_HI
            elif t == thick - 1:
                col = GOLD_SH
            cv.put(x, y, col)
            # vertical arm
            x = x0 + sx * t
            y = y0 + sy * a
            col = GOLD
            if t == 0:
                col = GOLD_HI
            elif t == thick - 1:
                col = GOLD_SH
            cv.put(x, y, col)
    # outline the inner (concave) edge of the L in deep wood for crispness
    for a in range(thick + 1, size):
        cv.put(x0 + sx * a, y0 + sy * thick, DEEP)
        cv.put(x0 + sx * thick, y0 + sy * a, DEEP)
    # rivet dots on each arm (dark walnut pinhole + brass ring)
    cv.put(x0 + sx * (size - 4), y0 + sy * 1, DEEP)
    cv.put(x0 + sx * 1, y0 + sy * (size - 4), DEEP)
    cv.put(x0 + sx * (size - 3), y0 + sy * 1, GOLD_SH)
    cv.put(x0 + sx * 1, y0 + sy * (size - 3), GOLD_SH)


def build_recipe_board():
    W, H = 128, 96
    cv = Canvas(W, H)
    HL = OAK_L
    SOC = '#43291A'          # dark shade variant of oak for inner bevels
    SHADE_P = '#C9AE7E'      # parchment aged shade
    # ---------------- brass hanging loops (tuck behind the top edge) ----------------
    for lx in (30.0, 98.0):
        for y in range(0, 10):
            for x in range(int(lx) - 7, int(lx) + 8):
                dx = (x + 0.5 - lx) / 5.0
                dy = (y + 0.5 - 5.0) / 5.2
                o = dx * dx + dy * dy
                if 0.30 <= o <= 1.0:
                    col = GOLD
                    if dx + dy > 0.45:
                        col = GOLD_SH
                    if dx + dy < -0.55:
                        col = GOLD_HI
                    cv.put(x, y, col)
    # ---------------- oak board silhouette: rounded rect (3,5)-(125,93) ----------------
    rrect(cv, 3, 5, 125, 93, 6.0, OAK)
    # outer bevel: lighter top/left band -> main oak field
    rrect(cv, 4, 6, 124, 92, 5.2, HL)
    rrect(cv, 5, 9, 123, 91, 4.4, OAK)
    # bottom/right shade band + deep shadow line
    for x in range(9, 121):
        cv.put(x, 91, SOC)
        if x % 3 != 0:
            cv.put(x, 90, SOC)
    for y in range(12, 90):
        cv.put(122, y, SOC)
        cv.put(123, y, DEEP)
    # wood grain on the rails (top rows 6..8, bottom 86..90, stiles)
    for (gx, gy, gl, c) in ((22, 7, 9, OAK), (48, 7, 12, HL), (74, 8, 8, OAK), (96, 7, 10, HL),
                            (16, 88, 11, DEEP), (44, 89, 9, HL), (70, 88, 12, DEEP), (98, 89, 8, HL)):
        cv.rect(gx, gy, gx + gl, gy + 1, c)
    for gy in range(18, 82, 9):
        cv.rect(5, gy, 8, gy + 1, HL if (gy // 9) % 2 else OAK)
        cv.rect(119, gy + 4, 122, gy + 5, HL if (gy // 9) % 2 else OAK)
    # carved diamonds on top & bottom rail centre
    for cy, col_a, col_b in ((8, HL, OAK), (88, HL, SOC)):
        for k in range(3):
            cv.put(64 + k, cy - 2 + k, col_a); cv.put(64 + k, cy + 2 - k, col_a)
            cv.put(64 - k, cy - 2 + k, col_a); cv.put(64 - k, cy + 2 - k, col_a)
        cv.put(64, cy, col_b)
    # ---------------- recessed dark frame + parchment backing sheet ----------------
    rrect(cv, 10, 12, 118, 86, 2.2, DEEP)
    # inner shadow line under the top/left recess lip
    cv.rect(12, 13, 116, 14, '#2A1A10')
    # parchment sheet (12,14)-(116,84): x 12..115, y 14..83
    cv.rect(12, 14, 116, 84, PARCH_SH)
    # crisp deckled sheet edge
    for x in range(12, 116):
        cv.put(x, 14, PARCH_EDGE)
        cv.put(x, 83, PARCH_EDGE)
    for y in range(14, 84):
        cv.put(12, y, PARCH_EDGE)
        cv.put(115, y, PARCH_EDGE)
    # top/left light bevel inside the sheet
    cv.rect(13, 15, 115, 16, PARCH)
    cv.rect(13, 16, 14, 83, PARCH)
    # bottom/right soft shade
    for x in range(13, 115):
        if (x % 3) != 0:
            cv.put(x, 82, SHADE_P)
        if (x % 5) == 0:
            cv.put(x, 81, SHADE_P)
    for y in range(16, 83):
        if (y % 3) != 0:
            cv.put(114, y, SHADE_P)
        if (y % 5) == 0:
            cv.put(113, y, SHADE_P)
    # aged mottling / stains near the sheet margins (centre stays calm for notes)
    stains = [(20, 21, 5.5, 3.0), (106, 22, 4.5, 2.6), (22, 77, 5.0, 2.6), (104, 76, 5.5, 3.0),
              (64, 19, 4.0, 1.8), (40, 78, 3.6, 1.8), (88, 78, 3.2, 1.6)]
    for (sx, sy, srx, sry) in stains:
        for y in range(int(sy - sry) - 1, int(sy + sry) + 2):
            for x in range(int(sx - srx) - 1, int(sx + srx) + 2):
                if not (14 <= x <= 113 and 16 <= y <= 80):
                    continue
                d = ((x + 0.5 - sx) / srx) ** 2 + ((y + 0.5 - sy) / sry) ** 2
                if d <= 0.5:
                    cv.put(x, y, SHADE_P)
                elif d <= 1.0 and ((x + y) & 1 == 0):
                    cv.put(x, y, SHADE_P)
    for (fx, fy) in ((22, 21), (23, 22), (106, 22), (104, 76), (22, 77)):
        cv.put(fx, fy, PARCH_EDGE)
    # faint fold crease (horizontal, dashed) across the sheet middle
    for x in range(16, 112):
        if x % 7 in (0, 1, 2, 3):
            cv.put(x, 49, SHADE_P)
    # paper fibres
    for i in range(34):
        fx = hash_int(311, i, 15, 112)
        fy = hash_int(312, i, 17, 80)
        if hash01(313, i) < 0.5:
            cv.put(fx, fy, SHADE_P)
        else:
            cv.put(fx, fy, PARCH)
    # ---------------- brass corner brackets on the oak frame ----------------
    _brass_corner(cv, 6, 6, 1, 1, size=13, thick=3)
    _brass_corner(cv, 121, 6, -1, 1, size=13, thick=3)
    _brass_corner(cv, 6, 92, 1, -1, size=13, thick=3)
    _brass_corner(cv, 121, 92, -1, -1, size=13, thick=3)
    # ---------------- brass pins holding the parchment sheet ----------------
    _pin(cv, 17.0, 19.5, 2.6)
    _pin(cv, 110.5, 19.5, 2.6)
    _pin(cv, 17.0, 78.5, 2.6)
    _pin(cv, 110.5, 78.5, 2.6)
    # one extra pin at the top-centre (decorative, above where notes sit)
    _pin(cv, 64.0, 19.5, 2.4)
    out = cv.outline(DEEP)
    return out


# ============================================================================
# recipe-note-1.png / recipe-note-2.png — 24x32 RGBA pinned parchment notes
# Logo window: 16x16 at (4,3)-(20,19) kept pure PARCH (engine overlays decal).
# ============================================================================

NOTE_W, NOTE_H = 24, 32


def _note_sheet(fold='br'):
    """Common note scaffolding: parchment sheet x 1..22, y 1..30, shade edges,
    framed clean logo window (4..19 x 3..18), dog-ear fold at 'br' or 'bl'."""
    cv = Canvas(NOTE_W, NOTE_H)
    # ---- parchment sheet ----
    cv.rect(1, 1, 23, 31, PARCH)
    # outer paper edge
    for x in range(1, 23):
        cv.put(x, 1, PARCH_EDGE)
        cv.put(x, 30, PARCH_EDGE)
    for y in range(1, 31):
        cv.put(1, y, PARCH_EDGE)
        cv.put(22, y, PARCH_EDGE)
    # soft shade just inside the edge
    for y in range(2, 30):
        cv.put(2, y, PARCH_SH)
        cv.put(21, y, PARCH_SH)
    for x in range(2, 22):
        cv.put(x, 29, PARCH_SH)
    # subtle top light
    for x in range(3, 21):
        cv.put(x, 1, PARCH)
    cv.put(2, 1, PARCH_EDGE); cv.put(21, 1, PARCH_EDGE)
    # ---- logo window: clean 16x16 interior (4,3)-(20,19) inside a 1px shade ring ----
    cv.rect(4, 3, 20, 19, PARCH)                     # pure parchment window (engine overlays decal)
    for x in range(3, 21):
        cv.put(x, 2, PARCH_EDGE)                     # frame ring top
        cv.put(x, 19, PARCH_EDGE)                    # frame ring bottom
    for y in range(2, 20):
        cv.put(3, y, PARCH_EDGE)                     # frame ring left
        cv.put(20, y, PARCH_EDGE)                    # frame ring right
    # dark corner ticks on the frame ring
    for (tx, ty) in ((3, 2), (20, 2), (3, 19), (20, 19)):
        cv.put(tx, ty, DEEP)
    # NOTE: the 16x16 window interior stays 100 % PARCH so the engine's 16x16
    # LogoDecal lands on a perfectly clean square.
    # ---- dog-ear fold ----
    if fold == 'br':
        for y in range(24, 31):
            for x in range(15, 23):
                if x + y > 47:
                    cv.erase(x, y)
                elif x + y == 47:
                    cv.put(x, y, PARCH_EDGE)
                elif x + y == 46:
                    cv.put(x, y, PARCH_SH)
                elif x + y == 45 and x >= 17:
                    cv.put(x, y, PARCH_SH)
    else:  # bottom-left fold (mirror x -> 23-x)
        for y in range(24, 31):
            for x in range(1, 9):
                s = (23 - x) + y
                if s > 47:
                    cv.erase(x, y)
                elif s == 47:
                    cv.put(x, y, PARCH_EDGE)
                elif s == 46:
                    cv.put(x, y, PARCH_SH)
                elif s == 45 and x <= 6:
                    cv.put(x, y, PARCH_SH)
    # paper fibres in the lower writing area
    for (fx, fy) in ((6, 21), (17, 29), (9, 22), (14, 20)):
        if cv.alpha(fx, fy):
            cv.put(fx, fy, PARCH_SH)
    return cv


def _scribble(cv, x0, x1, y, col, seed, defect=0.0):
    """Hand-written squiggle: 1px tall wavy line with a few gaps (never glyphs)."""
    for x in range(x0, x1 + 1):
        if hash01(seed, x) < defect:
            continue
        yy = y
        h = hash01(seed + 7, x)
        if h < 0.18:
            yy = y - 1
        elif h > 0.86:
            yy = y + 1
        # keep the squiggle connected to its baseline
        if cv.alpha(x, y):
            cv.put(x, y, col)
        if cv.alpha(x, yy):
            cv.put(x, yy, col)


def build_recipe_note_1():
    """Note 1: iron tack pin, scribble lines only, bottom-right dog-ear."""
    cv = _note_sheet('br')
    # ---- scribbled lines (no readable glyphs) below the logo window ----
    _scribble(cv, 4, 18, 22, DEEP, 101, defect=0.06)
    _scribble(cv, 4, 13, 24, DEEP, 131, defect=0.10)
    _scribble(cv, 4, 17, 26, DEEP, 161, defect=0.06)
    _scribble(cv, 4, 10, 28, DEEP, 191, defect=0.08)
    # light pencil ghosts between the scribbled lines
    for x in range(5, 15, 2):
        if hash01(21, x) < 0.6:
            cv.put(x, 23, PARCH_EDGE)
    for x in range(5, 12, 2):
        if hash01(22, x) < 0.5:
            cv.put(x, 27, PARCH_EDGE)
    # ---- iron tack pin at top-centre (cols 10-14, rows 0-2; stays clear of the window) ----
    #      y=0:        .###.
    #      y=1:        ##H##      H = parchment glint on the tack head
    #      y=2:        .###.
    cv.rect(11, 0, 14, 1, DEEP)
    cv.rect(10, 1, 15, 2, DEEP)
    cv.rect(11, 2, 14, 3, DEEP)
    cv.put(11, 1, PARCH); cv.put(12, 1, PARCH_EDGE); cv.put(13, 1, PARCH_EDGE)
    return cv


def build_recipe_note_2():
    """Note 2: amber pin, moss star + amber flask doodle, bottom-left dog-ear."""
    cv = _note_sheet('bl')
    MOSS, AMBER = '#5E8C4A', '#E08A2C'
    # ---- top scribble line ----
    _scribble(cv, 4, 18, 21, DEEP, 211, defect=0.08)
    # ---- moss-green 5-point star doodle (left) ----
    cx, cy, R, r = 7.6, 25.0, 3.9, 1.7
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        rad = R if i % 2 == 0 else r
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang) + 0.4))
    cv.poly(pts, MOSS)
    # dark accent on the star's lower-right point (hand-doodled ink shadow)
    cv.put(9, 26, DEEP)
    # ---- amber flask doodle (right): cork, neck, conical body (x 13..19, y 21..28) ----
    cv.rect(15, 21, 18, 22, DEEP)          # cork
    cv.rect(15, 22, 18, 24, AMBER)         # neck
    cv.put(15, 22, DEEP); cv.put(17, 22, DEEP)
    cv.rect(14, 24, 19, 25, AMBER)
    cv.rect(13, 25, 20, 26, AMBER)
    cv.rect(13, 26, 20, 28, AMBER)
    cv.rect(13, 28, 20, 29, DEEP)          # base line
    cv.put(13, 25, DEEP); cv.put(19, 25, DEEP)  # conical outline shoulders
    # liquid glint + bubble inside the flask
    cv.put(15, 26, PARCH); cv.put(16, 26, PARCH)
    cv.put(16, 25, DEEP)
    cv.put(17, 27, DEEP)
    # ---- bottom short scribble ----
    _scribble(cv, 4, 9, 28, DEEP, 241, defect=0.05)
    cv.put(4, 28, DEEP); cv.put(6, 28, DEEP)
    # ---- amber pin head at top-centre (5 wide x 3 tall, cols 10..14, rows 0..2) ----
    #      y=0:        .###.
    #      y=1:        #GGG#      G = amber, glint on top-left
    #      y=2:        #GGs#      s = walnut shade pixel
    cv.rect(11, 0, 14, 1, DEEP)
    cv.rect(10, 1, 15, 2, DEEP)
    cv.rect(10, 2, 15, 3, DEEP)
    cv.rect(11, 1, 14, 3, AMBER)
    cv.put(11, 1, PARCH); cv.put(12, 1, PARCH)      # specular glint
    cv.put(13, 2, DEEP)                               # pin underside shade
    return cv


# ============================================================================
# chest-glow.png — 64x64 RGBA soft additive coin-shine glow
# palette: #FFF3B0 #FFE08A (RGB only blends between these two warm golds)
# ============================================================================

def build_chest_glow():
    W = H = 64
    cv = Canvas(W, H)
    CORE = rgba('#FFF3B0')
    OUTER = rgba('#FFE08A')
    cx = cy = 32.0
    R = 31.0                       # leaves a 1px fully transparent border ring
    for y in range(H):
        for x in range(W):
            dx = (x + 0.5 - cx) / R
            dy = (y + 0.5 - cy) / R
            d = math.sqrt(dx * dx + dy * dy)
            if d >= 1.0:
                cv.put(x, y, (OUTER[0], OUTER[1], OUTER[2], 0))
                continue
            # smooth gaussian-like falloff: 0.92 peak at centre -> 0 at rim
            a = 0.92 * ((1.0 - d * d) ** 2.2)
            if d < 0.001:
                a = 0.92
            # colour: warm white-gold core -> golden outer halo
            t = min(1.0, max(0.0, (d - 0.12) / 0.72))
            t = t * t * (3 - 2 * t)
            r = int(round(CORE[0] + (OUTER[0] - CORE[0]) * t))
            g = int(round(CORE[1] + (OUTER[1] - CORE[1]) * t))
            b = int(round(CORE[2] + (OUTER[2] - CORE[2]) * t))
            cv.put(x, y, (r, g, b, int(round(255 * a))))
    # Canvas.put() zeroes RGB when alpha == 0; restore the golden RGB on fully
    # transparent pixels so bilinear filtering can never pull in a dark fringe.
    d = cv.data
    for i in range(0, len(d), 4):
        if d[i + 3] == 0:
            d[i], d[i + 1], d[i + 2] = OUTER[0], OUTER[1], OUTER[2]
    return cv


# ============================================================================
# blob-shadow.png — 32x16 RGBA soft contact shadow (#120B07, max 40 % alpha = 102)
# ============================================================================

def build_blob_shadow():
    W, H = 32, 16
    cv = Canvas(W, H)
    SH = rgba('#120B07')
    max_a = 102                   # 40 % of 255
    cx, cy = W / 2.0, H / 2.0
    rx, ry = 14.8, 7.0            # ellipse fits inside the 32x16 quad -> transparent border ring
    core = 0.07                   # flat-ish core radius (fraction of ellipse)
    for y in range(H):
        for x in range(W):
            dx = (x + 0.5 - cx) / rx
            dy = (y + 0.5 - cy) / ry
            r = math.sqrt(dx * dx + dy * dy)
            if r >= 1.0:
                cv.put(x, y, (SH[0], SH[1], SH[2], 0))
                continue
            t = max(0.0, min(1.0, (r - core) / (1.0 - core)))
            a = max_a * ((1.0 - t * t) ** 1.4)
            cv.put(x, y, (SH[0], SH[1], SH[2], int(round(a))))
    # Canvas.put() zeroes RGB when alpha == 0; keep #120B07 under the whole
    # ellipse (alpha 0) so transparent texels never filter to a different hue.
    d = cv.data
    for i in range(0, len(d), 4):
        d[i], d[i + 1], d[i + 2] = SH[0], SH[1], SH[2]
    return cv


# registry: object key under assets/, builder, opaque?, (w, h)
MISSING_P1 = [
    ('game/v1/textures/recipe-paper.png', build_recipe_paper, True, (64, 64)),
    ('game/v1/textures/banner-cloth.png', build_banner_cloth, True, (64, 64)),
    ('game/v1/sprites/props/recipe-board.png', build_recipe_board, False, (128, 96)),
    ('game/v1/sprites/props/recipe-note-1.png', build_recipe_note_1, False, (24, 32)),
    ('game/v1/sprites/props/recipe-note-2.png', build_recipe_note_2, False, (24, 32)),
    ('game/v1/sprites/props/chest-glow.png', build_chest_glow, False, (64, 64)),
    ('game/v1/sprites/fx/blob-shadow.png', build_blob_shadow, False, (32, 16)),
]
