#!/usr/bin/env python3
"""Build human-review contact sheets from the generated assets on disk.

Writes three PNGs into an output directory (default: a temp dir — never the repo):
  sheet_1_props.png   props, stations, banner, containers, fx, icons (dark stage)
  sheet_2_textures.png  textures tiled 2x2 + single tiles, fog vignette, hero thumb
  sheet_3_tiers_robot.png  all 8 mixer tiers + robot sheet + sign/banner details

Usage: python3 tools/asset-gen/contact_sheet.py [--out DIR] [--assets DIR]
"""
from __future__ import annotations

import argparse
import os
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True
sys.path.insert(0, HERE)
from pixlib import Canvas                 # noqa: E402
from pixfont import draw_text              # noqa: E402
import generate_p0 as G                    # noqa: E402

BG = '#1B1612'
BG2 = '#2E2218'
LABEL = '#F2DFB8'


def load(root, key):
    return Canvas.load(os.path.join(root, key))


def label(cv, x, y, text):
    draw_text(cv, text.replace('_', '-'), x, y, LABEL, scale=1)


def flow(items, width, pad=14, label_h=11, bg=BG):
    """items: list of (name, Canvas, scale, cols_repeat). Lays out left-to-right, wrapping rows."""
    placed = []
    x, y, row_h = pad, pad, 0
    for name, cv, scale, repeat in items:
        up = cv.scaled(scale) if scale != 1 else cv
        w, h = up.w * repeat[0], up.h * repeat[1]
        if x + w + pad > width and x > pad:
            x = pad
            y += row_h + label_h + pad
            row_h = 0
        placed.append((name, up, x, y, repeat))
        x += w + pad
        row_h = max(row_h, h)
    height = y + row_h + label_h + pad
    sheet = Canvas(width, height, bg)
    for name, up, px, py, repeat in placed:
        for ry in range(repeat[1]):
            for rx in range(repeat[0]):
                sheet.blit(up, px + rx * up.w, py + ry * up.h)
        label(sheet, px, py + up.h * repeat[1] + 3, name)
    return sheet


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=None)
    ap.add_argument('--assets', default=G.DEFAULT_OUT)
    args = ap.parse_args(argv)
    out = args.out or os.path.join(tempfile.gettempdir(), 'chemfactory-contact-sheets')
    os.makedirs(out, exist_ok=True)
    root = os.path.abspath(args.assets)
    g = 'game/v1/'
    l = 'landing/v1/'

    # ---------------- sheet 1: props / stations / banner / containers / fx / icons ----------------
    items = [
        ('hero thumb', load(root, l + 'images/landing-hero.png').resized(480, 270), 1, (1, 1)),
        ('logo-flask', load(root, l + 'ui/logo-flask.png'), 4, (1, 1)),
        ('banner-frame', load(root, g + 'sprites/banner/banner-frame.png'), 2, (1, 1)),
        ('banner-sign', load(root, g + 'sprites/banner/banner-sign.png'), 3, (1, 1)),
        ('tier-01-woody', load(root, g + 'sprites/mixers/tier-01-woody.png'), 2, (1, 1)),
        ('pedestal-empty', load(root, g + 'sprites/mixers/pedestal-empty.png'), 3, (1, 1)),
        ('pedestal-locked', load(root, g + 'sprites/mixers/pedestal-locked.png'), 3, (1, 1)),
        ('chest-closed', load(root, g + 'sprites/props/chest-closed.png'), 3, (1, 1)),
        ('chest-open', load(root, g + 'sprites/props/chest-open.png'), 3, (1, 1)),
        ('market-stall', load(root, g + 'sprites/props/market-stall.png'), 2, (1, 1)),
        ('shelf-section', load(root, g + 'sprites/props/shelf-section.png'), 2, (1, 1)),
        ('crate', load(root, g + 'sprites/props/crate.png'), 3, (1, 1)),
        ('crate-open', load(root, g + 'sprites/props/crate-open.png'), 3, (1, 1)),
        ('coin', load(root, g + 'sprites/props/coin.png'), 5, (1, 1)),
        ('padlock', load(root, g + 'sprites/ui/padlock.png'), 5, (1, 1)),
        ('plaque', load(root, g + 'sprites/props/plaque.png'), 4, (1, 1)),
        ('container-solid-bowl', load(root, g + 'sprites/containers/container-solid-bowl.png'), 5, (1, 1)),
        ('container-gas-bottle', load(root, g + 'sprites/containers/container-gas-bottle.png'), 5, (1, 1)),
        ('container-liquid-bottle', load(root, g + 'sprites/containers/container-liquid-bottle.png'), 5, (1, 1)),
        ('container-empty', load(root, g + 'sprites/containers/container-empty.png'), 5, (1, 1)),
        ('bubble', load(root, g + 'sprites/fx/bubble.png'), 10, (1, 1)),
        ('sparkle', load(root, g + 'sprites/fx/sparkle.png'), 6, (1, 1)),
    ]
    s1a = flow(items, 1500)
    icon_names = ['type-solid', 'type-gas', 'type-liquid', 'coin', 'chest', 'star',
                  'robot-pickup', 'mixer', 'shelf', 'market', 'recipes']
    icon_items = [(n, load(root, g + 'ui/icons/%s.png' % n), 4, (1, 1)) for n in icon_names]
    s1b = flow(icon_items, 1500)
    s1 = Canvas(1500, s1a.h + s1b.h + 10, BG)
    s1.blit(s1a, 0, 0)
    s1.blit(s1b, 0, s1a.h + 10)
    # container logo rects highlighted? (raw sprites only; rects verified separately)
    p1 = os.path.join(out, 'sheet_1_props.png')
    s1.save(p1, opaque=True)

    # ---------------- sheet 2: textures tiled 2x2 + hero ----------------
    tex_names = ['wood-floor', 'wood-wall', 'stone-hearth', 'shelf-wood', 'awning-stripes']
    tex_items = []
    for n in tex_names:
        cv = load(root, g + 'textures/%s.png' % n)
        # 2x2 tiling scaled x3 for floor/walls, x3 for shelf (64x32 -> 384x192)
        k = 3 if cv.w == 64 and cv.h == 64 else 3
        canvas = Canvas(cv.w * 2, cv.h * 2)
        for ty in range(2):
            for tx in range(2):
                canvas.blit(cv, tx * cv.w, ty * cv.h)
        tex_items.append((n + ' 2x2', canvas, k, (1, 1)))
        tex_items.append((n + ' single', cv, 4 if cv.h == 64 else 4, (1, 1)))
    s2a = flow(tex_items, 1500)
    fog = load(root, g + 'ui/fog-vignette.png')
    fog_bg = Canvas(fog.w, fog.h, '#C9A77A')
    fog_bg.blit(fog, 0, 0)
    extra = [
        ('fog-vignette over parchment swatch', fog_bg, 1, (1, 1)),
        ('landing-hero 1280 thumb', load(root, l + 'images/landing-hero.png').resized(640, 360), 1, (1, 1)),
    ]
    s2b = flow(extra, 1500)
    s2 = Canvas(1500, s2a.h + s2b.h + 10, BG)
    s2.blit(s2a, 0, 0)
    s2.blit(s2b, 0, s2a.h + 10)
    p2 = os.path.join(out, 'sheet_2_textures.png')
    s2.save(p2, opaque=True)

    # ---------------- sheet 3: tiers + robot sheet ----------------
    tier_keys = ['tier-01-woody', 'tier-02-rocky', 'tier-03-iron', 'tier-04-bronze',
                 'tier-05-silver', 'tier-06-golden', 'tier-07-diamond', 'tier-08-rainbow-magician']
    tier_items = [(n, load(root, g + 'sprites/mixers/%s.png' % n), 2, (1, 1)) for n in tier_keys]
    s3a = flow(tier_items, 1500, bg=BG2)
    robot = load(root, g + 'sprites/robot/robot-sheet.png')
    s3b = flow([('robot-sheet 256x128 (8x4 frames of 32x32)', robot, 4, (1, 1))], 1500)
    s3 = Canvas(1500, s3a.h + s3b.h + 10, BG)
    s3.blit(s3a, 0, 0)
    s3.blit(s3b, 0, s3a.h + 10)
    p3 = os.path.join(out, 'sheet_3_tiers_robot.png')
    s3.save(p3, opaque=True)

    # ---------------- sheet 4: P1 live-hub assets (recipe paper/board/notes, cloth, glow, shadow) ----------------
    paper = load(root, g + 'textures/recipe-paper.png')
    cloth = load(root, g + 'textures/banner-cloth.png')
    board = load(root, g + 'sprites/props/recipe-board.png')
    note1 = load(root, g + 'sprites/props/recipe-note-1.png')
    note2 = load(root, g + 'sprites/props/recipe-note-2.png')
    glow = load(root, g + 'sprites/props/chest-glow.png')
    blob = load(root, g + 'sprites/fx/blob-shadow.png')
    chest_open = load(root, g + 'sprites/props/chest-open.png')
    floor = load(root, g + 'textures/wood-floor.png')
    robot0 = load(root, g + 'sprites/robot/robot-sheet.png').crop(0, 0, 32, 32)

    # banner-cloth tiled 2x2 (seamless proof) + single tile
    cloth_tiled = Canvas(128, 128)
    for ty in range(2):
        for tx in range(2):
            cloth_tiled.blit(cloth, tx * 64, ty * 64)
    sheet4_items = [
        ('recipe-paper 64x64 (non-tiled sheet)', paper, 5, (1, 1)),
        ('banner-cloth 64x64 single', cloth, 5, (1, 1)),
        ('banner-cloth tiled 2x2', cloth_tiled, 3, (1, 1)),
        ('recipe-board 128x96', board, 3, (1, 1)),
        ('recipe-note-1 24x32', note1, 8, (1, 1)),
        ('recipe-note-2 24x32', note2, 8, (1, 1)),
    ]
    s4a = flow(sheet4_items, 1500)

    # mocks: board with engine-layout notes (7 in 4+3 rows; 3 in one row); additive glow over chest;
    # blob shadow on parchment + wood with robot.
    def _mock_board(note_rows):
        m = Canvas(128, 96)
        m.blit(board, 0, 0, blend=True)
        for idx, (cxp, cyp) in enumerate(note_rows):
            nr = (note1 if idx % 2 == 0 else note2).resized(18, 24)
            m.blit(nr, int(round(cxp - 9)), int(round(cyp - 12)), blend=True)
        return m

    rows7 = [(64 + dx, 30.5) for dx in (-40.1, -13.4, 13.4, 40.1)] + [(64 + dx, 65.5) for dx in (-13.4, 13.4, 40.1)]
    rows3 = [(64 - 26.8, 44.5), (64, 44.5), (64 + 26.8, 44.5)]
    glow_over = Canvas(64, 64, '#1B1612')
    glow_over.blit(chest_open, 0, 0, blend=True)
    for y in range(64):
        for x in range(64):
            r, gch, b, a = glow.get(x, y)
            if a:
                dr, dg, db, _da = glow_over.get(x, y)
                k = a / 255.0
                glow_over.put(x, y, (min(255, int(dr + r * k)), min(255, int(dg + gch * k)), min(255, int(db + b * k)), 255))
    parch_bg = Canvas(44, 28, '#F2DFB8')
    parch_bg.blit(blob, 6, 6, blend=True)
    floor_bg = Canvas(48, 40)
    floor_bg.blit(floor.crop(0, 0, 48, 40), 0, 0)
    floor_bg.blit(blob, 8, 22, blend=True)
    floor_bg.blit(robot0, 8, 6, blend=True)
    s4b = flow([
        ('MOCK: board + 7 notes (engine layout 4+3)', _mock_board(rows7), 4, (1, 1)),
        ('MOCK: board + 3 notes (single row)', _mock_board(rows3), 3, (1, 1)),
        ('chest-glow (raw, x4, on dark)', glow, 4, (1, 1)),
        ('MOCK: chest-open + additive chest-glow (full strength)', glow_over, 4, (1, 1)),
        ('MOCK: blob-shadow on parchment', parch_bg, 7, (1, 1)),
        ('MOCK: robot over blob-shadow on wood floor', floor_bg, 6, (1, 1)),
    ], 1500)
    s4 = Canvas(1500, s4a.h + s4b.h + 10, BG)
    s4.blit(s4a, 0, 0)
    s4.blit(s4b, 0, s4a.h + 10)
    p4 = os.path.join(out, 'sheet_4_p1_missing.png')
    s4.save(p4, opaque=True)

    for p in (p1, p2, p3, p4):
        print(p, os.path.getsize(p), 'bytes')
    return 0


if __name__ == '__main__':
    sys.exit(main())
