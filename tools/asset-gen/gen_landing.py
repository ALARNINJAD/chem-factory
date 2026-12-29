"""Landing & brand P0 assets: landing-hero.png (2560x1440), logo-flask.png (32x32).

Hero = a-cozy-landing.png scene extracted (background keyed out, baked cursor
inpainted), nearest-upscaled 1.8x, composed onto a dark charcoal stage with the
left 42% kept dark & copy-safe (no baked text), right 58% the diorama.
"""
from __future__ import annotations

import math

from pixlib import Canvas, rgba, mix

# Source scene geometry in frontend/design-previews/threejs/a-cozy-landing.png (1344x768)
SCENE_CROP = (508, 82, 1318, 733)      # 810 x 651
SCENE_SCALE = 1.8                      # -> 1458 x 1172
HERO_W, HERO_H = 2560, 1440
COPY_SAFE_X = int(HERO_W * 0.42)       # 1075

# baked mouse cursor on the cauldron in the source landing art (x0,y0,x1,y1)
CURSOR_RECT = (921, 481, 955, 525)
CURSOR_SRC_DX = -50                    # copy belly texels from the left

BAYER4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
]


def _is_bg(c, th=14):
    """Source charcoal stage is ~(29,28,28)."""
    return abs(c[0] - 29) <= th and abs(c[1] - 28) <= th and abs(c[2] - 28) <= th


def extract_scene(src_path):
    """Return RGBA Canvas of the diorama with the source stage keyed out."""
    src = Canvas.load(src_path)
    cv = src.crop(*SCENE_CROP)
    w, h = cv.w, cv.h
    # 1) inpaint the baked white cursor on the cauldron (copy nearby belly texels)
    cx0, cy0, cx1, cy1 = CURSOR_RECT
    cx0 -= SCENE_CROP[0]; cx1 -= SCENE_CROP[0]
    cy0 -= SCENE_CROP[1]; cy1 -= SCENE_CROP[1]
    for y in range(cy0, cy1):
        for x in range(cx0, cx1):
            s = cv.get(x + CURSOR_SRC_DX, y)
            cv.put(x, y, s)
    # 2) flood-fill key out the outside stage (4-connected from crop borders)
    bgmask = bytearray(w * h)
    stack = []
    for x in range(w):
        for y in (0, h - 1):
            if _is_bg(cv.get(x, y)) and not bgmask[y * w + x]:
                bgmask[y * w + x] = 1
                stack.append((x, y))
    for y in range(h):
        for x in (0, w - 1):
            if _is_bg(cv.get(x, y)) and not bgmask[y * w + x]:
                bgmask[y * w + x] = 1
                stack.append((x, y))
    while stack:
        x, y = stack.pop()
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nx, ny = x + dx, y + dy
            if 0 <= nx < w and 0 <= ny < h and not bgmask[ny * w + nx] and _is_bg(cv.get(nx, ny)):
                bgmask[ny * w + nx] = 1
                stack.append((nx, ny))
    # 3) soften the 1px keyed-edge fringe: stage-coloured pixels touching keyed bg
    for y in range(h):
        for x in range(w):
            if bgmask[y * w + x]:
                cv.erase(x, y)
    # 4) trim remaining close-to-stage pixels that are directly adjacent to transparent
    #    (they belong to the ai background gradient, not to the diorama)
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            if bgmask[y * w + x]:
                continue
            c = cv.get(x, y)
            if abs(c[0] - 29) <= 18 and abs(c[1] - 28) <= 18 and abs(c[2] - 28) <= 18:
                # only a 1px shell that touches transparent pixels
                if (cv.alpha(x - 1, y) == 0 or cv.alpha(x + 1, y) == 0 or
                        cv.alpha(x, y - 1) == 0 or cv.alpha(x, y + 1) == 0):
                    if max(abs(c[0] - 30), abs(c[1] - 29), abs(c[2] - 28)) <= 9:
                        cv.erase(x, y)
    return cv


def stage_pixel(x, y, w, h, glows):
    """Dark charcoal pixel-art stage: dithered warm glow(s) + vignette, dark left."""
    base = (0x1B, 0x16, 0x12)
    r, g, b = base
    # warm glow contribution (only right of the copy-safe line)
    glow = 0.0
    for (gx, gy, grx, gry, strength) in glows:
        if x < COPY_SAFE_X:
            continue
        dx = (x - gx) / grx
        dy = (y - gy) / gry
        d = math.sqrt(dx * dx + dy * dy)
        if d < 1.0:
            t = (1.0 - d)
            glow = max(glow, strength * t * t * (3 - 2 * t))
    if glow > 0:
        # blend toward #2E2018 (warm wall glow, slightly above #241A14)
        tr, tg, tb = 0x2E, 0x20, 0x18
        r = r + (tr - r) * glow
        g = g + (tg - g) * glow
        b = b + (tb - b) * glow
    # vignette toward #120B07 at the outer edges/corners
    nx = (x + 0.5) / w * 2 - 1
    ny = (y + 0.5) / h * 2 - 1
    vd = (nx * nx * 0.85 + ny * ny * 0.95)
    vig = max(0.0, min(1.0, (vd - 0.55) / 0.9))
    vig = vig * vig * (3 - 2 * vig)
    vr, vg, vb = 0x12, 0x0B, 0x07
    r = r + (vr - r) * vig * 0.9
    g = g + (vg - g) * vig * 0.9
    b = b + (vb - b) * vig * 0.9
    # left copy-safe zone: gentle darkening toward the left edge
    if x < COPY_SAFE_X:
        t = 1.0 - (x / COPY_SAFE_X)
        r = r + (0x15 - r) * t * 0.5
        g = g + (0x10 - g) * t * 0.5
        b = b + (0x0D - b) * t * 0.5
    # ordered dither to keep the gradient pixel-art stepped (no banding)
    dth = (BAYER4[y & 3][x & 3] / 16.0 - 0.47) * 3.2
    r = max(0, min(255, int(round(r + dth))))
    g = max(0, min(255, int(round(g + dth * 0.85))))
    b = max(0, min(255, int(round(b + dth * 0.7))))
    return (r, g, b, 255)


def build_hero(src_path):
    scene = extract_scene(src_path)
    sw, sh = int(round(scene.w * SCENE_SCALE)), int(round(scene.h * SCENE_SCALE))
    scene_up = scene.resized(sw, sh)
    hero = Canvas(HERO_W, HERO_H, '#1B1612')
    # scene placement: right 58% zone, vertically centred-ish
    zone_x0 = COPY_SAFE_X
    zone_w = HERO_W - zone_x0
    ox = zone_x0 + (zone_w - sw) // 2          # 1088
    oy = 148
    cx = ox + sw // 2
    # stage background with warm glows around the diorama
    glows = [
        (cx, oy + int(sh * 0.50), sw * 0.80, sh * 0.74, 0.95),
        (cx, oy + int(sh * 0.92), sw * 0.62, sh * 0.22, 0.45),
    ]
    d = hero.data
    W = HERO_W
    for y in range(HERO_H):
        for x in range(HERO_W):
            r, g, b, a = stage_pixel(x, y, HERO_W, HERO_H, glows)
            i = (y * W + x) * 4
            d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = 255
    # pixel-dithered contact shadow under the diorama (stage shadow #120B07)
    shy = oy + sh - 16
    for y in range(shy - 34, shy + 34):
        for x in range(cx - 520, cx + 520):
            if not (0 <= x < W and 0 <= y < HERO_H):
                continue
            dx = (x - cx) / 470.0
            dy = (y - shy) / 26.0
            dd = dx * dx + dy * dy
            if dd >= 1.0:
                continue
            cover = (1.0 - dd) * 0.62
            if cover > (BAYER4[y & 3][x & 3] + 0.5) / 16.0:
                i = (y * W + x) * 4
                d[i] = int(d[i] * 0.28 + 0x12 * 0.72)
                d[i + 1] = int(d[i + 1] * 0.28 + 0x0B * 0.72)
                d[i + 2] = int(d[i + 2] * 0.28 + 0x07 * 0.72)
    # blit scene opaque pixels (keyed pixels stay stage)
    sd = scene_up.data
    for y in range(sh):
        ty = oy + y
        if ty < 0 or ty >= HERO_H:
            continue
        row_base = y * sw * 4
        for x in range(sw):
            tx = ox + x
            if tx < 0 or tx >= W:
                continue
            j = row_base + x * 4
            if sd[j + 3] == 0:
                continue
            i = (ty * W + tx) * 4
            d[i] = sd[j]; d[i + 1] = sd[j + 1]; d[i + 2] = sd[j + 2]; d[i + 3] = 255
    # safety: guarantee the left 42% stays dark copy-safe (no scene pixels there)
    # (scene starts at ox=1088 > 1075, so already true; assert in verify)
    return hero


# ----------------------------------------------------------------------------
# logo-flask.png (32x32, alpha) — palette #38B6FF #1E5FA8 #F2EFE6 #241A14
# ----------------------------------------------------------------------------

def build_logo_flask():
    OUT = '#241A14'; GLASS = '#F2EFE6'; BLUE = '#38B6FF'; DEEP = '#1E5FA8'
    cv = Canvas(32, 32)
    # --- Erlenmeyer flask silhouette, drawn with polygons + ellipses ---
    # neck (x 12..20, y 4..12), lip at y 3..5, body cone spreading to y 26, flat base
    # glass body silhouette
    cv.poly([(12.5, 6), (19.5, 6), (19.5, 13), (27.5, 25.5), (26.5, 28), (5.5, 28), (4.5, 25.5), (12.5, 13)], GLASS)
    # round the base corners / flare
    cv.rect(5, 27, 27, 28, GLASS)
    cv.rect(6, 28, 26, 29, GLASS)
    # neck lip
    cv.rect(11, 3, 21, 6, GLASS)
    cv.rect(10, 3, 22, 4, GLASS)
    # --- liquid: lower cone, blue fill with deep shade at the right/bottom ---
    # liquid surface line at y=18
    liq = [(9.5, 18), (22.5, 18), (27, 26), (26, 27.5), (6, 27.5), (5, 26)]
    cv.poly(liq, BLUE)
    cv.rect(6, 27, 26, 28, BLUE)
    # deep shade: right side + bottom
    cv.poly([(20.5, 18), (22.5, 18), (27, 26), (26, 27.5), (23, 27.5)], DEEP)
    cv.rect(14, 26, 26, 27, DEEP)
    cv.rect(23, 20, 25, 26, DEEP)
    # liquid surface highlight
    cv.rect(11, 18, 19, 19, '#9FE3FF')
    # --- glass highlight strokes (left edge + neck) ---
    cv.line(13, 8, 13, 13, '#FFFFFF')
    cv.line(12, 14, 8, 21, '#FFFFFF')
    cv.put(9, 15, GLASS); cv.put(8, 16, GLASS)
    # --- bubbles in liquid ---
    for bx, by, c in [(12, 23, '#FFFFFF'), (15, 21, '#BFE9FF'), (19, 24, '#BFE9FF'), (16, 25, '#FFFFFF'), (22, 22, '#9FE3FF')]:
        cv.put(bx, by, c); cv.put(bx + 1, by, c); cv.put(bx, by + 1, c)
        cv.put(bx + 1, by + 1, c)
    # small bubbles escaping above the liquid in the neck? keep inside cone
    # --- dark walnut outline (1px, crisp) ---
    out = cv.outline(OUT)
    # erase stray interior
    cv = out
    # 1px inner outline at neck/base join to crisp it
    # glass shine on lip
    cv.put(12, 4, '#FFFFFF'); cv.put(13, 4, '#FFFFFF'); cv.put(14, 4, '#FFFFFF')
    # liquid glow pixel
    cv.put(10, 20, '#9FE3FF'); cv.put(11, 21, '#9FE3FF')
    # small star sparkle top-right (brass? brand palette only: white)
    cv.put(25, 6, '#F2EFE6'); cv.put(25, 7, '#F2EFE6'); cv.put(24, 7, '#F2EFE6'); cv.put(26, 7, '#F2EFE6'); cv.put(25, 8, '#F2EFE6')
    return cv
