# Chem-Factory pixel-art asset generator (`tools/asset-gen`)

Deterministic, re-runnable, **stdlib-only** Python generator for the Chem-Factory
pixel-art assets described in `frontend/design-previews/threejs/ASSET-MANIFEST.md`.
No Pillow / ImageMagick / Node packages are required: `pixlib.py` contains a
small PNG encoder + decoder (zlib/struct) and crisp integer-only drawing
primitives (no antialiasing). WebP encoding of the hero derivative shells out to
macOS `sips` (1280×720 resize) + `cwebp` (encode, quality ladder until ≤150 KB).

## Run

```bash
# run from the monorepo root
python3 tools/asset-gen/generate_p0.py           # 48 files (40 P0 + 8 P1 mixer) -> assets/
python3 tools/asset-gen/verify_assets.py         # P0 gate: keys, dims, alpha, palettes, seams, logo rects, hero, robot frames
python3 tools/asset-gen/generate_p1_missing.py   # 7 P1 'live-hub' files (recipe paper/board/notes, banner cloth, chest glow, blob shadow)
python3 tools/asset-gen/verify_p1_missing.py     # P1 live-hub gate: dims, palettes, XY tiling, logo window, radial falloff, manifest keys
python3 tools/asset-gen/contact_sheet.py --out /tmp/chemfactory-sheets   # human review sheets (never inside the repo)
```

Options: `--out DIR` (assets root), `--no-p1-tiers`, `--no-webp` (generate only).
The generators overwrite only their own files and never delete other agents' files.
Total after both generators: 55 files (40 P0 + 15 P1).

## Output mapping (C19, `docs/design/04-gameplay-frontend.md` §2 / §13.1)

| Manifest keys | Object key under `assets/` (repo root) |
|---|---|
| `v1/images/landing-hero.png`, `v1/images/landing-hero-1280.webp`, `v1/ui/logo-flask.png` (+ P1 landing files when added) | `landing/v1/...` |
| everything else (`v1/textures/...`, `v1/sprites/...` incl. `sprites/ui/*`, `v1/ui/icons/...`, `v1/ui/fog-vignette.png`) | `game/v1/...` |

No `asset-manifest.json` is written. Keys match `frontend/src/assets/manifest.ts`.

## Files

| File | Role |
|---|---|
| `pixlib.py` | PNG encode/decode, `Canvas` (rects, ellipses, polygons, lines, outline, nearest scale, crop), tiling helpers |
| `pixfont.py` | 4×6 (5-wide M/N/W) chunky pixel caps font + the nine seeded 10×10 logo grids (§4) + `?` sigil |
| `gen_landing.py` | `landing-hero.png` (scene extracted from artist-approved `a-cozy-landing.png`, baked cursor inpainted, 1.8× nearest, charcoal stage, left 42% copy-safe) + `logo-flask.png` |
| `gen_textures.py` | `wood-floor`, `wood-wall`, `stone-hearth`, `shelf-wood`, `awning-stripes`, `fog-vignette` |
| `gen_props.py` | pedestal (empty/locked), padlock, coin, plaque, chest closed/open, shelf-section, crate/crate-open, market-stall, banner-frame, banner-sign |
| `gen_items.py` | 4 containers (baked representative 10×10 logo + 1px `#241A14` guard ring), bubble, sparkle, 11 UI icons |
| `gen_robot.py` | `robot-sheet.png` 256×128: 8×4 frames of 32×32 (idle/pickup, walk 8f, carry 8f, place/celebrate) |
| `gen_tiers.py` | 8 mixer tiers 128×128: P0 `tier-01-woody` + P1 `tier-02-rocky` … `tier-08-rainbow-magician` |
| `gen_p1_missing.py` | 7 P1 live-hub builders: recipe-paper, banner-cloth, recipe-board, recipe-note-1/2, chest-glow, blob-shadow |
| `generate_p0.py` | orchestrator (writes P0 + P1 mixer outputs, WebP conversion) |
| `generate_p1_missing.py` | writes the 7 P1 live-hub PNGs under `assets/game/v1/...` |
| `verify_assets.py` | automated verification of the P0 (+ mixer) tree |
| `verify_p1_missing.py` | automated verification of the 7 P1 live-hub files |
| `contact_sheet.py` | builds 4 review sheets into a temp/output dir |

## P0 (40 files)

- Landing (3): `landing/v1/images/landing-hero.png` 2560×1440 opaque, `landing/v1/images/landing-hero-1280.webp` 1280×720 (≤150 KB), `landing/v1/ui/logo-flask.png` 32×32.
- Textures (6): wood-floor 64×64, wood-wall 64×64, stone-hearth 64×64, shelf-wood 64×32, awning-stripes 64×64 (strict manifest palettes; tile axes verified), fog-vignette 512×288.
- Mixer (3): tier-01-woody 128×128, pedestal-empty 64×64, sprites/ui/padlock 16×16.
- Props (8): chest-closed/open 64×64, coin 16×16, plaque 48×16, market-stall 192×160, shelf-section 128×96, crate / crate-open 48×48 (logo slot (14,16,20,20) flat `#241A14`).
- Banner (2): banner-frame 128×192 (text rect (14,30,100,112) pure `#F2DFB8`), banner-sign 128×40 (`CHEM FACTORY` in gold pixel caps).
- Robot (1): robot-sheet 256×128. Containers (4): 32×32 with baked logo rects (solid bowl 11,14; gas/liquid/empty 11,15).
- FX (2): bubble 8×8, sparkle 16×16. Icons (11): 24×24 RGBA.

## P1 already generated (15 files)

- Mixer tiers (from `generate_p0.py`): `tier-02-rocky` … `tier-08-rainbow-magician` (128×128, C24
  hyphenated filename) and `pedestal-locked.png` (64×64).
- Live-hub assets (from `generate_p1_missing.py`, keys identical to `frontend/src/assets/manifest.ts`):
  - `textures/recipe-paper.png` 64×64 RGB — aged parchment sheet, non-tiled (border, 3 corner ticks, stains, crease, dog-ear).
  - `textures/banner-cloth.png` 64×64 RGB — XY-seamless plain-weave cloth, light tones only (clean behind the DOM plaque).
  - `sprites/props/recipe-board.png` 128×96 RGBA — oak board, brass corners/pins, parchment backing clean in the note area.
  - `sprites/props/recipe-note-1.png` 24×32 RGBA — iron tack, scribble lines, bottom-right dog-ear.
  - `sprites/props/recipe-note-2.png` 24×32 RGBA — amber pin, moss star + amber flask doodle, bottom-left dog-ear.
    Both notes keep the 16×16 logo window at px (4,3)–(20,19) 100 % parchment (engine `LogoDecal` size/pos).
  - `sprites/props/chest-glow.png` 64×64 RGBA — additive radial coin-shine glow (#FFF3B0 → #FFE08A), transparent border.
  - `sprites/fx/blob-shadow.png` 32×16 RGBA — soft ellipse `#120B07` 40 % alpha (peak 102), transparent border.

Remaining P1 not yet generated: landing extras (loading, wordmark, OG card), textures
`wood-beam`/`brass-trim`, props (chest-glow done; coin-spin, notes board extras, lantern,
plant-pot, cursors, robot-shadow), container-atlas + 9 seeded logo PNGs, FX extras
(sparkle-sheet, steam-sheet, upgrade-burst), `selection-ring`, icons `back`/`xp`.
