"""P0 containers (4), FX (2), UI fallback icons (11)."""
from __future__ import annotations

import math

from pixlib import Canvas, hash01
from pixfont import SEEDED_LOGOS, UNKNOWN_LOGO, stamp_logo
from gen_props import rrect, OUT, DEEP, OAK, OAK_L, OAK_HI, GOLD, GOLD_HI, GOLD_SH, PARCH

# ----------------------------------------------------------------------------
# containers (32x32) — logo rects per manifest, baked with a representative
# seeded logo + 1px #241A14 contrast-guard ring around the decal quad.
# ----------------------------------------------------------------------------

LOGO_RING = OUT
AMBER = '#E08A2C'


def _logo_slot(cv, x, y, logo):
    """1px #241A14 ring around the 10x10 logo rect, then the baked 10x10 logo."""
    cv.rect(x - 1, y - 1, x + 11, y + 11, LOGO_RING)
    stamp_logo(cv, logo, x, y)


def build_container_solid_bowl():
    """Wide wooden bowl + heaped cream mound; logo rect (11,14,10,10)."""
    cv = Canvas(32, 32)
    # ---- bowl body: LOWER half of an ellipse only (no dome behind the heap) ----
    # lighting: lit left crescent + deep right/bottom shade
    for y in range(13, 29):
        for x in range(2, 30):
            dx = (x + 0.5 - 16.0) / 12.6
            dy = (y + 0.5 - 13.5) / 14.0
            if dx * dx + dy * dy <= 1.0 and y + 0.5 >= 13.5:
                col = OAK
                if dx < -0.58:
                    col = OAK_HI
                elif dx > 0.52 or dy > 0.82:
                    col = DEEP
                cv.put(x, y, col)
    # vertical stave seams on the bowl belly
    for sx in (9, 13, 19, 23):
        for y in range(17, 27):
            dx = (sx + 0.5 - 16.0) / 12.6
            dy = (y + 0.5 - 13.5) / 14.0
            if dx * dx + dy * dy <= 0.97:
                cv.put(sx, y, DEEP)
                if sx < 16 and abs(dx) < 0.8:
                    cv.put(sx + 1, y, OAK_HI)
    # little foot ring at the base
    rrect(cv, 10, 24.5, 22, 28.5, 1.8, OAK_HI)
    cv.rect(17, 25, 21, 27, OAK)
    cv.rect(11, 27, 21, 28, DEEP)
    # ---- rim (golden oak ring) ----
    cv.ellipse(16.0, 13.5, 13.2, 4.8, OAK_HI)
    # rim shading: right side + inner lip
    for y in range(8, 19):
        for x in range(2, 30):
            dx = (x + 0.5 - 16.0) / 13.2
            dy = (y + 0.5 - 13.5) / 4.8
            o = dx * dx + dy * dy
            if o <= 1.0:
                if dx > 0.68 and dy > -0.3:
                    cv.put(x, y, OAK)
                if o <= ((11.0 / 13.2) ** 2) * 0 + 0:
                    pass
    cv.ellipse(16.0, 13.5, 10.8, 3.2, DEEP)     # bowl mouth interior (shadow)
    # ---- heap of powder / leaves rising out of the bowl ----
    for y in range(3, 14):
        for x in range(4, 28):
            dx = (x + 0.5 - 16.0) / 9.8
            dy = (y + 0.5 - 11.8) / 7.4
            if dx * dx + dy * dy <= 1.0 and y <= 13:
                col = PARCH
                # shaded right side of the heap
                if dx > 0.35 + (y - 8) * 0.05:
                    col = '#D9C294'
                cv.put(x, y, col)
    # heap highlights & crumbs
    for (hx, hy) in ((11, 7), (12, 7), (13, 7), (12, 6), (14, 8), (15, 8), (10, 8), (13, 8)):
        cv.put(hx, hy, '#FFF6E5')
    for (hx, hy) in ((18, 7), (19, 9), (17, 10), (21, 11), (15, 11), (13, 10)):
        cv.put(hx, hy, '#B89B6A')
    # bright rim lip highlight (top-left)
    for x in range(5, 12):
        yy = 11 if x < 8 else 10
        cv.put(x, yy, OAK_HI)
    # ---- logo decal (baked dirt logo) + contrast ring at (10,13)-(22,25) ----
    _logo_slot(cv, 11, 14, SEEDED_LOGOS['dirt'])
    return cv.outline(DEEP)


def build_container_gas_bottle():
    """Stoppered glassy gas bottle, hanging logo tag; logo rect (11,15,10,10)."""
    cv = Canvas(32, 32)
    GLASS, GLASS_SH, GLINT, CORK, CORK_D = '#BFE9FF', '#9FE3FF', '#EAF7FF', '#A97142', DEEP
    # ---- body cylinder x 9..23, y 10..28 ----
    rrect(cv, 9, 9, 23, 28, 3.2, GLASS)
    # right side glass shade
    for y in range(9, 28):
        for x in range(18, 23):
            dx_edge = x + 0.5 - 9.0
            w_here = 14.0
            # rounded corners at top/bottom
            if y < 12 and x > 20 - (12 - y) * 0.9:
                continue
            if y > 25 and x > 20 - (y - 25) * 0.9:
                continue
            cv.put(x, y, GLASS_SH)
    # bottom base shading
    for x in range(11, 22):
        cv.rect(x, 26, x + 1, 27, GLASS_SH)
    cv.rect(12, 27, 20, 28, GLASS_SH)
    # bright glint strip down the left glass
    for y in range(11, 24):
        if y not in (14, 19):
            cv.rect(10, y, 12, y + 1, GLINT)
    cv.put(10, 10, GLINT); cv.put(11, 10, GLINT); cv.put(10, 23, GLINT); cv.put(11, 24, GLINT)
    # tinted vapour puffs swirling inside the top of the bottle
    for y in range(10, 15):
        for x in range(12, 21):
            dx = (x + 0.5 - 16.0) / 4.6
            dy = (y + 0.5 - 12.2 + 0.5 * math.sin((x - 12) * 0.9)) / 2.2
            if dx * dx + dy * dy <= 1.0:
                cv.put(x, y, GLASS_SH)
    for (vx, vy) in ((13, 11), (14, 11), (16, 10), (17, 11), (18, 12), (19, 13)):
        cv.put(vx, vy, GLINT)
    # ---- neck x 13..19, y 5..10 ----
    cv.rect(13, 5, 19, 11, GLASS)
    cv.rect(17, 5, 19, 11, GLASS_SH)
    cv.rect(13, 6, 14, 10, GLINT)
    # neck lip ring
    rrect(cv, 12, 5, 20, 7.5, 1.0, GLASS)
    cv.rect(17, 5, 20, 6, GLASS_SH)
    cv.rect(12, 7, 20, 8, GLASS_SH)
    # ---- cork / stopper (#A97142) ----
    rrect(cv, 13, 2, 19, 6, 1.4, CORK)
    cv.rect(13, 2, 17, 3, '#C98F5A')
    cv.rect(17, 3, 19, 6, '#8C5A2E')
    cv.put(14, 4, '#8C5A2E'); cv.put(16, 5, '#8C5A2E')
    # ---- hanging tag strings + logo decal at (11,15,10,10) ----
    cv.put(11, 13, CORK_D); cv.put(10, 14, CORK_D)
    cv.put(20, 13, CORK_D); cv.put(21, 14, CORK_D)
    _logo_slot(cv, 11, 15, SEEDED_LOGOS['warm_air'])
    return cv.outline(CORK_D)


def build_container_liquid_bottle():
    """Round bulb flask (lab bottle) with cork + blue liquid; logo rect (11,15,10,10)."""
    cv = Canvas(32, 32)
    GLASS, GLASS_SH, GLINT = '#BFE9FF', '#9FE3FF', '#EAF7FF'
    BLUE, DEEP_BLUE = '#38B6FF', '#1E5FA8'
    cx, cy, r = 16.0, 20.0, 10.3
    # ---- bulb body ----
    cv.ellipse(cx, cy, r, r, GLASS)
    # right/bottom glass shade crescent
    for y in range(int(cy - r), int(cy + r) + 1):
        for x in range(int(cx - r), int(cx + r) + 1):
            dx = (x + 0.5 - cx)
            dy = (y + 0.5 - cy)
            d = math.sqrt(dx * dx + dy * dy)
            if r - 1.0 < d <= r and (dx > 2.5 or dy > 3.0):
                cv.put(x, y, GLASS_SH)
    # ---- liquid fill: lower part of the bulb (below y=18), clipped to inner sphere ----
    liq_y = 18.0
    for y in range(int(liq_y), int(cy + r) + 1):
        for x in range(int(cx - r), int(cx + r) + 1):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            d = math.sqrt(dx * dx + dy * dy)
            if d <= r - 1.7:
                col = BLUE
                if dx > 1.8 or dy > 5.2:
                    col = DEEP_BLUE
                cv.put(x, y, col)
    # liquid meniscus highlight
    for x in range(11, 20):
        if cv.get(x, 18)[:3] == (0x38, 0xB6, 0xFF):
            cv.put(x, 18, '#9FE3FF')
            break
    # shaded liquid surface line (back meniscus)
    for (lx, ly) in ((10, 18), (11, 18), (12, 18), (13, 18), (14, 18), (15, 18), (16, 18), (17, 18), (18, 18)):
        cv.put(lx, ly, '#9FE3FF')
    for (lx, ly) in ((19, 19), (20, 19), (21, 20), (22, 21)):
        cv.put(lx, ly, DEEP_BLUE)
    # glass arc highlight top-left (outside the logo area)
    for (gx, gy) in ((8, 15), (8, 16), (9, 14), (10, 13), (10, 14), (11, 12), (9, 17)):
        cv.put(gx, gy, GLINT)
    # bottom glass glint
    cv.put(12, 29, GLINT); cv.put(13, 29, GLINT)
    # ---- neck x 13..19, y 5..13 ----
    cv.rect(13, 5, 19, 14, GLASS)
    cv.rect(17, 5, 19, 14, GLASS_SH)
    cv.rect(13, 6, 14, 13, GLINT)
    # lip ring
    rrect(cv, 12, 5, 20, 7.5, 1.0, GLASS)
    cv.rect(17, 5, 20, 6, GLASS_SH)
    cv.rect(12, 7, 20, 8, GLASS_SH)
    # ---- cork (#3A2214 with highlight) ----
    rrect(cv, 13, 2.2, 19, 5.5, 1.4, DEEP)
    cv.rect(14, 3, 16, 4, '#8C6A46')
    cv.put(14, 4, '#8C6A46')
    # ---- logo decal (baked water logo) at (11,15,10,10) ----
    _logo_slot(cv, 11, 15, SEEDED_LOGOS['water'])
    return cv.outline(DEEP)


def build_container_empty():
    """Generic sealed jar with ? sigil; logo rect (11,15,10,10)."""
    cv = Canvas(32, 32)
    JAR, JAR_SH, GLINT = '#C9A77A', '#8C6A46', '#F2DFB8'
    # ---- jar body x 8..24, y 9..29 ----
    rrect(cv, 8, 8.5, 24, 29, 3.4, JAR)
    # right shade + bottom shade
    for y in range(9, 29):
        for x in range(19, 24):
            if y < 12 and x > 23 - (12 - y):
                continue
            if y > 26 and x > 23 - (y - 26):
                continue
            cv.put(x, y, JAR_SH)
    for x in range(11, 23):
        cv.put(x, 28, JAR_SH)
    # glass glint strip (left)
    for y in range(10, 25):
        if y not in (15, 20):
            cv.rect(9, y, 11, y + 1, GLINT)
    cv.put(10, 26, GLINT); cv.put(9, 12, GLINT)
    # inner pale haze (sealed unknown contents)
    for (hx, hy) in ((14, 11), (15, 11), (17, 12), (18, 13), (16, 12)):
        cv.put(hx, hy, '#DCC39A')
    # ---- cloth-covered lid (y 4..10) ----
    rrect(cv, 7, 4, 25, 9.5, 2.2, JAR_SH)
    cv.rect(8, 4, 24, 6, '#A98763')
    cv.rect(9, 4, 23, 5, GLINT)
    for y in range(4, 10):
        for x in range(7, 25):
            if cv.get(x, y)[:3] == (0x8C, 0x6A, 0x46) and (x + y) % 4 == 0 and y >= 7:
                cv.put(x, y, DEEP)
    # twine band around the neck
    cv.rect(8, 9, 24, 11, GLINT)
    for x in range(8, 24, 3):
        cv.put(x, 9, '#B89B6A'); cv.put(x + 1, 10, '#B89B6A')
    cv.rect(8, 11, 24, 12, JAR_SH)
    cv.rect(12, 11, 20, 12, GLINT)
    # ---- baked '?' logo at (11,15,10,10) ----
    _logo_slot(cv, 11, 15, UNKNOWN_LOGO)
    return cv.outline(DEEP)


# ----------------------------------------------------------------------------
# FX: bubble.png (8x8), sparkle.png (16x16)
# ----------------------------------------------------------------------------

def build_bubble():
    cv = Canvas(8, 8)
    # 8x8 glossy bubble: white core, grey ramp, soft alpha rim
    for y in range(8):
        for x in range(8):
            dx, dy = x + 0.5 - 4.0, y + 0.5 - 4.0
            d = math.sqrt(dx * dx + dy * dy)
            if d <= 2.35:
                # core
                col = (255, 255, 255, 255)
                if dx + dy > 1.1:
                    col = (196, 214, 224, 255)      # shade (bottom-right)
                elif dx + dy > 0.2:
                    col = (228, 240, 246, 255)
                cv.put(x, y, col)
            elif d <= 3.15:
                # translucent rim
                cv.put(x, y, (214, 232, 242, 120) if (dx + dy) < 0 else (150, 184, 204, 120))
            elif d <= 3.7:
                cv.put(x, y, (255, 255, 255, 42))
    # specular highlight pixel (top-left)
    cv.put(2, 2, (255, 255, 255, 255)); cv.put(3, 1, (255, 255, 255, 255)); cv.put(1, 3, (255, 255, 255, 255))
    return cv


def build_sparkle():
    cv = Canvas(16, 16)
    HI, MID = '#FFF3B0', '#FFE08A'
    cx, cy = 7.5, 7.5
    # 4-point star: long horizontal/vertical rays, short diagonal rays
    for i in range(0, 8):
        # main rays (length 7), width tapers
        w = 1 if i in (0, 1) else 0
        for sgn in (-1, 1):
            for off in range(-w, w + 1):
                cv.put(int(cx + sgn * (i + 0.5)) + 0, int(cy + off), MID if i > 3 else HI)
                cv.put(int(cx + off), int(cy + sgn * (i + 0.5)), MID if i > 3 else HI)
    # diagonal short rays
    for k in range(1, 4):
        col = MID if k > 1 else HI
        for sx, sy in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
            cv.put(int(cx + sx * (k + 0.5)), int(cy + sy * (k + 0.5)), col)
    # bright core 4x4
    cv.rect(6, 6, 10, 10, HI)
    cv.rect(7, 7, 9, 9, '#FFFFFF')
    # tiny secondary glint bottom-right
    cv.put(13, 12, MID); cv.put(12, 13, MID); cv.put(13, 13, HI); cv.put(14, 13, MID); cv.put(13, 14, MID)
    # tiny glint top-left
    cv.put(2, 2, HI); cv.put(1, 2, MID); cv.put(2, 1, MID)
    return cv


# ----------------------------------------------------------------------------
# UI icons (24x24, transparent)
# ----------------------------------------------------------------------------

def _finish(cv, outline=OUT):
    return cv.outline(outline)


def icon_type_solid():
    """Bowl with cream heap. Palette #A97142 #F2DFB8 #3A2214."""
    cv = Canvas(24, 24)
    W = '#A97142'; C = '#F2DFB8'; D = '#3A2214'
    # heap
    for y in range(3, 12):
        for x in range(3, 21):
            dx = (x + 0.5 - 12.0) / 7.6
            dy = (y + 0.5 - 10.0) / 6.8
            if dx * dx + dy * dy <= 1.0 and y <= 11:
                cv.put(x, y, C if dx < 0.45 else '#D9C294')
    for (hx, hy) in ((9, 6), (10, 6), (8, 7), (9, 7), (11, 7), (10, 8)):
        cv.put(hx, hy, '#FFF6E5')
    for (hx, hy) in ((14, 7), (15, 8), (13, 9), (16, 9)):
        cv.put(hx, hy, '#B89B6A')
    # bowl body (lower ellipse)
    cv.ellipse(12.0, 11.5, 9.6, 10.6, W)
    for y in range(11, 23):
        for x in range(1, 23):
            dx = (x + 0.5 - 12.0) / 9.6
            dy = (y + 0.5 - 11.5) / 10.6
            if dx * dx + dy * dy <= 1.0 and y + 0.5 >= 11.5:
                if dx > 0.55 or dy > 0.8:
                    cv.put(x, y, D)
                elif dx < -0.62:
                    cv.put(x, y, '#C98F5A')
    # clear body above the rim line (so heap shows above rim)
    for y in range(2, 12):
        for x in range(2, 22):
            if (x + 0.5 - 12.0) ** 2 / (9.6 ** 2) + (y + 0.5 - 11.5) ** 2 / (10.6 ** 2) <= 1.0 and y + 0.5 < 11.5:
                # keep heap pixels (non-W) inside the heap ellipse, erase stray
                dxh = (x + 0.5 - 12.0) / 7.6
                dyh = (y + 0.5 - 10.0) / 6.8
                if dxh * dxh + dyh * dyh > 1.0:
                    cv.erase(x, y)
    # rim ring
    cv.ellipse(12.0, 12.0, 10.0, 3.6, W)
    cv.ellipse(12.0, 12.0, 8.0, 2.2, D)
    # re-draw heap bottom above the rim centre (clip)
    for y in range(3, 12):
        for x in range(3, 21):
            dx = (x + 0.5 - 12.0) / 7.6
            dy = (y + 0.5 - 10.0) / 6.8
            if dx * dx + dy * dy <= 1.0 and y <= 11:
                cv.put(x, y, C if dx < 0.45 else '#D9C294')
    for (hx, hy) in ((9, 6), (10, 6), (8, 7), (9, 7), (11, 7), (10, 8)):
        cv.put(hx, hy, '#FFF6E5')
    for (hx, hy) in ((14, 7), (15, 8), (13, 9), (16, 9)):
        cv.put(hx, hy, '#B89B6A')
    # rim bottom lip shading
    for x in range(5, 20):
        cv.put(x, 15, W)
    # foot
    cv.rect(8, 20, 16, 22, W)
    cv.rect(13, 20, 16, 22, D)
    return _finish(cv, D)


def icon_type_gas():
    """Glassy gas bottle. Palette #BFE9FF #9FE3FF #3A2214 (+ #EAF7FF glint)."""
    cv = Canvas(24, 24)
    GLASS, SH, GLINT, D = '#BFE9FF', '#9FE3FF', '#EAF7FF', '#3A2214'
    # body
    rrect(cv, 5, 7, 19, 21, 3.0, GLASS)
    for y in range(8, 21):
        for x in range(14, 19):
            if y > 18 and x > 18 - (y - 18):
                continue
            if y < 10 and x > 18 - (10 - y):
                continue
            cv.put(x, y, SH)
    # glint
    for y in range(9, 18):
        if y != 13:
            cv.rect(6, y, 8, y + 1, GLINT)
    # vapour puff swirl near the top
    for (vx, vy) in ((10, 9), (11, 9), (12, 9), (13, 10), (11, 10), (14, 11)):
        cv.put(vx, vy, SH)
    cv.put(11, 9, GLINT); cv.put(12, 9, GLINT)
    # neck
    cv.rect(9, 4, 15, 8, GLASS)
    cv.rect(13, 4, 15, 8, SH)
    cv.rect(9, 5, 10, 7, GLINT)
    # stopper
    rrect(cv, 8, 1.5, 16, 5, 1.4, D)
    cv.rect(9, 2, 12, 3, '#6B4426')
    # base
    cv.rect(8, 20, 17, 21, SH)
    return _finish(cv, D)


def icon_type_liquid():
    """Round bulb flask. Palette #38B6FF #1E5FA8 #EAF7FF."""
    cv = Canvas(24, 24)
    BLUE, DEEP_B, GLINT = '#38B6FF', '#1E5FA8', '#EAF7FF'
    cx, cy, r = 12.0, 15.2, 7.8
    cv.ellipse(cx, cy, r, r, GLINT)
    # liquid lower part
    for y in range(13, int(cy + r) + 1):
        for x in range(3, 22):
            dx, dy = x + 0.5 - cx, y + 0.5 - cy
            d = math.sqrt(dx * dx + dy * dy)
            if d <= r - 1.2:
                col = BLUE
                if dx > 1.6 or dy > 4.0:
                    col = DEEP_B
                cv.put(x, y, col)
    for x in range(7, 13):
        cv.put(x, 13, '#9FE3FF')
    # glass highlight arc (top-left)
    for (gx, gy) in ((6, 12), (6, 13), (7, 11), (8, 10), (8, 15), (7, 14), (5, 15)):
        cv.put(gx, gy, GLINT)
    # neck
    cv.rect(9, 4, 15, 10, GLINT)
    cv.rect(13, 4, 15, 10, '#BFE9FF')
    cv.rect(9, 5, 10, 9, '#FFFFFF')
    # lip + cork
    cv.rect(8, 4, 16, 5, '#9FE3FF')
    rrect(cv, 9, 1.2, 15, 4, 1.0, DEEP_B)
    cv.rect(10, 1, 12, 2, BLUE)
    # base glint
    cv.put(8, 22, GLINT); cv.put(9, 22, GLINT)
    return _finish(cv, DEEP_B)


def icon_coin():
    """Coin glyph. Palette #F2B33D #FFE08A #B8791A."""
    cv = Canvas(24, 24)
    cv.ellipse(12.0, 12.2, 9.6, 9.6, GOLD_SH)
    cv.ellipse(12.0, 12.0, 8.4, 8.4, GOLD)
    cv.ellipse(12.0, 12.0, 6.4, 6.4, GOLD_SH)
    cv.ellipse(12.0, 12.0, 5.4, 5.4, GOLD)
    # top-left highlight crescent
    for y in range(3, 12):
        for x in range(3, 12):
            dx, dy = x + 0.5 - 12.0, y + 0.5 - 12.0
            rr = dx * dx + dy * dy
            if 46 <= rr <= 66 and dx + dy <= -4.2:
                cv.put(x, y, GOLD_HI)
    # bottom-right shade crescent
    for y in range(12, 21):
        for x in range(12, 21):
            dx, dy = x + 0.5 - 12.0, y + 0.5 - 12.0
            rr = dx * dx + dy * dy
            if 52 <= rr <= 78 and dx + dy >= 6.0:
                cv.put(x, y, GOLD_SH)
    # embossed sparkle stamp
    for (px, py) in ((12, 8), (12, 9), (12, 10), (12, 11), (12, 12), (12, 13), (12, 14), (12, 15),
                     (8, 12), (9, 12), (10, 12), (11, 12), (13, 12), (14, 12), (15, 12), (16, 12)):
        cv.put(px, py, GOLD_SH)
    for (px, py) in ((12, 10), (12, 11), (10, 12), (11, 12)):
        cv.put(px, py, GOLD_HI)
    return _finish(cv, OUT)


def icon_chest():
    """Money chest glyph. Palette #8C5A2E #F2B33D #241A14."""
    cv = Canvas(24, 24)
    # body
    rrect(cv, 3, 10, 21, 21, 1.6, OAK_L)
    # lid (arched top)
    rrect(cv, 3, 4, 21, 11, 4.2, OAK_L)
    # wood highlights / shade
    cv.rect(5, 4, 19, 5, OAK_HI)
    cv.rect(4, 5, 7, 6, OAK_HI)
    cv.rect(4, 10, 20, 11, OUT)
    cv.rect(4, 19, 20, 21, OAK)
    cv.rect(3, 17, 5, 21, OAK)
    # plank lines
    for (px, py) in ((10, 7), (11, 7), (12, 7), (14, 8), (15, 8), (10, 15), (11, 15), (14, 16), (15, 16)):
        cv.put(px, py, OAK)
    # brass bands
    for bx in (6, 16):
        cv.rect(bx, 4, bx + 2, 10, GOLD)
        cv.rect(bx, 11, bx + 2, 20, GOLD)
        cv.rect(bx, 4, bx + 1, 10, GOLD_HI)
        cv.rect(bx, 11, bx + 1, 20, GOLD_HI)
        cv.rect(bx + 1, 11, bx + 2, 20, GOLD_SH)
    # lock plate
    rrect(cv, 9.5, 9, 14.5, 15, 1.2, GOLD)
    cv.rect(11, 10, 13, 12, OUT)
    cv.rect(11, 12, 13, 14, OUT)
    cv.put(10, 9, GOLD_HI); cv.put(11, 9, GOLD_HI)
    # feet
    cv.rect(4, 21, 7, 22, OAK)
    cv.rect(17, 21, 20, 22, OAK)
    return _finish(cv, OUT)


def icon_star():
    """5-point star. Palette #F2B33D #FFE08A #241A14."""
    cv = Canvas(24, 24)
    cx, cy = 12.0, 12.8
    R, r = 10.6, 4.7
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        rad = R if i % 2 == 0 else r
        pts.append((cx + rad * math.cos(ang), cy + rad * math.sin(ang) + (1.2 if i == 0 else 0)))
    # slightly squash vertically to look chunky and fit 24x24
    pts = [(px, cy + (py - cy) * 0.92) for (px, py) in pts]
    cv.poly(pts, GOLD)
    # shade bottom-right half
    for y in range(3, 23):
        for x in range(2, 22):
            col = cv.get(x, y)
            if col[:3] == (0xF2, 0xB3, 0x3D):
                nx, ny = (x + 0.5 - cx) / 10.6, (y + 0.5 - cy) / 9.8
                if nx * 0.6 + ny > 0.42:
                    cv.put(x, y, GOLD_SH)
    # highlight top-left facets
    for y in range(3, 13):
        for x in range(2, 13):
            col = cv.get(x, y)
            if col[:3] == (0xF2, 0xB3, 0x3D):
                nx, ny = (x + 0.5 - cx) / 10.6, (y + 0.5 - cy) / 9.8
                if nx + ny * 0.8 < -0.2 and ny < 0.25:
                    cv.put(x, y, GOLD_HI)
    # inner facet lines
    cv.line(12, 8, 12, 17, GOLD_HI)
    cv.put(11, 12, GOLD_HI); cv.put(10, 13, GOLD_HI); cv.put(13, 12, GOLD_HI); cv.put(14, 13, GOLD_HI)
    # sparkle dot
    cv.put(8, 9, '#FFF6E5'); cv.put(9, 8, '#FFF6E5')
    return _finish(cv, OUT)


def icon_robot_pickup():
    """Robot + crate overhead + ! notice. Palette #F2DFB8 #F2B33D #38B6FF."""
    cv = Canvas(24, 24)
    CREAM, BRASS, CYAN = '#F2DFB8', '#F2B33D', '#38B6FF'
    DARK = '#6B4426'
    # ---- '!' notice glyph (top-left, separate from the crate) ----
    cv.rect(2, 1, 5, 5, BRASS)          # bar (3px wide)
    cv.rect(2, 1, 4, 4, GOLD_HI)        # highlight edge
    cv.rect(2, 6, 5, 8, BRASS)          # dot
    cv.put(3, 6, '#FFF3B0')
    # ---- crate held overhead (right) ----
    rrect(cv, 11, 2, 22, 9, 1.0, OAK_L)
    cv.rect(11, 2, 22, 3, OAK_HI)
    cv.rect(11, 7, 22, 9, OAK)
    cv.rect(11, 4, 22, 5, OAK)
    cv.rect(16, 2, 18, 9, OAK)          # crate band
    cv.rect(12, 8, 14, 9, OAK_HI)
    # ---- robot (left, reaching up toward the crate) ----
    # legs
    cv.rect(4, 20, 7, 22, DARK)
    cv.rect(8, 20, 11, 22, DARK)
    cv.rect(4, 21, 7, 22, BRASS); cv.rect(8, 21, 11, 22, BRASS)
    # body
    rrect(cv, 3, 16, 12, 21, 1.4, BRASS)
    cv.rect(5, 17, 10, 20, CREAM)
    cv.put(6, 18, GOLD_SH); cv.put(8, 18, GOLD_SH)
    # raised arm touching the crate
    cv.rect(11, 15, 13, 17, BRASS)
    cv.rect(12, 11, 14, 15, BRASS)
    cv.rect(12, 9, 14, 11, CREAM)
    # head
    rrect(cv, 2.5, 9, 12.5, 16, 2.0, CREAM)
    cv.rect(3, 9, 12, 10, '#FFF0D0')
    cv.rect(4, 14, 12, 16, '#D9C294')
    # visor + eyes
    cv.rect(4, 11, 11, 14, OUT)
    cv.rect(5, 12, 7, 14, CYAN)
    cv.rect(8, 12, 10, 14, CYAN)
    cv.put(5, 12, '#BFF3FF'); cv.put(8, 12, '#BFF3FF')
    # ear bolt + antenna
    cv.rect(12, 11, 13, 13, BRASS)
    cv.rect(13, 9, 15, 11, BRASS)
    out = cv.outline(OUT)
    return out


def icon_mixer():
    """Cauldron glyph. Palette #3A3F47 #38B6FF #F2B33D."""
    cv = Canvas(24, 24)
    POT, POT_D, POT_HI = '#3A3F47', '#24282E', '#4E5766'
    BLUE, CYAN_L = '#38B6FF', '#BFF3FF'
    # embers / small flames under the pot
    cv.rect(8, 21, 16, 22, GOLD)
    cv.poly([(9.0, 21.5), (10.5, 19.0), (12.0, 21.0), (13.5, 19.0), (15.0, 21.5)], GOLD)
    cv.put(11, 20, GOLD_HI); cv.put(12, 20, GOLD_HI); cv.put(10, 21, '#FFE08A'); cv.put(13, 21, GOLD_HI)
    cv.put(9, 22, GOLD_SH); cv.put(14, 22, GOLD_SH)
    # pot belly
    cv.ellipse(12.0, 14.6, 9.0, 6.8, POT)
    for y in range(8, 23):
        for x in range(2, 22):
            dx = (x + 0.5 - 12.0) / 9.0
            dy = (y + 0.5 - 14.6) / 6.8
            if dx * dx + dy * dy <= 1.0 and (dx > 0.42 or dy > 0.42):
                cv.put(x, y, POT_D)
    # left belly highlight
    for (hx, hy) in ((4, 14), (4, 15), (4, 16), (5, 12), (5, 13), (5, 17)):
        cv.put(hx, hy, POT_HI)
    # rim ellipse + top-left rim light
    cv.ellipse(12.0, 9.0, 10.2, 3.5, POT)
    cv.ellipse_ring(12.0, 9.0, 9.9, 3.3, 1.2, POT_HI, angle=(3.35, 4.55))
    for y in range(5, 14):
        for x in range(14, 23):
            dx = (x + 0.5 - 12.0) / 10.2
            dy = (y + 0.5 - 9.0) / 3.5
            if dx * dx + dy * dy <= 1.0 and dx > 0.55 and dy > -0.55:
                cv.put(x, y, POT_D)
    # brew surface
    cv.ellipse(12.0, 9.2, 7.8, 2.2, BLUE)
    cv.ellipse(11.4, 9.5, 5.6, 1.3, '#1E7FC2')
    cv.ellipse(11.0, 8.9, 4.4, 1.0, BLUE)
    cv.put(8, 9, CYAN_L); cv.put(9, 9, CYAN_L); cv.put(15, 9, CYAN_L); cv.put(10, 8, '#EAF7FF')
    # bubbles rising
    for (bx, by, r) in ((8.2, 5.8, 1.8), (13.2, 4.2, 1.7), (16.4, 6.2, 1.2)):
        cv.ellipse(bx, by, r, r, BLUE)
    cv.put(7, 5, CYAN_L); cv.put(12, 3, CYAN_L); cv.put(16, 5, CYAN_L)
    cv.put(8, 6, '#EAF7FF'); cv.put(13, 4, '#EAF7FF')
    return _finish(cv, OUT)


def icon_shelf():
    """Shelf glyph. Palette #8C5A2E #F2DFB8 #3A2214."""
    cv = Canvas(24, 24)
    WOOD, CREAM, DEEP_ = OAK_L, PARCH, DEEP
    # side posts
    cv.rect(3, 3, 6, 22, WOOD)
    cv.rect(18, 3, 21, 22, WOOD)
    cv.rect(3, 3, 4, 22, OAK_HI)
    cv.rect(18, 3, 19, 22, OAK_HI)
    cv.rect(20, 3, 21, 22, DEEP_)
    cv.rect(5, 3, 6, 22, DEEP_)
    cv.rect(18, 3, 19, 22, DEEP_)
    # boards
    for by in (10, 17):
        cv.rect(5, by, 19, by + 3, WOOD)
        cv.rect(5, by, 19, by + 1, OAK_HI)
        cv.rect(5, by + 2, 19, by + 3, DEEP_)
    # containers on top board: two bowls + a bottle (cream)
    for bx in (7, 12):
        cv.ellipse(bx + 1.5, 7.0, 2.4, 2.6, CREAM)   # bowl
        cv.rect(bx + 0, 7, bx + 4, 8, CREAM)
        cv.put(bx + 1, 6, '#FFF6E5')
    cv.rect(16, 4, 18, 8, CREAM)                       # bottle
    cv.rect(16, 3, 18, 4, CREAM)
    cv.put(17, 5, '#B89B6A'); cv.put(17, 6, '#B89B6A'); cv.put(16, 5, '#FFFFFF')
    # items on lower board: jar + flask
    rrect(cv, 7, 13, 11, 17, 1.0, CREAM)
    cv.rect(8, 12, 10, 13, CREAM)
    cv.put(8, 14, '#FFFFFF'); cv.put(9, 15, '#B89B6A'); cv.put(8, 16, '#D9C294')
    cv.ellipse(15.0, 15.2, 2.6, 2.6, CREAM)
    cv.rect(14, 12, 16, 14, CREAM)
    cv.put(14, 14, '#FFFFFF'); cv.put(15, 16, '#B89B6A'); cv.put(16, 15, '#D9C294')
    return _finish(cv, DEEP_)


def icon_market():
    """Awning/stall glyph. Palette #E08A2C #F2DFB8 #3A2214."""
    cv = Canvas(24, 24)
    AMBER, CREAM, DARK = '#E08A2C', '#F2DFB8', DEEP
    # awning: 4 stripes (amber/cream) with scalloped hem
    for y in range(3, 11):
        # trapezoid silhouette: narrower at the top
        inset = 2 if y < 5 else 1 if y < 7 else 0
        xl, xr = 2 + inset, 22 - inset
        for x in range(xl, xr):
            s = (x - 2) // 5
            amber = (s % 2 == 0)
            col = AMBER if amber else CREAM
            if (x - 2) % 5 == 4 and amber:
                col = '#B8661C'
            cv.put(x, y, col)
    # scalloped hem (one scallop per stripe)
    for s in range(4):
        x0 = 2 + s * 5
        amber = (s % 2 == 0)
        col = '#B8661C' if amber else '#D9C294'
        for lx in range(5):
            d = abs(lx - 2)
            hem = 11 + (1 if d <= 1 else 0)
            for y in range(11, hem + 1):
                cv.put(x0 + lx, y, col)
    # top ridge highlight
    cv.rect(4, 3, 20, 4, '#FFE08A')
    cv.rect(4, 4, 20, 5, AMBER)
    # posts
    cv.rect(3, 10, 5, 21, DARK)
    cv.rect(19, 10, 21, 21, DARK)
    # counter
    cv.rect(3, 15, 21, 21, DARK)
    cv.rect(3, 15, 21, 17, OAK_L)
    cv.rect(3, 15, 21, 16, OAK_HI)
    cv.rect(5, 17, 19, 18, DARK)
    # coins on the counter
    for (cx_, cy_) in ((7, 12.6), (10, 13.6), (12, 12.4), (15, 13.4)):
        cv.ellipse(cx_, cy_, 1.6, 1.3, GOLD)
        cv.put(int(cx_), int(cy_) - 1, GOLD_HI)
    # drawer knobs
    cv.rect(8, 18, 10, 20, GOLD)
    cv.rect(14, 18, 16, 20, GOLD)
    cv.put(8, 18, GOLD_HI); cv.put(14, 18, GOLD_HI)
    cv.rect(3, 20, 21, 21, DARK)
    return _finish(cv, OUT)


def icon_recipes():
    """Recipe note glyph. Palette #F2DFB8 #B89B6A #3A2214."""
    cv = Canvas(24, 24)
    NOTE, LINE, DARK = PARCH, '#B89B6A', DEEP
    # parchment sheet with folded corner (top-right)
    cv.poly([(4, 3), (17, 3), (21, 7), (21, 21), (4, 21)], NOTE)
    # folded corner
    cv.poly([(17, 3), (21, 7), (17, 7)], LINE)
    cv.line(17, 3, 17, 7, DARK); cv.line(17, 7, 21, 7, DARK)
    # shading: right edge + bottom
    cv.rect(20, 8, 21, 21, '#D9C294')
    cv.rect(5, 20, 21, 21, '#D9C294')
    # text scribbles
    for (ly, x0, x1) in ((9, 7, 16), (12, 7, 18), (15, 7, 14)):
        cv.rect(x0, ly, x1, ly + 1, LINE)
    # little flask doodle (bottom-right)
    cv.rect(16, 14, 18, 16, LINE)
    cv.poly([(15, 16), (19, 16), (20, 19), (14, 19)], LINE)
    cv.put(16, 17, NOTE); cv.put(17, 18, NOTE)
    # red-ish wax pin at top-left
    cv.rect(6, 4, 9, 7, AMBER)
    cv.rect(6, 4, 8, 5, GOLD_HI)
    cv.put(7, 5, GOLD_SH)
    # ruled corner tick bottom-left
    cv.put(6, 18, LINE); cv.put(7, 18, LINE); cv.put(8, 18, LINE)
    return _finish(cv, DARK)


ICON_BUILDERS = {
    'type-solid': icon_type_solid,
    'type-gas': icon_type_gas,
    'type-liquid': icon_type_liquid,
    'coin': icon_coin,
    'chest': icon_chest,
    'star': icon_star,
    'robot-pickup': icon_robot_pickup,
    'mixer': icon_mixer,
    'shelf': icon_shelf,
    'market': icon_market,
    'recipes': icon_recipes,
}

CONTAINER_BUILDERS = {
    'container-solid-bowl': build_container_solid_bowl,
    'container-gas-bottle': build_container_gas_bottle,
    'container-liquid-bottle': build_container_liquid_bottle,
    'container-empty': build_container_empty,
}
