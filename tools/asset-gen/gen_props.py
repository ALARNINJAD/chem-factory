"""P0 prop, station & banner sprites (crisp RGBA pixel art, manifest palettes)."""
from __future__ import annotations

import math

from pixlib import Canvas, hash01, hash_int, rgba, mix
from pixfont import draw_text_outlined, text_width, text_mask

OUT = '#241A14'      # Night Walnut outline
DEEP = '#3A2214'     # Deep Wood
OAK = '#6B4426'
OAK_L = '#8C5A2E'
OAK_HI = '#A97142'
GOLD = '#F2B33D'
GOLD_HI = '#FFE08A'
GOLD_SH = '#B8791A'
PARCH = '#F2DFB8'


# ----------------------------------------------------------------------------
# generic helpers
# ----------------------------------------------------------------------------

def rrect(cv, x0, y0, x1, y1, r, col):
    """Filled rounded rect [x0,x1) x [y0,y1) with corner radius r."""
    if r <= 0:
        cv.rect(x0, y0, x1, y1, col)
        return
    for y in range(int(y0), int(y1)):
        for x in range(int(x0), int(x1)):
            px, py = x + 0.5, y + 0.5
            qx = min(max(px, x0 + r), x1 - r)
            qy = min(max(py, y0 + r), y1 - r)
            if (px - qx) ** 2 + (py - qy) ** 2 <= r * r + 0.05:
                cv.put(x, y, col)


def cylinder(cv, cx, y_top, y_bot, rx, ry, top_col, side_col, shade_col,
             light_col=None, shade_frac=0.30, light_frac=None):
    """Simple shaded cylinder body + top ellipse (no outline)."""
    x0, x1 = int(math.floor(cx - rx)), int(math.ceil(cx + rx))
    cv.rect(x0, int(y_top), x1, int(y_bot) + 1, side_col)
    cv.ellipse(cx, y_bot, rx, ry, side_col)
    # right-hand shade on the side wall
    for y in range(int(y_top) - int(ry) - 1, int(y_bot) + int(ry) + 2):
        for x in range(x0, x1):
            px = (x + 0.5 - cx) / rx
            if px > 1 - shade_frac:
                # inside the side wall region (below the top ellipse bottom or outside top ellipse)
                py_top = (y + 0.5 - y_top) / ry
                in_top = px * px + py_top * py_top <= 1.0
                py_bot = (y + 0.5 - y_bot) / ry
                below_top_center = (y + 0.5) > y_top
                if below_top_center and (not in_top or py_top > 0.55) and py_bot <= 1.0:
                    cv.put(x, y, shade_col)
    if light_col is not None and light_frac is not None:
        for y in range(int(y_top) + 1, int(y_bot) + int(ry)):
            for x in range(x0, x1):
                px = (x + 0.5 - cx) / rx
                py_top = (y + 0.5 - y_top) / ry
                in_top = px * px + py_top * py_top <= 1.0
                if -1 + 0.02 < px < -1 + light_frac and (not in_top) and (y + 0.5) > y_top + ry * 0.2:
                    cv.put(x, y, light_col)
    cv.ellipse(cx, y_top, rx, ry, top_col)


# ----------------------------------------------------------------------------
# pedestal-empty.png (64x64) + optional pedestal-locked (P1)
# ----------------------------------------------------------------------------

def _side_px(cx, y_top, rx, ry, x, y):
    """Return True if pixel (x,y) lies on a cylinder side wall (below top ellipse, within silhouette)."""
    dx = (x + 0.5 - cx) / rx
    if abs(dx) >= 1.0:
        return False
    yt = y + 0.5 - y_top
    yb = y + 0.5 - (y_top + 22.0)
    return yt > ry * math.sqrt(max(0.0, 1 - dx * dx)) and yt > 0


def build_pedestal(locked=False):
    if locked:
        LIGHT, MID, SHADE, DARK = '#4E5259', '#3F444B', '#33373D', '#2A2D33'
        CHAIN, CHAIN_HI = '#5A6068', '#737A84'
    else:
        LIGHT, MID, SHADE, DARK = '#9AA0A6', '#7A7F86', '#5E646C', '#3D4248'
        CHAIN, CHAIN_HI = GOLD_SH, GOLD
    cv = Canvas(64, 64)
    cx = 32.0
    # ================= lower step slab =================
    # side wall (below top ellipse), lit from upper-left
    slab_top, slab_bot, slab_rx, slab_ry = 43.5, 47.0, 28.5, 8.0
    cv.ellipse(cx, slab_bot, slab_rx, slab_ry, SHADE)
    cv.rect(int(cx - slab_rx), int(slab_top), int(cx + slab_rx) + 1, int(slab_bot) + 1, SHADE)
    # lit left part of the slab wall
    for y in range(46, 56):
        for x in range(4, 60):
            px = (x + 0.5 - cx) / slab_rx
            py_t = (y + 0.5 - slab_top) / slab_ry
            py_b = (y + 0.5 - slab_bot) / slab_ry
            if abs(px) < 0.99 and py_b <= 1.0:
                in_top = px * px + py_t * py_t <= 1.0
                if not in_top or py_t > 0.6:
                    if px < -0.42:
                        cv.put(x, y, MID)
                    elif px > 0.45:
                        cv.put(x, y, DARK if px > 0.8 else SHADE)
    # slab side mortar joints
    for bx in (17, 32, 47):
        for y in range(48, 56):
            px = (bx + 0.5 - cx) / slab_rx
            py_b = (y + 0.5 - slab_bot) / slab_ry
            if abs(px) < 0.95 and py_b <= 1.0 and y >= int(slab_top + slab_ry * 0.75):
                cv.put(bx, y, DARK if px > 0.45 else SHADE)
    # slab top surface: bright rim, then field
    cv.ellipse(cx, slab_top, slab_rx, slab_ry, LIGHT)
    cv.ellipse(cx, slab_top, slab_rx - 2.6, slab_ry - 2.2, MID)
    # shaded right side of the slab top
    for y in range(36, 52):
        for x in range(40, 61):
            dx = (x + 0.5 - cx) / (slab_rx - 2.6)
            dy = (y + 0.5 - slab_top) / (slab_ry - 2.2)
            if dx * dx + dy * dy <= 1.0 and dx > 0.72:
                cv.put(x, y, SHADE)
    # rim glints on the slab (top-left)
    cv.ellipse_ring(cx, slab_top, slab_rx - 0.9, slab_ry - 0.9, 1.5, LIGHT, angle=(2.55, 3.65))
    # ================= drum =================
    drum_top, drum_rx, drum_ry = 21.0, 22.0, 8.5
    drum_bot = 41.5
    # side wall: base mid
    for y in range(21, 51):
        for x in range(9, 56):
            dx = (x + 0.5 - cx) / drum_rx
            if abs(dx) >= 1.0:
                continue
            py_t = (y + 0.5 - drum_top) / drum_ry
            py_b = (y + 0.5 - drum_bot) / drum_ry
            in_top = dx * dx + py_t * py_t <= 1.0
            if in_top and py_t <= 0.55:
                continue
            if py_b > 1.0:
                continue
            col = MID
            if dx < -0.62:
                col = LIGHT            # lit left flank
            elif dx > 0.30:
                col = SHADE            # shaded right flank
                if dx > 0.78:
                    col = DARK
            cv.put(x, y, col)
    # bottom arc shadow of drum
    cv.ellipse_ring(cx, drum_bot, drum_rx, drum_ry, 2.0, SHADE, angle=(0.15, math.pi - 0.15))
    # stone courses (mortar lines + joints), only on the side wall
    def side_ok(x, y):
        dx = (x + 0.5 - cx) / drum_rx
        if abs(dx) >= 0.985:
            return False
        py_t = (y + 0.5 - drum_top) / drum_ry
        return py_t > 0.72
    for my in (31, 40):
        for x in range(10, 55):
            if side_ok(x, my):
                dx = (x + 0.5 - cx) / drum_rx
                if dx < -0.80 or dx > 0.80:
                    continue
                cv.put(x, my, DARK if dx < 0.30 else '#2F3338' if not locked else DARK)
                # 1px bevel highlight under the mortar line on the lit flank
                if dx < -0.2 and side_ok(x, my + 1):
                    cv.put(x, my + 1, LIGHT if dx < -0.55 else MID)
    # staggered vertical joints
    joints = ((15, 23, 30), (24, 32, 39), (34, 24, 30), (43, 32, 39), (50, 24, 30), (19, 41, 47), (30, 41, 47), (42, 41, 47))
    for bx, ya, yb in joints:
        for y in range(ya, yb):
            if side_ok(bx, y) and side_ok(bx, y + 1):
                dx = (bx + 0.5 - cx) / drum_rx
                if -0.86 < dx < 0.86:
                    cv.put(bx, y, DARK if dx < 0.3 else SHADE)
                    if dx < -0.25 and bx + 1 < 64:
                        cv.put(bx + 1, y, LIGHT if dx < -0.6 else MID)
    # small chiselled chips on the lit flank for character
    for (chx, chy) in ((12, 35), (14, 44), (17, 28)):
        cv.put(chx, chy, LIGHT); cv.put(chx + 1, chy, LIGHT); cv.put(chx, chy + 1, MID)
    # ================= top face =================
    cv.ellipse(cx, drum_top, drum_rx, drum_ry, LIGHT)
    cv.ellipse(cx, drum_top + 0.2, drum_rx - 3.0, drum_ry - 2.0, MID)
    # shaded right crescent of the top face
    for y in range(10, 34):
        for x in range(34, 56):
            dx = (x + 0.5 - cx) / (drum_rx - 3.0)
            dy = (y + 0.5 - (drum_top + 0.2)) / (drum_ry - 2.0)
            if dx * dx + dy * dy <= 1.0 and dx > 0.62 and dy > -0.55:
                cv.put(x, y, SHADE)
    # recessed circular seat: dark ring + floor + inner shadow crescent
    cv.ellipse(cx, drum_top + 0.9, 15.0, 5.2, SHADE)
    cv.ellipse(cx, drum_top + 0.4, 13.6, 4.3, DARK)
    cv.ellipse(cx, drum_top + 1.4, 12.6, 3.5, MID)
    for y in range(18, 30):
        for x in range(18, 46):
            dx = (x + 0.5 - cx) / 12.6
            dy = (y + 0.5 - (drum_top + 1.4)) / 3.5
            if dx * dx + dy * dy <= 1.0:
                if dy < -0.25 and dx > -0.35:
                    cv.put(x, y, SHADE)
    # seat floor highlight (front-left lip of the well)
    cv.ellipse_ring(cx, drum_top + 1.4, 11.6, 3.0, 1.1, LIGHT, angle=(1.85, 2.75))
    # rim glint top-left
    cv.ellipse_ring(cx, drum_top, drum_rx - 0.9, drum_ry - 0.9, 1.6, LIGHT, angle=(2.45, 3.75))
    # carved centre drain mark
    cv.rect(31, 24, 33, 25, SHADE)
    # ================= locked dressing (P1) =================
    if locked:
        # greyed tarp strip drooping across the mouth
        TARP, TARP_SH = '#3F444B', '#2A2D33'
        for x in range(15, 49):
            t = (x - 15) / 33.0
            y = int(22 + 3.6 * math.sin(t * math.pi))
            cv.rect(x, y, x + 1, y + 4, TARP)
            cv.put(x, y, '#565C64')
            cv.put(x, y + 3, TARP_SH)
        # chain draped across, with links
        for x in range(12, 53, 2):
            t = (x - 12) / 41.0
            y = int(19 - 2.4 * math.sin(t * math.pi) + 2.0 * abs(t - 0.5))
            if (x // 2) % 2 == 0:
                cv.rect(x, y, x + 3, y + 3, CHAIN)
                cv.rect(x + 1, y + 1, x + 2, y + 2, DARK)
                cv.put(x, y, CHAIN_HI)
            else:
                cv.rect(x, y + 1, x + 3, y + 3, CHAIN_HI)
                cv.put(x + 1, y + 2, CHAIN)
        # padlock on the front (gold so it pops on the greyed stone)
        cv.ellipse_ring(32.0, 35.0, 3.6, 4.2, 1.7, GOLD_SH, angle=(-math.pi, 0.0))
        rrect(cv, 25, 35, 39, 46, 2.0, GOLD)
        cv.rect(27, 35, 37, 36, '#FFE08A')
        cv.rect(27, 45, 37, 46, GOLD_SH)
        cv.rect(37, 37, 38, 46, GOLD_SH)
        cv.rect(30, 38, 32, 41, OUT); cv.rect(30, 41, 33, 44, OUT); cv.put(31, 37, OUT); cv.put(32, 37, OUT)
    out = cv.outline(DARK)
    return out


def build_pedestal_empty():
    return build_pedestal(False)


def build_pedestal_locked():
    return build_pedestal(True)


# ----------------------------------------------------------------------------
# padlock.png (16x16) — palette #F2B33D #B8791A #241A14 (+ #FFE08A highlight)
# ----------------------------------------------------------------------------

def build_padlock():
    cv = Canvas(16, 16)
    # shackle: half-ring
    cv.ellipse_ring(8.0, 7.5, 4.3, 5.0, 1.9, GOLD_SH, angle=(-math.pi, 0.0))
    cv.ellipse_ring(8.0, 7.5, 3.6, 4.4, 1.0, GOLD, angle=(-math.pi * 0.92, -math.pi * 0.30))
    cv.put(4, 6, GOLD_HI); cv.put(4, 5, GOLD_HI); cv.put(5, 4, GOLD_HI); cv.put(6, 3, GOLD_HI)
    # body: rounded 12x8 block at (2..14, 7..15)
    rrect(cv, 2, 7, 14, 14.5, 1.6, GOLD)
    # bevel: top highlight, bottom + right shade
    cv.rect(4, 7, 12, 8, GOLD_HI)
    cv.rect(3, 8, 5, 9, GOLD_HI)
    cv.rect(3, 13, 13, 14, GOLD_SH)
    cv.rect(12, 9, 13, 14, GOLD_SH)
    # keyhole
    cv.rect(7, 9, 9, 12, OUT)
    cv.rect(7, 12, 9, 13, OUT)
    cv.put(7, 8, OUT); cv.put(8, 8, OUT)
    out = cv.outline(OUT)
    return out


# ----------------------------------------------------------------------------
# coin.png (16x16) — palette #FFE08A #F2B33D #B8791A #6B4426
# ----------------------------------------------------------------------------

def build_coin():
    cv = Canvas(16, 16)
    cv.ellipse(8.0, 8.2, 6.4, 6.4, '#6B4426')
    cv.ellipse(8.0, 8.0, 5.6, 5.6, GOLD_SH)
    cv.ellipse(7.8, 7.8, 4.7, 4.7, GOLD)
    # top-left shine crescent
    for y in range(2, 9):
        for x in range(2, 9):
            dx, dy = x + 0.5 - 8.0, y + 0.5 - 8.0
            rr = dx * dx + dy * dy
            if 8.5 <= rr <= 20.5 and dx + dy <= -2.6:
                cv.put(x, y, GOLD_HI)
    # bottom-right shade crescent
    for y in range(7, 14):
        for x in range(7, 14):
            dx, dy = x + 0.5 - 8.0, y + 0.5 - 8.0
            rr = dx * dx + dy * dy
            if 13.0 <= rr <= 27.5 and dx + dy >= 3.6:
                cv.put(x, y, GOLD_SH)
    # embossed 4-point star stamp
    for (px, py) in ((8, 5), (8, 6), (6, 8), (7, 8), (8, 8), (9, 8), (10, 8), (8, 9), (8, 10), (8, 11)):
        cv.put(px, py, GOLD_SH)
    cv.put(8, 8, GOLD_HI)
    # small inner ring glint pixels
    cv.put(5, 5, '#FFF3B0'); cv.put(6, 4, '#FFF3B0')
    return cv


# ----------------------------------------------------------------------------
# plaque.png (48x16) — #3A2214 #6B4426 #8C5A2E #F2DFB8 (+ #241A14 outline)
# ----------------------------------------------------------------------------

def build_plaque():
    cv = Canvas(48, 16)
    # rounded wooden slab silhouette (1px corner notch)
    rrect(cv, 0, 0, 48, 16, 2.2, OAK_L)
    # top bevel highlight
    cv.rect(2, 0, 46, 1, OAK_HI)
    cv.rect(1, 1, 47, 2, OAK_L)
    # bottom shade
    cv.rect(2, 14, 46, 15, OAK)
    cv.rect(1, 13, 47, 14, OAK)
    # frame field
    cv.rect(1, 2, 47, 13, OAK)
    # inner plate (42x8) at (3,4)-(45,12): dark walnut for parchment/gold text
    cv.rect(3, 4, 45, 12, DEEP)
    # recessed bevel around the plate: dark top/left, light bottom/right
    cv.rect(3, 3, 45, 4, '#2A1A10')   # top inner shadow line
    cv.rect(3, 12, 45, 13, OAK_L)     # bottom lip highlight
    cv.rect(2, 4, 3, 12, OAK_L)       # left lip highlight
    cv.rect(45, 4, 46, 12, '#2A1A10')
    # tiny corner rivets
    for (rx, ry) in ((4, 1), (43, 1)):
        cv.put(rx, ry, GOLD); cv.put(rx + 1, ry, GOLD_SH)
    # outer dark outline (auto; adds a 1px ring outside silhouette)
    out = cv.outline(OUT)
    return out


# ----------------------------------------------------------------------------
# chest-closed.png / chest-open.png (64x64)
# palette #6B4426 #8C5A2E #F2B33D #B8791A #241A14 (+ #FFE08A #FFF3B0 glow)
# ----------------------------------------------------------------------------

def _lid_half(y, base_half=24.0, y0=10.0, r=13.0):
    """Half-width of the arched lid at row centre y (rounded top corners, radius r)."""
    yc = y + 0.5
    if yc < y0:
        return 0.0
    t = yc - y0                     # 0..r inside the rounded corner zone
    if t >= r:
        return base_half
    cut = r - math.sqrt(max(0.0, r * r - (r - t) ** 2))
    return base_half - cut


def _draw_chest_base(cv, y0=31.5):
    """Wooden chest body x 8..56, top at y0, bottom trim + feet. Returns nothing."""
    x0, x1 = 8, 56
    y1 = 57
    cv.rect(x0, int(y0), x1, y1, OAK_L)
    # top rim
    cv.rect(x0, int(y0), x1, int(y0) + 2, OAK_HI)
    cv.rect(x0, int(y0) + 2, x1, int(y0) + 3, OAK)
    # horizontal plank seam + lower shading
    cv.rect(x0, 45, x1, 46, OAK)
    cv.rect(x0, 46, x1, 47, OAK_HI if False else OAK_L)
    for y in range(46, 57):
        for x in range(x0, x1):
            if y >= 52 and (y - 52) / 5.0 > ((x + y) & 3) / 4.0 * 0.9 + 0.15:
                cv.put(x, y, OAK)
    # wood grain flecks
    for i in range(15):
        gx = x0 + 3 + hash_int(71, i, 0, x1 - x0 - 8)
        gy = 36 + hash_int(72, i, 0, 17)
        if gx < 14 or gx > 49:
            cv.put(gx, gy, OAK); cv.put(gx + 1, gy, OAK)
    # vertical staves in the body
    for sx in (23, 32, 41):
        if sx not in (16, 17, 18, 19, 20, 21, 43, 44, 45, 46, 47, 48):
            cv.rect(sx, int(y0) + 3, sx + 1, 54, OAK)
    # dark edge lines
    cv.rect(x0, y1 - 2, x1, y1, OAK)
    cv.rect(x0, y1 - 1, x1, y1, OUT)
    cv.rect(x0, int(y0), x0 + 1, y1, OAK)
    cv.rect(x1 - 1, int(y0), x1, y1, OAK)
    # feet blocks
    for fx in (8, 48):
        cv.rect(fx, 57, fx + 8, 61, OAK)
        cv.rect(fx, 57, fx + 8, 58, OAK_L)
        cv.rect(fx, 60, fx + 8, 61, OUT)
    # corner brass brackets on the body edges (two rivets each)
    for bx in (8, 50):
        cv.rect(bx, 35, bx + 6, 40, GOLD_SH)
        cv.rect(bx, 35, bx + 6, 36, GOLD)
        cv.put(bx + 2, 37, GOLD_HI); cv.put(bx + 3, 37, GOLD_HI)
    return


def _draw_brass_band(cv, bx0, y0, y1, clip_fn=None):
    """Vertical brass band 6px wide: highlight left, shade right, rivets."""
    for y in range(y0, y1):
        for x in range(bx0, bx0 + 6):
            if clip_fn is not None and not clip_fn(x, y):
                continue
            if x == bx0:
                cv.put(x, y, GOLD_HI)
            elif x >= bx0 + 4:
                cv.put(x, y, GOLD_SH)
            else:
                cv.put(x, y, GOLD)
    for ry in range(y0 + 6, y1 - 2, 9):
        for x in range(bx0 + 1, bx0 + 4):
            if clip_fn is not None and not clip_fn(x, ry):
                continue
            cv.put(x, ry, GOLD_HI)
            cv.put(x, ry + 1, GOLD_SH if x >= bx0 + 3 else GOLD)


def _lock_plate(cv, cx, cy):
    """Brass lock plate 10x12 centred at (cx,cy)."""
    x0, y0 = cx - 5, cy - 6
    rrect(cv, x0, y0, x0 + 10, y0 + 12, 2.0, GOLD)
    cv.rect(x0 + 2, y0, x0 + 8, y0 + 1, GOLD_HI)
    cv.rect(x0 + 1, y0 + 1, x0 + 3, y0 + 2, GOLD_HI)
    cv.rect(x0 + 1, y0 + 10, x0 + 9, y0 + 11, GOLD_SH)
    cv.rect(x0 + 8, y0 + 2, x0 + 9, y0 + 11, GOLD_SH)
    # keyhole
    cv.rect(cx - 1, cy - 3, cx + 1, cy, OUT)
    cv.put(cx - 2, cy - 3, OUT); cv.put(cx + 1, cy - 3, OUT)
    cv.rect(cx - 1, cy, cx + 1, cy + 3, OUT)
    # corner rivets
    for (rx, ry) in ((x0 + 1, y0 + 2), (x0 + 7, y0 + 2)):
        cv.put(rx, ry, GOLD_SH)


def build_chest_closed():
    cv = Canvas(64, 64)
    _draw_chest_base(cv, 31.5)
    # ---- arched lid (rows 10..31) ----
    for y in range(10, 32):
        half = _lid_half(y, 24.0, 10.0, 13.0)
        if half <= 0:
            continue
        xa = int(round(32 - half)); xb = int(round(32 + half))
        for x in range(xa, xb):
            col = OAK_L
            # curved board shading: slightly darker toward the bottom of the arch
            if y >= 27 and ((x + y) & 1 == 0):
                col = OAK
            cv.put(x, y, col)
    # lid plank seams (3 curved staves)
    for sx in (21, 32, 43):
        for y in range(10, 31):
            half = _lid_half(y, 24.0, 10.0, 13.0)
            if abs(sx + 0.5 - 32) < half - 0.5:
                cv.put(sx, y, OAK)
                if sx != 32 and abs(sx + 1.5 - 32) < half - 0.5 and y % 5 != 0:
                    cv.put(sx + 1, y, OAK_HI)
    # top highlight arc on the lid crest
    for y in range(11, 16):
        half = _lid_half(y, 24.0, 10.0, 13.0)
        xa = int(round(32 - half)) + 3; xb = int(round(32 + half)) - 3
        if y in (12, 13):
            for x in range(xa, xb):
                if (x + y) % 3 != 0:
                    cv.put(x, y, OAK_HI)
    # brass bands over the lid (clipped to the arch)
    def in_lid(x, y):
        half = _lid_half(y, 24.0, 10.0, 13.0)
        return half > 0 and abs(x + 0.5 - 32) <= half
    _draw_brass_band(cv, 15, 10, 31, clip_fn=in_lid)
    _draw_brass_band(cv, 43, 10, 31, clip_fn=in_lid)
    # lid lower rim
    for x in range(10, 55):
        cv.put(x, 30, GOLD_SH if 15 <= x <= 20 or 43 <= x <= 48 else OAK)
        cv.put(x, 31, OUT)
    # seam shadow under the lid
    cv.rect(8, 31, 56, 32, OUT)
    # brass bands over the body
    _draw_brass_band(cv, 15, 33, 56)
    _draw_brass_band(cv, 43, 33, 56)
    # lock plate straddling lid/base seam
    _lock_plate(cv, 32, 35)
    out = cv.outline(OUT)
    return out


def _coin_top(cv, cx, cy, rx=4.6, ry=2.2):
    """Small coin viewed from above: gold face + shine."""
    cv.ellipse(cx, cy + 0.7, rx, ry, GOLD_SH)
    cv.ellipse(cx, cy, rx - 0.5, ry - 0.5, GOLD)
    cv.ellipse(cx - 0.8, cy - 0.5, rx * 0.55, ry * 0.5, GOLD_HI)


def build_chest_open():
    cv = Canvas(64, 64)
    # ---- open lid standing behind (inner face toward viewer) ----
    # lid outer shell silhouette (rounded top), x 13..51, y 4..30
    rrect(cv, 13, 4, 51, 32, 9.0, OAK_L)
    # inner face recessed
    rrect(cv, 16, 7, 48, 31, 6.5, DEEP)
    # inner planks (horizontal lines)
    for y in (13, 20, 27):
        cv.rect(17, y, 47, y + 1, OUT)
        cv.rect(17, y + 1, 47, y + 2, OAK)
    # a hint of warm glow on the inner face
    for y in range(18, 30):
        for x in range(19, 45):
            d = ((x - 32) / 13.0) ** 2 + ((y - 31) / 12.0) ** 2
            if d < 1.0 and (d < 0.45 or ((x + y) & 1 == 0)):
                cv.put(x, y, OAK)
    # lid outer edge highlight (top bevel)
    for x in range(20, 44):
        cv.put(x, 4, OAK_HI); cv.put(x, 5, OAK_HI)
    cv.put(18, 6, OAK_HI); cv.put(17, 7, OAK_HI); cv.put(16, 9, OAK_HI)
    # brass bands on the lid edges + top rim
    for y in range(8, 31):
        for x in (14, 15, 49, 50):
            if 4 <= y:
                half_ok = (14 <= x <= 50)
                col = GOLD if x in (14, 49) else (GOLD_SH if x in (15, 50) else GOLD_HI)
                if x in (14, 49) and y % 9 == 0:
                    col = GOLD_HI
                cv.put(x, y, col)
    cv.rect(15, 4, 49, 6, GOLD)
    cv.rect(15, 4, 49, 5, GOLD_HI)
    cv.rect(15, 6, 49, 7, GOLD_SH)
    # rivets on lid brass
    for ry in (11, 21):
        cv.put(14, ry, GOLD_HI); cv.put(49, ry, GOLD_HI)
    # ---- interior mouth (dark) ----
    cv.ellipse(32.0, 31.0, 25.0, 6.0, OUT)
    cv.ellipse(32.0, 30.2, 22.0, 4.4, '#150F0B')
    # ---- glowing coin heap spilling above the rim ----
    # mound silhouette
    cv.ellipse(32.0, 29.0, 17.0, 8.5, GOLD_SH)
    cv.ellipse(32.0, 28.0, 15.5, 7.2, GOLD)
    # coin discs layered on the heap
    coins = [
        (22, 29.0, 5.2, 2.6), (32, 25.0, 5.4, 2.8), (42, 29.2, 5.2, 2.6),
        (27, 31.6, 5.6, 2.8), (37, 31.8, 5.6, 2.8), (32, 29.2, 5.8, 3.0),
        (19, 32.4, 4.6, 2.4), (45, 32.6, 4.6, 2.4), (26, 24.6, 4.2, 2.2), (38, 24.4, 4.2, 2.2),
    ]
    for (cxx, cyy, rx, ry) in coins:
        _coin_top(cv, cxx, cyy, rx, ry)
    # bright glow flecks / sparkles rising from the heap
    for (sx, sy) in [(32, 15), (24, 17), (41, 16), (16, 22), (48, 21), (28, 12), (37, 11),
                     (12, 15), (52, 14), (22, 9), (44, 9)]:
        cv.put(sx, sy, '#FFF3B0')
        if sy + 1 < 20 and (sx + sy) % 2 == 0:
            cv.put(sx, sy + 1, GOLD_HI)
    # twinkles (plus-shaped, bright)
    for (sx, sy) in [(28, 8), (44, 13), (13, 25), (51, 25), (20, 14)]:
        cv.put(sx - 1, sy, GOLD_HI); cv.put(sx + 1, sy, GOLD_HI)
        cv.put(sx, sy - 1, GOLD_HI); cv.put(sx, sy + 1, GOLD_HI)
        cv.put(sx, sy, '#FFF3B0')
    # ---- chest body in front ----
    _draw_chest_base(cv, 33.5)
    # front rim highlight (front lip in front of the heap)
    cv.rect(8, 33, 56, 35, OAK_HI)
    cv.rect(8, 35, 56, 36, OUT)
    # cut away body pixels that cover the mouth ellipse region? body starts at y=33.5 -> fine
    # brass bands on the body
    _draw_brass_band(cv, 15, 36, 56)
    _draw_brass_band(cv, 43, 36, 56)
    # lock plate on the body front
    _lock_plate(cv, 32, 44)
    # a couple of coins resting on the front lip
    _coin_top(cv, 25.0, 34.0, 4.4, 2.0)
    _coin_top(cv, 39.0, 34.2, 4.4, 2.0)
    out = cv.outline(OUT)
    return out


# ----------------------------------------------------------------------------
# shelf-section.png (128x96) — bay frame: posts, top beam, two shelf boards
# palette #6B4426 #8C5A2E #A97142 #3A2214
# ----------------------------------------------------------------------------

def build_shelf_section():
    W, H = 128, 96
    cv = Canvas(W, H)
    # ---- back top rail (wall cleat) ----
    cv.rect(12, 8, 116, 12, OAK)
    cv.rect(12, 8, 116, 9, OAK_HI)
    # ---- top beam ----
    cv.rect(8, 10, 120, 20, OAK_L)
    cv.rect(8, 10, 120, 12, OAK_HI)
    cv.rect(8, 12, 120, 13, OAK_HI)
    cv.rect(8, 18, 120, 20, OAK)
    # carved notch pattern on top beam (rhombus studs)
    for nx in range(16, 112, 12):
        for k in range(3):
            cv.put(nx + k, 15, OAK)
            cv.put(nx + 2 - k, 15, OAK)
        cv.put(nx + 1, 14, OAK); cv.put(nx + 2, 14, OAK)
        cv.put(nx + 1, 16, OAK_HI); cv.put(nx + 2, 16, OAK_HI)
    # ---- shelf boards helper ----
    def board(y_top, thick=9):
        y0 = y_top
        cv.rect(9, y0, 119, y0 + thick, OAK_L)
        cv.rect(9, y0, 119, y0 + 2, OAK_HI)           # top surface highlight
        cv.rect(9, y0 + 2, 119, y0 + thick - 3, OAK_L)  # front face
        cv.rect(9, y0 + thick - 3, 119, y0 + thick - 1, OAK)  # lower shade
        cv.rect(9, y0 + thick - 1, 119, y0 + thick, DEEP)     # dark bottom edge
        # grain flecks on face
        for i in range(9):
            gx = 14 + hash_int(900 + y0, i, 0, 92)
            gy = y0 + 3 + hash_int(910 + y0, i, 0, max(0, thick - 7))
            cv.put(gx, gy, OAK); cv.put(gx + 1, gy, OAK)
            if hash01(920 + y0, i) < 0.4:
                cv.put(gx + 2, gy, OAK_HI)
        # upright lip on the back (so containers sit in a groove)
        cv.rect(9, y0, 119, y0 + 1, DEEP)
        cv.rect(10, y0 + 1, 118, y0 + 2, OAK_HI)

    board(44, 10)     # middle board (top surface y 44..46, face to y 54)
    board(84, 10)     # bottom board
    # ---- brackets under the boards ----
    for bx in (13, 103):
        # stepped wooden bracket (right-angle triangle) under middle board
        for k in range(9):
            cv.rect(bx, 54 + k, bx + 12 - k, 55 + k, OAK)
            cv.rect(bx, 54 + k, bx + 2, 55 + k, OAK_L)
            cv.put(bx + 12 - k - 1, 54 + k, OAK_HI)
        cv.put(bx + 1, 56, OAK_HI); cv.put(bx + 2, 56, OAK_HI)
    # side posts (drawn last so they cap the boards)
    for px0, px1, left in ((2, 14, True), (114, 126, False)):
        cv.rect(px0, 4, px1, 95, OAK)
        if left:
            cv.rect(px0, 4, px0 + 3, 95, OAK_L)
            cv.rect(px0 + 1, 5, px0 + 3, 94, OAK_HI)
            cv.rect(px1 - 3, 4, px1, 95, OAK)
            cv.rect(px1 - 2, 4, px1 - 1, 95, DEEP)
        else:
            cv.rect(px0, 4, px0 + 3, 95, OAK_L)
            cv.rect(px0 + 1, 6, px0 + 2, 94, OAK_HI)
            cv.rect(px1 - 4, 4, px1, 95, OAK)
            cv.rect(px1 - 2, 4, px1, 95, DEEP)
        # post cap (top) + foot (bottom)
        cv.rect(px0 - 1, 2, px1 + 1, 8, OAK_L)
        cv.rect(px0 - 1, 2, px1 + 1, 4, OAK_HI)
        cv.rect(px0 - 1, 7, px1 + 1, 8, OAK)
        cv.rect(px0 - 1, 89, px1 + 1, 95, OAK)
        cv.rect(px0 - 1, 89, px1 + 1, 91, OAK_L)
        cv.rect(px0 - 1, 94, px1 + 1, 95, DEEP)
        # decorative peg dots
        for py in (30, 66):
            cv.rect(px0 + 5, py, px0 + 7, py + 2, OAK_HI)
            cv.rect(px0 + 5, py + 1, px0 + 7, py + 2, OAK)
    # ---- carved apex crest on the top beam ----
    cv.poly([(54, 10), (64, 1), (74, 10)], OAK_L)
    cv.poly([(57, 9), (64, 3), (71, 9)], OAK)
    cv.put(64, 5, GOLD if False else OAK_HI); cv.put(64, 6, OAK_HI); cv.put(63, 6, OAK_HI); cv.put(65, 6, OAK_HI)
    cv.line(55, 9, 63, 2, OAK_HI)
    out = cv.outline(DEEP)
    return out


# ----------------------------------------------------------------------------
# crate.png / crate-open.png (48x48) — logo slot (14,16,20,20) clean dark backing
# palette #6B4426 #8C5A2E #A97142 #3A2214 (+ #241A14 slot)
# ----------------------------------------------------------------------------

def _crate_logo_plate(cv):
    # logo slot rect (14,16,20,20): flat Night Walnut backing + 1px contrast guard outside
    cv.rect(13, 15, 35, 37, DEEP)
    cv.rect(14, 16, 34, 36, OUT)
    # top-left inner shadow so the plate reads recessed
    cv.rect(14, 16, 34, 17, '#1A120E')


def _crate_front(cv, y0=12):
    x0, x1 = 5, 43
    # front face
    cv.rect(x0, y0, x1, 44, OAK_L)
    # top lip highlight
    cv.rect(x0, y0, x1, y0 + 2, OAK_HI)
    cv.rect(x0, y0 + 2, x1, y0 + 3, OAK)
    # left highlight strip & right shade strip
    cv.rect(x0, y0, x0 + 2, 44, OAK_HI)
    cv.rect(x0 + 2, y0 + 3, x0 + 4, 44, OAK_L)
    cv.rect(x1 - 3, y0 + 3, x1, 44, OAK)
    cv.rect(x1 - 1, y0, x1, 44, DEEP)
    # bottom rail
    cv.rect(x0, 40, x1, 42, OAK_HI)
    cv.rect(x0, 42, x1, 44, OAK)
    # corner metal-ish braces (lighter wood)
    for (bx, by) in ((x0, 38), (x1 - 6, 38)):
        cv.rect(bx, by, bx + 6, by + 1, OAK_HI)
    # grain marks outside the logo plate
    for (gx, gy) in ((7, 14), (7, 26), (8, 33), (38, 14), (39, 22), (38, 30)):
        cv.put(gx, gy, OAK_HI); cv.put(gx, gy + 1, OAK)


def build_crate():
    cv = Canvas(48, 48)
    # top face (slightly seen from above)
    cv.poly([(10, 4), (38, 4), (43, 12), (5, 12)], OAK_HI)
    cv.poly([(12, 5), (36, 5), (40, 10), (8, 10)], OAK_L)
    # top slats
    for sx in (16, 24, 32):
        cv.line(sx + (4 - (sx - 24) * 0.18), 5, sx, 10, OAK)
    cv.rect(10, 4, 38, 5, OAK_HI)
    cv.rect(5, 11, 43, 12, DEEP)
    _crate_front(cv, 12)
    _crate_logo_plate(cv)
    out = cv.outline(OUT)
    return out


def build_crate_open():
    cv = Canvas(48, 48)
    # open flaps standing up behind the mouth
    cv.poly([(8, 16), (3, 4), (12, 2), (15, 13)], OAK_L)
    cv.poly([(40, 16), (45, 4), (36, 2), (33, 13)], OAK)
    # flap edges highlights
    cv.line(4, 4, 12, 3, OAK_HI)
    cv.line(3, 5, 9, 15, OAK_HI)
    cv.line(44, 5, 37, 3, OAK_L)
    cv.line(45, 6, 39, 15, OAK_L)
    # top face trapezoid (open mouth)
    cv.poly([(9, 4), (39, 4), (43, 15), (5, 15)], OAK_L)
    cv.rect(8, 4, 40, 6, OAK_HI)
    # interior hole
    cv.ellipse(24.0, 10.5, 15.0, 4.6, DEEP)
    cv.ellipse(24.0, 10.0, 12.8, 3.4, OUT)
    # a hint of inner back wall light
    cv.rect(17, 8, 31, 9, DEEP)
    # rim front highlight
    cv.rect(7, 14, 41, 15, OAK)
    _crate_front(cv, 15)
    _crate_logo_plate(cv)
    out = cv.outline(OUT)
    return out


# ----------------------------------------------------------------------------
# market-stall.png (192x160)
# palette #6B4426 #8C5A2E #E08A2C #F2DFB8 #F2B33D (+ shades)
# ----------------------------------------------------------------------------

AMBER = '#E08A2C'; AMBER_SH = '#B8661C'
CREAM = '#F2DFB8'; CREAM_SH = '#D9C294'


def _stall_coin_stack(cv, cx, base_y, n, rx=5.4, ry=2.5):
    for i in range(n):
        cy = base_y - i * 3.0
        # coin side / rim
        cv.ellipse(cx, cy + 1.2, rx, ry, GOLD_SH)
        cv.ellipse(cx, cy, rx - 0.3, ry - 0.3, GOLD)
        # rim edges
        for x in range(int(cx - rx), int(cx + rx) + 1):
            px = (x + 0.5 - cx) / rx
            if abs(px) <= 1.0:
                yy = int(round(cy + ry * 0.5))
                cv.put(x, yy, GOLD_SH)
        # top face of the topmost coin
        if i == n - 1:
            cv.ellipse(cx, cy - 0.2, rx - 1.6, ry - 1.0, GOLD_HI)
            cv.put(int(cx - 1), int(cy - 1), '#FFF3B0')


def _stall_bottle(cv, cx, base_y, w=8, h=16, liquid=AMBER, glass=CREAM, neck=3, cork=DEEP):
    """Tiny potion bottle for the counter."""
    x0 = cx - w // 2
    top = base_y - h
    # body
    rrect(cv, x0, top + 4, x0 + w, base_y, 2.4, glass)
    # liquid lower half
    rrect(cv, x0 + 1, top + 4 + (h - 4) // 2, x0 + w - 1, base_y - 1, 1.6, liquid)
    # neck
    cv.rect(cx - neck // 2, top - 2, cx - neck // 2 + neck, top + 5, glass)
    # cork
    cv.rect(cx - neck // 2 - 1, top - 4, cx - neck // 2 + neck + 1, top - 2, cork)
    # glint
    cv.rect(x0 + 1, top + 6, x0 + 2, top + 10, '#FFF6E5')
    # shade on the right
    cv.rect(x0 + w - 2, top + 6, x0 + w - 1, base_y - 2, glass)
    # outline
    for y in range(top - 5, base_y + 1):
        for x in range(x0 - 1, x0 + w + 1):
            if cv.alpha(x, y) == 0:
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    if cv.alpha(x + dx, y + dy) >= 128 and (x, y) in [(xx, yy) for yy in range(top - 5, base_y + 1) for xx in range(x0 - 1, x0 + w + 1)]:
                        pass
    # simple dark outline around the drawn shape (local bbox)
    tmp = cv.crop(x0 - 2, top - 6, x0 + w + 2, base_y + 2)
    ol = tmp.outline(OUT)
    cv2 = cv
    for y in range(ol.h):
        for x in range(ol.w):
            if tmp.alpha(x, y) == 0 and ol.alpha(x, y) != 0:
                cv2.put(x0 - 2 + x, top - 6 + y, OUT)


def build_market_stall():
    W, H = 192, 160
    cv = Canvas(W, H)
    cx = 96.0
    # ---------------- awning canopy ----------------
    top_y, bot_y = 10, 46
    x_left_top, x_left_bot = 30, 10
    for y in range(top_y, bot_y + 1):
        t = (y - top_y) / float(bot_y - top_y)
        xl = int(round(x_left_top + (x_left_bot - x_left_top) * t))
        xr = W - xl
        for x in range(xl, xr):
            s = (x - 10) // 22
            stripe_x = (x - 10) % 22
            amber = (s % 2 == 0)
            base = AMBER if amber else CREAM
            shade = AMBER_SH if amber else CREAM_SH
            col = base
            if stripe_x == 0:
                col = shade
            elif stripe_x >= 18:
                col = shade
            elif stripe_x == 17 and ((x + y) & 1 == 0):
                col = shade
            cv.put(x, y, col)
    # canopy top ridge highlight + dark ridge line
    for x in range(x_left_top + 2, W - x_left_top - 2):
        t = 0
        s = (x - 10) // 22
        amber = (s % 2 == 0)
        cv.put(x, top_y, AMBER_SH if amber else CREAM_SH)
        cv.put(x, top_y + 1, AMBER if amber else CREAM)
        cv.put(x, top_y + 2, '#F59A3A' if amber else '#FFF0D0')
    # curved top cap
    for x in range(0, W):
        pass
    # ---------------- valance (scalloped hem) ----------------
    val_top, val_bot = 46, 59
    for s in range(8):
        x0 = 10 + s * 22
        amber = (s % 2 == 0)
        base = AMBER if amber else CREAM
        shade = AMBER_SH if amber else CREAM_SH
        # stripe walk: the canopy bottom edge at y=46 spans x 10..182
        for lx in range(22):
            x = x0 + lx
            d = abs(lx + 0.5 - 11.0) / 11.0        # 0 centre .. 1 edge
            hem = val_bot - int(round(4.5 * (d ** 2.2)))
            for y in range(val_top, hem + 1):
                col = shade
                if y == val_top:
                    col = base
                elif lx == 0:
                    col = shade
                # soft fold shading at the scallop edge
                elif y == hem:
                    col = AMBER_SH if amber else CREAM_SH
                cv.put(x, y, col)
            # edge pixel anti-step (no AA, crisp 1px rim highlight on left side of each scallop)
            if lx == 1:
                cv.put(x, val_top + 1, base)
        # vertical pleat crease
        for y in range(val_top, val_bot - 2):
            cv.put(x0, y, shade)
    # ---------------- posts ----------------
    for (px0, px1) in ((18, 28), (164, 174)):
        cv.rect(px0, 54, px1, 146, OAK)
        cv.rect(px0, 54, px0 + 3, 146, OAK_L)
        cv.rect(px0 + 1, 56, px0 + 2, 144, OAK_HI)
        cv.rect(px1 - 3, 54, px1, 146, DEEP)
        cv.rect(px1 - 1, 54, px1, 146, OUT)
        # post capital under the awning
        cv.rect(px0 - 2, 54, px1 + 2, 62, OAK_L)
        cv.rect(px0 - 2, 54, px1 + 2, 56, OAK_HI)
        cv.rect(px0 - 2, 60, px1 + 2, 62, OAK)
        # post base
        cv.rect(px0 - 2, 138, px1 + 2, 146, OAK_L)
        cv.rect(px0 - 2, 138, px1 + 2, 140, OAK_HI)
        cv.rect(px0 - 2, 144, px1 + 2, 146, DEEP)
    # ---------------- interior back wall (deep shadow) + back shelf ----------------
    cv.rect(28, 58, 164, 100, DEEP)
    # subtle plank lines on the back wall
    for sx in (48, 70, 92, 114, 136, 154):
        cv.rect(sx, 60, sx + 1, 96, '#2A1A10')
    # back shelf board
    cv.rect(28, 78, 164, 83, OAK_L)
    cv.rect(28, 78, 164, 79, OAK_HI)
    cv.rect(28, 82, 164, 83, OAK)
    # goods on the back shelf: coin stacks (left + right)
    for (sx, n) in ((40, 5), (53, 8), (66, 6), (128, 6), (141, 9), (154, 5)):
        _stall_coin_stack(cv, sx, 78.0, n, rx=5.2, ry=2.4)
    # a hanging little lantern/plank? small amber pennant on the back wall
    cv.poly([(90, 60), (102, 60), (96, 68)], AMBER)
    cv.line(90, 60, 96, 67, AMBER_SH)
    cv.rect(90, 59, 102, 60, OAK_HI)
    # ---------------- counter top slab ----------------
    slab_x0, slab_x1 = 20, 172
    cv.rect(slab_x0, 96, slab_x1, 108, OAK_L)
    cv.rect(slab_x0, 96, slab_x1, 99, OAK_HI)     # top face highlight
    cv.rect(slab_x0, 99, slab_x1, 100, OAK_L)
    cv.rect(slab_x0, 104, slab_x1, 106, OAK)      # front lip shade
    cv.rect(slab_x0, 106, slab_x1, 108, DEEP)     # dark lip
    cv.rect(slab_x0, 96, slab_x0 + 2, 108, OAK_HI)
    cv.rect(slab_x1 - 2, 96, slab_x1, 108, DEEP)
    # grain on slab face
    for gx in range(26, 166, 14):
        cv.rect(gx, 101, gx + 5, 102, OAK)
        cv.rect(gx + 3, 103, gx + 8, 104, OAK)
    # ---------------- goods on the counter (behind lip? drawn on slab top) ----------------
    # coin stacks on the counter left and right
    for (sx, n) in ((34, 4), (47, 7), (60, 5), (150, 6), (163, 4)):
        _stall_coin_stack(cv, sx, 97.0, n, rx=5.6, ry=2.6)
    # two little bottles + a pouch of goods in the middle
    _stall_bottle(cv, 86, 97, w=9, h=18, liquid=AMBER, glass=CREAM, neck=3, cork=DEEP)
    _stall_bottle(cv, 101, 97, w=8, h=14, liquid='#8C5A2E', glass=CREAM, neck=3, cork=DEEP)
    # cream sack with amber contents (heaped mound)
    cv.ellipse(117.0, 93.0, 7.0, 5.0, CREAM)
    cv.ellipse(117.0, 90.6, 5.0, 3.0, AMBER)
    rrect(cv, 110, 91, 124, 98, 2.4, CREAM)
    cv.rect(111, 94, 123, 96, CREAM_SH)
    cv.rect(115, 98, 119, 100, CREAM_SH)
    tmp = cv.crop(103, 84, 131, 103)
    ol = tmp.outline(OUT)
    for y in range(ol.h):
        for x in range(ol.w):
            if tmp.alpha(x, y) == 0 and ol.alpha(x, y) != 0:
                cv.put(103 + x, 84 + y, OUT)
    # ---------------- counter body ----------------
    bx0, bx1, by0, by1 = 26, 166, 108, 146
    cv.rect(bx0, by0, bx1, by1, OAK)
    # upper rail
    cv.rect(bx0, 108, bx1, 113, OAK_L)
    cv.rect(bx0, 108, bx1, 109, OAK_HI)
    cv.rect(bx0, 112, bx1, 113, OAK)
    # vertical stiles
    for sx in (26, 62, 100, 128, 162):
        cv.rect(sx, 109, sx + 4, by1, OAK_L)
        cv.rect(sx, 109, sx + 1, by1, OAK_HI)
        cv.rect(sx + 3, 109, sx + 5, by1, DEEP)
    # drawers (3): x 34..58, 68..92?  Let me define widths: between stiles
    drawers = [(34, 60), (70, 96), (106, 132), (138, 158)] if False else [(34, 58), (70, 94), (106, 130), (138, 158)]
    for i, (dx0, dx1) in enumerate(drawers):
        dy0, dy1 = 118, 136
        cv.rect(dx0, dy0, dx1, dy1, OAK_L)
        cv.rect(dx0, dy0, dx1, dy0 + 2, OAK_HI)          # drawer top bevel
        cv.rect(dx0, dy1 - 2, dx1, dy1, OAK)             # bottom shade
        cv.rect(dx1 - 2, dy0 + 2, dx1, dy1 - 2, OAK)     # right shade
        cv.rect(dx0, dy0, dx0 + 1, dy1, OAK)             # left edge
        # inset panel line
        cv.frame(dx0 + 3, dy0 + 3, dx1 - 3, dy1 - 3, OAK)
        # brass knob
        kx = (dx0 + dx1) // 2
        ky = (dy0 + dy1) // 2
        cv.rect(kx - 2, ky - 1, kx + 2, ky + 2, GOLD)
        cv.rect(kx - 2, ky - 2, kx + 2, ky - 1, GOLD_HI)
        cv.rect(kx - 2, ky + 1, kx + 2, ky + 2, GOLD_SH)
        cv.put(kx - 1, ky - 2, '#FFF3B0')
        cv.rect(kx - 3, ky + 2, kx + 3, ky + 3, DEEP)
    # bottom plinth
    cv.rect(bx0, 139, bx1, 146, OAK)
    cv.rect(bx0, 139, bx1, 140, OAK_L)
    cv.rect(bx0, 144, bx1, 146, DEEP)
    # feet
    for fx in (26, 52, 150, 158):
        pass
    for fx0, fx1 in ((26, 38), (154, 166)):
        cv.rect(fx0, 146, fx1, 154, OAK)
        cv.rect(fx0, 146, fx1, 147, OAK_L)
        cv.rect(fx0, 152, fx1, 154, DEEP)
        cv.rect(fx0, 146, fx0 + 2, 154, OAK_L)
    # ground shadow line under the body
    cv.rect(38, 153, 154, 154, OUT)
    # decorative carved diamond on plinth centre
    for k in range(3):
        cv.put(94 + k, 142 - k, OAK_HI); cv.put(94 + k, 142 + k, OAK_HI)
        cv.put(98 + k, 142 - k, OAK_HI); cv.put(98 + k, 142 + k, OAK_HI)
    # ---------------- final outline ----------------
    out = cv.outline(OUT)
    return out


# ----------------------------------------------------------------------------
# banner-frame.png (128x192) — text area (14,30,100,112) stays clean parchment
# palette #F2B33D #B8791A #6B4426 #3A2214 #F2DFB8 (+ #FFE08A highlight, #A97142)
# ----------------------------------------------------------------------------

def _mini_flask(cv, ox, oy, gold=GOLD, gold_sh=GOLD_SH, liquid=AMBER, hi='#FFE08A'):
    """Decorative 16x22 flask emblem (origin top-left)."""
    # neck
    cv.rect(ox + 6, oy + 1, ox + 10, oy + 8, gold)
    cv.rect(ox + 5, oy, ox + 11, oy + 2, gold)
    # cone body
    cv.poly([(ox + 6, oy + 8), (ox + 10, oy + 8), (ox + 16, oy + 19), (ox + 15, oy + 21),
             (ox + 1, oy + 21), (ox + 0, oy + 19)], gold)
    cv.rect(ox + 1, oy + 21, ox + 15, oy + 22, gold)
    # liquid (amber) in the lower cone
    cv.poly([(ox + 4, oy + 14), (ox + 12, oy + 14), (ox + 15, oy + 20), (ox + 1, oy + 20)], liquid)
    # shading on the right side
    cv.line(ox + 10, oy + 9, ox + 15, oy + 19, gold_sh)
    cv.rect(ox + 11, oy + 20, ox + 15, oy + 21, gold_sh)
    cv.rect(ox + 9, oy + 2, ox + 10, oy + 8, gold_sh)
    # glass glint on the left
    cv.put(ox + 7, oy + 3, hi); cv.put(ox + 7, oy + 4, hi); cv.put(ox + 7, oy + 5, hi)
    cv.put(ox + 4, oy + 12, hi); cv.put(ox + 3, oy + 13, hi)
    # bubbles
    cv.put(ox + 7, oy + 17, hi); cv.put(ox + 8, oy + 17, hi); cv.put(ox + 9, oy + 16, hi)
    cv.put(ox + 5, oy + 16, gold_sh)
    # outline (gold shade) around the emblem
    tmp = cv.crop(ox - 2, oy - 2, ox + 18, oy + 24)
    snap = Canvas(tmp.w, tmp.h)
    snap.data[:] = tmp.data
    ol = snap.outline(gold_sh)
    for y in range(ol.h):
        for x in range(ol.w):
            if snap.alpha(x, y) == 0 and ol.alpha(x, y) != 0:
                cv.put(ox - 2 + x, oy - 2 + y, gold_sh)


def _tassel(cv, cx, y_top, length=9, width=6):
    # cord
    cv.rect(cx, y_top, cx + 1, y_top + 3, GOLD_SH)
    # cap
    cv.rect(cx - 1, y_top + 3, cx + 3, y_top + 5, GOLD)
    cv.rect(cx - 1, y_top + 3, cx + 3, y_top + 4, '#FFE08A')
    # fringe
    for y in range(y_top + 5, y_top + length):
        for x in range(cx - 2, cx + 4):
            if x == cx - 2 or x == cx + 3:
                cv.put(x, y, GOLD_SH)
            elif (x + y) % 2 == 0 and y >= y_top + length - 3:
                cv.put(x, y, GOLD_SH)
            elif x >= cx + 2:
                cv.put(x, y, GOLD_SH)
            else:
                cv.put(x, y, GOLD)
    cv.put(cx, y_top + 5, '#FFE08A'); cv.put(cx + 1, y_top + 6, '#FFE08A')


def build_banner_frame():
    W, H = 128, 192
    cv = Canvas(W, H)
    cx = 64
    # ---------------- hanging rods/cords from the top wall bar ----------------
    # top mounting bar
    cv.rect(10, 1, 118, 6, OAK)
    cv.rect(10, 1, 118, 2, OAK_HI)
    cv.rect(10, 5, 118, 6, DEEP)
    # rope loops / rings holding the wooden rod
    for rx in (24, 102):
        cv.rect(rx - 2, 4, rx + 3, 12, GOLD_SH)
        cv.rect(rx - 1, 5, rx + 2, 11, GOLD)
        cv.rect(rx - 1, 5, rx, 11, '#FFE08A')
        cv.put(rx, 7, GOLD_SH)
    # ---------------- wooden rod ----------------
    cv.rect(14, 9, 114, 19, OAK)
    cv.rect(14, 9, 114, 11, OAK_HI)
    cv.rect(14, 11, 114, 12, OAK_L)
    cv.rect(14, 16, 114, 19, DEEP)
    # grain
    for gx in range(20, 108, 11):
        cv.rect(gx, 13, gx + 6, 14, OAK_L)
    # rod end caps + finials (brass balls)
    for bx, sgn in ((8, 1), (120, -1)):
        cv.rect(bx, 8, bx + 6, 20, GOLD_SH)
        cv.rect(bx + (1 if sgn > 0 else 0), 7, bx + (5 if sgn > 0 else 6), 21, GOLD)
        cv.rect(bx + 1, 8, bx + 3, 19, '#FFE08A')
        cv.rect(bx + (4 if sgn > 0 else 1), 9, bx + 6, 20, GOLD_SH)
    # hanging tassels from the finials
    _tassel(cv, 5, 21, 10, 6)
    _tassel(cv, 121, 21, 10, 6)
    # ---------------- cloth + trims ----------------
    # gold side trims x 8..14 and x 114..120, y 24..146
    for x0, flip in ((8, False), (114, True)):
        for y in range(24, 150):
            for lx in range(6):
                x = x0 + (5 - lx if flip else lx)
                if lx == 0:
                    col = DEEP
                elif lx == 1:
                    col = '#FFE08A' if not flip else GOLD
                elif lx in (2, 3):
                    col = GOLD
                elif lx == 4:
                    col = GOLD_SH
                else:
                    col = DEEP if not flip else DEEP
                cv.put(x, y, col)
        # inner dark edge line next to parchment (x=13 / x=114)
    # top gold trim band y 24..30 (x 8..120)
    for x in range(8, 120):
        cv.put(x, 24, DEEP)
        cv.put(x, 25, '#FFE08A' if x < 64 else GOLD)  # bevel light L -> R
        cv.put(x, 26, GOLD)
        cv.put(x, 27, GOLD)
        cv.put(x, 28, GOLD_SH)
        cv.put(x, 29, DEEP)
    # decorative gold studs along the top band
    for sx in range(16, 112, 12):
        cv.put(sx, 26, '#FFF3B0'); cv.put(sx + 1, 26, '#FFF3B0')
        cv.put(sx, 27, GOLD_SH); cv.put(sx + 1, 27, GOLD_SH)
    # ---------------- clean parchment text area: exactly rect (14,30)-(114,142) ----------------
    cv.rect(14, 30, 114, 142, PARCH)
    # ---------------- below the text area: gold band + pointed tail ----------------
    # gold band rows 142..149
    for x in range(8, 120):
        cv.put(x, 142, GOLD_SH)
        cv.put(x, 143, GOLD)
        cv.put(x, 144, '#FFE08A' if x < 64 else GOLD)
        cv.put(x, 145, GOLD)
        cv.put(x, 146, GOLD_SH)
        cv.put(x, 147, DEEP)
    for sx in range(18, 112, 14):
        cv.put(sx, 143, '#FFF3B0'); cv.put(sx + 1, 143, '#FFF3B0')
    # pointed pentagon tail (tip at y=183 so its tassel + outline fit inside 192px)
    TIP_Y = 183
    cv.poly([(8, 147), (120, 147), (120, 158), (64, TIP_Y), (8, 158)], GOLD)
    # shade on the right half
    cv.poly([(64, 147), (120, 147), (120, 158), (64, TIP_Y)], GOLD)
    slope = 56.0 / (TIP_Y - 158.0)
    for y in range(148, TIP_Y):
        # right diagonal edge shading
        if y >= 158:
            xr = 64 + (TIP_Y - y) * slope
            for k in range(4):
                xx = int(round(xr)) - 1 - k
                if xx >= 64:
                    cv.put(xx, y, GOLD_SH)
        else:
            for xx in range(114, 120):
                cv.put(xx, y, GOLD_SH)
    # left diagonal highlight
    for y in range(150, TIP_Y):
        xl = 8 if y < 158 else int(round(64 - (TIP_Y - y) * slope))
        cv.put(xl + 1, y, '#FFE08A' if y < TIP_Y - 5 else GOLD)
        cv.put(xl + 2, y, '#FFE08A' if y < 170 else GOLD)
    # inner parchment pentagon
    cv.poly([(15, 148), (113, 148), (113, 159), (64, 178), (15, 159)], PARCH)
    # bottom inner edge highlight (subtle) on the parchment
    for x in range(16, 113):
        cv.put(x, 148, PARCH)
    # emblem: mini flask in the tail
    _mini_flask(cv, 56, 150)
    # tassel hanging from the bottom point (rows 181..188, outline 189)
    _tassel(cv, 62, 181, 9, 6)
    # ---------------- side rope fringe decorations along trims (outside text area) ----------------
    # small gold tassels at the cloth side corners (left x 4..11, right x 116..123) y 146..158
    _tassel(cv, 7, 143, 10, 8)
    _tassel(cv, 117, 143, 10, 8)
    # ---------------- final outline ----------------
    out = cv.outline(DEEP)
    return out


# ----------------------------------------------------------------------------
# banner-sign.png (128x40) — carved dark oak board + gold CHEM FACTORY letters
# palette #F2B33D #FFE08A #6B4426 #4A2E1A #241A14 (+ #B8791A shade)
# ----------------------------------------------------------------------------

BOARD = '#4A2E1A'


def build_banner_sign():
    W, H = 128, 40
    cv = Canvas(W, H)
    # board silhouette: rounded rect x 2..126, y 5..35 with corner radius 4 (1px margin for outline)
    rrect(cv, 2, 5, 126, 35, 4.0, BOARD)
    # top bevel highlight (oak)
    cv.rect(7, 5, 121, 7, OAK)
    cv.rect(5, 6, 123, 8, OAK)
    cv.rect(4, 8, 124, 9, OAK)
    cv.rect(8, 6, 120, 7, OAK_HI)
    # bottom bevel shade (dark)
    cv.rect(7, 33, 121, 34, OUT)
    cv.rect(5, 32, 123, 33, '#3A2414')
    cv.rect(4, 31, 124, 32, '#3A2414')
    # wood grain lines on the bevel strips (kept clear of the lettering)
    for gx in range(14, 116, 10):
        cv.rect(gx, 9, gx + 5, 10, '#3E2615')
        cv.rect(gx + 3, 31, gx + 8, 32, '#33200F')
    # recessed inner panel (slightly darker field behind the lettering)
    rrect(cv, 5, 10, 123, 32, 2.0, '#40271A')
    cv.rect(7, 10, 121, 11, '#33200F')
    cv.rect(7, 31, 121, 32, '#4A2E1A')
    # brass mounting rivets on the panel's top corners (clear of the lettering)
    for nx in (8, 118):
        cv.rect(nx, 11, nx + 2, 13, GOLD)
        cv.put(nx, 11, '#FFE08A')
        cv.put(nx + 1, 12, GOLD_SH)
    # ---------------- gold pixel letters: CHEM FACTORY ----------------
    scale = 2
    space = 2        # glyph cells for the word gap
    cells, wcols = text_mask('CHEM FACTORY', gap=1, space=space)
    ink_w = wcols * scale
    x = (W - ink_w) // 2     # 7 (ink 7..120, outline 6..121, shadow to 122)
    y = 14                   # glyph rows 14..25, outline 13..26, shadow row 27
    draw_text_outlined(cv, 'CHEM FACTORY', x, y, fill=GOLD, outline=OUT, scale=scale,
                       gap=1, space=space, shadow='#1A110C', shadow_off=(1, 1),
                       highlight='#FFE08A', shade=GOLD_SH)
    out = cv.outline(OUT)
    return out
