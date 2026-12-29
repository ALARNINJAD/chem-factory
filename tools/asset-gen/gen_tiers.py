"""Mixer tier sprites (128x128 RGBA): P0 tier-01-woody + P1 tier-02..tier-08.

Each tier shares the cauldron pose (belly ellipse 64,73 r 45x35 + rim ellipse 64,40
r 43x13 + open brew) and differs by ONE unique silhouette cue + body palette +
liquid/glow colour (ASSET-MANIFEST.md §5):
  1 woody   bark staves + rope bands + moss rim        amber embers
  2 rocky   chiselled boulder plates + cyan rune inlay  blue brew
  3 iron    smooth belly + rivet row (4 rivets)         blue brew
  4 bronze  brass ring handles + verdigris drip         green brew
  5 silver  chevron etched band + tall rim              icy brew
  6 golden  gem studs + winged handles                  gold brew
  7 diamond faceted crystal basin + prism shards        white-ice brew
  8 rainbow wizard hat + stars + rainbow rim strip      white brew
"""
from __future__ import annotations

import math

from pixlib import Canvas, mix, hash01, hash_int

OUT = '#241A14'
CX = 64.0
BELLY = (64.0, 73.0, 45.0, 35.0)       # cx, cy, rx, ry
RIM = (64.0, 40.0, 43.0, 13.0)
OPENING = (64.0, 40.4, 36.2, 9.3)

PALETTE_8 = ['#FFF6E5', '#F2B33D', '#E08A2C', '#E05A7A', '#7DB85C', '#38B6FF', '#A77BE0', '#2FBFAF']


# ----------------------------------------------------------------------------
# helpers
# ----------------------------------------------------------------------------

def in_ellipse(x, y, cx, cy, rx, ry):
    return ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1.0


def in_belly(x, y):
    return in_ellipse(x, y, *BELLY) and (y + 0.5) >= 40.0


def paint_ellipse(cv, cx, cy, rx, ry, fn):
    for y in range(max(0, int(cy - ry) - 1), min(cv.h, int(cy + ry) + 2)):
        for x in range(max(0, int(cx - rx) - 1), min(cv.w, int(cx + rx) + 2)):
            if in_ellipse(x, y, cx, cy, rx, ry):
                col = fn(x, y) if callable(fn) else fn
                if col is not None:
                    cv.put(x, y, col)


def paint_belly(cv, fn):
    for y in range(38, 110):
        for x in range(18, 111):
            if in_belly(x, y):
                col = fn(x, y) if callable(fn) else fn
                if col is not None:
                    cv.put(x, y, col)


def paint_poly_clipped(cv, pts, col, clip_fn):
    """Scanline polygon fill clipped by clip_fn(x,y) -> True."""
    ys = [p[1] for p in pts]
    y0 = max(0, int(math.floor(min(ys))))
    y1 = min(cv.h - 1, int(math.ceil(max(ys))))
    n = len(pts)
    for y in range(y0, y1 + 1):
        yc = y + 0.5
        xs = []
        for i in range(n):
            xa, ya = pts[i]
            xb, yb = pts[(i + 1) % n]
            if (ya <= yc < yb) or (yb <= yc < ya):
                xs.append(xa + (yc - ya) * (xb - xa) / (yb - ya))
        xs.sort()
        for i in range(0, len(xs) - 1, 2):
            xa = int(math.ceil(xs[i] - 0.5))
            xb = int(math.floor(xs[i + 1] - 0.5))
            for x in range(xa, xb + 1):
                if 0 <= x < cv.w and clip_fn(x, y):
                    cv.put(x, y, col)


def bubble(cv, cx, cy, r, base, hi, sh, glint='#FFFFFF', outline=None):
    """Glossy potion bubble (crisp pixel circle)."""
    if outline is not None:
        paint_ellipse(cv, cx, cy, r + 1.2, r + 1.2, outline)
    for y in range(int(cy - r) - 1, int(cy + r) + 2):
        for x in range(int(cx - r) - 1, int(cx + r) + 2):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            d = math.sqrt(dx * dx + dy * dy)
            if d <= r:
                col = base
                if dx + dy > r * 0.62:
                    col = sh
                elif dx + dy > r * 0.28:
                    col = mix(base, sh, 0.5)
                cv.put(x, y, col)
    # inner top-left sheen ring
    for (ox, oy) in [(-r * 0.35, -r * 0.35), (-r * 0.55, -r * 0.1)]:
        cv.put(int(cx + ox), int(cy + oy), hi)
    gx, gy = int(cx - r * 0.42), int(cy - r * 0.5)
    cv.put(gx, gy, glint)
    if r >= 4:
        cv.put(gx + 1, gy, glint)
        cv.put(gx, gy + 1, hi)


def star4(cv, cx, cy, r, core='#FFFFFF', arm='#FFE08A'):
    cv.put(cx, cy, core)
    for k in range(1, r + 1):
        col = arm if k > 1 else core
        cv.put(cx - k, cy, col); cv.put(cx + k, cy, col)
        cv.put(cx, cy - k, col); cv.put(cx, cy + k, col)
    if r >= 2:
        for dx, dy in ((-1, -1), (1, -1), (-1, 1), (1, 1)):
            cv.put(cx + dx, cy + dy, arm)


def opening_and_brew(cv, opening_col, brew_fn):
    """Dark opening ellipse + recessed brew surface (brew_fn(x,y)->colour|None)."""
    paint_ellipse(cv, OPENING[0], OPENING[1], OPENING[2], OPENING[3], opening_col)
    paint_ellipse(cv, 64.0, 43.8, 32.0, 7.0, lambda x, y: brew_fn(x, y))


def rim_ellipse_base(cv, fill, top_hi=None, right_sh=None, inner_edge=None):
    """Outer rim ellipse fill with optional top-left highlight arc & right shade."""
    paint_ellipse(cv, RIM[0], RIM[1], RIM[2], RIM[3], fill)
    if right_sh is not None:
        for y in range(26, 55):
            for x in range(64, 109):
                if in_ellipse(x, y, *RIM):
                    dx = (x + 0.5 - 64.0) / 43.0
                    dy = (y + 0.5 - 40.0) / 13.0
                    if dx > 0.62 and dy > -0.55:
                        cv.put(x, y, right_sh)
    if top_hi is not None:
        for y in range(26, 42):
            for x in range(20, 108):
                if in_ellipse(x, y, *RIM):
                    dx = (x + 0.5 - 64.0) / 43.0
                    dy = (y + 0.5 - 40.0) / 13.0
                    # ring between outer and opening, upper-left arc
                    o_in = ((x + 0.5 - 64.0) / 39.2) ** 2 + ((y + 0.5 - 40.0) / 10.6) ** 2
                    if o_in > 1.0 and dy < 0.25 and (dx < 0.35):
                        cv.put(x, y, top_hi)


def finish_tier(cv, embers=None):
    """Apply 1px Night Walnut outline around the silhouette."""
    return cv.outline(OUT)


# ============================================================================
# 1. WOODY (P0) — bark staves, rope bands, moss rim, ember glow underneath
# ============================================================================

def build_tier_01_woody():
    cv = Canvas(128, 128)
    OAK, OAK_L, OAK_HI = '#6B4426', '#8C5A2E', '#A97142'
    ROPE, ROPE_SH, ROPE_D = '#D9C294', '#B89B6A', '#8C6A46'
    MOSS, MOSS_L, MOSS_D = '#5E8C4A', '#8FC46B', '#3F6B34'
    EMBER, FLAME, FLAME_HI = '#E08A2C', '#F2B33D', '#FFE08A'

    # ---------- ember glow underneath (drawn first, pot overlaps top) ----------
    # glow halo
    paint_ellipse(cv, 64.0, 108.0, 34.0, 8.0, '#B8661C')
    paint_ellipse(cv, 64.0, 109.5, 27.0, 6.0, EMBER)
    paint_ellipse(cv, 64.0, 111.0, 18.0, 4.0, FLAME)
    # flame tongues at the sides + under the belly
    for (fx, fh, fw) in ((34, 9, 5), (42, 6, 4), (84, 7, 5), (92, 10, 5), (64, 5, 6)):
        base_y = 108
        for k in range(fh):
            w = max(1, fw - (k * fw) // max(1, fh))
            x0 = fx - w // 2 + (1 if k > fh // 2 else 0)
            col = EMBER if k < fh * 0.4 else (FLAME if k < fh * 0.8 else FLAME_HI)
            cv.rect(x0, base_y - k, x0 + w, base_y - k + 1, col)
    cv.rect(48, 108, 80, 110, FLAME)
    cv.rect(52, 109, 76, 110, FLAME_HI)
    # embers inside the glow bed (kept attached to the silhouette so no stray outlines)
    for (ex, ey, ec) in ((46, 112, FLAME_HI), (54, 114, FLAME), (66, 115, EMBER), (74, 113, FLAME), (36, 110, FLAME_HI), (90, 111, FLAME)):
        cv.put(ex, ey, ec)

    # ---------- belly: bark staves ----------
    seams = [19, 28, 37, 45, 54, 63, 73, 82, 91, 100, 110]

    def stave_info(x):
        for i in range(len(seams) - 1):
            if seams[i] <= x < seams[i + 1]:
                return i, seams[i], seams[i + 1]
        return 0, 19, 28

    def belly_fn(x, y):
        dx = (x + 0.5 - 64.0) / 45.0
        dy = (y + 0.5 - 73.0) / 35.0
        si, sx0, sx1 = stave_info(x)
        # seam / bevel at stave boundaries
        if x == sx0:
            return OUT if 0 < si else OAK
        if x == sx0 + 1:
            return OAK_HI if dx < 0.45 else OAK_L
        # per-stave base (alternating dark/mid) slightly varied by hash
        light = (si % 2 == 0) or (dx < -0.42)
        if dx > 0.42 or dy > 0.55:
            base = OAK if light else '#4F3019'
        else:
            base = OAK_L if light else OAK
        # bark notches: short dark horizontal dashes per stave
        if hash01(77 + si, y + si * 13) < 0.16 and (x - sx0) in (2, 3, 4):
            base = OAK if light else OUT
        # lit left rim of the pot
        if dx < -0.62 and dy < 0.25 and (y % 3 != 0):
            base = OAK_HI if light else OAK_L
        # ember bounce light on the bottom of the pot
        if dy > 0.78 and ((x + y) & 1 == 0) and dx > -0.5:
            base = EMBER if (y % 3 == 0) else base
        return base

    paint_belly(cv, belly_fn)

    # ---------- rope bands (two braided bands curving with the belly) ----------
    for band_y, thick in ((66.0, 6), (90.0, 6)):
        for x in range(19, 111):
            dx = (x + 0.5 - 64.0) / 45.0
            if abs(dx) >= 0.985:
                continue
            yc = band_y + 4.0 * dx * dx
            for k in range(thick):
                y = int(round(yc - thick // 2 + k))
                if not in_belly(x, y):
                    continue
                if k == 0:
                    col = ROPE_D            # top crease
                elif k == thick - 1:
                    col = ROPE_D            # bottom crease
                elif (x + k * 2) % 4 == 0:
                    col = ROPE_SH           # braid diagonal
                elif (x + k * 2) % 8 == 1:
                    col = ROPE_D
                else:
                    col = ROPE
                cv.put(x, y, col)
            # shadow line just under the rope
            ysh = int(round(yc - thick // 2 + thick))
            if in_belly(x, ysh):
                cv.put(x, ysh, OUT if (x % 3 != 0) else OAK)
            # rope knot on the right side (per band)
            if abs(x - (64 + 31)) <= 2:
                for k in range(thick + 2):
                    yy = int(round(yc - thick // 2 - 1 + k))
                    if in_belly(x, yy):
                        cv.put(x, yy, ROPE_SH if (x + k) % 2 else ROPE)

    # ---------- rim (bark ring) ----------
    rim_ellipse_base(cv, OAK_L, top_hi=None, right_sh=OAK)
    # top highlight arc of the bark rim
    for y in range(27, 38):
        for x in range(22, 106):
            if in_ellipse(x, y, *RIM):
                dx = (x + 0.5 - 64.0) / 43.0
                dy = (y + 0.5 - 40.0) / 13.0
                if dy < -0.35 and dx < 0.45:
                    cv.put(x, y, OAK_HI if dy < -0.62 else OAK_L)
    # stave seams across the rim
    for sx in (36, 50, 64, 78, 92):
        for y in range(30, 52):
            if in_ellipse(sx, y, *RIM) and not in_ellipse(sx, y, OPENING[0], OPENING[1], OPENING[2] + 0.5, OPENING[3] + 0.5):
                cv.put(sx, y, OAK)
    # ---------- opening + glowing embers brew ----------
    def brew(x, y):
        dx = (x + 0.5 - 64.0) / 32.0
        dy = (y + 0.5 - 43.8) / 7.0
        r = dx * dx + dy * dy
        if r > 0.55:
            return '#8C3D14'
        if r > 0.26:
            return EMBER
        if r > 0.08:
            return FLAME
        return FLAME_HI

    opening_and_brew(cv, '#1A100B', brew)
    # inner lip shadow ring (dark) around the opening
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 39.5) ** 2 + ((y + 0.5 - 40.4) / 11.2) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, OUT)

    # ---------- moss rim: tufts draped over the rim with hanging drips ----------
    # back-left small patch
    paint_ellipse(cv, 40.0, 31.0, 9.0, 3.6, MOSS)
    paint_ellipse(cv, 38.0, 30.2, 5.0, 2.2, MOSS_L)
    # big left clump
    paint_ellipse(cv, 31.0, 45.0, 12.0, 6.0, MOSS)
    paint_ellipse(cv, 28.0, 43.0, 7.0, 3.8, MOSS_L)
    paint_ellipse(cv, 36.0, 47.5, 7.0, 3.0, MOSS_D)
    for (mx, mtop, mlen, mw) in ((21, 46, 10, 4), (27, 49, 8, 4), (34, 50, 12, 4), (40, 48, 6, 3)):
        cv.rect(mx, mtop, mx + mw, mtop + mlen, MOSS)
        cv.rect(mx, mtop, mx + 1, mtop + mlen, MOSS_L)
        cv.rect(mx + mw - 1, mtop + 2, mx + mw, mtop + mlen, MOSS_D)
        cv.put(mx + 1, mtop + mlen - 1, MOSS_L)
    # big right clump
    paint_ellipse(cv, 95.0, 44.0, 11.0, 5.6, MOSS)
    paint_ellipse(cv, 92.0, 42.0, 6.0, 3.2, MOSS_L)
    paint_ellipse(cv, 99.0, 46.5, 6.0, 2.8, MOSS_D)
    for (mx, mtop, mlen, mw) in ((86, 46, 7, 3), (91, 48, 11, 4), (98, 48, 9, 4), (104, 44, 6, 3)):
        cv.rect(mx, mtop, mx + mw, mtop + mlen, MOSS)
        cv.rect(mx, mtop, mx + 1, mtop + mlen, MOSS_L if mx < 100 else MOSS)
        cv.rect(mx + mw - 1, mtop + 2, mx + mw, mtop + mlen, MOSS_D)
    # tiny moss sprigs/leaves on top
    for (lx, ly) in ((24, 40), (31, 38), (37, 41), (90, 38), (97, 39), (102, 42)):
        cv.put(lx, ly, MOSS_L); cv.put(lx + 1, ly - 1, MOSS_L); cv.put(lx, ly - 1, MOSS)

    # ---------- floating amber embers / bubbles above the brew ----------
    bubble(cv, 50.0, 30.0, 4.4, EMBER, FLAME, '#B8661C', glint=FLAME_HI, outline='#5E2A10')
    bubble(cv, 78.0, 22.0, 5.4, EMBER, FLAME, '#B8661C', glint=FLAME_HI, outline='#5E2A10')
    bubble(cv, 63.0, 12.0, 3.4, FLAME, FLAME_HI, EMBER, glint='#FFF6E5', outline='#5E2A10')
    # ember specks
    for (ex, ey) in ((40, 18), (90, 30), (70, 8), (58, 38)):
        cv.put(ex, ey, FLAME_HI)
    return finish_tier(cv)


# ============================================================================
# 2. ROCKY — chiselled boulder plates + cyan rune inlay
# ============================================================================

def build_tier_02_rocky():
    cv = Canvas(128, 128)
    STONE, SH, LIGHT, DARK = '#8A8F96', '#5E646C', '#B4B9BF', '#38B6FF'
    CRACK = '#494E56'
    # plates: (points, fill, highlight)
    plates = [
        ([(18, 40), (56, 40), (50, 62), (34, 67), (18, 60)], LIGHT, '#D6DADF'),
        ([(56, 40), (88, 40), (86, 60), (70, 66), (50, 62)], STONE, LIGHT),
        ([(88, 40), (110, 40), (110, 62), (98, 68), (86, 60)], SH, STONE),
        ([(18, 60), (34, 67), (50, 62), (46, 86), (28, 90), (18, 82)], STONE, LIGHT),
        ([(50, 62), (70, 66), (86, 60), (90, 84), (70, 90), (46, 86)], SH, STONE),
        ([(86, 60), (98, 68), (110, 62), (110, 86), (104, 92), (90, 84)], '#51565E', SH),
        ([(18, 82), (28, 90), (46, 86), (54, 102), (38, 108), (22, 100)], SH, STONE),
        ([(46, 86), (70, 90), (76, 104), (54, 102)], STONE, LIGHT),
        ([(70, 90), (90, 84), (104, 92), (100, 104), (76, 104)], '#51565E', SH),
    ]
    # pass 1: chiselled bevel (plates shifted +1,+1 in highlight colour)
    for pts, fill, hi in plates:
        spts = [(px + 1.2, py + 1.2) for (px, py) in pts]
        paint_poly_clipped(cv, spts, hi, lambda x, y: in_belly(x, y) and (y + 0.5) >= 41)
    # pass 2: plate fills
    for pts, fill, hi in plates:
        paint_poly_clipped(cv, pts, fill, lambda x, y: in_belly(x, y) and (y + 0.5) >= 41)
    # pass 3: cracked seams between plates (1px dark)
    edges = [((18, 60), (34, 67)), ((34, 67), (50, 62)), ((50, 62), (70, 66)), ((70, 66), (86, 60)),
             ((86, 60), (98, 68)), ((98, 68), (110, 62)), ((34, 67), (46, 86)), ((50, 62), (46, 86)),
             ((70, 66), (90, 84)), ((86, 60), (90, 84)), ((46, 86), (70, 90)), ((70, 90), (90, 84)),
             ((28, 90), (46, 86)), ((90, 84), (104, 92)), ((46, 86), (54, 102)), ((70, 90), (76, 104)),
             ((54, 102), (76, 104)), ((18, 82), (28, 90)), ((104, 92), (100, 104)), ((22, 100), (38, 108))]
    for (a, b) in edges:
        n = max(abs(b[0] - a[0]), abs(b[1] - a[1]), 1)
        for k in range(int(n) + 1):
            px = int(round(a[0] + (b[0] - a[0]) * k / n))
            py = int(round(a[1] + (b[1] - a[1]) * k / n))
            if in_belly(px, py) and (py + 0.5) >= 41:
                cv.put(px, py, CRACK)
    # rock speckle chips
    for (px, py, pc) in ((30, 50, LIGHT), (44, 52, STONE), (60, 48, LIGHT), (76, 50, SH), (96, 50, STONE),
                         (26, 74, LIGHT), (60, 76, SH), (78, 76, STONE), (100, 78, SH), (36, 100, STONE), (64, 96, LIGHT), (86, 98, SH)):
        cv.put(px, py, pc); cv.put(px + 1, py, pc)
    # ---------- boulder rim ----------
    rim_ellipse_base(cv, STONE, top_hi=None, right_sh=SH)
    # chunky boulder blocks along the rim (irregular highlights + seams)
    for y in range(26, 54):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            in_open = in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2] + 0.8, OPENING[3] + 0.8)
            if in_open:
                continue
            block = (x + (3 if dy < 0 else 0) * 7) // 11
            if dx > 0.45 and dy > -0.45:
                cv.put(x, y, SH if block % 2 == 0 else '#51565E')
            if dy < -0.42 and (-0.5 < dx < 0.4) and (x % 11 not in (0, 1)):
                cv.put(x, y, LIGHT if dx < 0.1 else STONE)
            if x % 11 == 0 and dy < 0.55:
                cv.put(x, y, CRACK)
            if dy < -0.45 and (x + 5) % 11 == 0:
                cv.put(x, y, LIGHT)
    # ---------- opening + blue brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.62:
            return '#1E5FA8'
        if r > 0.3:
            return '#38B6FF'
        return '#9FE3FF' if (x + y) % 5 else '#EAF7FF'
    opening_and_brew(cv, '#1E2A33', brew)
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 39.0) ** 2 + ((y + 0.5 - 40.4) / 11.0) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, CRACK)
    # ---------- cyan rune inlays ----------
    # central diamond rune on the middle plate
    cx, cy = 64, 76
    for k in range(0, 9):
        for sx, sy in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
            px, py = cx + sx * k, cy + sy * (9 - k) // 1
            pass
    # draw a clean rotated-square (diamond) outline
    def diamond(cx, cy, r, col, thick=2):
        for y in range(cy - r, cy + r + 1):
            for x in range(cx - r, cx + r + 1):
                d = abs(x - cx) + abs(y - cy)
                if r - thick < d <= r:
                    if in_belly(x, y):
                        cv.put(x, y, col)
    diamond(cx, cy, 11, '#0F3F66', 4)      # dark inlay groove
    diamond(cx, cy, 10, DARK, 2)            # glowing rune line
    diamond(cx, cy, 4, DARK, 2)             # inner diamond
    # rune core + spark
    cv.rect(cx - 1, cy - 1, cx + 1, cy + 1, '#9FE3FF')
    cv.put(cx, cy, '#EAF7FF')
    # notches on the diamond corners
    for (nx, ny) in ((cx, cy - 13), (cx, cy + 13), (cx - 13, cy), (cx + 13, cy)):
        cv.put(nx, ny, DARK); cv.put(nx, ny + 1, DARK)
    # side rune ticks on left/right plates
    for (rx, ry, rw) in ((30, 70, 8), (33, 76, 5), (90, 72, 8), (92, 78, 5)):
        cv.rect(rx, ry, rx + rw, ry + 2, '#0F3F66')
        cv.rect(rx + 1, ry + 3, rx + rw - 1, ry + 5, '#0F3F66')
        cv.rect(rx + 1, ry, rx + rw - 1, ry + 1, DARK)
        cv.rect(rx + 2, ry + 3, rx + rw - 2, ry + 4, DARK)
    # rune light spill (cyan pixels near runes)
    for (px, py) in ((54, 66), (74, 68), (60, 88), (68, 90), (22, 64), (102, 68)):
        if in_belly(px, py):
            cv.put(px, py, '#38B6FF')
    # ---------- blue bubbles ----------
    bubble(cv, 50.0, 31.0, 4.2, '#38B6FF', '#BFF3FF', '#1E5FA8', glint='#FFFFFF', outline='#12324F')
    bubble(cv, 77.0, 23.0, 5.2, '#38B6FF', '#BFF3FF', '#1E5FA8', glint='#FFFFFF', outline='#12324F')
    bubble(cv, 64.0, 12.0, 3.2, '#9FE3FF', '#EAF7FF', '#38B6FF', glint='#FFFFFF', outline='#12324F')
    return finish_tier(cv)


# ============================================================================
# 3. IRON — smooth round belly + rivet row (4 rivets) + classic pot feet
# ============================================================================

def build_tier_03_iron():
    cv = Canvas(128, 128)
    IRON, MID, HI = '#2A2A2E', '#4A4A52', '#6C6C76'
    # ---------- stubby pot feet ----------
    for fx in (26.0, 64.0, 102.0):
        paint_ellipse(cv, fx, 104.0, 9.0, 8.0, IRON)
        paint_ellipse(cv, fx - 2.0, 101.0, 4.0, 4.0, MID)
        cv.rect(int(fx - 7), 104, int(fx + 7), 113, IRON)
        paint_ellipse(cv, fx, 111.0, 8.5, 4.0, IRON)
        cv.rect(int(fx - 5), 103, int(fx - 2), 111, MID)
    # ---------- belly: smooth cast iron ----------
    paint_belly(cv, IRON)
    # big soft highlight crescent upper-left
    for y in range(40, 108):
        for x in range(18, 110):
            if not in_belly(x, y):
                continue
            dx = (x + 0.5 - 64.0) / 45.0
            dy = (y + 0.5 - 73.0) / 35.0
            d = dx * dx + dy * dy
            if 0.42 <= d <= 1.0 and dx < 0.12 and dy < 0.22 and dx * 0.75 + dy * 0.6 < -0.28:
                cv.put(x, y, MID)
            # crisp highlight core
            if 0.62 <= d <= 1.0 and dx < -0.28 and -0.52 < dy < -0.02:
                col = cv.get(x, y)
                if col[:3] == (0x4A, 0x4A, 0x52):
                    cv.put(x, y, HI if (dx + dy) < -0.78 else MID)
    # thin specular line
    for (px, py) in ((26, 62), (27, 60), (28, 58), (29, 56), (31, 54), (33, 52), (35, 50)):
        if in_belly(px, py):
            cv.put(px, py, HI)
    # subtle right bounce shade
    for y in range(50, 105):
        for x in range(80, 110):
            if in_belly(x, y):
                dx = (x + 0.5 - 64.0) / 45.0
                dy = (y + 0.5 - 73.0) / 35.0
                if dx > 0.66 and dy > 0.1 and ((x + y) & 1 == 0):
                    cv.put(x, y, '#1E1E22')
    # ---------- rivet row (4 big rivets across the belly) ----------
    for rx in (42.0, 57.0, 72.0, 87.0):
        ry = 62.0 + 2.0 * (((rx - 64.0) / 45.0) ** 2) * 4.0
        # rivet shadow
        paint_ellipse(cv, rx + 0.6, ry + 1.4, 4.6, 4.6, '#161619')
        paint_ellipse(cv, rx, ry, 4.2, 4.2, MID)
        paint_ellipse(cv, rx - 0.9, ry - 0.9, 2.4, 2.4, HI)
        cv.put(int(rx - 1), int(ry - 2), '#9AA0A6')
    # ---------- heavy rolled rim ----------
    rim_ellipse_base(cv, MID, top_hi=None, right_sh=IRON)
    for y in range(26, 55):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            in_open = in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2] + 1.0, OPENING[3] + 1.0)
            if in_open:
                continue
            d = dx * dx + dy * dy
            if d > 0.62:
                if dy < -0.28 and dx < 0.5:
                    cv.put(x, y, HI if (dy < -0.52 and dx < 0.15) else MID)
                elif dx > 0.55 and dy > -0.4:
                    cv.put(x, y, IRON)
            if d <= 0.74 and d > 0.56:
                cv.put(x, y, IRON if dy > -0.1 else '#3A3A40')   # inner lip groove
    # ---------- opening + blue brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.66:
            return '#1E5FA8'
        if r > 0.34:
            return '#38B6FF'
        if r > 0.12:
            return '#9FE3FF' if (x * 3 + y) % 7 else '#EAF7FF'
        return '#EAF7FF'
    opening_and_brew(cv, '#121A22', brew)
    # inner lip dark ring
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 38.4) ** 2 + ((y + 0.5 - 40.4) / 10.6) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, '#15171B')
    # side hanging loop handles (iron rings)
    for side in (-1, 1):
        hx = 64.0 + side * 44.5
        # ring drawn as thick ellipse ring; hole transparent is not possible over rim, so ring sits outside
        for y in range(44, 64):
            for x in range(int(hx) - 8, int(hx) + 9):
                dx = (x + 0.5 - hx) / 7.5
                dy = (y + 0.5 - 54.0) / 9.0
                o = dx * dx + dy * dy
                if 0.42 <= o <= 1.0 and x < 64 if side < 0 else (o <= 1.0 and o >= 0.42 and x >= 64):
                    if o > 0.7:
                        cv.put(x, y, MID)
                    else:
                        cv.put(x, y, HI if side < 0 and dy < 0 else MID)
                    if o < 0.5 and (abs(dx) > 0.25):
                        cv.put(x, y, IRON)
    # ---------- steam bubbles ----------
    bubble(cv, 49.0, 31.0, 4.2, '#38B6FF', '#BFF3FF', '#1E5FA8', glint='#FFFFFF', outline='#12324F')
    bubble(cv, 77.0, 22.0, 5.4, '#38B6FF', '#BFF3FF', '#1E5FA8', glint='#FFFFFF', outline='#12324F')
    bubble(cv, 63.0, 11.0, 3.2, '#9FE3FF', '#EAF7FF', '#38B6FF', glint='#FFFFFF', outline='#12324F')
    # faint steam wisps
    for (sx, sy) in ((38, 22), (90, 30), (56, 6), (84, 12)):
        cv.put(sx, sy, '#6C7A86'); cv.put(sx + 1, sy, '#8A98A4')
    return finish_tier(cv)


# ============================================================================
# 4. BRONZE — copper body, brass ring handles, verdigris drip
# ============================================================================

def build_tier_04_bronze():
    cv = Canvas(128, 128)
    COPPER, BRASS_HI, DARKB, VERD, VERD_HI = '#B87333', '#E0A45C', '#5E3B1F', '#4FA38A', '#7FD3B8'
    # ---------- brass ring handles (outside the belly silhouette, hollow) ----------
    for hx in (17.0, 111.0):
        for y in range(54, 94):
            for x in range(int(hx) - 12, int(hx) + 13):
                dx = (x + 0.5 - hx) / 10.0
                dy = (y + 0.5 - 74.0) / 12.0
                o = dx * dx + dy * dy
                if 0.34 <= o <= 1.0:
                    col = BRASS_HI
                    if dx + dy > 0.35:
                        col = COPPER
                    if dx + dy > 0.8:
                        col = DARKB
                    if dx + dy < -0.55:
                        col = '#F6C98A'
                    cv.put(x, y, col)
        # mounting bracket
        bx = 26 if hx < 64 else 94
        cv.rect(bx, 68, bx + 8, 76, COPPER)
        cv.rect(bx, 68, bx + 8, 70, BRASS_HI)
        cv.rect(bx, 74, bx + 8, 76, DARKB)
        cv.put(bx + 3, 71, BRASS_HI)
    # ---------- belly: copper with banding ----------
    def belly_fn(x, y):
        dx = (x + 0.5 - 64.0) / 45.0
        dy = (y + 0.5 - 73.0) / 35.0
        col = COPPER
        if dx > 0.38 or dy > 0.5:
            col = DARKB
        if dx > 0.7:
            col = '#4A2E18'
        if dx < -0.44 and dy < 0.3:
            col = BRASS_HI
        if dx < -0.72 and dy < 0.1 and (y % 4 != 0):
            col = '#F6C98A'
        # horizontal hammered bands
        for by in (60, 84):
            if by <= y < by + 2 and abs(dx) < 0.94:
                col = DARKB if dx > 0.3 else ('#8C5528' if dx > -0.5 else COPPER)
            if y == by - 1 and abs(dx) < 0.94:
                col = BRASS_HI if dx < 0.35 else COPPER
        return col

    paint_belly(cv, belly_fn)
    # hammered dimple marks
    for (px, py) in ((36, 72), (48, 94), (74, 96), (88, 72), (40, 82), (82, 58), (56, 100), (70, 68)):
        if in_belly(px, py):
            cv.put(px, py, DARKB if px > 60 else '#8C5528'); cv.put(px + 1, py, BRASS_HI if px < 60 else COPPER)
    # ---------- rim ----------
    rim_ellipse_base(cv, COPPER, top_hi=None, right_sh=DARKB)
    for y in range(26, 55):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            if dy < -0.4 and dx < 0.4:
                cv.put(x, y, BRASS_HI if dy < -0.62 else COPPER)
            if dx > 0.6 and dy > -0.5:
                cv.put(x, y, DARKB)
    # ---------- opening + green brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.66:
            return '#2F8A5A'
        if r > 0.34:
            return '#5FD38A'
        if r > 0.12:
            return '#A7F0BC' if (x + y * 2) % 6 else '#E6FFEF'
        return '#D6FFE4'
    opening_and_brew(cv, '#12261D', brew)
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 38.8) ** 2 + ((y + 0.5 - 40.4) / 10.9) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, '#2E1B10')
    # ---------- verdigris drip (from the rim down the upper belly) ----------
    blobs = [(38.0, 48.0, 8.0, 4.5, [(34, 51, 5, 12), (40, 52, 4, 8)]),
             (60.0, 46.5, 7.0, 4.0, [(58, 49, 4, 14), (63, 49, 3, 7)]),
             (86.0, 48.0, 7.5, 4.2, [(83, 51, 5, 10), (89, 51, 3, 15)])]
    for (bx, by, brx, bry, drips) in blobs:
        paint_ellipse(cv, bx, by, brx, bry, VERD)
        paint_ellipse(cv, bx - 1.5, by - 1.2, brx * 0.5, bry * 0.45, VERD_HI)
        paint_ellipse(cv, bx + 1.5, by + 1.4, brx * 0.55, bry * 0.4, '#3E8A74')
        for (dx0, dtop, dw, dlen) in drips:
            for k in range(dlen):
                if 42 <= dtop + k < 104:
                    col = VERD if dw >= 4 else VERD_HI
                    if dw >= 4 and dx0 == (drips[0][0]):
                        col = VERD_HI if k % 3 else VERD
                    cv.put(dx0 + dw - 1, dtop + k, '#3E8A74')
                    for w in range(dw - 1):
                        cv.put(dx0 + w, dtop + k, col)
            # droplet tip
            cv.rect(dx0, dtop + dlen, dx0 + dw, dtop + dlen + 2, VERD)
            cv.put(dx0, dtop + dlen, VERD_HI)
    # ---------- green bubbles + verdigris sparks ----------
    bubble(cv, 50.0, 31.0, 4.2, '#5FD38A', '#C8FAD8', '#2F8A5A', glint='#FFFFFF', outline='#14382A')
    bubble(cv, 77.0, 23.0, 5.2, '#5FD38A', '#C8FAD8', '#2F8A5A', glint='#FFFFFF', outline='#14382A')
    bubble(cv, 63.0, 12.0, 3.2, '#A7F0BC', '#ECFFF2', '#5FD38A', glint='#FFFFFF', outline='#14382A')
    for (sx, sy) in ((34, 22), (92, 34), (68, 8), (104, 48), (24, 46)):
        cv.put(sx, sy, VERD); cv.put(sx + 1, sy, VERD_HI); cv.put(sx, sy + 1, VERD_HI)
    return finish_tier(cv)


# ============================================================================
# 5. SILVER — pale steel, chevron etched band, tall rim, cool gleam
# ============================================================================

def build_tier_05_silver():
    cv = Canvas(128, 128)
    STEEL, SH, WHITE, DARKG = '#C9CED6', '#8E96A3', '#F4F7FB', '#3A3F47'
    # ---------- belly: pale steel ----------
    def belly_fn(x, y):
        dx = (x + 0.5 - 64.0) / 45.0
        dy = (y + 0.5 - 73.0) / 35.0
        col = STEEL
        if dx > 0.42 or dy > 0.55:
            col = SH
        if dx > 0.74 or dy > 0.8:
            col = '#6F7784'
        if dx < -0.5 and dy < 0.28:
            col = WHITE
        if dx < -0.78 and -0.45 < dy < 0.1:
            col = '#FFFFFF'
        return col

    paint_belly(cv, belly_fn)
    # ---------- chevron etched band (zigzag grooves around y 72..90) ----------
    def chev_y(x, phase):
        # triangular wave period 16, amplitude 5
        t = ((x + phase) % 16)
        tri = t if t <= 8 else 16 - t       # 0..8
        return 73.0 + tri * 0.95

    for x in range(20, 109):
        dx = (x + 0.5 - 64.0) / 45.0
        if abs(dx) > 0.9:
            continue
        for row in (0, 1):
            yc = chev_y(x, 0) + row * 7.0
            for k in range(3):
                y = int(round(yc)) + k
                if in_belly(x, y):
                    # etched groove: dark line with white light edge above
                    col = DARKG if k == 1 else (WHITE if k == 0 else SH)
                    if dx > 0.45:
                        col = '#2B3038' if k == 1 else (STEEL if k == 0 else SH)
                    cv.put(x, y, col)
    # band borders (thin grooves above/below chevron field)
    for bx in (64, 92):
        for x in range(20, 109):
            dx = (x + 0.5 - 64.0) / 45.0
            if abs(dx) < 0.9:
                y = bx + int(round(4 * dx * dx))
                if in_belly(x, y):
                    cv.put(x, y, DARKG if dx < 0.45 else '#2B3038')
                    if in_belly(x, y + 1):
                        cv.put(x, y + 1, WHITE if dx < 0.45 else STEEL)
    # ---------- small steel feet ----------
    for fx in (40.0, 88.0):
        cv.rect(int(fx - 8), 104, int(fx + 8), 111, STEEL)
        cv.rect(int(fx - 8), 104, int(fx - 4), 110, WHITE)
        cv.rect(int(fx + 3), 105, int(fx + 8), 111, SH)
        paint_ellipse(cv, fx, 110.5, 8.0, 3.2, SH)
    # ---------- TALL RIM (raised collar) ----------
    # collar wall: from top ellipse centre y=33 down to y=46, rx 41, ry 11.5
    TOP_Y, TOP_RX, TOP_RY = 33.0, 41.0, 11.5
    # wall fill
    for y in range(int(TOP_Y), 52):
        for x in range(21, 108):
            dx = (x + 0.5 - 64.0) / TOP_RX
            if abs(dx) >= 1.0:
                continue
            # below the front edge of the top ellipse, above the rim ellipse bottom
            front_edge = TOP_Y + TOP_RY * math.sqrt(max(0.0, 1 - dx * dx))
            if y + 0.5 >= front_edge and in_ellipse(x, y, RIM[0], RIM[1], RIM[2], RIM[3]):
                col = STEEL
                if dx < -0.55:
                    col = WHITE
                elif dx > 0.42:
                    col = SH
                if dx > 0.78:
                    col = DARKG if dx > 0.9 else '#6F7784'
                cv.put(x, y, col)
    # etched vertical flutes on collar wall
    for fx in range(30, 100, 8):
        for y in range(36, 52):
            dx = (fx + 0.5 - 64.0) / TOP_RX
            front_edge = TOP_Y + TOP_RY * math.sqrt(max(0.0, 1 - dx * dx))
            if y + 0.5 >= front_edge and in_ellipse(fx, y, RIM[0], RIM[1], RIM[2], RIM[3]):
                cv.put(fx, y, SH if dx < 0.42 else '#6F7784')
                cv.put(fx + 1, y, WHITE if dx < -0.1 else STEEL)
    # collar top face
    paint_ellipse(cv, 64.0, TOP_Y, TOP_RX, TOP_RY, STEEL)
    for y in range(20, 46):
        for x in range(20, 109):
            if not in_ellipse(x, y, 64.0, TOP_Y, TOP_RX, TOP_RY):
                continue
            dx = (x + 0.5 - 64.0) / TOP_RX
            dy = (y + 0.5 - TOP_Y) / TOP_RY
            o = dx * dx + dy * dy
            if o > 0.6:
                if dy < -0.2 and dx < 0.45:
                    cv.put(x, y, WHITE if (dy < -0.55 and dx < 0.1) else STEEL)
                elif dx > 0.5 and dy > -0.45:
                    cv.put(x, y, SH)
            if 0.56 <= o <= 0.76:
                cv.put(x, y, DARKG if dx > 0.45 else SH)
    # opening + icy brew inside the tall rim
    paint_ellipse(cv, 64.0, 33.4, 35.5, 8.6, '#16242E')
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 31.0) ** 2 + ((y + 0.5 - 36.6) / 6.4) ** 2
        if r > 0.66:
            return '#7FD9F5'
        if r > 0.34:
            return '#BFF3FF'
        return '#EAFBFF' if (x + y) % 4 else '#FFFFFF'
    paint_ellipse(cv, 64.0, 36.6, 31.0, 6.4, brew)
    for y in range(22, 47):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 37.6) ** 2 + ((y + 0.5 - 33.4) / 10.2) ** 2
            if o <= 1.0 and not in_ellipse(x, y, 64.0, 33.4, 35.5, 8.6):
                cv.put(x, y, '#22313D')
    # cool gleam sparkles
    star4(cv, 26, 40, 4, core='#FFFFFF', arm=WHITE)
    star4(cv, 100, 56, 3, core='#FFFFFF', arm=STEEL)
    star4(cv, 30, 84, 2, core='#FFFFFF', arm=WHITE)
    cv.put(42, 58, WHITE); cv.put(43, 58, WHITE); cv.put(42, 59, WHITE)
    # icy bubbles
    bubble(cv, 47.0, 24.0, 4.0, '#BFF3FF', '#FFFFFF', '#7FD9F5', glint='#FFFFFF', outline='#2E6B85')
    bubble(cv, 80.0, 16.0, 5.0, '#BFF3FF', '#FFFFFF', '#7FD9F5', glint='#FFFFFF', outline='#2E6B85')
    bubble(cv, 64.0, 6.0, 3.0, '#EAFBFF', '#FFFFFF', '#BFF3FF', glint='#FFFFFF', outline='#2E6B85')
    return finish_tier(cv)


# ============================================================================
# 6. GOLDEN — ornate gold, gem studs, winged handles
# ============================================================================

def build_tier_06_golden():
    cv = Canvas(128, 128)
    GOLD, HI, SH, SHADOW = '#F2B33D', '#FFD86B', '#B8791A', '#8A5A12'
    GEM, GEM_HI, GEM_SH = '#FF5A5F', '#FFB0B3', '#B8323A'
    # ---------- winged handles (drawn first so the belly overlaps their roots) ----------
    def wing(cv, mirror=False):
        # authored for the left side (x 2..30, y 54..92); mirrored via 127-x
        def P(x, y, c):
            if mirror:
                x = 127 - x
            cv.put(x, y, c)
        # feather tiers (3 stacked wings pointing out/up)
        tiers = [
            ([(26, 68), (12, 52), (5, 54), (9, 60), (3, 63), (8, 68), (2, 72), (10, 76), (26, 78)], HI, GOLD, SH),
            ([(26, 78), (8, 78), (3, 84), (9, 86), (5, 92), (12, 92), (10, 98), (18, 96), (26, 86)], GOLD, HI, SH),
        ]
        for pts, fill, line, shade in tiers:
            minx = int(min(p[0] for p in pts)); maxx = int(max(p[0] for p in pts))
            miny = int(min(p[1] for p in pts)); maxy = int(max(p[1] for p in pts))
            for y in range(miny, maxy + 1):
                for x in range(minx, maxx + 1):
                    # point in polygon test (pixel centre)
                    inside = False
                    n = len(pts)
                    xc, yc = x + 0.5, y + 0.5
                    j = n - 1
                    for i in range(n):
                        xi, yi = pts[i]; xj, yj = pts[j]
                        if ((yi > yc) != (yj > yc)) and (xc < (xj - xi) * (yc - yi) / (yj - yi) + xi):
                            inside = not inside
                        j = i
                    if inside:
                        P(x, y, fill)
        # feather highlight lines (top edges) and shade notches
        for (x0, y0, x1, y1) in ((24, 68, 11, 53), (10, 60, 4, 62), (11, 69, 4, 71), (23, 79, 9, 79), (9, 86, 4, 85), (14, 93, 7, 93)):
            n = max(abs(x1 - x0), abs(y1 - y0))
            for k in range(n + 1):
                x = round(x0 + (x1 - x0) * k / max(1, n)); y = round(y0 + (y1 - y0) * k / max(1, n))
                P(x, y, HI if (x0 > x1 and y1 <= 80) else SH)
        for (x0, y0, x1, y1) in ((22, 74, 9, 68), (22, 82, 10, 84), (20, 88, 11, 90)):
            n = max(abs(x1 - x0), abs(y1 - y0))
            for k in range(n + 1):
                x = round(x0 + (x1 - x0) * k / max(1, n)); y = round(y0 + (y1 - y0) * k / max(1, n))
                P(x, y, SH)
    wing(cv, False)
    wing(cv, True)
    # ---------- belly: ornate gold ----------
    def belly_fn(x, y):
        dx = (x + 0.5 - 64.0) / 45.0
        dy = (y + 0.5 - 73.0) / 35.0
        col = GOLD
        if dx > 0.36 or dy > 0.5:
            col = SH
        if dx > 0.72 or dy > 0.8:
            col = SHADOW
        if dx < -0.45 and dy < 0.3:
            col = HI
        if dx < -0.74 and -0.5 < dy < 0.08 and (y % 5 != 0):
            col = '#FFF0B8'
        # ornate belt bands at y 56..62 and 86..92
        for by in (56, 86):
            if by <= y < by + 6 and abs(dx) < 0.95:
                k = y - by
                if k == 0:
                    col = HI if dx < 0.3 else GOLD
                elif k == 1:
                    col = GOLD if dx < 0.4 else SH
                elif k == 5:
                    col = SHADOW
                else:
                    # filigree dots along the band
                    if (x % 8) in (2, 3) and k in (2, 3):
                        col = SH if dx < 0.4 else SHADOW
                    elif (x % 8) in (6,) and k in (2, 3):
                        col = HI if dx < 0.3 else GOLD
                    else:
                        col = GOLD if dx < 0.4 else SH
        return col

    paint_belly(cv, belly_fn)
    # ---------- rim ----------
    rim_ellipse_base(cv, GOLD, top_hi=None, right_sh=SH)
    for y in range(26, 55):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            if dy < -0.4 and dx < 0.4:
                cv.put(x, y, HI if dy < -0.62 else GOLD)
            if dx > 0.6 and dy > -0.5:
                cv.put(x, y, SH)
            # crown-like notches along the back rim top
            if dy < -0.72 and ((x + 2) % 10) < 4:
                cv.put(x, y, HI)
    # crown points on the back of the rim (3 small gold peaks)
    for px in (44, 64, 84):
        for k in range(4):
            cv.put(px - k, 27 - k, GOLD if k else HI)
            cv.put(px + k, 27 - k, GOLD if k else HI)
        cv.put(px, 23, HI)
    # ---------- opening + golden brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.66:
            return SH
        if r > 0.34:
            return GOLD
        if r > 0.12:
            return HI if (x + y) % 5 else '#FFF3B0'
        return '#FFF3B0'
    opening_and_brew(cv, '#2E1D08', brew)
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 38.6) ** 2 + ((y + 0.5 - 40.4) / 10.8) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, '#3E2A0C')
    # ---------- gem studs (3 red gems in gold settings on the rim front) ----------
    for gx, gy in ((42.0, 47.5), (64.0, 49.5), (86.0, 47.5)):
        # gold bezel
        paint_ellipse(cv, gx, gy, 7.2, 6.6, SHADOW)
        paint_ellipse(cv, gx, gy - 0.4, 6.6, 6.0, HI)
        paint_ellipse(cv, gx, gy, 5.8, 5.2, SH)
        # gem (cut diamond shape): octagon-ish
        for y in range(int(gy - 5), int(gy + 6)):
            for x in range(int(gx - 5), int(gx + 6)):
                d = abs(x + 0.5 - gx) + abs(y + 0.5 - gy) * 1.15
                if d <= 5.6:
                    col = GEM
                    if (x + 0.5 - gx) + (y + 0.5 - gy) > 1.8:
                        col = GEM_SH
                    if d < 2.6 and (x + 0.5 - gx) < 0.4 and (y + 0.5 - gy) < 0.2:
                        col = GEM_HI
                    cv.put(x, y, col)
        cv.put(int(gx - 2), int(gy - 2), '#FFFFFF')
        cv.put(int(gx + 2), int(gy + 2), '#7A1F26')
    # small gem studs on the belly belt
    for gx in (46, 64, 82):
        paint_ellipse(cv, gx + 0.5, 78.0, 3.0, 3.0, SHADOW)
        paint_ellipse(cv, gx + 0.5, 77.8, 2.2, 2.2, GEM)
        cv.put(gx, 77, GEM_HI)
    # ---------- gold bubbles + sparkles ----------
    bubble(cv, 49.0, 31.0, 4.2, GOLD, '#FFF3B0', SH, glint='#FFFFFF', outline='#4A2F08')
    bubble(cv, 77.0, 22.0, 5.2, GOLD, '#FFF3B0', SH, glint='#FFFFFF', outline='#4A2F08')
    bubble(cv, 63.0, 11.0, 3.2, HI, '#FFF3B0', GOLD, glint='#FFFFFF', outline='#4A2F08')
    star4(cv, 102, 30, 4, core='#FFFFFF', arm=HI)
    star4(cv, 22, 34, 3, core='#FFFFFF', arm=HI)
    star4(cv, 96, 104, 2, core='#FFFFFF', arm=HI)
    star4(cv, 28, 54, 2, core='#FFFFFF', arm=HI)
    return finish_tier(cv)


# ============================================================================
# 7. DIAMOND — faceted 6-sided crystal basin + prism shards + icy sparkles
# ============================================================================

def build_tier_07_diamond():
    cv = Canvas(128, 128)
    ICE, MID, WHITE, DEEP = '#BFF3FF', '#7FD9F5', '#FFFFFF', '#3E8FB0'

    # basin clip: hexagonal crystal basin
    basin = [(24, 44), (104, 44), (116, 62), (100, 96), (82, 107), (46, 107), (28, 96), (12, 62)]

    def in_basin(x, y):
        inside = False
        n = len(basin)
        xc, yc = x + 0.5, y + 0.5
        j = n - 1
        for i in range(n):
            xi, yi = basin[i]; xj, yj = basin[j]
            if ((yi > yc) != (yj > yc)) and (xc < (xj - xi) * (yc - yi) / (yj - yi) + xi):
                inside = not inside
            j = i
        return inside

    # ---------- prism shards (crystal spikes around the rim sides) ----------
    shards = [
        ([(26, 46), (14, 20), (30, 38), (36, 46)], ICE, WHITE, MID),
        ([(16, 56), (4, 34), (20, 48), (24, 58)], MID, WHITE, DEEP),
        ([(102, 46), (114, 20), (98, 38), (92, 46)], ICE, WHITE, MID),
        ([(112, 56), (124, 34), (108, 48), (104, 58)], MID, WHITE, DEEP),
        ([(36, 42), (32, 28), (42, 38), (44, 42)], MID, WHITE, ICE),
        ([(92, 42), (96, 28), (86, 38), (84, 42)], MID, WHITE, ICE),
    ]
    for pts, fill, hi, sh in shards:
        paint_poly_clipped(cv, pts, fill, lambda x, y: True)
        # edge highlight (left edge) + shade (right edge)
        for i in range(len(pts) - 1):
            (x0, y0), (x1, y1) = pts[i], pts[i + 1]
            n = max(abs(x1 - x0), abs(y1 - y0), 1)
            for k in range(int(n) + 1):
                x = int(round(x0 + (x1 - x0) * k / n)); y = int(round(y0 + (y1 - y0) * k / n))
                col = hi if x0 <= x1 else sh
                if 0 <= x < 128 and 0 <= y < 128:
                    cv.put(x, y, col)
    # ---------- basin facets ----------
    facets = [
        ([(24, 44), (50, 44), (44, 64), (12, 62)], ICE),
        ([(50, 44), (82, 44), (84, 64), (44, 64)], WHITE),
        ([(82, 44), (104, 44), (116, 62), (84, 64)], MID),
        ([(12, 62), (44, 64), (48, 90), (28, 96)], MID),
        ([(44, 64), (84, 64), (82, 90), (48, 90)], ICE),
        ([(84, 64), (116, 62), (100, 96), (82, 90)], DEEP),
        ([(28, 96), (48, 90), (58, 107), (46, 107)], DEEP),
        ([(48, 90), (82, 90), (84, 107), (58, 107)], MID),
        ([(82, 90), (100, 96), (82, 107)], ICE),
    ]
    for pts, fill in facets:
        paint_poly_clipped(cv, pts, fill, in_basin)
    # ridge highlights (white glowing edges) & dark seams
    ridges_hi = [((50, 44), (44, 64)), ((44, 64), (48, 90)), ((48, 90), (58, 107)),
                 ((12, 62), (44, 64)), ((24, 44), (50, 44)), ((44, 64), (84, 64)),
                 ((48, 90), (82, 90)), ((82, 90), (84, 107))]
    ridges_dk = [((82, 44), (84, 64)), ((84, 64), (82, 90)), ((82, 90), (100, 96)),
                 ((84, 64), (116, 62)), ((28, 96), (48, 90)), ((48, 90), (46, 107)),
                 ((100, 96), (82, 107))]
    for (a, b) in ridges_hi:
        n = max(abs(b[0] - a[0]), abs(b[1] - a[1]), 1)
        for k in range(int(n) + 1):
            x = int(round(a[0] + (b[0] - a[0]) * k / n)); y = int(round(a[1] + (b[1] - a[1]) * k / n))
            if in_basin(x, y) and 0 <= y - 1:
                cv.put(x, y, WHITE)
                if in_basin(x, y + 1):
                    cv.put(x, y + 1, ICE)
    for (a, b) in ridges_dk:
        n = max(abs(b[0] - a[0]), abs(b[1] - a[1]), 1)
        for k in range(int(n) + 1):
            x = int(round(a[0] + (b[0] - a[0]) * k / n)); y = int(round(a[1] + (b[1] - a[1]) * k / n))
            if in_basin(x, y):
                cv.put(x, y, DEEP)
    # crystal facet sparkle glints
    for (gx, gy, gc) in ((58, 52, WHITE), (59, 52, WHITE), (60, 52, WHITE), (59, 53, WHITE),
                         (36, 74, WHITE), (37, 74, WHITE), (62, 74, WHITE), (63, 74, WHITE),
                         (70, 100, WHITE), (30, 88, ICE)):
        if in_basin(gx, gy):
            cv.put(gx, gy, gc)
    # ---------- crystalline rim ----------
    paint_ellipse(cv, RIM[0], RIM[1], RIM[2], RIM[3], ICE)
    for y in range(26, 55):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            if dy < -0.35 and dx < 0.4:
                cv.put(x, y, WHITE if dy < -0.62 else ICE)
            if dx > 0.55 and dy > -0.5:
                cv.put(x, y, MID)
            if dx > 0.82:
                cv.put(x, y, DEEP)
            # faceted notches on rim (angled cuts)
            if ((x + 64) % 16) in (0,) and abs(dy) < 0.5:
                cv.put(x, y, DEEP if dx > 0 else MID)
            elif ((x + 64) % 16) in (1,) and abs(dy) < 0.5:
                cv.put(x, y, WHITE if dx < 0.2 else ICE)
    # ---------- opening + icy brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.66:
            return DEEP
        if r > 0.34:
            return MID
        if r > 0.14:
            return '#E4FAFF'
        return '#FFFFFF'
    opening_and_brew(cv, '#1C4A60', brew)
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 38.4) ** 2 + ((y + 0.5 - 40.4) / 10.6) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, '#2C6F8C')
    # ---------- icy bubbles + twinkles ----------
    bubble(cv, 50.0, 31.0, 4.0, '#BFF3FF', '#FFFFFF', '#7FD9F5', glint='#FFFFFF', outline='#2E6B85')
    bubble(cv, 77.0, 22.0, 5.0, '#BFF3FF', '#FFFFFF', '#7FD9F5', glint='#FFFFFF', outline='#2E6B85')
    bubble(cv, 63.0, 11.0, 3.0, '#EAFBFF', '#FFFFFF', '#BFF3FF', glint='#FFFFFF', outline='#2E6B85')
    star4(cv, 18, 26, 4, core='#FFFFFF', arm=ICE)
    star4(cv, 110, 24, 4, core='#FFFFFF', arm=ICE)
    star4(cv, 96, 112, 3, core='#FFFFFF', arm=ICE)
    star4(cv, 24, 104, 3, core='#FFFFFF', arm=ICE)
    star4(cv, 40, 16, 2, core='#FFFFFF', arm=WHITE)
    return finish_tier(cv)


# ============================================================================
# 8. RAINBOW MAGICIAN — prismatic violet cauldron, wizard hat, stars, rainbow rim
# ============================================================================

def build_tier_08_rainbow_magician():
    cv = Canvas(128, 128)
    VIOLET = '#A66BFF'
    VIOLET_D = mix(VIOLET, '#241A14', 0.42)
    VIOLET_DD = mix(VIOLET, '#241A14', 0.62)
    VIOLET_L = mix(VIOLET, '#FFF6E5', 0.48)
    WHITE = '#FFF6E5'
    # ---------- belly: prismatic violet ----------
    def belly_fn(x, y):
        dx = (x + 0.5 - 64.0) / 45.0
        dy = (y + 0.5 - 73.0) / 35.0
        col = VIOLET
        if dx > 0.36 or dy > 0.5:
            col = VIOLET_D
        if dx > 0.72 or dy > 0.82:
            col = VIOLET_DD
        if dx < -0.46 and dy < 0.3:
            col = VIOLET_L
        if dx < -0.74 and -0.5 < dy < 0.08 and (y % 4 != 0):
            col = '#F1E4FF'
        # prismatic shimmer bands (subtle PALETTE_8 dashes along the belly)
        if abs(dy - 0.15) < 0.1 and -0.6 < dx < 0.5:
            band = int((x - 20) // 9) % 8
            if (y % 3 == 0) and (x + 20) % 18 < 10:
                col = mix(PALETTE_8[band], VIOLET, 0.45)
        return col

    paint_belly(cv, belly_fn)
    # crescent moon + star emblem on the belly front
    for (mx, my) in ((62, 70), (62, 71), (63, 72), (63, 73), (63, 74), (62, 75), (62, 76), (61, 77), (60, 77)):
        cv.put(mx, my, '#FFF6E5')
    cv.put(65, 73, WHITE); cv.put(66, 73, WHITE); cv.put(67, 73, WHITE); cv.put(66, 72, WHITE); cv.put(66, 74, WHITE)
    # belt with rainbow ribbon
    for x in range(20, 109):
        dx = (x + 0.5 - 64.0) / 45.0
        if abs(dx) > 0.92:
            continue
        yc = 88 + int(round(3.5 * dx * dx))
        idx = int((x - 20) // 6) % 8
        for k in range(5):
            if in_belly(x, yc + k):
                col = PALETTE_8[(idx + (1 if k in (1, 2, 3) else 0)) % 8]
                if k == 4:
                    col = VIOLET_DD
                if k == 0:
                    col = VIOLET_D
                cv.put(x, yc + k, col)
    # ---------- rim: rainbow strip around the ring ----------
    paint_ellipse(cv, RIM[0], RIM[1], RIM[2], RIM[3], VIOLET_D)
    for y in range(26, 55):
        for x in range(20, 109):
            if not in_ellipse(x, y, *RIM):
                continue
            dx = (x + 0.5 - 64.0) / 43.0
            dy = (y + 0.5 - 40.0) / 13.0
            if in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2] + 0.6, OPENING[3] + 0.6):
                continue
            d = dx * dx + dy * dy
            # top arc: bright violet bevel
            if dy < -0.42:
                cv.put(x, y, VIOLET_L if (dy < -0.62 and dx < 0.25) else VIOLET)
            elif d > 0.72:
                # outer front band: cycling rainbow strip
                idx = ((x - 20) // 7) % 8
                cv.put(x, y, PALETTE_8[idx])
            else:
                # inner front band: lighter tint of the same cycle
                idx = ((x - 20) // 7) % 8
                cv.put(x, y, mix(PALETTE_8[idx], '#FFF6E5', 0.38))
    # ---------- opening + white prismatic brew ----------
    def brew(x, y):
        r = ((x + 0.5 - 64.0) / 32.0) ** 2 + ((y + 0.5 - 43.8) / 7.0) ** 2
        if r > 0.7:
            return VIOLET_D
        idx = ((x - 32) // 6) % 8
        if r > 0.4:
            return PALETTE_8[idx]
        if r > 0.16:
            col = PALETTE_8[(idx + 3) % 8]
            return mix(col, '#FFF6E5', 0.45)
        return '#FFFFFF'
    opening_and_brew(cv, '#2A1C4A', brew)
    for y in range(28, 54):
        for x in range(20, 109):
            o = ((x + 0.5 - 64.0) / 38.2) ** 2 + ((y + 0.5 - 40.4) / 10.5) ** 2
            if o <= 1.0 and not in_ellipse(x, y, OPENING[0], OPENING[1], OPENING[2], OPENING[3]):
                cv.put(x, y, '#241A14')
    # ---------- wizard hat (sits on the back-right of the rim, bent tip) ----------
    # brim
    paint_ellipse(cv, 84.0, 30.5, 22.0, 6.6, '#2A1C4A')
    paint_ellipse(cv, 84.0, 29.8, 21.0, 5.6, '#5B3AA8')
    for x in range(63, 106):
        dxh = (x + 0.5 - 84.0) / 22.0
        cv.put(x, int(round(30.5 - 6.6 * math.sqrt(max(0.0, 1 - dxh * dxh)))), VIOLET)
    # cone (bent tip to the right)
    cone = [(67, 30), (101, 28), (106, 16), (112, 4), (104, 8), (94, 14), (78, 22)]
    paint_poly_clipped(cv, cone, '#6E45B8', lambda x, y: True)
    # cone shading: lit left edge, dark right edge
    for y in range(4, 31):
        # left boundary approx
        xl = 67 + (30 - y) * 0.42
        xr = 101 + (30 - y) * 0.30
        for x in range(int(xl) - 2, int(xr) + 4):
            if 0 <= x < 128 and cv.get(x, y)[:3] in ((0x6E, 0x45, 0xB8),):
                if x <= xl + 3:
                    cv.put(x, y, VIOLET)
                elif x >= xr - 3:
                    cv.put(x, y, VIOLET_DD)
    # bent tip highlight
    for (px, py) in ((108, 6), (109, 6), (110, 6), (106, 9), (107, 8)):
        cv.put(px, py, VIOLET_L)
    # gold hat band with buckle
    for x in range(69, 102):
        t = (x - 69) / 33.0
        y0 = int(round(25 + 3.0 * math.sin(t * math.pi) - 3.0 * t))
        for k in range(4):
            if cv.get(x, y0 + k)[:3] in ((0x6E, 0x45, 0xB8), (0xA6, 0x6B, 0xFF), (0x6B, 0x44, 0x88)) or cv.alpha(x, y0 + k):
                col = '#F2B33D'
                if k == 0:
                    col = '#FFD86B'
                elif k == 3:
                    col = '#B8791A'
                cv.put(x, y0 + k, col)
    # star on the hat
    star4(cv, 88, 17, 3, core='#FFF6E5', arm='#F2B33D')
    star4(cv, 80, 22, 2, core='#FFF6E5', arm='#38B6FF')
    # ---------- rainbow bubbles + stars + confetti ----------
    bubble(cv, 44.0, 31.0, 4.4, '#38B6FF', '#EAF7FF', '#1E5FA8', glint='#FFFFFF', outline='#241A4A')
    bubble(cv, 62.0, 12.0, 4.0, '#E05A7A', '#FFF6E5', '#9A2E48', glint='#FFFFFF', outline='#241A4A')
    bubble(cv, 46.0, 14.0, 2.8, '#2FBFAF', '#FFF6E5', '#1E7F76', glint='#FFFFFF', outline='#241A4A')
    bubble(cv, 30.0, 22.0, 2.6, '#F2B33D', '#FFF6E5', '#B8791A', glint='#FFFFFF', outline='#241A4A')
    for (sx, sy, r, col) in ((18, 44, 3, '#FFF6E5'), (112, 52, 3, '#2FBFAF'), (16, 66, 2, '#E05A7A'),
                             (114, 70, 2, '#F2B33D'), (26, 12, 2, '#7DB85C'), (104, 44, 2, '#38B6FF'),
                             (12, 86, 2, '#A77BE0'), (118, 88, 2, '#FFF6E5')):
        star4(cv, sx, sy, r, core='#FFF6E5', arm=col)
    # confetti pixels
    for (px, py, col) in ((36, 6, '#E08A2C'), (54, 22, '#7DB85C'), (70, 6, '#E05A7A'), (24, 52, '#38B6FF'),
                          (108, 36, '#F2B33D'), (10, 52, '#A77BE0'), (118, 60, '#E05A7A'), (20, 96, '#7DB85C')):
        cv.put(px, py, col); cv.put(px + 1, py, PALETTE_8[(px + py) % 8])
    return finish_tier(cv)


TIER_BUILDERS = {
    'tier-01-woody': build_tier_01_woody,
    'tier-02-rocky': build_tier_02_rocky,
    'tier-03-iron': build_tier_03_iron,
    'tier-04-bronze': build_tier_04_bronze,
    'tier-05-silver': build_tier_05_silver,
    'tier-06-golden': build_tier_06_golden,
    'tier-07-diamond': build_tier_07_diamond,
    'tier-08-rainbow-magician': build_tier_08_rainbow_magician,
}
