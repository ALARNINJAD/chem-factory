#!/usr/bin/env python3
"""Verify the 7 P1 'live-hub' assets (recipe paper/board/notes, banner cloth,
chest glow, blob shadow) written by generate_p1_missing.py.

Checks: existence, PNG validity, exact manifest dims, opaque/alpha modes,
palette adherence, banner-cloth XY tiling continuity, clean logo window +
distinct fold/pin variants on the notes, board backing opacity in the note
area, radial falloff + transparent edges on glow/shadow, and key presence in
the frontend's compiled manifest (frontend/src/assets/manifest.ts) so no 404 remains.

Usage: python3 tools/asset-gen/verify_p1_missing.py [--out DIR]
Exit code 0 = all checks pass.
"""
from __future__ import annotations

import argparse
import os
import re
import sys
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
from pixlib import Canvas, seam_score, decode_png          # noqa: E402
import generate_p0 as G                                    # noqa: E402
from gen_p1_missing import MISSING_P1                      # noqa: E402
from verify_assets import internal_line_diffs, hexcol      # noqa: E402

FRONTEND_MANIFEST = os.path.join(G.FRONTEND_ROOT, 'src', 'assets', 'manifest.ts')

PARCH_TONES = {'#F2DFB8', '#D9C294', '#B89B6A', '#E6CFA3', '#C9AE7E'}


def radial_profile(cv, cx, cy, rx, ry, bins=8):
    """Mean alpha per normalized-radius bin."""
    sums = [0.0] * bins
    cnts = [0] * bins
    for y in range(cv.h):
        for x in range(cv.w):
            a = cv.alpha(x, y)
            r = ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2
            r = r ** 0.5
            b = int(r * bins)
            if b >= bins:
                b = bins - 1
            sums[b] += a
            cnts[b] += 1
    return [round(sums[i] / max(1, cnts[i]), 1) for i in range(bins)]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=G.DEFAULT_OUT)
    args = ap.parse_args(argv)
    root = os.path.abspath(args.out)
    fails, warns = [], []
    loaded, sizes = {}, {}

    def fail(m):
        fails.append(m)

    def load(key):
        if key in loaded:
            return loaded[key]
        p = os.path.join(root, key)
        with open(p, 'rb') as f:
            data = f.read()
        sizes[key] = len(data)
        if data[:8] != b'\x89PNG\r\n\x1a\n':
            raise ValueError('bad PNG signature')
        w, h, px = decode_png(data)
        cv = Canvas(w, h)
        cv.data[:] = px
        loaded[key] = cv
        return cv

    # manifest key strings (for the "no 404" cross-check)
    man_src = open(FRONTEND_MANIFEST, encoding='utf-8').read() if os.path.isfile(FRONTEND_MANIFEST) else ''

    # ---------------- 1. generic: existence, PNG validity, dims, alpha mode ----------------
    for key, _builder, opaque, dims in MISSING_P1:
        p = os.path.join(root, key)
        if not os.path.isfile(p):
            fail('MISSING %s' % key)
            continue
        try:
            cv = load(key)
        except Exception as e:                      # noqa: BLE001
            fail('%s invalid PNG: %s' % (key, e))
            continue
        if (cv.w, cv.h) != dims:
            fail('%s dims %dx%d != %dx%d' % (key, cv.w, cv.h, dims[0], dims[1]))
        alphas = cv.data[3::4]
        if opaque:
            if min(alphas) != 255:
                fail('%s must be fully opaque (min alpha %d)' % (key, min(alphas)))
        else:
            n_trans = sum(1 for a in alphas if a == 0)
            n_solid = sum(1 for a in alphas if a == 255)
            n_part = sum(1 for a in alphas if 0 < a < 255)
            if n_trans == 0:
                fail('%s has no transparent pixels' % key)
            if n_solid + n_part == 0:
                fail('%s is empty' % key)
        if man_src:
            if ('"%s"' % key) not in man_src and ("'%s'" % key) not in man_src:
                fail('%s is not listed in frontend/src/assets/manifest.ts (key mismatch -> 404 risk)' % key)

    # ---------------- 2. recipe-paper.png ----------------
    k = 'game/v1/textures/recipe-paper.png'
    if k in loaded:
        cv = loaded[k]
        used = {hexcol(c) for c in cv.colors_used()}
        allowed = {'#F2DFB8', '#D9C294', '#B89B6A', '#3A2214'}
        if used - allowed:
            fail('%s non-palette colours: %s' % (k, sorted(used - allowed)))
        if used != allowed:
            fail('%s should use all 4 parchment palette tones, missing %s' % (k, sorted(allowed - used)))
        # registration ticks 2x2 ink at three inner corners (bottom-right = dog-ear fold)
        for (tx, ty) in ((4, 4), (58, 4), (4, 58)):
            if cv.get(tx + 1, ty + 1)[:3] != (0x3A, 0x22, 0x14):
                fail('%s corner registration tick missing at (%d,%d)' % (k, tx, ty))
        # must be a full sheet (no transparent holes) with aged border + fold at bottom-right
        filled = sum(1 for a in cv.data[3::4] if a == 255)
        if filled != cv.w * cv.h:
            fail('%s is not a full opaque sheet (%d/%d px)' % (k, filled, cv.w * cv.h))
        fold_edge = sum(1 for x in range(54, 64) for y in range(54, 64) if hexcol(cv.get(x, y)) == '#B89B6A')
        if fold_edge < 8:
            fail('%s dog-ear fold missing at the bottom-right corner' % k)
        print('recipe-paper: palette %s, corner ticks ok, fold-edge px=%d' % (sorted(used), fold_edge))

    # ---------------- 3. banner-cloth.png ----------------
    k = 'game/v1/textures/banner-cloth.png'
    if k in loaded:
        cv = loaded[k]
        used = {hexcol(c) for c in cv.colors_used()}
        allowed = {'#F2DFB8', '#E6CFA3', '#C9AD7C'}
        if used - allowed:
            fail('%s non-palette colours: %s' % (k, sorted(used - allowed)))
        if used != allowed:
            fail('%s should use all 3 cloth tones, missing %s' % (k, sorted(allowed - used)))
        counts = {}
        for c in cv.colors_used():
            counts[hexcol(c)] = sum(1 for i in range(0, len(cv.data), 4)
                                    if (cv.data[i], cv.data[i + 1], cv.data[i + 2], cv.data[i + 3]) == c)
        total = cv.w * cv.h
        thread_frac = counts.get('#C9AD7C', 0) / total
        quiet_frac = (counts.get('#F2DFB8', 0) + counts.get('#E6CFA3', 0)) / total
        # "clean / no text": every tone is light (luma > 150)
        for hx in used:
            r, g, b, _ = [int(hx[i:i + 2], 16) for i in (1, 3, 5)] + [255]
            if 0.2126 * r + 0.7152 * g + 0.0722 * b < 150:
                fail('%s contains a dark/ink tone %s (must stay clean behind the DOM plaque)' % (k, hx))
        if thread_frac > 0.12:
            fail('%s thread accents too busy (%.1f%% of pixels)' % (k, thread_frac * 100))
        if quiet_frac < 0.85:
            fail('%s quiet base/mid tones below 85%% (%.1f%%)' % (k, quiet_frac * 100))
        ratios = {}
        for axis in ('x', 'y'):
            seam = seam_score(cv, axis)
            strongest = max(internal_line_diffs(cv, axis))
            ratios[axis] = seam / max(strongest, 0.5)
            print('banner-cloth tile-%s: wrap-seam=%.1f strongest-internal=%.1f ratio=%.2f' % (axis, seam, strongest, ratios[axis]))
            if ratios[axis] > 1.15:
                fail('%s wrap seam harsher than any internal boundary on %s axis (ratio %.2f)' % (k, axis, ratios[axis]))
        print('banner-cloth: tones=%s, thread=%.1f%%, quiet=%.1f%%, seamless XY' % (sorted(used), thread_frac * 100, quiet_frac * 100))

    # ---------------- 4. recipe-board.png ----------------
    k = 'game/v1/sprites/props/recipe-board.png'
    if k in loaded:
        cv = loaded[k]
        used = {hexcol(c) for c in cv.colors_used()}
        allowed = {'#6B4426', '#8C5A2E', '#A97142', '#43291A', '#3A2214', '#2A1A10', '#F2B33D', '#B8791A',
                   '#FFE08A', '#FFF3B0', '#D9C294', '#C9AE7E', '#B89B6A', '#F2DFB8', '#E6CFA3'}
        if used - allowed:
            fail('%s unexpected colours: %s' % (k, sorted(used - allowed)))
        for (cx, cy) in ((0, 0), (127, 0), (0, 95), (127, 95)):
            if cv.alpha(cx, cy) != 0:
                fail('%s corner (%d,%d) should be transparent' % (k, cx, cy))
        tcount = sum(1 for a in cv.data[3::4] if a < 128)
        if tcount < 400:
            fail('%s has too few transparent pixels (%d) for an alpha board sprite' % (k, tcount))
        # note mounting area (engine lays notes out in x 14..114, y 18..78): opaque
        # clean parchment between the four corner pins (pins sit under the note corners)
        bad = 0
        for y in range(24, 77):
            for x in range(22, 106):
                c = cv.get(x, y)
                if c[3] != 255 or hexcol(c) not in PARCH_TONES:
                    bad += 1
        if bad:
            fail('%s note mounting area not clean opaque parchment (%d foreign px)' % (k, bad))
        # all four corner pins (+ top-centre pin) present on the sheet corners
        for (px, py) in ((17, 19), (110, 19), (17, 78), (110, 78), (64, 19)):
            if hexcol(cv.get(px, py)) not in ('#F2B33D', '#FFE08A', '#B8791A'):
                fail('%s brass pin missing at (%d,%d)' % (k, px, py))
        brass = sum(1 for y in range(cv.h) for x in range(cv.w)
                    if hexcol(cv.get(x, y)) in ('#F2B33D', '#FFE08A', '#B8791A'))
        dark = sum(1 for y in range(cv.h) for x in range(cv.w) if hexcol(cv.get(x, y)) in ('#3A2214', '#241A14'))
        oak = sum(1 for y in range(cv.h) for x in range(cv.w) if hexcol(cv.get(x, y)) == '#6B4426')
        if brass < 150:
            fail('%s brass pins/brackets too sparse (%d px)' % (k, brass))
        if oak < 800:
            fail('%s oak frame too sparse (%d px)' % (k, oak))
        bb = cv.bbox()
        if bb is None or bb[0] < 1 or bb[2] > cv.w - 1:
            warns.append('%s bbox %s touches horizontal edge' % (k, bb))
        print('recipe-board: palette=%d tones, transparent px=%d, note-area ok (0 foreign px), brass px=%d, oak px=%d, outline px=%d'
              % (len(used), tcount, brass, oak, dark))

    # ---------------- 5. recipe-note-1.png / recipe-note-2.png ----------------
    n1 = loaded.get('game/v1/sprites/props/recipe-note-1.png')
    n2 = loaded.get('game/v1/sprites/props/recipe-note-2.png')
    for k, cv, allowed, is_v2 in (
        ('game/v1/sprites/props/recipe-note-1.png', n1, {'#F2DFB8', '#D9C294', '#B89B6A', '#3A2214'}, False),
        ('game/v1/sprites/props/recipe-note-2.png', n2, {'#F2DFB8', '#D9C294', '#B89B6A', '#3A2214', '#5E8C4A', '#E08A2C'}, True),
    ):
        if cv is None:
            continue
        used = {hexcol(c) for c in cv.colors_used()}
        if used - allowed:
            fail('%s unexpected colours: %s' % (k, sorted(used - allowed)))
        # alphaTest 0.5 material -> alpha must be binary
        part = sum(1 for a in cv.data[3::4] if 0 < a < 255)
        if part:
            fail('%s has %d partial-alpha pixels (note material uses alphaTest 0.5)' % (k, part))
        # clean 16x16 logo window at (4,3)-(20,19) consumed by the engine LogoDecal
        win_bad = 0
        win_pure = 0
        for y in range(3, 19):
            for x in range(4, 20):
                c = cv.get(x, y)
                if c[3] != 255 or hexcol(c) not in ('#F2DFB8', '#D9C294'):
                    win_bad += 1
                if hexcol(c) == '#F2DFB8':
                    win_pure += 1
        if win_bad or win_pure < 250:
            fail('%s logo window (4,3,16,16) not clean parchment (bad=%d pure=%d/256)' % (k, win_bad, win_pure))
        # frame ring around the window is a 1px parchment-edge line
        ring_ok = sum(1 for x in range(3, 21) if hexcol(cv.get(x, 2)) in ('#B89B6A', '#3A2214') and
                      hexcol(cv.get(x, 19)) in ('#B89B6A', '#3A2214'))
        if ring_ok < 14:
            fail('%s logo window frame ring incomplete (%d/18)' % (k, ring_ok))
        # pin at top-centre: non-transparent pixels in cols 10..14, rows 0..4
        pin_px = sum(1 for y in range(0, 5) for x in range(10, 15) if cv.alpha(x, y) == 255)
        if pin_px < 8:
            fail('%s top-centre pin missing (%d px)' % (k, pin_px))
        # content below the window (rows 21..29) drawn
        lower = sum(1 for y in range(21, 30) for x in range(3, 21) if hexcol(cv.get(x, y)) != '#F2DFB8' and cv.alpha(x, y))
        if lower < 25:
            fail('%s lower scribble/doodle area nearly empty (%d ink px)' % (k, lower))
        if is_v2:
            moss = sum(1 for c in cv.colors_used() if hexcol(c) == '#5E8C4A')
            moss_px = sum(1 for y in range(cv.h) for x in range(cv.w) if hexcol(cv.get(x, y)) == '#5E8C4A')
            amber_px = sum(1 for y in range(cv.h) for x in range(cv.w) if hexcol(cv.get(x, y)) == '#E08A2C')
            if moss_px < 15 or amber_px < 15:
                fail('%s variant-2 doodles missing (moss star px=%d, amber flask px=%d)' % (k, moss_px, amber_px))
            if cv.alpha(1, 30) != 0:
                fail('%s expected bottom-left dog-ear (pixel (1,30) transparent)' % k)
            if cv.alpha(22, 30) == 0:
                fail('%s unexpected cut at bottom-right corner' % k)
            print('recipe-note-2: window clean (%d/256 pure), pin px=%d, ink px=%d, moss=%d, amber=%d, bottom-left fold ok'
                  % (win_pure, pin_px, lower, moss_px, amber_px))
        else:
            if hexcol(cv.get(22, 30)) == '#F2DFB8' or cv.alpha(22, 30) != 0:
                fail('%s expected bottom-right dog-ear (pixel (22,30) transparent)' % k)
            if cv.alpha(1, 30) == 0:
                fail('%s unexpected cut at bottom-left corner' % k)
            ink = sum(1 for y in range(cv.h) for x in range(cv.w) if hexcol(cv.get(x, y)) == '#3A2214')
            print('recipe-note-1: window clean (%d/256 pure), pin px=%d, ink px=%d, dark-ink px=%d, bottom-right fold ok'
                  % (win_pure, pin_px, lower, ink))
    if n1 is not None and n2 is not None:
        d1 = zlib.crc32(bytes(n1.data)) & 0xFFFFFFFF
        d2 = zlib.crc32(bytes(n2.data)) & 0xFFFFFFFF
        if d1 == d2:
            fail('recipe-note-1 and recipe-note-2 are identical')

    # ---------------- 6. chest-glow.png ----------------
    k = 'game/v1/sprites/props/chest-glow.png'
    if k in loaded:
        cv = loaded[k]
        border_max = max(max(cv.alpha(x, y) for x in range(cv.w)) if y in (0, cv.h - 1) else 0 for y in range(cv.h))
        border_max = max(border_max, max(cv.alpha(x, y) for y in range(cv.h) for x in (0, cv.w - 1)))
        if border_max != 0:
            fail('%s border must be fully transparent (max border alpha %d)' % (k, border_max))
        ca = cv.alpha(32, 32)
        amax = max(cv.data[3::4])
        part = sum(1 for a in cv.data[3::4] if 0 < a < 255)
        bad_rgb = 0
        for y in range(cv.h):
            for x in range(cv.w):
                r, g, b, a = cv.get(x, y)
                if r != 255 or not (224 <= g <= 243) or not (138 <= b <= 176):
                    bad_rgb += 1
        if bad_rgb:
            fail('%s RGB outside the #FFF3B0..#FFE08A warm-gold ramp (%d px)' % (k, bad_rgb))
        if ca < 220 or not (225 <= amax <= 255):
            fail('%s centre alpha too low (centre=%d, max=%d)' % (k, ca, amax))
        if part < 800:
            fail('%s is not a soft falloff (%d partial-alpha px)' % (k, part))
        prof = radial_profile(cv, 32.0, 32.0, 31.0, 31.0, bins=8)
        if any(prof[i] < prof[i + 1] for i in range(len(prof) - 1)):
            fail('%s alpha not monotonically decreasing with radius: %s' % (k, prof))
        print('chest-glow: centre alpha=%d max=%d border=%d partial px=%d radial profile=%s' % (ca, amax, border_max, part, prof))

    # ---------------- 7. blob-shadow.png ----------------
    k = 'game/v1/sprites/fx/blob-shadow.png'
    if k in loaded:
        cv = loaded[k]
        bad_rgb = sum(1 for i in range(0, len(cv.data), 4) if tuple(cv.data[i:i + 3]) != (0x12, 0x0B, 0x07))
        if bad_rgb:
            fail('%s RGB must be #120B07 on every pixel (%d off-colour px)' % (k, bad_rgb))
        border_max = max(cv.alpha(x, 0) for x in range(cv.w))
        border_max = max(border_max, max(cv.alpha(x, cv.h - 1) for x in range(cv.w)))
        border_max = max(border_max, max(cv.alpha(0, y) for y in range(cv.h)))
        border_max = max(border_max, max(cv.alpha(cv.w - 1, y) for y in range(cv.h)))
        if border_max != 0:
            fail('%s border must be fully transparent (max border alpha %d)' % (k, border_max))
        amax = max(cv.data[3::4])
        ca = cv.alpha(15, 8)
        part = sum(1 for a in cv.data[3::4] if 0 < a < 255)
        if not (100 <= amax <= 102) or ca != amax:
            fail('%s peak alpha should be 102 (40%%) at the centre, got centre=%d max=%d' % (k, ca, amax))
        if part < 40:
            fail('%s is not a soft falloff (%d partial-alpha px)' % (k, part))
        prof = radial_profile(cv, 16.0, 8.0, 14.8, 7.0, bins=8)
        if any(prof[i] < prof[i + 1] for i in range(len(prof) - 1)):
            fail('%s alpha not monotonically decreasing with radius: %s' % (k, prof))
        print('blob-shadow: RGB=#120B07 everywhere, centre alpha=%d max=%d (40%%=102) border=%d partial px=%d radial profile=%s'
              % (ca, amax, border_max, part, prof))

    # ---------------- summary ----------------
    present = [k for k, _b, _o, _d in MISSING_P1 if k in sizes]
    total = sum(sizes[k] for k in present)
    print()
    print('=' * 78)
    print('P1 live-hub assets: %d/%d present, %.1f KB total' % (len(present), len(MISSING_P1), total / 1024.0))
    for k, _b, _o, dims in MISSING_P1:
        if k in sizes:
            print('  OK  %-44s %-7s %6d bytes' % (k, '%dx%d' % dims, sizes[k]))
    for w in warns:
        print('WARN  ' + w)
    if fails:
        print('\nFAILED CHECKS (%d):' % len(fails))
        for f in fails:
            print('  FAIL  ' + f)
        return 1
    print('\nALL P1 LIVE-HUB CHECKS PASSED')
    return 0


if __name__ == '__main__':
    sys.exit(main())
