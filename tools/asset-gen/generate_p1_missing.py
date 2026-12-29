#!/usr/bin/env python3
"""Generate the 7 P1 'live-hub' assets that components request via useSprite.

Writes (C19 prefix map, keys identical to frontend/src/assets/manifest.ts):
  game/v1/textures/recipe-paper.png        64x64  opaque RGB
  game/v1/textures/banner-cloth.png        64x64  opaque RGB (XY seamless)
  game/v1/sprites/props/recipe-board.png   128x96 RGBA
  game/v1/sprites/props/recipe-note-1.png  24x32  RGBA
  game/v1/sprites/props/recipe-note-2.png  24x32  RGBA
  game/v1/sprites/props/chest-glow.png     64x64  RGBA (soft additive radial glow)
  game/v1/sprites/fx/blob-shadow.png       32x16  RGBA (soft contact shadow)

Deterministic, stdlib-only (pure-python PNG encoder in pixlib.py). Overwrites only its
own 7 files under <assets>/game/v1/... and never deletes anything else.

Usage: python3 tools/asset-gen/generate_p1_missing.py [--out DIR]
"""
from __future__ import annotations

import argparse
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)

from gen_p1_missing import MISSING_P1          # noqa: E402
import generate_p0 as G                        # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out', default=G.DEFAULT_OUT,
                    help='assets root (default: <repo>/assets)')
    args = ap.parse_args(argv)
    out_root = os.path.abspath(args.out)
    os.makedirs(out_root, exist_ok=True)
    total = 0
    print('%-46s %-9s %-5s %8s' % ('object key', 'dims', 'mode', 'bytes'))
    for key, builder, opaque, dims in MISSING_P1:
        cv = builder()
        assert (cv.w, cv.h) == dims, '%s: built %dx%d expected %dx%d' % (key, cv.w, cv.h, dims[0], dims[1])
        path = os.path.join(out_root, key)
        n = cv.save(path, opaque=opaque)
        total += n
        print('%-46s %-9s %-5s %8d' % (key, '%dx%d' % dims, 'RGB' if opaque else 'RGBA', n))
    print('-' * 74)
    print('files written: %d   total bytes: %d (%.1f KB)' % (len(MISSING_P1), total, total / 1024.0))
    print('assets root: %s' % out_root)
    return 0


if __name__ == '__main__':
    sys.exit(main())
