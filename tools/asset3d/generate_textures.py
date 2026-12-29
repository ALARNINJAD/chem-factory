#!/usr/bin/env python3
"""generate_textures.py — smooth 512x512 tileable PBR base-colour textures.

Pure Python standard library only (no Pillow / numpy). Every texture is built
from seamless periodic value-noise fields, anti-aliased (continuous-coordinate)
shapes and smooth gradients, then encoded as an 8-bit RGB PNG.

Usage:
    python3 tools/asset3d/generate_textures.py
    python3 tools/asset3d/generate_textures.py --out /path/to/textures
    python3 tools/asset3d/generate_textures.py --only wood_floor,brass_brushed

Outputs (default: assets/game/v2/textures/ at the repo root):
    wood_floor.png, wood_walnut.png, plaster_wall.png, stone_hearth.png,
    awning_fabric.png, banner_cloth.png, parchment.png, brass_brushed.png
"""
from __future__ import annotations

import argparse
import math
import random
import struct
import sys
import time
import zlib
from pathlib import Path

SIZE = 512
N = SIZE * SIZE
TAU = math.pi * 2.0


# ---------------------------------------------------------------------------
# small math / colour helpers
# ---------------------------------------------------------------------------

def clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def smoothstep(e0, e1, x):
    if e0 == e1:
        return 0.0 if x < e0 else 1.0
    t = clamp((x - e0) / (e1 - e0))
    return t * t * (3.0 - 2.0 * t)


def lerp(a, b, t):
    return a + (b - a) * t


def mix3(c1, c2, t):
    return (c1[0] + (c2[0] - c1[0]) * t,
            c1[1] + (c2[1] - c1[1]) * t,
            c1[2] + (c2[2] - c1[2]) * t)


def rgb(r, g, b):
    return (float(r), float(g), float(b))


def grad3(c0, c1, c2, t):
    """Piecewise smooth gradient c0 -> c1 -> c2 for t in [0, 1]."""
    t = clamp(t)
    if t < 0.5:
        return mix3(c0, c1, t * 2.0)
    return mix3(c1, c2, (t - 0.5) * 2.0)


def hash01(a, b=0, c=0):
    """Deterministic hash in [0, 1)."""
    h = (a * 374761393 + b * 668265263 + c * 2147483647 + 1013904223) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    h ^= h >> 16
    return (h & 0xFFFFFF) / float(0x1000000)


# ---------------------------------------------------------------------------
# seamless periodic value noise
# ---------------------------------------------------------------------------

def value_noise(cells_x, cells_y, seed):
    """Periodic smooth value noise on a SIZE x SIZE grid, values in [0, 1]."""
    cells_x = max(1, int(cells_x))
    cells_y = max(1, int(cells_y))
    rng = random.Random(seed)
    # values at lattice corners (periodic)
    lat = [[rng.random() for _ in range(cells_x)] for _ in range(cells_y)]
    xs = []
    for x in range(SIZE):
        u = (x * cells_x) / SIZE
        i = int(u) % cells_x
        f = u - math.floor(u)
        f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0)
        xs.append((i, (i + 1) % cells_x, f))
    out = [0.0] * N
    for y in range(SIZE):
        v = (y * cells_y) / SIZE
        j = int(v) % cells_y
        fy = v - math.floor(v)
        fy = fy * fy * fy * (fy * (fy * 6.0 - 15.0) + 10.0)
        r0 = lat[j]
        r1 = lat[(j + 1) % cells_y]
        h0 = [0.0] * SIZE
        h1 = [0.0] * SIZE
        for x in range(SIZE):
            i0, i1, fx = xs[x]
            h0[x] = r0[i0] + (r0[i1] - r0[i0]) * fx
            h1[x] = r1[i0] + (r1[i1] - r1[i0]) * fx
        om = 1.0 - fy
        base = y * SIZE
        for x in range(SIZE):
            out[base + x] = h0[x] * om + h1[x] * fy
    return out


def fbm(cells_x, cells_y, octaves, seed, gain=0.5, lacunarity=2):
    """Fractal sums of periodic value noise, normalised to [0, 1]."""
    out = [0.0] * N
    amp = 1.0
    total = 0.0
    cx, cy = int(cells_x), int(cells_y)
    for o in range(octaves):
        n = value_noise(cx, cy, seed + o * 1013)
        for i in range(N):
            out[i] += n[i] * amp
        total += amp
        amp *= gain
        cx *= lacunarity
        cy *= lacunarity
    inv = 1.0 / total
    for i in range(N):
        out[i] *= inv
    return out


# ---------------------------------------------------------------------------
# PNG encoding (adaptive row filters, RGB8) + validation
# ---------------------------------------------------------------------------

def _paeth(a, b, c):
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def _filter_row(row, prev, ftype, bpp=3):
    n = len(row)
    out = bytearray(n)
    if ftype == 0:  # None
        return bytes(row)
    if ftype == 1:  # Sub
        for i in range(n):
            a = row[i - bpp] if i >= bpp else 0
            out[i] = (row[i] - a) & 0xFF
        return bytes(out)
    if ftype == 2:  # Up
        for i in range(n):
            out[i] = (row[i] - prev[i]) & 0xFF
        return bytes(out)
    if ftype == 3:  # Average
        for i in range(n):
            a = row[i - bpp] if i >= bpp else 0
            out[i] = (row[i] - ((a + prev[i]) >> 1)) & 0xFF
        return bytes(out)
    # Paeth
    for i in range(n):
        a = row[i - bpp] if i >= bpp else 0
        b = prev[i]
        c = prev[i - bpp] if i >= bpp else 0
        out[i] = (row[i] - _paeth(a, b, c)) & 0xFF
    return bytes(out)


def _filter_cost(data):
    # sum of absolute signed byte values (standard libpng heuristic)
    s = 0
    for b in data:
        s += b if b < 128 else 256 - b
    return s


def encode_png(pixels, width=SIZE, height=SIZE, level=9):
    """Encode RGB8 bytearray (top-down rows) as a filtered PNG."""
    stride = width * 3
    rows = []
    prev = bytes(stride)
    candidates = (0, 1, 2, 4)
    for y in range(height):
        row = bytes(pixels[y * stride:(y + 1) * stride])
        best_f, best_data, best_cost = 0, None, None
        for f in candidates:
            data = _filter_row(row, prev, f, 3)
            cost = _filter_cost(data)
            if best_cost is None or cost < best_cost:
                best_f, best_data, best_cost = f, data, cost
        rows.append(bytes((best_f,)) + best_data)
        prev = row
    raw = b"".join(rows)

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
            + chunk(b"IDAT", zlib.compress(raw, level)) + chunk(b"IEND", b""))


def validate_png(data):
    """Parse a PNG and return (width, height, bit_depth, color_type, raw_rgb_bytes)."""
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("bad PNG signature")
    pos = 8
    idat = bytearray()
    w = h = bd = ct = None
    while pos < len(data):
        (length,) = struct.unpack(">I", data[pos:pos + 4])
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        crc, = struct.unpack(">I", data[pos + 8 + length:pos + 12 + length])
        if (zlib.crc32(tag + body) & 0xFFFFFFFF) != crc:
            raise ValueError("CRC mismatch in %r" % tag)
        pos += 12 + length
        if tag == b"IHDR":
            w, h, bd, ct, comp, filt, inter = struct.unpack(">IIBBBBB", body)
            if comp != 0 or filt != 0 or inter != 0:
                raise ValueError("unsupported PNG options")
        elif tag == b"IDAT":
            idat += body
        elif tag == b"IEND":
            break
    if bd != 8 or ct != 2:
        raise ValueError("expected 8-bit RGB PNG, got bitdepth=%s colortype=%s" % (bd, ct))
    raw = zlib.decompress(bytes(idat))
    bpp = 3
    stride = w * bpp
    if len(raw) != h * (stride + 1):
        raise ValueError("unexpected decompressed size")
    out = bytearray(h * stride)
    prev = bytearray(stride)
    p = 0
    for y in range(h):
        f = raw[p]
        p += 1
        line = bytearray(raw[p:p + stride])
        p += stride
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + _paeth(a, b, c)) & 0xFF
        elif f != 0:
            raise ValueError("bad filter %d" % f)
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return w, h, bd, ct, out


def put(buf, idx, color):
    p = idx * 3
    r, g, b = color
    buf[p] = 0 if r < 0 else 255 if r > 255 else int(r + 0.5)
    buf[p + 1] = 0 if g < 0 else 255 if g > 255 else int(g + 0.5)
    buf[p + 2] = 0 if b < 0 else 255 if b > 255 else int(b + 0.5)


# ---------------------------------------------------------------------------
# 1. wood_floor.png — warm oak planks, 5 rows, soft grain, knots, bevel seams
# ---------------------------------------------------------------------------

def build_wood_floor():
    rows = 5
    row_h = SIZE / rows
    joints = [
        (0.03, 0.56),
        (0.22, 0.77),
        (0.48,),
        (0.12, 0.63),
        (0.36, 0.86),
    ]
    # noise fields (elongated along X because planks run horizontally)
    f_large = fbm(2, 4, 3, 1101)
    f_mid = fbm(3, 14, 3, 1201)
    f_fine = fbm(6, 40, 3, 1301)
    f_warp = fbm(2, 3, 2, 1401)
    f_tone = fbm(1, 3, 2, 1501)

    # palette (warm oak)
    shadow = rgb(103, 65, 37)
    base = rgb(168, 113, 68)
    light = rgb(203, 160, 108)
    highlight = rgb(229, 193, 146)
    seam_col = rgb(51, 31, 19)
    knot_dark = rgb(82, 49, 27)
    knot_mid = rgb(131, 86, 48)

    row_palettes = [
        (rgb(154, 100, 59), rgb(190, 136, 86)),
        (rgb(165, 109, 65), rgb(203, 155, 104)),
        (rgb(143, 92, 55), rgb(180, 126, 79)),
        (rgb(170, 114, 69), rgb(208, 162, 111)),
        (rgb(152, 99, 60), rgb(193, 141, 91)),
    ]

    # knots: (x_px, y_px, radius_x, radius_y, angle, strength)
    knots = [
        (0.265 * SIZE, 0.10 * SIZE, 25.0, 9.0, -0.12, 0.95),
        (0.700 * SIZE, 0.50 * SIZE, 31.0, 10.5, 0.08, 1.0),
        (0.520 * SIZE, 0.905 * SIZE, 22.0, 8.0, -0.06, 0.9),
        (0.885 * SIZE, 0.30 * SIZE, 19.0, 7.0, 0.1, 0.82),
    ]

    out = bytearray(N * 3)
    for y in range(SIZE):
        fy = y / SIZE
        row = int(y / row_h) % rows
        within_row = y - math.floor(y / row_h) * row_h
        dy_seam = min(within_row, row_h - within_row)
        js = joints[row]
        # precompute plank boundaries in pixels (periodic)
        bounds = [j * SIZE for j in js]
        for x in range(SIZE):
            idx = y * SIZE + x
            u = x / SIZE
            # locate plank segment in this row (periodic wrap at first joint)
            j0 = bounds[0]
            xa = x if x >= j0 else x + SIZE
            seg = 0
            start_px = j0
            end_px = bounds[1] if len(bounds) > 1 else j0 + SIZE
            for k in range(len(bounds) - 1):
                if bounds[k] <= xa < bounds[k + 1]:
                    seg = k
                    start_px = bounds[k]
                    end_px = bounds[k + 1]
                    break
            else:
                seg = len(bounds) - 1
                start_px = bounds[-1]
                end_px = j0 + SIZE
            dl = (x - start_px) % SIZE
            dr = (end_px - x) % SIZE
            dx_seam = min(dl, dr)

            # per-plank offsets / tone (keeps seams and tile boundary seamless)
            po_x = int(hash01(row, seg, 11) * SIZE)
            po_y = int(hash01(row, seg, 23) * SIZE)
            ix = (x + po_x) % SIZE
            iy = (y + po_y) % SIZE
            ii = iy * SIZE + ix

            g1 = f_large[ii]
            g2 = f_mid[ii]
            g3 = f_fine[ii]
            gw = f_warp[ii] - 0.5
            gt = f_tone[ii] - 0.5

            # grain brightness variation, with a subtle ring ripple along X
            ring = 0.5 + 0.5 * math.sin((g1 * 2.4 + iy / row_h * 1.7 + g2 * 0.8) * TAU)
            grain = 0.5 + (g1 - 0.5) * 1.1 + (g2 - 0.5) * 0.95 + (g3 - 0.5) * 0.55 + gw * 0.25
            grain += (ring - 0.5) * 0.22 + gt * 0.5
            grain = clamp(grain)

            # base oak colour varies smoothly around the plank's own tone
            p_dark, p_light = row_palettes[row]
            p_mid = mix3(p_dark, p_light, 0.55 + 0.2 * (hash01(row, seg, 5) - 0.5))
            if grain < 0.5:
                col = mix3(mix3(shadow, p_dark, 0.7), p_mid, smoothstep(0.05, 0.5, grain))
            else:
                col = mix3(p_mid, mix3(p_light, highlight, 0.5), smoothstep(0.5, 0.95, grain))

            # fine dark grain dashes from the elongated noise
            dark_line = smoothstep(0.60, 0.80, 1.0 - g2) * 0.22
            col = mix3(col, shadow, dark_line)

            # knots (wrapped coordinates)
            for kx, ky, ru, rv, ang, strength in knots:
                dxk = (x - kx + SIZE * 0.5) % SIZE - SIZE * 0.5
                dyk = (y - ky + SIZE * 0.5) % SIZE - SIZE * 0.5
                if abs(dxk) > ru * 2.2 or abs(dyk) > ru * 2.2:
                    continue
                ca, sa = math.cos(ang), math.sin(ang)
                lx = dxk * ca + dyk * sa
                ly = -dxk * sa + dyk * ca
                r = math.sqrt((lx / ru) ** 2 + (ly / rv) ** 2)
                if r < 1.8:
                    weight = (1.0 - smoothstep(0.75, 1.55, r)) * strength
                    rings = 0.5 + 0.5 * math.cos(r * TAU * 2.3 + g2 * 1.5)
                    kcol = mix3(knot_mid, knot_dark, clamp(0.25 + rings * 0.55 + (1.0 - smoothstep(0.1, 0.5, r)) * 0.35))
                    col = mix3(col, kcol, weight * (0.72 + 0.2 * rings))

            # plank bevels and seams (anti-aliased in pixel units)
            seam_y = 1.0 - smoothstep(1.0, 4.6, dy_seam)
            seam_x = 1.0 - smoothstep(1.0, 4.0, dx_seam)
            seam = clamp(max(seam_y, seam_x) * 1.06)
            # soft shading across the plank edges
            shade_bottom = (1.0 - smoothstep(1.5, 10.0, row_h - within_row)) * 0.35
            shade_right = (1.0 - smoothstep(1.5, 10.0, dr)) * 0.3
            col = (col[0] * (1.0 - shade_bottom - shade_right),
                   col[1] * (1.0 - shade_bottom - shade_right),
                   col[2] * (1.0 - shade_bottom - shade_right))
            # bevel highlight just below the top seam and right of a butt joint
            hi_top = smoothstep(1.4, 4.2, within_row) * (1.0 - smoothstep(4.2, 8.5, within_row))
            hi_left = smoothstep(1.4, 3.8, dl) * (1.0 - smoothstep(3.8, 7.5, dl))
            hi = clamp(hi_top * 0.65 + hi_left * 0.5)
            col = (col[0] + (highlight[0] - col[0]) * hi * 0.34,
                   col[1] + (highlight[1] - col[1]) * hi * 0.34,
                   col[2] + (highlight[2] - col[2]) * hi * 0.34)
            # seam darkening
            col = mix3(col, seam_col, seam * 0.86)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 2. wood_walnut.png — rich dark walnut, flowing cathedral grain (seamless)
# ---------------------------------------------------------------------------

def build_wood_walnut():
    drift = fbm(2, 2, 3, 2101)
    warp = fbm(2, 3, 4, 2201)
    xdrift = fbm(1, 2, 2, 2301)
    streak = fbm(3, 36, 4, 2401)
    streak2 = fbm(2, 18, 3, 2501)
    fine = fbm(6, 96, 3, 2601)
    cloud = fbm(1, 2, 2, 2701)

    dark = rgb(39, 23, 15)
    base = rgb(78, 47, 30)
    light = rgb(114, 72, 45)
    highlight = rgb(146, 98, 63)
    pore = rgb(30, 18, 12)

    out = bytearray(N * 3)
    for y in range(SIZE):
        v = y / SIZE
        base_i = y * SIZE
        for x in range(SIZE):
            idx = base_i + x
            u = x / SIZE
            w = warp[idx] - 0.5
            xd = xdrift[idx] - 0.5
            d = drift[idx] - 0.5
            st = streak[idx]
            st2 = streak2[idx]
            fn = fine[idx]
            cl = cloud[idx] - 0.5

            # flowing walnut grain: 9 wavy bands per tile, moderate warp so the
            # figure stays elegant (cathedral curves, not loops)
            p = v * 9.0 + w * 1.55 + 0.2 * math.sin((u * 2.0 + xd * 0.8 + w * 0.5) * TAU)
            p2 = v * 4.0 + w * 1.15 + 0.16 * math.sin((u * 1.0 + xd) * TAU)
            band = 0.5 + 0.5 * math.sin(p * TAU)
            band2 = 0.5 + 0.5 * math.sin((p2 + 0.18) * TAU)
            ring = band * 0.58 + band2 * 0.42

            # growth-ring dark lines (thin, soft)
            line = smoothstep(0.6, 0.92, 1.0 - ring) * 0.46

            t = 0.5 + d * 0.7 + (ring - 0.5) * 0.42 + (st - 0.5) * 0.78 + (st2 - 0.5) * 0.36
            t += (fn - 0.5) * 0.42 + cl * 0.28

            if t < 0.5:
                col = mix3(dark, base, smoothstep(0.0, 0.5, t))
            elif t < 0.82:
                col = mix3(base, light, smoothstep(0.5, 0.82, t))
            else:
                col = mix3(light, highlight, smoothstep(0.82, 1.0, t))

            # darker flowing grain lines and fine open pores
            col = mix3(col, dark, line * 0.5)
            pores = smoothstep(0.66, 0.88, st) * (0.28 + 0.25 * (1.0 - fn))
            col = mix3(col, pore, pores * 0.34)
            # faint light figure streaks and fine longitudinal grain
            sheen = smoothstep(0.64, 0.86, st2) * (1.0 - smoothstep(0.86, 0.98, st2))
            col = (col[0] + 18.0 * sheen, col[1] + 12.0 * sheen, col[2] + 7.0 * sheen)
            fine_grain = smoothstep(0.62, 0.84, 1.0 - fn) * 0.16
            col = mix3(col, dark, fine_grain)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 3. plaster_wall.png — warm cream/ochre hand-troweled plaster
# ---------------------------------------------------------------------------

def build_plaster_wall():
    m_large = fbm(2, 2, 4, 3101)
    m_mid = fbm(3, 3, 3, 3201)
    m_fine = fbm(8, 8, 3, 3301)
    trowel_a = fbm(2, 8, 3, 3401)   # wide smears, stretched in X
    trowel_b = fbm(8, 2, 3, 3501)   # cross smears
    trowel_c = fbm(4, 5, 2, 3601)
    grain = value_noise(128, 128, 3701)
    warm = fbm(2, 3, 2, 3801)

    shadow = rgb(194, 165, 121)
    ochre = rgb(215, 187, 146)
    base = rgb(227, 204, 166)
    light = rgb(241, 225, 195)
    cool = rgb(205, 191, 168)

    out = bytearray(N * 3)
    for y in range(SIZE):
        v = y / SIZE
        base_i = y * SIZE
        for x in range(SIZE):
            idx = base_i + x
            u = x / SIZE
            a = m_large[idx] - 0.5
            b = m_mid[idx] - 0.5
            c = m_fine[idx] - 0.5
            ta = trowel_a[idx] - 0.5
            tb = trowel_b[idx] - 0.5
            tc = trowel_c[idx] - 0.5
            gr = grain[idx] - 0.5
            wm = warm[idx] - 0.5

            t = 0.5 + a * 0.82 + b * 0.52 + c * 0.22 + ta * 0.36 + tb * 0.28 + tc * 0.3 + gr * 0.07
            # gentle curved trowel sweeps
            sweep = math.sin((v * 2.0 + 0.28 * math.sin((u * 1.0 + a * 0.5) * TAU) + a * 1.3) * TAU)
            t += sweep * 0.05
            col = grad3(shadow, base, light, t)
            # ochre warmth in low/mid areas and cool grey in shadow pockets
            ochre_w = smoothstep(0.45, 0.2, t) * (0.35 + 0.35 * wm)
            col = mix3(col, ochre, ochre_w * 0.55)
            cool_w = smoothstep(0.42, 0.18, 0.5 + b + a * 0.5) * 0.35
            col = mix3(col, cool, cool_w * 0.4)
            # delicate trowel polish highlights
            polish = smoothstep(0.58, 0.8, trowel_c[idx]) * (1.0 - smoothstep(0.8, 0.95, trowel_c[idx]))
            col = (col[0] + 7.0 * polish, col[1] + 6.0 * polish, col[2] + 5.0 * polish)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 4. stone_hearth.png — flagstone / slate hearth tiles (3 x 3, staggered bond)
# ---------------------------------------------------------------------------

def build_stone_hearth():
    warp_x = fbm(3, 3, 2, 4101)
    warp_y = fbm(3, 3, 2, 4201)
    mott = fbm(3, 3, 4, 4301)
    strata_a = fbm(2, 12, 3, 4401)
    strata_b = fbm(10, 2, 2, 4501)
    fine = fbm(12, 12, 3, 4601)
    speck = fbm(24, 24, 2, 4701)
    mortar_n = fbm(8, 8, 3, 4801)

    rows = 3
    cols = 3
    row_h = SIZE / rows
    col_w = SIZE / cols
    offsets = (0.0, 0.5, 0.28)
    tones = [
        (rgb(91, 89, 86), rgb(138, 131, 121)),
        (rgb(83, 86, 88), rgb(128, 127, 123)),
        (rgb(98, 93, 86), rgb(148, 139, 126)),
        (rgb(86, 83, 79), rgb(131, 124, 114)),
        (rgb(101, 97, 91), rgb(152, 143, 131)),
        (rgb(80, 83, 85), rgb(126, 123, 117)),
        (rgb(94, 90, 84), rgb(142, 134, 122)),
        (rgb(88, 87, 84), rgb(136, 131, 122)),
        (rgb(97, 92, 87), rgb(146, 136, 124)),
    ]
    mortar_dark = rgb(50, 45, 40)
    mortar_light = rgb(79, 70, 59)
    hi_col = rgb(201, 192, 176)

    out = bytearray(N * 3)
    for y in range(SIZE):
        by = y * SIZE
        for x in range(SIZE):
            idx = by + x
            xw = (x + (warp_x[idx] - 0.5) * 9.0) % SIZE
            yw = (y + (warp_y[idx] - 0.5) * 7.0) % SIZE
            r = int(yw / row_h) % rows
            ry = yw - math.floor(yw / row_h) * row_h
            xs = (xw + offsets[r] * col_w) % SIZE
            c_abs = math.floor(xs / col_w)
            c = c_abs % cols
            cx = xs - c_abs * col_w
            dy = min(ry, row_h - ry)
            dx = min(cx, col_w - cx)
            d = min(dx, dy)

            # per-stone noise offsets (decorrelates stones; pattern stays tileable)
            ox = int(hash01(r, c, 3) * SIZE)
            oy = int(hash01(r, c, 7) * SIZE)
            ii = ((y + oy) % SIZE) * SIZE + ((x + ox) % SIZE)
            mt = mott[ii]
            sa = strata_a[ii]
            sb = strata_b[ii]
            fn = fine[ii]
            sp = speck[ii]
            mn = mortar_n[idx]

            dark, light = tones[(r * cols + c) % len(tones)]
            tone_shift = (hash01(r, c, 17) - 0.5) * 0.12
            t = 0.48 + (mt - 0.5) * 0.72 + (sa - 0.5) * 0.44 + (sb - 0.5) * 0.2 + (fn - 0.5) * 0.22 + tone_shift
            col = grad3(dark, mix3(dark, light, 0.55), light, t)
            # slate strata lines, cleft-like shading
            cleft = (0.5 + 0.5 * math.sin((sa * 3.2 + sb * 1.4 + fn * 0.6 + (r + c) * 0.37) * TAU))
            col = mix3(col, mix3(dark, rgb(56, 56, 56), 0.4), (1.0 - smoothstep(0.05, 0.45, cleft)) * 0.22)
            # mineral flecks (soft, anti-aliased; kept gentle so no pixel-like speckle appears)
            fleck = smoothstep(0.64, 0.82, sp) * (1.0 - smoothstep(0.82, 0.95, sp))
            col = (col[0] + 12.0 * fleck, col[1] + 11.5 * fleck, col[2] + 10.0 * fleck)
            pit = smoothstep(0.34, 0.15, sp) * 0.16
            col = mix3(col, rgb(58, 55, 51), pit)

            # bevel: top/left edges catch light, bottom/right edges fall into shadow
            top_e = 1.0 - smoothstep(4.0, 12.0, ry)
            left_e = 1.0 - smoothstep(4.0, 11.0, cx)
            bot_e = 1.0 - smoothstep(4.0, 15.0, row_h - ry)
            right_e = 1.0 - smoothstep(4.0, 14.0, col_w - cx)
            edge_hi = clamp(smoothstep(4.5, 7.5, ry) * top_e + smoothstep(4.5, 7.5, cx) * left_e * 0.75)
            edge_sh = clamp(bot_e * smoothstep(3.0, 6.0, row_h - ry) + right_e * smoothstep(3.0, 6.0, col_w - cx) * 0.75)
            col = mix3(col, hi_col, edge_hi * 0.26)
            col = (col[0] * (1.0 - 0.26 * edge_sh), col[1] * (1.0 - 0.26 * edge_sh), col[2] * (1.0 - 0.26 * edge_sh))

            # mortar mask: soft, slightly wider at corners
            half = 4.6
            mortar = 1.0 - smoothstep(half - 1.6, half + 2.4, d)
            if mortar > 0.0:
                mcol = mix3(mortar_dark, mortar_light, clamp(mn * 1.1 - 0.05))
                # dark inner edge of mortar for depth
                inner = 1.0 - smoothstep(half - 2.0, half + 0.3, d)
                mcol = mix3(mcol, mortar_dark, inner * 0.35)
                col = mix3(col, mcol, mortar)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 5. awning_fabric.png — cream / terracotta stripes with subtle woven shading
# ---------------------------------------------------------------------------

def build_awning_fabric():
    stripes = 6
    sw = SIZE / stripes
    slub_h = fbm(2, 36, 2, 5101)
    slub_v = fbm(36, 2, 2, 5201)
    fold_n = fbm(2, 2, 3, 5301)
    fine_n = fbm(8, 8, 2, 5401)

    cream_sh = rgb(222, 201, 170)
    cream = rgb(243, 231, 211)      # #f3e7d3
    cream_hi = rgb(252, 244, 231)
    terra_sh = rgb(170, 96, 44)
    terra = rgb(201, 122, 61)       # #c97a3d
    terra_hi = rgb(224, 153, 92)
    seam_col = rgb(118, 82, 53)

    out = bytearray(N * 3)
    for y in range(SIZE):
        v = y / SIZE
        by = y * SIZE
        for x in range(SIZE):
            idx = by + x
            u = x / SIZE
            sf = x / sw
            stripe = int(math.floor(sf)) % stripes
            su = sf - math.floor(sf)
            d_edge = min(su, 1.0 - su) * sw

            # woven shading: warp/weft threads + plain-weave over/under + slubs
            warp = math.sin(x * TAU * 96.0 / SIZE)
            weft = math.sin(y * TAU * 96.0 / SIZE)
            plain = math.sin(x * TAU * 48.0 / SIZE + 0.4) * math.sin(y * TAU * 48.0 / SIZE + 0.4)
            weave = warp * 0.42 + weft * 0.46 + plain * 0.28
            sh = slub_h[idx] - 0.5
            sv = slub_v[idx] - 0.5
            fn = fold_n[idx] - 0.5
            # gentle vertical drape folds (periodic)
            fold = math.sin((u * 3.0 + 0.22 * math.sin(v * TAU) + fn * 0.55) * TAU)
            shade = 0.5 + weave * 0.075 + sh * 0.28 + sv * 0.16 + fn * 0.5 + fold * 0.085
            # subtle chromatic weave: alternate warm/cool thread tint
            warm_thread = warp * 0.012 - weft * 0.01

            if stripe % 2 == 0:
                col = grad3(cream_sh, cream, cream_hi, shade)
                col = (col[0] + warm_thread * 50.0, col[1] + warm_thread * 22.0, col[2] - warm_thread * 20.0)
            else:
                col = grad3(terra_sh, terra, terra_hi, shade + (plain * 0.04))
                col = (col[0] + warm_thread * 55.0, col[1] + warm_thread * 25.0, col[2] + warm_thread * 10.0)

            # sewn stripe seam: soft shadow + tiny highlight just inside each edge
            seam = 1.0 - smoothstep(0.7, 2.6, d_edge)
            col = mix3(col, seam_col, seam * 0.22)
            hi = smoothstep(1.6, 3.0, d_edge) * (1.0 - smoothstep(3.0, 4.6, d_edge))
            col = (col[0] + 10.0 * hi, col[1] + 9.0 * hi, col[2] + 8.0 * hi)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 6. banner_cloth.png — muted teal/moss heavy twill cloth, gentle folds, no text
# ---------------------------------------------------------------------------

def build_banner_cloth():
    fold_a = fbm(2, 2, 3, 6101)
    fold_b = fbm(1, 3, 2, 6201)
    mott = fbm(3, 3, 4, 6301)
    slub_h = fbm(3, 40, 2, 6401)
    slub_v = fbm(40, 3, 2, 6501)
    fuzz = fbm(40, 40, 2, 6601)

    shadow = rgb(27, 52, 50)
    deep = rgb(40, 74, 69)
    base = rgb(49, 91, 85)          # muted teal / moss
    light = rgb(79, 121, 107)
    highlight = rgb(105, 143, 123)
    oliv = rgb(77, 104, 86)
    warp_dark = rgb(24, 46, 44)

    out = bytearray(N * 3)
    for y in range(SIZE):
        v = y / SIZE
        by = y * SIZE
        for x in range(SIZE):
            idx = by + x
            u = x / SIZE
            fa = fold_a[idx] - 0.5
            fb = fold_b[idx] - 0.5
            mt = mott[idx] - 0.5
            sh = slub_h[idx] - 0.5
            sv = slub_v[idx] - 0.5
            fz = fuzz[idx] - 0.5

            # two gentle vertical drape folds + large soft variation
            fold1 = math.sin((u * 2.0 + 0.26 * math.sin(v * TAU) + fa * 0.7) * TAU)
            fold2 = math.sin((u * 5.0 - 0.2 * math.sin(v * TAU * 2.0 + 0.7) + fb * 0.9) * TAU)
            fold = fold1 * 0.65 + fold2 * 0.35

            # heavy diagonal twill: ribs running diagonally + warp/weft modulation
            twill = math.sin((x + y) * TAU * 64.0 / SIZE + 0.55 * math.sin(y * TAU * 32.0 / SIZE))
            twill2 = math.sin((x - y) * TAU * 96.0 / SIZE + fa * 2.0)
            warp = math.sin(x * TAU * 96.0 / SIZE)
            weft = math.sin(y * TAU * 96.0 / SIZE)
            weave = twill * 0.52 + twill2 * 0.2 + warp * 0.16 + weft * 0.2

            t = 0.5 + fold * 0.135 + weave * 0.075 + mt * 0.42 + sh * 0.14 + sv * 0.1 + fz * 0.08
            if t < 0.5:
                col = mix3(shadow, base, smoothstep(0.02, 0.5, t) ** 0.9)
                col = mix3(col, deep, 0.3)
            else:
                col = mix3(base, light, smoothstep(0.5, 0.84, t))
                col = mix3(col, highlight, smoothstep(0.84, 1.0, t) * 0.75)

            # olive/moss warmth on highlighted fold crests
            crest = clamp(fold * 0.5 + 0.5) * smoothstep(0.52, 0.85, t)
            col = mix3(col, oliv, crest * 0.22)
            # twill groove darkening
            groove = smoothstep(0.55, 0.95, 1.0 - (0.5 + 0.5 * twill))
            col = mix3(col, warp_dark, groove * 0.2)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 7. parchment.png — smooth warm aged paper, soft stains/fibres, no text
# ---------------------------------------------------------------------------

def build_parchment():
    m_large = fbm(2, 2, 4, 7101)
    m_mid = fbm(4, 4, 3, 7201)
    stains = fbm(3, 2, 3, 7301)
    fibre_h = fbm(5, 44, 2, 7401)
    fibre_v = fbm(44, 5, 2, 7501)
    grain = fbm(20, 20, 2, 7601)
    crease_n = fbm(2, 3, 2, 7701)

    shadow = rgb(194, 165, 119)
    tea = rgb(216, 189, 148)
    base = rgb(231, 211, 171)
    light = rgb(243, 229, 200)
    stain_col = rgb(177, 140, 94)
    fiber_col = rgb(197, 170, 128)

    # foxing spots: deterministic, wrapped gaussians (very soft)
    spots = []
    rng = random.Random(7777)
    for i in range(14):
        spots.append((rng.random() * SIZE, rng.random() * SIZE, 3.0 + rng.random() * 9.0,
                      0.08 + rng.random() * 0.12, rng.random()))

    out = bytearray(N * 3)
    for y in range(SIZE):
        v = y / SIZE
        by = y * SIZE
        for x in range(SIZE):
            idx = by + x
            u = x / SIZE
            a = m_large[idx] - 0.5
            b = m_mid[idx] - 0.5
            st = stains[idx] - 0.5
            fh = fibre_h[idx] - 0.5
            fv = fibre_v[idx] - 0.5
            gr = grain[idx] - 0.5
            cn = crease_n[idx] - 0.5

            # broad soft folds (only two creases per tile, heavily softened)
            cu = (u * 2.0 + 0.03 * math.sin(v * TAU) + cn * 0.05) % 1.0
            cu = cu - math.floor(cu)
            cv = (v * 2.0 + 0.025 * math.sin(u * TAU + 0.6) + cn * 0.04) % 1.0
            cv = cv - math.floor(cv)
            crease = math.exp(-((min(cu, 1.0 - cu) * SIZE / 10.0) ** 2)) * 0.55
            crease += math.exp(-((min(cv, 1.0 - cv) * SIZE / 11.0) ** 2)) * 0.4

            t = 0.5 + a * 0.52 + b * 0.4 + st * 0.24 + fh * 0.045 + fv * 0.028 + gr * 0.055 - crease * 0.06
            col = grad3(shadow, base, light, t)
            # warm tea ageing in areas and in soft, well-distributed stains
            tea_w = smoothstep(0.42, 0.16, 0.5 + a * 0.7 + st * 0.6)
            col = mix3(col, tea, tea_w * 0.38)
            stain_w = smoothstep(0.12, 0.34, st + a * 0.3 + b * 0.2)
            col = mix3(col, stain_col, stain_w * 0.3)

            # fine fibres: very faint horizontal + vertical paper fibres
            line_h = smoothstep(0.62, 0.84, fibre_h[idx]) - smoothstep(0.66, 0.88, fibre_v[idx])
            col = mix3(col, fiber_col, clamp(line_h) * 0.12)
            # dark crease valley with soft highlight beside it
            col = (col[0] * (1.0 - crease * 0.055), col[1] * (1.0 - crease * 0.06), col[2] * (1.0 - crease * 0.065))

            # foxing spots
            for sx, sy, sr, sa, sd in spots:
                dx = (x - sx + SIZE * 0.5) % SIZE - SIZE * 0.5
                dy = (y - sy + SIZE * 0.5) % SIZE - SIZE * 0.5
                r2 = (dx * dx + dy * dy) / (sr * sr)
                if r2 < 5.0:
                    w = math.exp(-r2 * 1.4) * sa
                    col = mix3(col, stain_col if sd > 0.25 else shadow, w)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# 8. brass_brushed.png — subtle brushed brass, seamless, lines along X
# ---------------------------------------------------------------------------

def build_brass_brushed():
    line_a = fbm(2, 128, 3, 8101)
    line_b = fbm(3, 64, 2, 8201)
    line_c = fbm(1, 32, 2, 8301)
    cloud = fbm(2, 2, 3, 8401)
    micro = fbm(16, 64, 2, 8501)
    patch = fbm(4, 4, 2, 8601)

    dark = rgb(162, 123, 61)
    shade = rgb(186, 146, 78)
    base = rgb(201, 157, 85)        # brass
    light = rgb(222, 182, 113)
    highlight = rgb(239, 205, 146)

    out = bytearray(N * 3)
    for y in range(SIZE):
        by = y * SIZE
        for x in range(SIZE):
            idx = by + x
            a = line_a[idx] - 0.5
            b = line_b[idx] - 0.5
            c = line_c[idx] - 0.5
            cl = cloud[idx] - 0.5
            mi = micro[idx] - 0.5
            pa = patch[idx] - 0.5

            # fine directional brushing lines + gentle large-scale sheen
            t = 0.5 + a * 0.52 + b * 0.4 + c * 0.24 + cl * 0.3 + mi * 0.2 + pa * 0.14
            if t < 0.5:
                col = grad3(dark, base, base, 0.5 + t * 0.45)
            else:
                col = grad3(base, base, light, smoothstep(0.5, 0.86, t))
                col = mix3(col, highlight, smoothstep(0.86, 1.0, t) * 0.55)
            # subtle cool/warm brushing variation
            temp = (a * -10.0 + b * 6.0 + cl * 8.0)
            col = (col[0] + temp * 0.35, col[1] + temp * 0.12, col[2] - temp * 0.28)
            put(out, idx, col)
    return out


# ---------------------------------------------------------------------------
# registry / driver
# ---------------------------------------------------------------------------

TEXTURES = [
    ("wood_floor", build_wood_floor, "Warm oak floor planks (5 seamless rows, knots, bevel seams)"),
    ("wood_walnut", build_wood_walnut, "Rich dark walnut grain for shelves and furniture"),
    ("plaster_wall", build_plaster_wall, "Warm cream/ochre hand-troweled plaster"),
    ("stone_hearth", build_stone_hearth, "Staggered slate flagstone hearth tiles"),
    ("awning_fabric", build_awning_fabric, "Cream #f3e7d3 / terracotta #c97a3d striped woven awning"),
    ("banner_cloth", build_banner_cloth, "Muted teal/moss heavy twill cloth with gentle folds"),
    ("parchment", build_parchment, "Smooth warm aged paper with soft stains/fibres"),
    ("brass_brushed", build_brass_brushed, "Subtle horizontally brushed brass"),
]


def main(argv=None):
    here = Path(__file__).resolve()
    repo_root = here.parents[2]
    default_out = repo_root / "assets" / "game" / "v2" / "textures"
    ap = argparse.ArgumentParser(description="Generate 512x512 seamless PBR textures (pure stdlib).")
    ap.add_argument("--out", default=str(default_out), help="output directory")
    ap.add_argument("--only", default="", help="comma-separated texture names")
    ap.add_argument("--level", type=int, default=9, help="zlib compression level")
    args = ap.parse_args(argv)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    only = {s.strip() for s in args.only.split(",") if s.strip()}
    total_bytes = 0
    t_all = time.time()
    for name, builder, desc in TEXTURES:
        if only and name not in only:
            continue
        t0 = time.time()
        pixels = builder()
        if len(pixels) != N * 3:
            raise RuntimeError("%s: unexpected buffer size %d" % (name, len(pixels)))
        png = encode_png(pixels, SIZE, SIZE, args.level)
        w, h, bd, ct, decoded = validate_png(png)
        if (w, h, bd, ct) != (SIZE, SIZE, 8, 2) or decoded != pixels:
            raise RuntimeError("%s: PNG validation round-trip failed" % name)
        path = out_dir / (name + ".png")
        path.write_bytes(png)
        total_bytes += len(png)
        # report mean colour and min/max luma
        step = 37
        rs = gs = bs = 0
        cnt = 0
        lo = 999.0
        hi = 0.0
        for i in range(0, N, step):
            r, g, b = pixels[i * 3], pixels[i * 3 + 1], pixels[i * 3 + 2]
            rs += r
            gs += g
            bs += b
            cnt += 1
            luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
            lo = min(lo, luma)
            hi = max(hi, luma)
        print("%-14s %4dx%-4d RGB8  %7d B  mean rgb=(%3d,%3d,%3d)  luma %3.0f..%3.0f  %.1fs  %s" % (
            name + ".png", w, h, len(png), rs / cnt, gs / cnt, bs / cnt, lo, hi, time.time() - t0, desc))
    print("\nWrote %d texture(s) → %s" % (len([t for t in TEXTURES if not only or t[0] in only]), out_dir))
    print("Total PNG payload: %.2f MB (%d bytes) in %.1fs" % (total_bytes / 1024 / 1024, total_bytes, time.time() - t_all))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # noqa: BLE001
        print("ERROR:", exc, file=sys.stderr)
        raise
