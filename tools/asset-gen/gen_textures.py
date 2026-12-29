"""P0 textures & stage overlay: wood-floor, wood-wall, stone-hearth, shelf-wood,
awning-stripes (64/32 px, strict manifest palettes, pixel-crisp, seamless) and
fog-vignette (512x288 RGBA)."""
from __future__ import annotations

import math

from pixlib import Canvas, hash01, hash_int, rgba

# ----------------------------------------------------------------------------
# helpers
# ----------------------------------------------------------------------------

def _tile_rect(cv, x, y, w, h, c):
    """Rect with wrapping modulo canvas dims (for seamless patterns)."""
    W, H = cv.w, cv.h
    for yy in range(y, y + h):
        for xx in range(x, x + w):
            cv.put(xx % W, yy % H, c)


def _tile_put(cv, x, y, c):
    cv.put(x % cv.w, y % cv.h, c)


def _bayer(x, y):
    b = ((0, 8, 2, 10), (12, 4, 14, 6), (3, 11, 1, 9), (15, 7, 13, 5))
    return (b[y & 3][x & 3] + 0.5) / 16.0


# ----------------------------------------------------------------------------
# wood-floor.png — 64x64, XY seamless oak planks
# palette: #6B4426 #7C5230 #8C6038 #3A2214
# ----------------------------------------------------------------------------

def build_wood_floor():
    BASE_D, BASE_M, LIGHT, SEAM = '#6B4426', '#7C5230', '#8C6038', '#3A2214'
    W = H = 64
    cv = Canvas(W, H, BASE_M)
    PLANK_H = 8
    # rows of planks with staggered butt joints (2 planks per row, 32 px each)
    for r in range(8):
        y0 = r * PLANK_H
        ja = (r * 23 + 7) % W            # first joint column
        jb = (ja + 32) % W
        joints = sorted((ja, jb))
        # choose a base tone per plank (deterministic, alternating-ish)
        tones = []
        for p in range(2):
            h = hash01(101 + r, p)
            tones.append(BASE_D if h < 0.42 else BASE_M)
        # fill plank backgrounds (everything, then joints/seams on top)
        bounds = [joints[0], joints[1], joints[0] + W]
        for p in range(2):
            xs, xe = bounds[p], bounds[p + 1]
            tone = tones[p]
            for yy in range(y0, y0 + PLANK_H):
                for x in range(xs, xe):
                    cv.put(x % W, yy % H, tone)
        # top seam groove + bevel highlight under it
        for x in range(W):
            _tile_put(cv, x, y0, SEAM)
        # per plank grain & shading
        for p in range(2):
            xs, xe = bounds[p] + 1, bounds[p + 1] - 1   # interior (avoid joints)
            width = xe - xs
            tone = tones[p]
            dark = BASE_D if tone == BASE_M else SEAM
            # bevel highlight along the plank top (broken up, deterministic)
            for x in range(xs, xe):
                if hash01(200 + r * 3 + p, x - xs) < 0.62:
                    _tile_put(cv, x, y0 + 1, LIGHT)
            # bottom edge shade line
            for x in range(xs, xe):
                if hash01(300 + r * 3 + p, x - xs) < 0.85:
                    _tile_put(cv, x, y0 + PLANK_H - 1, dark if tone == BASE_M else BASE_D)
            # horizontal grain runs
            n_runs = 4
            for g in range(n_runs):
                gy = y0 + 2 + hash_int(400 + r * 7 + p, g, 0, 3)
                gx = xs + hash_int(500 + r * 11 + p, g, 0, max(0, width - 4))
                glen = hash_int(600 + r * 13 + p, g, 3, min(9, max(3, width - (gx - xs) - 1)))
                use_light = hash01(700 + r * 5 + p, g) < 0.5
                col = LIGHT if use_light else (BASE_D if tone == BASE_M else SEAM)
                if not use_light and tone == BASE_D:
                    col = SEAM
                if col == SEAM:
                    col = BASE_D if hash01(750 + r, g) < 0.6 else SEAM
                for k in range(glen):
                    xx = gx + k
                    if xx < xe:
                        _tile_put(cv, xx, gy, col)
            # one small knot in some planks
            if hash01(800 + r, p) < 0.45:
                kx = xs + hash_int(810 + r * 2 + p, 0, 3, max(3, width - 6))
                ky = y0 + 4
                _tile_put(cv, kx, ky, SEAM); _tile_put(cv, kx + 1, ky, SEAM)
                _tile_put(cv, kx, ky + 1, BASE_D if tone == BASE_M else SEAM)
                _tile_put(cv, kx + 1, ky + 1, SEAM)
                _tile_put(cv, kx - 1, ky, BASE_D)
                _tile_put(cv, kx + 2, ky, BASE_D)
        # butt joint columns (1px seam + 1px shade/highlight for chiselled groove)
        for j in joints:
            for yy in range(y0, y0 + PLANK_H):
                _tile_put(cv, j, yy, SEAM)
            for yy in range(y0 + 1, y0 + PLANK_H - 1):
                _tile_put(cv, j + 1, yy, SEAM)
            for yy in range(y0 + 1, y0 + PLANK_H - 2):
                _tile_put(cv, j + 2, yy, LIGHT)
    return cv


# ----------------------------------------------------------------------------
# wood-wall.png — 64x64, XY seamless plaster + panelled back wall
# palette: #C9A77A #B8926A #9A7A55 #D8BC92
# ----------------------------------------------------------------------------

def build_wood_wall():
    PLASTER, SHADE, GROOVE, LIGHT = '#C9A77A', '#B8926A', '#9A7A55', '#D8BC92'
    W = H = 64
    cv = Canvas(W, H, PLASTER)
    # plaster mottling: sparse seeded 2-3 px trowel daubs (wrap for seamlessness)
    for i in range(46):
        x = hash_int(11, i * 3, 0, W - 1)
        y = hash_int(12, i * 3 + 1, 0, H - 1)
        col = LIGHT if hash01(13, i) < 0.48 else SHADE
        ln = 2 + hash_int(14, i, 0, 2)
        horiz = hash01(15, i) < 0.6
        for k in range(ln):
            _tile_put(cv, x + (k if horiz else 0), y + (0 if horiz else k), col)
        if hash01(16, i) < 0.35:
            _tile_put(cv, x + (1 if horiz else 0), y + (0 if horiz else 1), col)
    # two 32x32 panelled cells -> periodic on both axes
    for cy in range(2):
        for cx in range(2):
            x0, y0 = cx * 32, cy * 32
            for k in range(32):
                # horizontal rails (top groove + bevel, bottom shade + groove)
                _tile_put(cv, x0 + k, y0 + 0, GROOVE)
                _tile_put(cv, x0 + k, y0 + 1, LIGHT)
                _tile_put(cv, x0 + k, y0 + 30, SHADE)
                _tile_put(cv, x0 + k, y0 + 31, GROOVE)
                # vertical stiles (left groove + bevel, right shade + groove)
                _tile_put(cv, x0 + 0, y0 + k, GROOVE)
                _tile_put(cv, x0 + 1, y0 + k, LIGHT)
                _tile_put(cv, x0 + 30, y0 + k, SHADE)
                _tile_put(cv, x0 + 31, y0 + k, GROOVE)
            # vertical board seam splitting the panel in two boards (15px + 13px)
            for k in range(2, 30):
                _tile_put(cv, x0 + 15, y0 + k, GROOVE)
                _tile_put(cv, x0 + 16, y0 + k, LIGHT if k > 3 else SHADE)
            # inner chiselled shadow under the top bevel (3px deep, partial)
            for k in range(3, 29):
                if hash01(900 + cx * 5 + cy * 7, k) < 0.55:
                    _tile_put(cv, x0 + k, y0 + 2, SHADE)
            # soft vertical bracing shadow next to stiles
            for k in range(4, 29):
                if hash01(910 + cx * 5 + cy * 7, k) < 0.4:
                    _tile_put(cv, x0 + 2, y0 + k, SHADE)
    return cv


# ----------------------------------------------------------------------------
# stone-hearth.png — 64x64, XY seamless cobble
# palette: #7A7F86 #5E646C #9AA0A6 #3D4248
# ----------------------------------------------------------------------------

def build_stone_hearth():
    STONE, SHADE, LIGHT, MORTAR = '#7A7F86', '#5E646C', '#9AA0A6', '#3D4248'
    W = H = 64
    cv = Canvas(W, H, MORTAR)
    BW, BH = 16, 16
    for r in range(4):
        y0 = r * BH
        off = 0 if r % 2 == 0 else 8
        nb = W // BW + 1
        for b in range(nb):
            x0 = b * BW + off
            # brick face area: 2px mortar at top/left, 14x14 face with rounded corners
            seed = 1000 + r * 17 + b * 31
            # base face
            _tile_rect(cv, x0 + 2, y0 + 2, 14, 14, STONE)
            # round the four corners: cut 2px step at each corner (mortar shows)
            for (cx_, cy_) in ((x0 + 2, y0 + 2), (x0 + 14, y0 + 2), (x0 + 2, y0 + 14), (x0 + 14, y0 + 14)):
                _tile_put(cv, cx_, cy_, MORTAR)
            for cx_ in (x0 + 2, x0 + 14):
                _tile_put(cv, cx_, y0 + 3 if cx_ == x0 + 2 else y0 + 3, MORTAR)
                _tile_put(cv, cx_, y0 + 14, MORTAR)
            # top & left bevel highlight
            for k in range(3, 14):
                _tile_put(cv, x0 + k, y0 + 2, LIGHT)
            for k in range(3, 13):
                _tile_put(cv, x0 + 2, y0 + k, LIGHT)
            # crisp highlight corner glints
            _tile_put(cv, x0 + 3, y0 + 3, LIGHT)
            # bottom & right shade
            for k in range(2, 15):
                _tile_put(cv, x0 + k, y0 + 15, SHADE)
            for k in range(4, 15):
                _tile_put(cv, x0 + 15, y0 + k, SHADE)
            for k in range(3, 14):
                _tile_put(cv, x0 + k, y0 + 14, SHADE if hash01(seed + 1, k) < 0.7 else STONE)
            # bevel transition dither (light->stone) on top-left inside
            for k in range(4, 13):
                if hash01(seed + 2, k) < 0.5:
                    _tile_put(cv, x0 + k, y0 + 3, LIGHT)
            for k in range(4, 12):
                if hash01(seed + 3, k) < 0.45:
                    _tile_put(cv, x0 + 3, y0 + k, LIGHT)
            # stone mottling inside the face
            for i in range(6):
                mx = x0 + 4 + hash_int(seed + 10, i, 0, 8)
                my = y0 + 4 + hash_int(seed + 20, i, 0, 8)
                col = LIGHT if hash01(seed + 30, i) < 0.4 else SHADE
                _tile_put(cv, mx, my, col)
                if hash01(seed + 40, i) < 0.5:
                    _tile_put(cv, mx + 1, my, col)
            # a single crack on some bricks
            if hash01(seed + 50, 0) < 0.4:
                cxp = x0 + 6 + hash_int(seed + 51, 0, 0, 4)
                cyp = y0 + 5
                for k in range(4):
                    _tile_put(cv, cxp + (1 if k in (1, 2) else 0), cyp + k, SHADE if k % 2 else MORTAR)
    return cv


# ----------------------------------------------------------------------------
# shelf-wood.png — 64x32, X seamless plank board
# palette: #6B4426 #8C5A2E #A97142 #3A2214
# ----------------------------------------------------------------------------

def build_shelf_wood():
    DARK, MID, LIGHT, EDGE = '#6B4426', '#8C5A2E', '#A97142', '#3A2214'
    W, H = 64, 32
    cv = Canvas(W, H, MID)
    # top bevel highlight rows
    for x in range(W):
        cv.put(x, 0, LIGHT)
        cv.put(x, 1, LIGHT if hash01(21, x) < 0.72 else MID)
    # body grain runs (wrap horizontally -> X seamless)
    for g in range(16):
        gy = hash_int(31, g, 4, 19)
        gx = hash_int(32, g, 0, W - 1)
        glen = hash_int(33, g, 3, 10)
        light = hash01(34, g) < 0.42
        col = LIGHT if light else (DARK if gy < 18 else MID)
        for k in range(glen):
            _tile_put(cv, gx + k, gy, col)
    # a couple of short secondary grain streaks
    for g in range(8):
        gy = hash_int(35, g, 5, 18)
        gx = hash_int(36, g, 0, W - 1)
        glen = hash_int(37, g, 2, 5)
        for k in range(glen):
            _tile_put(cv, gx + k, gy, DARK)
    # subtle knots
    for kx, ky in ((14, 9), (49, 14)):
        for dx, dy in ((0, 0), (1, 0), (2, 0), (0, 1), (2, 1), (0, 2), (1, 2), (2, 2)):
            cv.put(kx + dx, ky + dy, DARK)
        cv.put(kx + 1, ky + 1, EDGE)
        cv.put(kx - 1, ky + 1, LIGHT)
    # lower bevel: dithered transition MID -> DARK over rows 20..25
    for y in range(20, 26):
        t = (y - 20 + 1) / 7.0
        for x in range(W):
            if t > _bayer(x, y):
                cv.put(x, y, DARK)
    for y in range(26, 30):
        for x in range(W):
            cv.put(x, y, DARK)
    # bottom lip shadow (deep wood edge)
    for x in range(W):
        cv.put(x, 30, EDGE)
        cv.put(x, 31, EDGE)
    # board joint at x=31..33 (wrap seam stays continuous grain)
    for y in range(0, 30):
        cv.put(31, y, EDGE)
        cv.put(32, y, DARK)
        if 2 <= y <= 28:
            cv.put(33, y, LIGHT if y < 20 else DARK)
    # keep joints from cutting the top highlight; re-assert bevel
    cv.put(31, 0, EDGE); cv.put(32, 0, EDGE); cv.put(33, 0, LIGHT)
    cv.put(31, 1, EDGE); cv.put(32, 1, DARK); cv.put(33, 1, MID)
    return cv


# ----------------------------------------------------------------------------
# awning-stripes.png — 64x64, X seamless, 4 vertical stripes + shaded scalloped hem
# palette: #E08A2C #F2DFB8 #B8661C #D9C294
# ----------------------------------------------------------------------------

def build_awning_stripes():
    AMBER, CREAM, AMBER_SH, CREAM_SH = '#E08A2C', '#F2DFB8', '#B8661C', '#D9C294'
    W, H = 64, 64
    cv = Canvas(W, H, AMBER)
    for s in range(4):
        x0 = s * 16
        amber = (s % 2 == 0)
        base = AMBER if amber else CREAM
        shade = AMBER_SH if amber else CREAM_SH
        for y in range(H):
            for x in range(16):
                col = base
                # pleat crease at the stripe's left boundary (1px)
                if x == 0:
                    col = shade
                # shade the right side of each stripe (fold shadow)
                elif x >= 13:
                    col = shade
                elif x == 12:
                    # 1px checker dither between base and shade for a soft fold
                    if (y + x) & 1 == 0:
                        col = shade
                # subtle cloth weave: a slightly darker 1px hem-crease at row 55
                elif y == 55 and 1 <= x <= 11:
                    col = shade if x >= 10 else base
                cv.put(x0 + x, y, col)
        # --- shaded hem (rows 56..63) with scalloped lower edge ---
        for x in range(16):
            d = abs(x + 0.5 - 8.0)          # distance from stripe centre 0..8
            hem_bottom = 63 if d <= 5.0 else (62 if d <= 6.8 else 61)
            for y in range(56, H):
                col = base
                if y <= hem_bottom:
                    col = shade
                    # bright ridge along the top of the scallop
                    if y == 56 and d <= 5.0 and x >= 1:
                        col = base
                elif y == hem_bottom + 1 and d > 5.0:
                    col = shade if ((x0 + x) & 1) == 0 else base
                cv.put(x0 + x, y, col)
        # vertical shadow seam inside the hem (pleat continues) + base ridge
        for y in range(56, 64):
            cv.put(x0, y, shade)
        cv.put(x0 + 1, 56, base)
    # top hem/valance header line: darker row at y=0..1 for canopy attachment
    for x in range(W):
        amber = (x // 16) % 2 == 0
        cv.put(x, 0, AMBER_SH if amber else CREAM_SH)
    return cv


# ----------------------------------------------------------------------------
# fog-vignette.png — 512x288 RGBA, #120B07 alpha 0 -> 85 %
# ----------------------------------------------------------------------------

def build_fog_vignette():
    W, H = 512, 288
    cv = Canvas(W, H)
    r, g, b = 0x12, 0x0B, 0x07
    cx, cy = W / 2.0, H / 2.0
    p = 2.6
    maxd = (2.0 ** (1.0 / p))          # superellipse distance at the corners (~1.30)
    d0 = 0.40
    d = cv.data
    for y in range(H):
        dy = abs((y + 0.5 - cy) / cy)
        for x in range(W):
            dx = abs((x + 0.5 - cx) / cx)
            dist = (dx ** p + dy ** p) ** (1.0 / p)
            t = (dist - d0) / (maxd - d0)
            t = 0.0 if t < 0 else (1.0 if t > 1 else t)
            a = int(round(255 * 0.85 * (t ** 1.35)))
            i = (y * W + x) * 4
            d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a
    return cv
