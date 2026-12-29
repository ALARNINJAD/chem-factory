#!/usr/bin/env python3
"""Chem-Factory pixel-art asset generator — P0 slice (+ P1 mixer tiers).

Deterministic, re-runnable, stdlib-only (no Pillow/ImageMagick needed).
Writes PNGs (pure-python encoder) to assets/ at the repo root using the
C19 prefix map from docs/design/04-gameplay-frontend.md:
  landing/v1/images/landing-hero.png, landing/v1/images/landing-hero-1280.webp,
  landing/v1/ui/logo-flask.png  -> assets/landing/v1/...
  everything else               -> assets/game/v1/...
WebP derivative uses macOS `sips` (resize) + `cwebp` (encode) when available.

Usage:
    python3 tools/asset-gen/generate_p0.py [--out DIR] [--no-p1-tiers] [--no-webp]
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.dont_write_bytecode = True                 # keep tools/asset-gen free of __pycache__
sys.path.insert(0, HERE)

from pixlib import Canvas                      # noqa: E402
import gen_landing                             # noqa: E402
import gen_textures                            # noqa: E402
import gen_props                               # noqa: E402
import gen_items                               # noqa: E402
import gen_robot                               # noqa: E402
import gen_tiers                               # noqa: E402

REPO_ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
FRONTEND_ROOT = os.path.join(REPO_ROOT, 'frontend')
DEFAULT_OUT = os.path.join(REPO_ROOT, 'assets')
SOURCE_HERO = os.path.join(FRONTEND_ROOT, 'design-previews', 'threejs', 'a-cozy-landing.png')

# ---------------------------------------------------------------------------
# key -> (object key under assets/, builder, opaque?, expected (w,h))
# ---------------------------------------------------------------------------

LANDING_P0 = [
    # key (C19 object key), builder id, opaque, (w, h)
    ('landing/v1/images/landing-hero.png', 'hero', True, (2560, 1440)),
    ('landing/v1/ui/logo-flask.png', 'logo-flask', False, (32, 32)),
]

GAME_P0 = [
    # --- textures & stage (6) ---
    ('game/v1/textures/wood-floor.png', 'wood-floor', True, (64, 64)),
    ('game/v1/textures/wood-wall.png', 'wood-wall', True, (64, 64)),
    ('game/v1/textures/stone-hearth.png', 'stone-hearth', True, (64, 64)),
    ('game/v1/textures/shelf-wood.png', 'shelf-wood', True, (64, 32)),
    ('game/v1/textures/awning-stripes.png', 'awning-stripes', True, (64, 64)),
    ('game/v1/ui/fog-vignette.png', 'fog-vignette', False, (512, 288)),
    # --- mixer stations (3) ---
    ('game/v1/sprites/mixers/tier-01-woody.png', 'tier-01-woody', False, (128, 128)),
    ('game/v1/sprites/mixers/pedestal-empty.png', 'pedestal-empty', False, (64, 64)),
    ('game/v1/sprites/ui/padlock.png', 'padlock', False, (16, 16)),
    # --- chest, market & props (8) ---
    ('game/v1/sprites/props/chest-closed.png', 'chest-closed', False, (64, 64)),
    ('game/v1/sprites/props/chest-open.png', 'chest-open', False, (64, 64)),
    ('game/v1/sprites/props/coin.png', 'coin', False, (16, 16)),
    ('game/v1/sprites/props/plaque.png', 'plaque', False, (48, 16)),
    ('game/v1/sprites/props/market-stall.png', 'market-stall', False, (192, 160)),
    ('game/v1/sprites/props/shelf-section.png', 'shelf-section', False, (128, 96)),
    ('game/v1/sprites/props/crate.png', 'crate', False, (48, 48)),
    ('game/v1/sprites/props/crate-open.png', 'crate-open', False, (48, 48)),
    # --- wall banner & sign (2) ---
    ('game/v1/sprites/banner/banner-frame.png', 'banner-frame', False, (128, 192)),
    ('game/v1/sprites/banner/banner-sign.png', 'banner-sign', False, (128, 40)),
    # --- robot (1) ---
    ('game/v1/sprites/robot/robot-sheet.png', 'robot-sheet', False, (256, 128)),
    # --- containers (4) ---
    ('game/v1/sprites/containers/container-solid-bowl.png', 'container-solid-bowl', False, (32, 32)),
    ('game/v1/sprites/containers/container-gas-bottle.png', 'container-gas-bottle', False, (32, 32)),
    ('game/v1/sprites/containers/container-liquid-bottle.png', 'container-liquid-bottle', False, (32, 32)),
    ('game/v1/sprites/containers/container-empty.png', 'container-empty', False, (32, 32)),
    # --- FX (2) ---
    ('game/v1/sprites/fx/bubble.png', 'bubble', False, (8, 8)),
    ('game/v1/sprites/fx/sparkle.png', 'sparkle', False, (16, 16)),
    # --- UI fallback icons (11) ---
    ('game/v1/ui/icons/type-solid.png', 'icon:type-solid', False, (24, 24)),
    ('game/v1/ui/icons/type-gas.png', 'icon:type-gas', False, (24, 24)),
    ('game/v1/ui/icons/type-liquid.png', 'icon:type-liquid', False, (24, 24)),
    ('game/v1/ui/icons/coin.png', 'icon:coin', False, (24, 24)),
    ('game/v1/ui/icons/chest.png', 'icon:chest', False, (24, 24)),
    ('game/v1/ui/icons/star.png', 'icon:star', False, (24, 24)),
    ('game/v1/ui/icons/robot-pickup.png', 'icon:robot-pickup', False, (24, 24)),
    ('game/v1/ui/icons/mixer.png', 'icon:mixer', False, (24, 24)),
    ('game/v1/ui/icons/shelf.png', 'icon:shelf', False, (24, 24)),
    ('game/v1/ui/icons/market.png', 'icon:market', False, (24, 24)),
    ('game/v1/ui/icons/recipes.png', 'icon:recipes', False, (24, 24)),
]

# P1 bonus: the remaining 7 mixer tier sprites (tier-01 is P0) + pedestal-locked
GAME_P1_TIERS = [
    ('game/v1/sprites/mixers/tier-02-rocky.png', 'tier-02-rocky', False, (128, 128)),
    ('game/v1/sprites/mixers/tier-03-iron.png', 'tier-03-iron', False, (128, 128)),
    ('game/v1/sprites/mixers/tier-04-bronze.png', 'tier-04-bronze', False, (128, 128)),
    ('game/v1/sprites/mixers/tier-05-silver.png', 'tier-05-silver', False, (128, 128)),
    ('game/v1/sprites/mixers/tier-06-golden.png', 'tier-06-golden', False, (128, 128)),
    ('game/v1/sprites/mixers/tier-07-diamond.png', 'tier-07-diamond', False, (128, 128)),
    # C24 filename (hyphen) — what tierAssetKey() requests at runtime
    ('game/v1/sprites/mixers/tier-08-rainbow-magician.png', 'tier-08-rainbow-magician', False, (128, 128)),
    ('game/v1/sprites/mixers/pedestal-locked.png', 'pedestal-locked', False, (64, 64)),
]
# NOTE: ASSET-MANIFEST.md §3.3 spells the tier-8 key with an underscore
# (`tier-08-rainbow_magician.png`), but C24 (04-gameplay-frontend.md) and the
# compiled manifest `frontend/src/assets/manifest.ts` resolve it with a hyphen
# (`tier-08-rainbow-magician.png`). The hyphen file is the single shipped key;
# no underscore alias is written (keeps assets/ free of unreferenced keys).
GAME_P1_ALIASES = []

WEBP_KEY = 'landing/v1/images/landing-hero-1280.webp'


def build(kind, hero_cache):
    """Resolve a builder id to a Canvas."""
    if kind == 'hero':
        if 'hero' not in hero_cache:
            hero_cache['hero'] = gen_landing.build_hero(SOURCE_HERO)
        return hero_cache['hero']
    if kind == 'logo-flask':
        return gen_landing.build_logo_flask()
    tex = {
        'wood-floor': gen_textures.build_wood_floor,
        'wood-wall': gen_textures.build_wood_wall,
        'stone-hearth': gen_textures.build_stone_hearth,
        'shelf-wood': gen_textures.build_shelf_wood,
        'awning-stripes': gen_textures.build_awning_stripes,
        'fog-vignette': gen_textures.build_fog_vignette,
    }
    if kind in tex:
        return tex[kind]()
    props = {
        'tier-01-woody': gen_tiers.build_tier_01_woody,
        'pedestal-empty': gen_props.build_pedestal_empty,
        'pedestal-locked': gen_props.build_pedestal_locked,
        'padlock': gen_props.build_padlock,
        'chest-closed': gen_props.build_chest_closed,
        'chest-open': gen_props.build_chest_open,
        'coin': gen_props.build_coin,
        'plaque': gen_props.build_plaque,
        'market-stall': gen_props.build_market_stall,
        'shelf-section': gen_props.build_shelf_section,
        'crate': gen_props.build_crate,
        'crate-open': gen_props.build_crate_open,
        'banner-frame': gen_props.build_banner_frame,
        'banner-sign': gen_props.build_banner_sign,
        'robot-sheet': gen_robot.build_robot_sheet,
        'container-solid-bowl': gen_items.build_container_solid_bowl,
        'container-gas-bottle': gen_items.build_container_gas_bottle,
        'container-liquid-bottle': gen_items.build_container_liquid_bottle,
        'container-empty': gen_items.build_container_empty,
        'bubble': gen_items.build_bubble,
        'sparkle': gen_items.build_sparkle,
    }
    if kind in props:
        return props[kind]()
    if kind.startswith('icon:'):
        return gen_items.ICON_BUILDERS[kind.split(':', 1)[1]]()
    if kind in gen_tiers.TIER_BUILDERS:
        return gen_tiers.TIER_BUILDERS[kind]()
    raise KeyError(kind)


def build_webp_derivative(hero, out_path, work_dir, max_kb=150):
    """1280x720 WebP derivative via sips (resize) + cwebp (encode). Returns (bytes, how)."""
    sips = shutil.which('sips')
    cwebp = shutil.which('cwebp')
    tmp_png = os.path.join(work_dir, 'hero_full.png')
    tmp_1280 = os.path.join(work_dir, 'hero_1280.png')
    hero.save(tmp_png, opaque=True, adaptive=True)
    if sips:
        subprocess.run([sips, '-z', '720', '1280', tmp_png, '--out', tmp_1280],
                       check=True, capture_output=True)
    else:
        hero.resized(1280, 720).save(tmp_1280, opaque=True, adaptive=True)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    if cwebp:
        for q in (92, 88, 84, 80, 76, 72, 66, 60, 54):
            subprocess.run([cwebp, '-quiet', '-q', str(q), '-m', '6', '-sharp_yuv',
                            tmp_1280, '-o', out_path], check=True, capture_output=True)
            size = os.path.getsize(out_path)
            if size <= max_kb * 1024:
                return size, 'sips 1280x720 + cwebp -q %d (limit %d KB)' % (q, max_kb)
        return os.path.getsize(out_path), 'cwebp q54 (OVER LIMIT)'
    if sips:
        # fallback: sips can write webp directly
        subprocess.run([sips, '-s', 'format', 'webp', tmp_1280, '--out', out_path],
                       check=True, capture_output=True)
        return os.path.getsize(out_path), 'sips format webp (quality default)'
    raise RuntimeError('No WebP encoder available (need cwebp or sips)')


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--out', default=DEFAULT_OUT, help='assets root (default: <repo>/assets)')
    ap.add_argument('--no-p1-tiers', action='store_true', help='skip the P1 mixer tier sprites')
    ap.add_argument('--no-webp', action='store_true', help='skip landing-hero-1280.webp')
    args = ap.parse_args(argv)
    out_root = os.path.abspath(args.out)
    os.makedirs(out_root, exist_ok=True)
    hero_cache = {}
    report = []

    # ---------- P0 PNGs ----------
    for group in (LANDING_P0, GAME_P0):
        for key, kind, opaque, dims in group:
            cv = build(kind, hero_cache)
            assert (cv.w, cv.h) == dims, '%s: built %dx%d expected %dx%d' % (key, cv.w, cv.h, dims[0], dims[1])
            path = os.path.join(out_root, key)
            n = cv.save(path, opaque=opaque, adaptive=bool(opaque and cv.w >= 512))
            report.append((key, '%dx%d' % dims, 'RGB' if opaque else 'RGBA', n))

    # ---------- landing-hero-1280.webp ----------
    if not args.no_webp:
        hero = build('hero', hero_cache)
        wp = os.path.join(out_root, WEBP_KEY)
        with tempfile.TemporaryDirectory(prefix='chemfactory-hero-') as td:
            n, how = build_webp_derivative(hero, wp, td, max_kb=150)
        report.append((WEBP_KEY, '1280x720', 'webp', n, how))

    # ---------- P1 bonus: remaining mixer tier sprites ----------
    if not args.no_p1_tiers:
        for key, kind, opaque, dims in GAME_P1_TIERS:
            cv = build(kind, hero_cache)
            assert (cv.w, cv.h) == dims, key
            path = os.path.join(out_root, key)
            n = cv.save(path, opaque=opaque)
            report.append((key, '%dx%d' % dims, 'RGBA', n))
        for alias_key, src_key in GAME_P1_ALIASES:
            src = os.path.join(out_root, src_key)
            dst = os.path.join(out_root, alias_key)
            shutil.copyfile(src, dst)
            report.append((alias_key, 'alias of ' + os.path.basename(src_key), 'RGBA', os.path.getsize(dst)))

    # ---------- report ----------
    total = 0
    print('%-62s %-10s %-5s %10s  %s' % ('object key', 'dims', 'mode', 'bytes', 'note'))
    for row in report:
        key, dims, mode, n = row[:4]
        note = row[4] if len(row) > 4 else ''
        total += n
        print('%-62s %-10s %-5s %10d  %s' % (key, dims, mode, n, note))
    print('-' * 100)
    print('files written: %d   total bytes: %d (%.1f KB)' % (len(report), total, total / 1024.0))
    print('assets root: %s' % out_root)
    return 0


if __name__ == '__main__':
    sys.exit(main())
