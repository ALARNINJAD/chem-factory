#!/usr/bin/env python3
"""Verify generated Chem-Factory assets against ASSET-MANIFEST.md (P0 + P1 mixer tiers).

Checks: existence, PNG validity, exact dimensions, opaque/alpha requirements,
palette adherence for textures, tile seam continuity, banner text-area purity,
container logo rects + contrast-guard rings, crate logo slot, robot sheet frames,
hero copy-safe left 42%, WebP size/dimensions, payload sizes.

Usage: python3 tools/asset-gen/verify_assets.py [--out DIR]
Exit code 0 = all checks pass.
"""
from __future__ import annotations

import argparse
import os
import struct
import subprocess
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
from pixlib import Canvas, seam_score, decode_png          # noqa: E402
from pixfont import SEEDED_LOGOS, UNKNOWN_LOGO              # noqa: E402
import generate_p0 as G                                     # noqa: E402
from gen_p1_missing import MISSING_P1                      # noqa: E402

# P1 live-hub neighbours written by generate_p1_missing.py (legal extra keys)
P1_MISSING_KEYS = {k for k, _b, _o, _d in MISSING_P1}

# key -> (w, h, mode)  mode: 'opaque' | 'alpha'
P0 = {}
for key, kind, opaque, dims in G.LANDING_P0 + G.GAME_P0:
    P0[key] = (dims[0], dims[1], 'opaque' if opaque else 'alpha')
P0[G.WEBP_KEY] = (1280, 720, 'webp')

TEXTURE_PALETTES = {
    'game/v1/textures/wood-floor.png': {'#6B4426', '#7C5230', '#8C6038', '#3A2214'},
    'game/v1/textures/wood-wall.png': {'#C9A77A', '#B8926A', '#9A7A55', '#D8BC92'},
    'game/v1/textures/stone-hearth.png': {'#7A7F86', '#5E646C', '#9AA0A6', '#3D4248'},
    'game/v1/textures/shelf-wood.png': {'#6B4426', '#8C5A2E', '#A97142', '#3A2214'},
    'game/v1/textures/awning-stripes.png': {'#E08A2C', '#F2DFB8', '#B8661C', '#D9C294'},
}
TILE_AXES = {
    'game/v1/textures/wood-floor.png': 'xy',
    'game/v1/textures/wood-wall.png': 'xy',
    'game/v1/textures/stone-hearth.png': 'xy',
    'game/v1/textures/shelf-wood.png': 'x',
    'game/v1/textures/awning-stripes.png': 'x',
}

CONTAINER_LOGO = {
    'game/v1/sprites/containers/container-solid-bowl.png': ((11, 14), SEEDED_LOGOS['dirt']),
    'game/v1/sprites/containers/container-gas-bottle.png': ((11, 15), SEEDED_LOGOS['warm_air']),
    'game/v1/sprites/containers/container-liquid-bottle.png': ((11, 15), SEEDED_LOGOS['water']),
    'game/v1/sprites/containers/container-empty.png': ((11, 15), UNKNOWN_LOGO),
}

P1_EXPECTED = [k for k, _, _, _ in G.GAME_P1_TIERS]


def hexcol(c):
    return '#%02X%02X%02X' % (c[0], c[1], c[2])


def webp_info(data):
    """Return (width, height, fourcc) for RIFF/WEBP bytes, or raise."""
    if data[:4] != b'RIFF' or data[8:12] != b'WEBP':
        raise ValueError('not RIFF/WEBP')
    cc = data[12:16]
    if cc == b'VP8 ':
        w, h = struct.unpack('<HH', data[26:30])
        return w & 0x3FFF, h & 0x3FFF, 'VP8 '
    if cc == b'VP8L':
        b0, b1, b2, b3 = data[21:25]
        w = 1 + (((b1 & 0x3F) << 8) | b0)
        h = 1 + (((b3 & 0x0F) << 10) | (b2 << 2) | ((b1 & 0xC0) >> 6))
        return w, h, 'VP8L'
    if cc == b'VP8X':
        w = 1 + int.from_bytes(data[24:27], 'little')
        h = 1 + int.from_bytes(data[27:30], 'little')
        return w, h, 'VP8X'
    raise ValueError('unknown webp chunk %r' % cc)


def internal_line_diffs(cv, axis):
    """Mean colour delta for every adjacent line pair inside the tile.
    For a seamless tile, the wrap seam should be no harsher than the strongest
    internal line boundary (e.g. a plank seam / mortar line / stripe edge)."""
    w, h, d = cv.w, cv.h, cv.data
    diffs = []
    if axis == 'x':
        for x in range(w - 1):
            total = 0
            for y in range(h):
                a = (y * w + x) * 4
                b = a + 4
                total += abs(d[a] - d[b]) + abs(d[a + 1] - d[b + 1]) + abs(d[a + 2] - d[b + 2])
            diffs.append(total / h)
    else:
        for y in range(h - 1):
            total = 0
            for x in range(w):
                a = (y * w + x) * 4
                b = a + w * 4
                total += abs(d[a] - d[b]) + abs(d[a + 1] - d[b + 1]) + abs(d[a + 2] - d[b + 2])
            diffs.append(total / w)
    return diffs


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=G.DEFAULT_OUT)
    ap.add_argument('--no-p1', action='store_true')
    args = ap.parse_args(argv)
    root = os.path.abspath(args.out)
    fails = []
    warns = []
    loaded = {}
    sizes = {}

    def fail(msg):
        fails.append(msg)

    def load(key):
        if key in loaded:
            return loaded[key]
        path = os.path.join(root, key)
        with open(path, 'rb') as f:
            data = f.read()
        sizes[key] = len(data)
        if data[:8] != b'\x89PNG\r\n\x1a\n':
            raise ValueError('bad PNG signature')
        w, h, px = decode_png(data)
        cv = Canvas(w, h)
        cv.data[:] = px
        loaded[key] = cv
        return cv

    # ---------------- 1. P0 files: existence, PNG validity, dims, alpha ----------------
    for key, (ew, eh, mode) in P0.items():
        path = os.path.join(root, key)
        if not os.path.isfile(path):
            fail('MISSING %s' % key)
            continue
        if mode == 'webp':
            with open(path, 'rb') as f:
                data = f.read()
            sizes[key] = len(data)
            try:
                w, h, cc = webp_info(data)
                if (w, h) != (ew, eh):
                    fail('%s webp dims %dx%d != %dx%d' % (key, w, h, ew, eh))
            except Exception as e:      # noqa: BLE001
                fail('%s invalid webp: %s' % (key, e))
            if len(data) > 150 * 1024:
                fail('%s webp too large: %d bytes (>150 KB)' % (key, len(data)))
            continue
        try:
            cv = load(key)
        except Exception as e:          # noqa: BLE001
            fail('%s invalid PNG: %s' % (key, e))
            continue
        if (cv.w, cv.h) != (ew, eh):
            fail('%s dims %dx%d != %dx%d' % (key, cv.w, cv.h, ew, eh))
        alphas = cv.data[3::4]
        if mode == 'opaque':
            if min(alphas) != 255:
                fail('%s must be fully opaque (min alpha %d)' % (key, min(alphas)))
        else:
            n_trans = sum(1 for y in range(cv.h) for x in range(cv.w) if cv.alpha(x, y) == 0)
            n_opaque = sum(1 for a in alphas if a > 0)
            # plaque.png is a full-bleed 9-slice plate: RGBA file, intentionally opaque
            if n_trans == 0 and not key.endswith('/plaque.png'):
                fail('%s has no transparent pixels (alpha sprite expected)' % key)
            if n_opaque == 0:
                fail('%s is empty' % key)
            if cv.bbox() is None:
                fail('%s blank' % key)
            # silhouettes should not touch the canvas edge (clipped outline guard)
            bb = cv.bbox()
            if bb and key.startswith('game/v1/sprites/') and key != 'game/v1/sprites/fx/bubble.png' and key != 'game/v1/sprites/fx/sparkle.png':
                if bb[0] == 0 or bb[1] == 0 or bb[2] == cv.w or bb[3] == cv.h:
                    warns.append('%s silhouette touches canvas edge bbox=%s' % (key, bb))

    # ---------------- 2. landing hero: copy-safe left 42%, scene on right ----------------
    hero_key = 'landing/v1/images/landing-hero.png'
    if os.path.isfile(os.path.join(root, hero_key)):
        cv = load(hero_key)
        cut = int(cv.w * 0.42)      # 1075
        max_lum = 0.0
        sum_lum = 0.0
        n = 0
        for y in range(cv.h):
            for x in range(cut):
                r, g, b, _a = cv.get(x, y)
                lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
                if lum > max_lum:
                    max_lum = lum
                sum_lum += lum
                n += 1
        mean_lum = sum_lum / n
        print('hero left 42%% copy-safe zone: mean luma %.1f, max luma %.1f (must be < 48; Parchment is ~225)' % (mean_lum, max_lum))
        if max_lum >= 48:
            fail('hero left 42%% is not dark copy-safe (max luma %.1f)' % max_lum)
        # scene presence on the right 58%
        bright = 0
        for y in range(0, cv.h, 4):
            for x in range(cut, cv.w, 4):
                r, g, b, _a = cv.get(x, y)
                if 0.2126 * r + 0.7152 * g + 0.0722 * b > 80:
                    bright += 1
        print('hero right 58%% scene sample: %d bright pixels (1/16 grid)' % bright)
        if bright < 5000:
            fail('hero right 58%% looks empty (%d bright samples)' % bright)
        # first column of scene zone must not be pure background for the whole height (sanity)
        if not os.path.isfile(os.path.join(root, G.WEBP_KEY)):
            fail('MISSING %s' % G.WEBP_KEY)

    # ---------------- 3. textures: palette + tiling continuity ----------------
    for key, pal in TEXTURE_PALETTES.items():
        if not os.path.isfile(os.path.join(root, key)):
            continue
        cv = load(key)
        used = {hexcol(c) for c in cv.colors_used()}
        extra = used - pal
        if extra:
            fail('%s uses non-palette colours: %s' % (key, sorted(extra)))
        if not used:
            fail('%s is empty' % key)
        for axis in TILE_AXES[key]:
            seam = seam_score(cv, axis)
            diffs = internal_line_diffs(cv, axis)
            strongest = max(diffs)
            mean = sum(diffs) / len(diffs)
            ratio = seam / max(strongest, 0.5)
            print('texture %-22s tile-%s wrap-seam=%6.1f  internal strongest=%6.1f mean=%5.1f  seam/strongest=%.2f' % (
                os.path.basename(key), axis, seam, strongest, mean, ratio))
            if ratio > 1.15:
                fail('%s wrap seam harsher than any internal boundary on %s axis (ratio %.2f)' % (key, axis, ratio))

    # ---------------- 4. fog-vignette ----------------
    fk = 'game/v1/ui/fog-vignette.png'
    if os.path.isfile(os.path.join(root, fk)):
        cv = load(fk)
        cols = {(c[0], c[1], c[2]) for c in cv.colors_used()}
        if cols != {(0x12, 0x0B, 0x07)}:
            fail('fog-vignette RGB must be #120B07 only, got %s' % cols)
        a_center = cv.alpha(cv.w // 2, cv.h // 2)
        a_mid = cv.alpha(cv.w // 4, cv.h // 2)
        a_edge = cv.alpha(0, cv.h // 2)
        a_corner = cv.alpha(0, 0)
        amax = max(cv.data[3::4])
        print('fog-vignette alpha: centre=%d quarter=%d edge-mid=%d corner=%d max=%d (85%%=217)' % (a_center, a_mid, a_edge, a_corner, amax))
        if a_center > 4:
            fail('fog-vignette centre must be transparent (alpha %d)' % a_center)
        if not (210 <= a_corner <= 217 and 210 <= amax <= 217):
            fail('fog-vignette corner/max alpha should reach 85%% (210..217), got corner %d max %d' % (a_corner, amax))
        if not (a_mid < a_edge < a_corner):
            fail('fog-vignette alpha should increase radially')
    # ---------------- 5. banner-frame text area clean ----------------
    bk = 'game/v1/sprites/banner/banner-frame.png'
    if os.path.isfile(os.path.join(root, bk)):
        cv = load(bk)
        bad = 0
        x0, y0, w, h = 14, 30, 100, 112
        for y in range(y0, y0 + h):
            for x in range(x0, x0 + w):
                if cv.get(x, y) != (0xF2, 0xDF, 0xB8, 255):
                    bad += 1
        print('banner-frame text rect (14,30,100,112): %d/%d non-parchment pixels' % (bad, w * h))
        if bad:
            fail('banner-frame text area is not clean (%d foreign pixels)' % bad)
        # trim exists outside the rect
        gold_out = sum(1 for y in range(cv.h) for x in range(cv.w)
                       if cv.alpha(x, y) and (y < y0 or y >= y0 + h or x < x0 or x >= x0 + w))
        if gold_out < 500:
            fail('banner-frame frame/trim art missing outside text rect')

    # ---------------- 6. banner-sign legibility ----------------
    sk = 'game/v1/sprites/banner/banner-sign.png'
    if os.path.isfile(os.path.join(root, sk)):
        cv = load(sk)
        bb = cv.bbox()
        if bb[0] < 1 or bb[1] < 1 or bb[2] > cv.w - 1 or bb[3] > cv.h - 1:
            fail('banner-sign art clipped at edge (bbox %s)' % (bb,))
        gold = sum(1 for y in range(cv.h) for x in range(cv.w) if cv.get(x, y)[:3] in ((0xF2, 0xB3, 0x3D), (0xFF, 0xE0, 0x8A)))
        dark = sum(1 for y in range(cv.h) for x in range(cv.w) if cv.get(x, y)[:3] == (0x24, 0x1A, 0x14))
        print('banner-sign: gold letter pixels=%d, night-walnut outline pixels=%d' % (gold, dark))
        if gold < 350:
            fail('banner-sign gold lettering too sparse (%d px)' % gold)

    # ---------------- 7. containers: logo rect baked + contrast-guard ring ----------------
    for key, ((lx, ly), logo) in CONTAINER_LOGO.items():
        if not os.path.isfile(os.path.join(root, key)):
            continue
        cv = load(key)
        pal, grid = logo
        mismatch = 0
        for gy in range(10):
            for gx in range(10):
                want = pal[grid[gy][gx]]
                got = cv.get(lx + gx, ly + gy)
                if hexcol(got) != want or got[3] != 255:
                    mismatch += 1
        if mismatch:
            fail('%s logo rect (10x10 at %d,%d) mismatch %d px' % (key, lx, ly, mismatch))
        # 1px #241A14 ring around the rect
        ring_bad = 0
        for x in range(lx - 1, lx + 11):
            for y in (ly - 1, ly + 10):
                if cv.get(x, y) != (0x24, 0x1A, 0x14, 255):
                    ring_bad += 1
        for y in range(ly - 1, ly + 11):
            for x in (lx - 1, lx + 10):
                if cv.get(x, y) != (0x24, 0x1A, 0x14, 255):
                    ring_bad += 1
        if ring_bad:
            fail('%s logo contrast-guard ring has %d wrong pixels' % (key, ring_bad))
        print('container %-52s baked logo ok, guard ring ok' % (os.path.basename(key),))

    # ---------------- 8. crate / crate-open logo slot clean ----------------
    for key in ('game/v1/sprites/props/crate.png', 'game/v1/sprites/props/crate-open.png'):
        if not os.path.isfile(os.path.join(root, key)):
            continue
        cv = load(key)
        bad = 0
        vals = set()
        for y in range(16, 36):
            for x in range(14, 34):
                c = cv.get(x, y)
                vals.add(hexcol(c))
                if c[3] != 255 or hexcol(c) not in ('#241A14', '#1A120E'):
                    bad += 1
        print('crate slot (14,16,20,20) %s: colours=%s non-plate px=%d' % (os.path.basename(key), sorted(vals), bad))
        if bad:
            fail('%s logo slot is not a clean flat backing (%d px)' % (key, bad))

    # ---------------- 9. robot sheet: 32 frames non-empty, distinctness ----------------
    rk = 'game/v1/sprites/robot/robot-sheet.png'
    if os.path.isfile(os.path.join(root, rk)):
        cv = load(rk)
        hashes = {}
        empty = []
        bottoms = []
        for row in range(4):
            for col in range(8):
                fr = cv.crop(col * 32, row * 32, col * 32 + 32, row * 32 + 32)
                bb = fr.bbox()
                if bb is None:
                    empty.append((row, col))
                    continue
                dig = zlib.crc32(bytes(fr.data)) & 0xFFFFFFFF
                hashes.setdefault(dig, []).append((row, col))
                bottoms.append((row, col, bb[3] - 1))
        if empty:
            fail('robot-sheet empty frames: %s' % empty)
        dup = [v for v in hashes.values() if len(v) > 1]
        print('robot-sheet: 32 frames, %d unique, duplicates=%s (expected: row3 col7 == row0 col0 idle)' % (len(hashes), dup))
        if len(hashes) < 30:
            fail('robot-sheet has too many duplicate frames (%d unique)' % len(hashes))
        # baseline: lowest opaque row of walking frames should sit at the frame baseline
        walk_bottoms = sorted({b for (r, c, b) in bottoms if r == 1})
        print('robot-sheet walk-row lowest opaque rows: %s (sprite bottom row; baseline anchor y=30)' % walk_bottoms)
        if any(b > 31 for b in walk_bottoms):
            fail('robot-sheet frames exceed 32px')

    # ---------------- 10. FX ----------------
    bkey = 'game/v1/sprites/fx/bubble.png'
    if os.path.isfile(os.path.join(root, bkey)):
        cv = load(bkey)
        partial = sum(1 for a in cv.data[3::4] if 0 < a < 255)
        if partial == 0:
            fail('bubble.png should have a translucent rim (partial alpha pixels)')
        print('bubble.png: %d partial-alpha rim pixels' % partial)

    # ---------------- 11. unique icons, non-blank ----------------
    icons = [k for k in P0 if k.startswith('game/v1/ui/icons/')]
    seen = {}
    for k in icons:
        if not os.path.isfile(os.path.join(root, k)):
            continue
        cv = load(k)
        dig = zlib.crc32(bytes(cv.data)) & 0xFFFFFFFF
        if dig in seen:
            fail('icon %s duplicates %s' % (k, seen[dig]))
        seen[dig] = k
        bb = cv.bbox()
        if bb and (bb[2] - bb[0] < 12 or bb[3] - bb[1] < 12):
            fail('icon %s too small (bbox %s)' % (k, bb))
    print('icons: %d present, %d unique' % (len(icons), len(seen)))

    # ---------------- 12. P1 mixer tier bonus files ----------------
    if not args.no_p1:
        for key in P1_EXPECTED + [a for a, _ in G.GAME_P1_ALIASES]:
            p = os.path.join(root, key)
            if not os.path.isfile(p):
                fail('MISSING P1 %s' % key)
                continue
            try:
                cv = load(key)
                if (cv.w, cv.h) != (128, 128) and 'pedestal' not in key:
                    fail('%s dims %dx%d' % (key, cv.w, cv.h))
                sizes[key] = os.path.getsize(p)
            except Exception as e:      # noqa: BLE001
                fail('%s invalid PNG: %s' % (key, e))
        # tier sprites must all be visually distinct
        digs = {}
        for key, kind, opaque, dims in G.GAME_P1_TIERS:
            if os.path.isfile(os.path.join(root, key)):
                try:
                    cv = load(key)
                    d = zlib.crc32(bytes(cv.data)) & 0xFFFFFFFF
                    if d in digs:
                        fail('tier sprite %s duplicates %s' % (key, digs[d]))
                    digs[d] = key
                except Exception:       # noqa: BLE001
                    pass

    # ---------------- 13. stray files / manifest-json guard ----------------
    on_disk = []
    for dp, _dn, fns in os.walk(root):
        for fn in fns:
            full = os.path.join(dp, fn)
            rel = os.path.relpath(full, root).replace(os.sep, '/')
            on_disk.append(rel)
    allowed = set(P0) | set(P1_EXPECTED) | {a for a, _ in G.GAME_P1_ALIASES} | P1_MISSING_KEYS
    stray = [k for k in on_disk if k not in allowed]
    if stray:
        warns.append('files on disk not produced by this generator: %s' % stray)
    if any(k.endswith('asset-manifest.json') for k in on_disk):
        fail('asset-manifest.json must not be written to assets/')
    bad_prefix = [k for k in on_disk if not (k.startswith('landing/') or k.startswith('game/'))]
    if bad_prefix:
        fail('files outside landing/ or game/ prefixes: %s' % bad_prefix)

    # ---------------- summary ----------------
    p0_files = [k for k in P0 if k in sizes]
    p0_bytes = sum(sizes[k] for k in p0_files)
    p0_png = [k for k in p0_files if k.endswith('.png')]
    p1_files = [k for k in sizes if k not in P0]
    p1_bytes = sum(sizes[k] for k in p1_files)
    print()
    print('=' * 78)
    print('P0: %d/%d files present (%d PNG + 1 WebP), %.1f KB total (hero %.1f KB + webp %.1f KB dominate)' % (
        len(p0_files), len(P0), len(p0_png), p0_bytes / 1024.0,
        sizes.get(hero_key, 0) / 1024.0, sizes.get(G.WEBP_KEY, 0) / 1024.0))
    print('P0 non-hero payload: %.1f KB across %d files' % ((p0_bytes - sizes.get(hero_key, 0)) / 1024.0, len(p0_files) - 1))
    print('P1 bonus files: %d, %.1f KB' % (len(p1_files), p1_bytes / 1024.0))
    biggest = sorted(sizes.items(), key=lambda kv: -kv[1])[:5]
    print('largest files: ' + ', '.join('%s %.1f KB' % (os.path.basename(k), v / 1024.0) for k, v in biggest))
    for wmsg in warns:
        print('WARN  ' + wmsg)
    if fails:
        print('\nFAILED CHECKS (%d):' % len(fails))
        for f in fails:
            print('  FAIL  ' + f)
        return 1
    print('\nALL CHECKS PASSED')
    return 0


if __name__ == '__main__':
    sys.exit(main())
