# Chem-Factory — Asset Manifest & Spec (Direction A · Cozy Hub v2)

> **Status:** design spec for implementation (no code, no uploads yet). **Preview:** `design-previews/threejs/a-cozy-play-v2.png` (2560×1440, 16:9).
> **Companion docs:** `docs/design/HUB-VISUAL-RULES.md` — container/tier/banner/chest/robot/drag rules in full, expanded 10×10 logo grids, accessibility, preview generation record. Engineering/UX contracts: `docs/design/04-gameplay-frontend.md` (scene graph, procedural meshes, drop zones), `docs/design/cozy-gameplay-ux.md` (hub zones, flows, copy). This manifest owns **what assets exist**; the rules doc owns **how they render**; game values (costs, capacities, tiers, profiles) are server/SE-owned.
> **Previews are mood references only.** AI-baked text, price numbers ("250") and small glyphs are illustrative; production text, prices and logos are data rendered at runtime.

## 1. Conventions

- **Keys:** immutable, versioned MinIO keys `v1/<group>/<name>.<ext>` under bucket prefix `assets/` (public read via CDN). Never overwrite a versioned key; breaking art changes ship as `v2/...`. An `asset-manifest.json` maps logical ids → keys + `fallback` chain.
- **Formats:** sprites & textures = RGBA PNG (indexed/8-bit where possible; exact palette colours, no lossy alpha). Only opaque large images (hero, OG, loading) also ship as WebP derivatives. SVG is not used for pixel art.
- **Textures (tiled):** power-of-two (32/64/128 px), seamless on tiled axes, `NearestFilter`, `generateMipmaps=false`, `wrapS/T=RepeatWrapping`, `colorSpace=SRGBColorSpace`. ≤128 px, ≤15 distinct materials in scene.
- **Sprites:** transparent RGBA PNG, drawn at **1 texel = 1 low-res render pixel** (render target 480×270 desktop, 640×360 mobile), `NearestFilter`, no mipmaps, no smoothing in 2D canvas; origin **bottom-centre** for world sprites (banner/containers/crates use top-left pixel rects). DOM/2D use `image-rendering: pixelated` with integer scaling only.
- **Fallbacks:** every logical id has a procedural fallback (flat palette colour / canvas-drawn shape / DOM text) so a missing asset never blocks play. Fallbacks are listed per row.
- **No baked copy in art** except brand wordmark/hero. Station labels, plaques, banner, prices, recipe text, logo badges are runtime text/data.

## 2. Slice (P0) — 40 files + 9 logo data grids (vertical slice, ship first)

### 2.1 Landing & brand (3)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/images/landing-hero.png` | 2560×1440 · opaque | Key art: cozy diorama island (woody cauldron with gold ring, shelves of containers, mini stall + coins, pin notes, lantern) on charcoal stage; **right 58 % scene, left 42 % dark copy-safe** (no text baked) — art direction of `a-cozy-landing.png` | `#241A14` `#1B1612` `#6B4426` `#F2DFB8` `#E08A2C` `#F2B33D` `#38B6FF` | `<img srcset>` hero; always-on poster under the lazy `HeroScene`; **WebGL-off landing background** |
| `v1/images/landing-hero-1280.webp` | 1280×720 · opaque | Compressed derivative of hero (≤150 KB) for mobile srcset + loading poster | as above | `poster=` on canvas, `<picture>` 720w source |
| `v1/ui/logo-flask.png` | 32×32 · alpha | Pixel flask mark: nav, favicon source, loader, 2D-mode header, overlay title bars | `#38B6FF` `#1E5FA8` `#F2EFE6` `#241A14` | `<img>` 24–32 px, `image-rendering:pixelated`; fallback: flask emoji/SVG |

### 2.2 Textures & stage (6)

| Key | px · tile | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/textures/wood-floor.png` | 64×64 · XY seamless | Warm oak plank floor of the hub room | `#6B4426` `#7C5230` `#8C6038` `#3A2214` | `map` on floor box top, repeat ≈6×5; 2D-mode background tile |
| `v1/textures/wood-wall.png` | 64×64 · XY seamless | Warm plaster/panelled back walls | `#C9A77A` `#B8926A` `#9A7A55` `#D8BC92` | `map` on back-wall planes; fallback flat `#B8926A` |
| `v1/textures/stone-hearth.png` | 64×64 · XY seamless | Cobble for mixer pedestals & central hearth slab | `#7A7F86` `#5E646C` `#9AA0A6` `#3D4248` | `map` on pedestal cylinders / hearth box; fallback `#6B7078` |
| `v1/textures/shelf-wood.png` | 64×32 · X seamless | Shelf planks, crates, market counter body | `#6B4426` `#8C5A2E` `#A97142` `#3A2214` | `map` on shelf boards, crates, counter boxes |
| `v1/textures/awning-stripes.png` | 64×64 · X seamless | Stall awning: 4 vertical stripes (2 amber, 2 cream) + shaded hem row | `#E08A2C` `#F2DFB8` `#B8661C` `#D9C294` | `map` on canopy plane (repeat 2×1); 2D fallback CSS `repeating-linear-gradient` |
| `v1/ui/fog-vignette.png` | 512×288 · alpha | Dark edge vignette (`#120B07` → transparent) framing the diorama stage on top of canvas/poster | `#120B07` 0→85 % alpha | CSS overlay `pointer-events:none` over canvas + hero; fallback CSS `radial-gradient` |

### 2.3 Mixer stations (3)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/sprites/mixers/tier-01-woody.png` | 128×128 · alpha | **Woody** cauldron/mixer body (slice tier): bark-stave tub, rope bands, moss rim, ember glow underneath | `#6B4426` `#8C5A2E` `#5E8C4A` `#E08A2C` `#241A14` | `map` on cauldron body mesh (cylinder/lathe) at nearest; or billboard `Sprite`; fallback lathe + flat `#6B4426` |
| `v1/sprites/mixers/pedestal-empty.png` | 64×64 · alpha | Empty round stone mixer pedestal (locked/purchasable/owned-idle base) | `#7A7F86` `#5E646C` `#9AA0A6` `#3D4248` | `map` on pedestal mesh or `Sprite`; states via tint (locked ×0.65) + overlays |
| `v1/sprites/ui/padlock.png` | 16×16 · alpha | Padlock overlay on locked slots (with price plaque) | `#F2B33D` `#B8791A` `#241A14` | `Sprite` billboard 16 px over pedestal; `<img>` in 2D mode |

### 2.4 Chest, market & props (8)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/sprites/props/chest-closed.png` | 64×64 · alpha | Money chest, lid shut (resting state, **no number at rest**; opens into coin spill + DOM plaque `CHEST · N coins`) | `#6B4426` `#8C5A2E` `#F2B33D` `#B8791A` `#241A14` | `map` on chest base/lid / `Sprite`; swaps with open via texture swap |
| `v1/sprites/props/chest-open.png` | 64×64 · alpha | Money chest, lid open revealing glowing coins | above + `#FFE08A` `#FFF3B0` | texture swap on payout/click; + `v1/ui/fx/sparkle` burst |
| `v1/sprites/props/coin.png` | 16×16 · alpha | Single gold coin (payout sprites, balance icon, price prefix) | `#FFE08A` `#F2B33D` `#B8791A` `#6B4426` | `Sprite` pool for coin-drop physics → chest; `<img>` in overlays/2D |
| `v1/sprites/props/plaque.png` | 48×16 · alpha | Wooden plaque frame/plate for dynamic labels (price tags, slot/mixer plates, open-chest plaque `CHEST · 250 coins`) | `#3A2214` `#6B4426` `#8C5A2E` `#F2DFB8` | 2D: draw plaque then text on `CanvasTexture`, or 9-slice behind a DOM plate; fallback parchment rect + 3 px border |
| `v1/sprites/props/market-stall.png` | 192×160 · alpha | Market stall: counter, posts, striped awning, drawers, coin stacks (stock crates placed separately) | `#6B4426` `#8C5A2E` `#E08A2C` `#F2DFB8` `#F2B33D` | `map` on stall group billboard/plane or box assembly; 2D-mode illustration |
| `v1/sprites/props/shelf-section.png` | 128×96 · alpha | Inventory shelf **bay frame** (boards, brackets, side posts; no slot count baked) — containers are placed into the slot grid by the engine (`HubScene`: 2 rows × 5; server `slots_total` is authoritative) | `#6B4426` `#8C5A2E` `#A97142` `#3A2214` | `map` on wall shelf quads; shelf expansion adds another bay; locked bay = frame ×0.65 + padlock/price tag |
| `v1/sprites/props/crate.png` | 48×48 · alpha | Closed wooden crate with **20×20 logo slot** at `(14,16)` (2× logo texels) — market stock, shelf overflow | `#6B4426` `#8C5A2E` `#A97142` `#3A2214` | `map`/`Sprite`; logo quad layered in front (see §4) |
| `v1/sprites/props/crate-open.png` | 48×48 · alpha | Open/empty crate (robot carry prop, stall pickup, empty-inventory state) | as `crate.png` + `#241A14` interior | `Sprite` on robot carry offset; empty-state prop |

### 2.5 Wall banner & sign (2)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/sprites/banner/banner-frame.png` | 128×192 · alpha | Banner cloth/frame: wooden rod, hanging ropes, gold trim + tassels, pointed parchment tail; **text area rect `(14,30,100,112)` stays clean** — name/LEVEL/XP are a **DOM plaque locked to the banner** (rules §5), optional canvas texture P1 | `#F2B33D` `#B8791A` `#6B4426` `#3A2214` `#F2DFB8` | cloth plane 2.2×1.9 on back wall (`map` or vertex-coloured cloth) + projection-anchored DOM `<button>` plaque; fallback: flat plane + DOM chip |
| `v1/sprites/banner/banner-sign.png` | 128×40 · alpha | Carved wooden `CHEM FACTORY` sign hanging above the banner (gold pixel letters on dark oak board) | `#F2B33D` `#FFE08A` `#6B4426` `#4A2E1A` `#241A14` | plane/box above banner anchored to the same back-wall frame; fallback: DOM wordmark in Press Start 2P |

### 2.6 Robot (1)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/sprites/robot/robot-sheet.png` | 256×128 · alpha (8×4 grid of 32×32 frames) | Tiny cute wind-up robot: idle, pickup, walk, walk carrying crate overhead, drop, celebrate — plays hatch → stall pickup → carry off right (≤2.8 s, rules §7) | `#F2DFB8` `#F2B33D` `#B8791A` `#6B4426` `#38B6FF` eye `#E08A2C` antenna | `Sprite` with `map.repeat=(1/8,1/4)`, `offset` per frame; 2D/reduced motion: no travel, crate swaps out + notice |

### 2.7 Material containers (4) — 32×32 sprites, logo decal rect defined

| Key | px · alpha | Type | Purpose | Palette | Logo rect (px, top-left origin) |
|---|---|---|---|---|---|
| `v1/sprites/containers/container-solid-bowl.png` | 32×32 · alpha | `solid` | Wide wooden **bowl** + heaped mound (powder/leaves), front tag carries the logo | `#A97142` `#6B4426` `#F2DFB8` `#3A2214` | `(11, 14, 10, 10)` |
| `v1/sprites/containers/container-gas-bottle.png` | 32×32 · alpha | `gas` | Stoppered **glassy gas bottle**: cylinder + cap + stopper, tinted vapour, bright glass glint, hanging logo tag | `#BFE9FF` `#9FE3FF` `#EAF7FF` `#A97142` `#3A2214` | `(11, 15, 10, 10)` |
| `v1/sprites/containers/container-liquid-bottle.png` | 32×32 · alpha | `liquid` | Round **bulb flask** (lab bottle): bulb + neck + cork, tinted liquid fill, front label carries the logo | `#BFE9FF` `#38B6FF` `#1E5FA8` `#EAF7FF` `#3A2214` | `(11, 15, 10, 10)` |
| `v1/sprites/containers/container-empty.png` | 32×32 · alpha | unknown | Generic sealed jar (unknown/legacy type, `?` logo) | `#C9A77A` `#8C6A46` `#3A2214` `#F2DFB8` | `(11, 15, 10, 10)` |

All four: draw sprite, then blit the 10×10 logo grid 1:1 into the logo rect (2× export at 64×64 doubles the rect). Logo grids are data (P0, §4), no image files required. **3D note:** `04-gameplay-frontend.md` §7.4 builds the in-scene containers procedurally (`ContainerMesh`: bowl+mound / bulb flask / stoppered bottle) with a separate logo label plane — the same decal contract applies (label plane = the logo rect, `#241A14` tile backing); these sprites are the 2D-mode, naming-preview, DOM-tile and fallback artwork, and may stand in for `ContainerMesh` until procedural meshes ship.

### 2.8 FX (2)

| Key | px · alpha | Purpose | Palette | Three.js / DOM use |
|---|---|---|---|---|
| `v1/sprites/fx/bubble.png` | 8×8 · alpha | Cauldron bubbles (tinted per tier liquid colour) | white/grey ramp, tinted `#38B6FF` etc. | `THREE.Points`/`Sprite` pool in cauldron; procedural circle fallback |
| `v1/sprites/fx/sparkle.png` | 16×16 · alpha | Hover/upgrade/coin-burst sparkle (single frame) | `#FFE08A` `#FFF3B0` | `Sprite` bursts; fallback 4-point star drawn on canvas |

### 2.9 2D fallback & overlay icons (11) — 24×24 RGBA, transparent, `image-rendering:pixelated`

| Key | Purpose | Palette | Used in |
|---|---|---|---|
| `v1/ui/icons/type-solid.png` | Material type glyph (bowl) | `#A97142` `#F2DFB8` `#3A2214` | Picker rows, inventory chips, shelf legend, 2D mode |
| `v1/ui/icons/type-gas.png` | Material type glyph (glassy gas bottle) | `#BFE9FF` `#9FE3FF` `#3A2214` | as above |
| `v1/ui/icons/type-liquid.png` | Material type glyph (lab bottle) | `#38B6FF` `#1E5FA8` `#EAF7FF` | as above |
| `v1/ui/icons/coin.png` | Coin/balance glyph | `#F2B33D` `#FFE08A` `#B8791A` | Overlays, price rows, chest button, toasts |
| `v1/ui/icons/chest.png` | Money chest glyph (opens balances/profile) | `#8C5A2E` `#F2B33D` `#241A14` | 2D mode station/menu, profile overlay |
| `v1/ui/icons/star.png` | Star / favorite / discovery mark | `#F2B33D` `#FFE08A` `#241A14` | Recipe board cards, discovery reveal |
| `v1/ui/icons/robot-pickup.png` | Robot + crate + `!` notice glyph | `#F2DFB8` `#F2B33D` `#38B6FF` | Sale/pickup toast, market activity log, 2D mode |
| `v1/ui/icons/mixer.png` | Cauldron glyph (station picker) | `#3A3F47` `#38B6FF` `#F2B33D` | 2D station menu, overlay headers |
| `v1/ui/icons/shelf.png` | Shelf glyph (station picker) | `#8C5A2E` `#F2DFB8` `#3A2214` | 2D station menu, overlay headers |
| `v1/ui/icons/market.png` | Awning/stall glyph (station picker) | `#E08A2C` `#F2DFB8` `#3A2214` | 2D station menu, overlay headers |
| `v1/ui/icons/recipes.png` | Recipe note glyph (station picker) | `#F2DFB8` `#B89B6A` `#3A2214` | 2D station menu, overlay headers |

Fallback for all icons: Lucide glyph inside a wood plaque, or the matching container/coin sprite scaled ×2.

## 3. Full (P1) — 42 files + 9 optional logo PNGs (after the slice is verified)

### 3.1 Landing extras (3)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/images/landing-loading.png` | 640×360 · opaque | Small loading illustration (empty cauldron + shelves, no text) shown with progress bar while the 3D chunk loads | A palette | `<img>` inside loader; slice reuses hero poster |
| `v1/ui/logo-wordmark.png` | 384×160 · alpha | Pixel wordmark `CHEM FACTORY` (2 lines, chunky gold with `#241A14` outline) | `#F2B33D` `#E08A2C` `#241A14` `#FFF3B0` | OG card, WebGL-off header, README; DOM title stays Press Start 2P |
| `v1/ui/og-card.png` | 1200×630 · opaque | Social/OG card: hero crop + wordmark + tagline strip | A palette | static `<meta property="og:image">` |

### 3.2 Texture extras (4)

| Key | px · tile | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/textures/wood-beam.png` | 32×32 · XY seamless | Dark walnut beams, trims, banner rod, shelf frames | `#4A2E1A` `#6B4426` `#2E1B10` | `map` on trims/posts; fallback flat `#4A2E1A` |
| `v1/textures/recipe-paper.png` | 64×64 · non-tiled | Parchment for recipe notes/board backing (ink lines are dynamic canvas) | `#F2DFB8` `#D9C294` `#B89B6A` `#3A2214` | `map` on note/board quads; fallback flat parchment + border |
| `v1/textures/banner-cloth.png` | 64×64 · XY seamless | Cloth/parchment weave for the banner cloth face and optional baked banner canvas | `#F2DFB8` `#E6CFA3` `#C9AD7C` | cloth plane `map`/pattern fill; fallback vertex-coloured plane `#F2DFB8` |
| `v1/textures/brass-trim.png` | 32×32 · XY seamless | Brass pipes, lantern shells, banding | `#F2B33D` `#B8791A` `#FFE08A` | `map` on pipes/tori; fallback `MeshLambert #F2B33D` |

### 3.3 Mixer tiers & station extras (9)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/sprites/mixers/tier-02-rocky.png` | 128×128 · alpha | **Rocky** tier: chiselled boulder basin, cyan rune inlays | `#8A8F96` `#5E646C` `#B4B9BF` `#38B6FF` | `map` on cauldron body / `Sprite` |
| `v1/sprites/mixers/tier-03-iron.png` | 128×128 · alpha | **Iron** tier: black cast-iron cauldron, rivets (classic preview look) | `#2A2A2E` `#4A4A52` `#6C6C76` `#38B6FF` | as above |
| `v1/sprites/mixers/tier-04-bronze.png` | 128×128 · alpha | **Bronze** tier: copper body, brass handles, verdigris drip | `#B87333` `#E0A45C` `#4FA38A` `#5E3B1F` | as above |
| `v1/sprites/mixers/tier-05-silver.png` | 128×128 · alpha | **Silver** tier: pale steel body, etched chevron band, cool gleam | `#C9CED6` `#8E96A3` `#F4F7FB` `#3A3F47` | as above |
| `v1/sprites/mixers/tier-06-golden.png` | 128×128 · alpha | **Golden** tier: ornate gold, gem studs, winged handles | `#F2B33D` `#FFD86B` `#B8791A` `#FF5A5F` | as above |
| `v1/sprites/mixers/tier-07-diamond.png` | 128×128 · alpha | **Diamond** tier: faceted crystal basin, icy sparkle pixels | `#BFF3FF` `#7FD9F5` `#FFFFFF` `#3E8FB0` | as above |
| `v1/sprites/mixers/tier-08-rainbow_magician.png` | 128×128 · alpha | **Rainbow Magician** tier (`rainbow_magician`): prismatic cauldron, wizard hat + stars; rim rainbow strip cycles the palette (≤2 Hz, static in reduced motion) | `PALETTE_8` accents + `#A66BFF` `#241A14` | as above; body static, rim strip animates |
| `v1/sprites/mixers/pedestal-locked.png` | 64×64 · alpha | Baked locked pedestal variant (greyed stone, dark top, chain) — optional over tint path | `#4E5259` `#33373D` `#2A2D33` | `Sprite`/`map`; fallback = `pedestal-empty` ×0.65 + padlock |
| `v1/sprites/ui/selection-ring.png` | 128×64 · alpha | Elliptical floor hover/selection ring (brass gold outer, amber inner) | `#FFF3B0` `#F2B33D` `#E08A2C` | plane on floor under focused station; fallback torus mesh + emissive |

### 3.4 Prop & interaction extras (9)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/sprites/props/chest-glow.png` | 64×64 · alpha | Additive coin-shine overlay for open chest (pulsing ≤1 Hz) | `#FFF3B0` `#FFE08A` | additive `Sprite` over `chest-open`; off in reduced motion |
| `v1/sprites/props/coin-spin.png` | 64×16 · alpha (4×16×16 frames) | Spinning coin for market stall / payout idle | `#FFE08A` `#F2B33D` `#B8791A` | animated `Sprite` atlas (repeat 1/4,1) |
| `v1/sprites/props/recipe-board.png` | 128×96 · alpha | Wooden recipe board with brass pins (notes are separate quads/overlay) | `#6B4426` `#3A2214` `#F2B33D` `#D9C294` | `map` on wall board quad; fallback box + parchment plane |
| `v1/sprites/props/recipe-note-1.png` | 24×32 · alpha | Pinned parchment note sprite (scribble lines only, no readable text) | `#F2DFB8` `#B89B6A` `#3A2214` | `Sprite` on board; unknown/discovered cards come from DOM overlay |
| `v1/sprites/props/recipe-note-2.png` | 24×32 · alpha | Variant 2 (star + flask doodle) | `#F2DFB8` `#5E8C4A` `#E08A2C` `#3A2214` | as above |
| `v1/sprites/props/lantern.png` | 32×48 · alpha | Hanging brass lantern shell (light itself is a point light) | `#F2B33D` `#B8791A` `#FFF3B0` | `map` on lantern mesh; fallback emissive sphere + cylinder |
| `v1/sprites/props/plant-pot.png` | 48×48 · alpha | Potted green plant (ambient decor; also moss-green accent token) | `#5E8C4A` `#8FC46B` `#B5651D` `#3A2214` | `Sprite` at corners of hub for depth |
| `v1/sprites/ui/cursor-hand.png` | 24×24 · alpha | Open pixel hand cursor when hovering draggable containers | `#F2DFB8` `#3A2214` `#F2B33D` | CSS `cursor:url(...) 6 2, grab`; only on fine pointers |
| `v1/sprites/ui/cursor-hand-grab.png` | 24×24 · alpha | Closed/grab hand cursor while dragging | as above | CSS `cursor:url(...) 6 2, grabbing` |

### 3.5 Robot extras (1)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/sprites/robot/robot-shadow.png` | 24×8 · alpha | Soft blob contact shadow under robot (and other sprites) | `#120B07` 45 % alpha | floor `Sprite`; fallback procedural ellipse |

### 3.6 Container & logo extras (10)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/sprites/containers/container-atlas.png` | 128×32 · alpha | 4 containers in one row (solid, gas, liquid, empty) — draw-call optimisation | container palettes | one texture + UV offsets (32 px steps, logo rects +32 px per cell) |
| `v1/logos/seeded/<key>.png` ×9 | 10×10 · alpha | Optional baked PNGs of the 9 data grids (`water`, `dirt`, `weed_seed`, `warm_air`, `paper`, `planted_weed`, `weed`, `dried_weed`, `weed_cigarette`) | grid palettes (§4) | `DataTexture` from grid is primary; PNG is cache/social fallback |

### 3.7 FX extras (4)

| Key | px · alpha | Purpose | Palette | Use |
|---|---|---|---|---|
| `v1/sprites/fx/sparkle-sheet.png` | 64×16 · alpha (4×16×16) | Animated sparkle (hover ring, upgrade, coin burst) | `#FFF3B0` `#FFE08A` `#F2B33D` | `Sprite` atlas 4 frames @ 10 fps; replaces single `sparkle.png` |
| `v1/sprites/fx/steam-sheet.png` | 64×16 · alpha (4×16×16) | Soft steam puff (cauldron idle, gas bottle, dried_weed mix) | `#F2DFB8` → transparent | `Sprite` atlas, alpha 55 %; off in reduced motion |
| `v1/sprites/fx/upgrade-burst.png` | 32×32 · alpha | One-shot upgrade/purchase burst (star + rays) | `#FFF3B0` `#F2B33D` `#E08A2C` | `Sprite` scale+fade 300 ms on purchase/slot unlock |
| `v1/sprites/fx/blob-shadow.png` | 32×16 · alpha | Generic contact shadow for props | `#120B07` 40 % alpha | floor `Sprite` under chest/stall/robot |

### 3.8 UI icon extras (2)

| Key | Purpose | Palette | Used in |
|---|---|---|---|
| `v1/ui/icons/back.png` | Pixel back arrow (24×24) | `#F2DFB8` `#3A2214` | 2D mode header, sheet close affordance |
| `v1/ui/icons/xp.png` | XP spark/level glyph (24×24) | `#F2B33D` `#FFE08A` `#241A14` | Banner overlay, profile card, XP toasts |

## 4. Logo data grids (P0, fileless) & decal contract

**Type map for seeded materials:** liquid = `water`; gas = `warm_air`; solid = the other 7. The backend `material_type` wins when present; this map is the fallback. Each grid is 10 rows × 10 chars (`/` = row break), 1 char = 1 palette texel, background char `B` = opaque logo background (no transparency inside a logo).

**User-painted discovery logos** (naming dialog, `04-gameplay-frontend.md` §11, `cozy-gameplay-ux.md` §3.3): 10 rows × 10 chars from `0–7` and `.` (transparent → dark walnut backing `#241A14`): `0 #FFF6E5` Snow · `1 #F2B33D` Brass Gold · `2 #E08A2C` Amber · `3 #E05A7A` Berry · `4 #7DB85C` Moss Sprout · `5 #38B6FF` Potion Blue · `6 #A77BE0` Plum · `7 #2FBFAF` Teal. Serialized to 10×10 hex grids (`#241a14` for transparent cells) and rendered with the same decal contract (hex colours, 1 texel = 1 cell, nearest only). Missing or malformed logos (any material) → deterministic symmetric 10×10 sigil seeded by material id/key + type accent — never blank.

- **water** · liquid · `B=#1E5FA8 D=#2A7BC9 W=#38B6FF L=#9FE3FF`
  `BBBBBBBBBB/BBBBBWLBBB/BBBBWWLBBB/BBBBWWWLBB/BBBWWLWWBB` · `BBBWLWWWBB/BBBWLWWWBB/BBBBWWWWBB/BBBBBWWBBB/BBBBBBBBBB`
- **dirt** · solid · `B=#2A1C12 A=#8B5A2B D=#5E3B1F S=#D9A066 G=#7FBF5A`
  `BBBBBBBBBB/BBBBGGBBBB/BBBBGGBBBB/BBBAAAAABB/BBAAAAAABB` · `BAAASAAAAB/BASAAAADAB/BAAADAAASB/BDAAADDDDB/BBBBBBBBBB`
- **weed_seed** · solid · `B=#3A2E1C S=#D9B36A L=#F5E3B0 D=#8A6A34`
  `BBBBBBBBBB/BBBBSSSBBB/BBBSSSSSBB/BBSSLSSSSB/BBSSLLSSSB` · `BBSDSLSSSB/BBSDSSSSSB/BBBBSSSSBB/BBBBBSSBBB/BBBBBBBBBB`
- **warm_air** · gas · `B=#245A73 W=#EAF7FF C=#9FE3FF A=#FFB86B`
  `BBBBBBBBBB/BBWWWWWBBB/BBBBBBCWBB/BBBBBCWBBB/BWWWWWWBBB` · `BCCCCCCBBB/BBBAWWWBBB/BBBBBBWWBB/BBBBBBCWBB/BBBBBBBBBB`
- **paper** · solid · `B=#3F4A5A P=#F2DFB8 D=#B89B6A L=#FFF6DC`
  `BBBBBBBBBB/BBPPPPPPPB/BBPDDDDPPB/BBPPPPPPPB/BBPDDDDDPB` · `BBPPPPPPPB/BBPDDDPPLB/BBPPPPPPPB/BBPPPPPLLB/BBBBBBBBBB`
- **planted_weed** · solid · `B=#2A1C12 G=#5E8C4A L=#8FC46B T=#B5651D S=#8F4E1A`
  `BBBBBBBBBB/BBBBGGBBBB/BBBGGLGGBB/BBBBBGBBBB/BBBTTTTBBB` · `BBTTTTTSBB/BBTTTTTSBB/BBTTTTTSBB/BBBTTTSBBB/BBBBBBBBBB`
- **weed** · solid · `B=#1F3A22 G=#5E8C4A L=#8FC46B D=#3F6B34`
  `BBBBBBBBBB/BBBBGGBBBB/BBBGGLGGBB/BBBGLLGGBB/BBGGLGLGGB` · `BBGLLGDGGB/BBGGLGDGGB/BBBGLGDGBB/BBBBGGDBBB/BBBBBGGBBB`
- **dried_weed** · solid · `B=#2E2016 A=#C98F3A L=#E8B95C R=#A0522D S=#5E3B1F`
  `BBBBBBBBBB/BBAALAAABB/BBAALAARBB/BBBAALARBB/BBAALARABB` · `BBBAARABBB/BBBBRARBBB/BBBBRRRRBB/BBBBBSBBBB/BBBBBBBBBB`
- **weed_cigarette** · solid · `B=#2B2A4A G=#9AA0B5 A=#FFB020 E=#FF7A2F W=#F2EFE6 S=#B9B4A6 T=#A97142`
  `BBBBBGBBBB/BBBBGGBBBB/BBBGBBBBBB/BBBGBBBBBB/BBBBBBBBBB` · `BAEWWWWTBB/BAEWWWWTBB/BEESSSSTBB/BEESSSSTBB/BBBBBBBBBB`

**Decal rendering contract (all renderers):**
1. Build the 10×10 texture from `grid` + `palette` — either `THREE.DataTexture(Uint8Array(10*10*4))` or a 10×10 `CanvasTexture` with one `fillRect` per cell (`LogoTextureCache`, `04-gameplay-frontend.md` §7.4, hex grids) — always `NearestFilter` min/mag, `generateMipmaps=false`, `colorSpace=SRGBColorSpace`; **never** the default linear filter. DOM/SVG fallback: `<svg viewBox="0 0 10 10" shapeRendering="crispEdges">`.
2. Container sprite (32×32) is rendered first; the logo is a **separate 10×10 quad** with polygon offset / `renderOrder+1` placed 0.25 px in front of the container plane over `logoRect` (pixel rect, top-left origin). Result: 1 logo texel = 1 sprite texel = 1 render pixel at reference zoom.
3. 2D canvas path: `ctx.imageSmoothingEnabled=false`; blit logo pixels into `logoRect` (integer coords only). DOM chips: 40×40 px `image-rendering:pixelated` canvas (integer ×4 scale).
4. Unknown/custom material: `seededLogo(key)` → if `key` is beyond the 9 seeds, deterministic hash of `key` picks one of 6 symmetric 10×10 templates tinted by the material's type accent (`solid #A97142`, `gas #9FE3FF`, `liquid #38B6FF`); server-supplied `logo` grid overrides. Never render a blank or unstyled logo.
5. Contrast guard: logo background must differ from container body by ≥ 2 palette steps; if not, add a 1 px `#241A14` outline around the decal quad (baked into container art).

## 5. Mixer tier visual tokens (8 tiers)

| # | Key (server `tier_key`) | Plate name | Body palette | Liquid / glow | Unique silhouette cue | FX | Ring |
|---|---|---|---|---|---|---|---|
| 1 | `woody` | WOODY | `#6B4426` `#8C5A2E` `#5E8C4A` | `#E08A2C` embers | bark staves + rope bands + moss tuft | embers, smoke | `#F2B33D` |
| 2 | `rocky` | ROCKY | `#8A8F96` `#5E646C` `#B4B9BF` | `#38B6FF` | chiselled boulder + rune inlay | dust puffs | `#F2B33D` |
| 3 | `iron` | IRON | `#2A2A2E` `#4A4A52` `#6C6C76` | `#38B6FF` | smooth round belly + rivet row (4 rivets) | steam | `#F2B33D` |
| 4 | `bronze` | BRONZE | `#B87333` `#E0A45C` `#4FA38A` | `#5FD38A` | brass ring handles + patina drip | verdigris sparks | `#F2B33D` |
| 5 | `silver` | SILVER | `#C9CED6` `#8E96A3` `#F4F7FB` | `#BFF3FF` | chevron etched band + tall rim | cold glints | `#9FE3FF` |
| 6 | `golden` | GOLDEN | `#F2B33D` `#FFD86B` `#B8791A` | `#FFE08A` | gem studs + winged handles | gold sparkles | `#FFF3B0` |
| 7 | `diamond` | DIAMOND | `#BFF3FF` `#7FD9F5` `#FFFFFF` | `#EAFBFF` | faceted 6-sided crystal basin + prism shards | crystal twinkles | `#BFF3FF` |
| 8 | `rainbow_magician` | RAINBOW | `PALETTE_8` + `#A66BFF` | white + rim cycling | wizard hat, stars, rainbow rim strip (≤2 Hz) | confetti + stars | cycling sequence |

Tier name is always shown as text on the station plaque (`MIXER 1 · GOLDEN` / short `RAINBOW`) — hue is never the only signal; unknown `tier_key` renders as `woody`. Speeds, costs, unlock order and batch limits are server/SE values (`04-gameplay-frontend.md` §C3, `cozy-gameplay-ux.md` §4.5); this table fixes art tokens only.

## 6. Production priority (vertical slice order)

| Order | Asset(s) | Why first | Unblocks |
|---|---|---|---|
| 1 | `landing-hero.png` + `-1280.webp` | First paint, poster, WebGL-off fallback | Landing, loader, 2D mode |
| 2 | `wood-floor.png`, `wood-wall.png`, `stone-hearth.png`, `shelf-wood.png`, `awning-stripes.png`, `fog-vignette.png` | Room exists and reads "cozy" without any prop | Hub scene composition |
| 3 | `tier-01-woody.png`, `pedestal-empty.png`, `padlock.png`, `plaque.png`, `selection-ring` (procedural torus OK) | Proves the 4-slot mixer row (1 owned + 3 locked w/ price) | Mixer slots + upgrades UI |
| 4 | `shelf-section.png`, 4 container sprites + 9 logo data grids | Proves type-shaped containers + 10×10 logo decal readability | Inventory + drag/drop |
| 5 | `chest-closed.png`, `chest-open.png`, `coin.png` | Proves the money-chest feedback loop | Balance, payouts, market sales |
| 6 | `banner-frame.png`, `banner-sign.png` + projection-anchored DOM banner plaque | Proves name/LEVEL/XP on the wall, not a HUD chip | Profile, level-up |
| 7 | `market-stall.png`, `crate.png`, `crate-open.png`, `robot-sheet.png` | Proves the sold-out → robot pickup moment | Market loop |
| 8 | FX (`bubble.png`, `sparkle.png`), 11 UI fallback icons, `logo-flask.png` | Polish + complete 2D fallback | QA of both render modes |
| 9 | P1 tiers 2–8, extras, remaining P1 props | Content depth after the slice loop is verified | Full game |

**Slice done:** all 40 P0 files load from `v1/` keys (or their procedural fallbacks render); the 9 logos render from data; hub is playable with pointer, touch and keyboard; WebGL-off 2D mode works with icons and poster.

## 7. Counts & provenance

- **P0 slice:** 40 image files (3 landing, 6 textures, 3 mixer, 8 props, 2 banner/sign, 1 robot sheet, 4 containers, 2 FX, 11 UI icons) + 9 fileless logo grids = **49 logical assets**.
- **P1 full:** 42 image files (3 landing, 4 textures, 9 mixer, 9 props, 1 robot, 1 container atlas + 9 optional logo PNGs, 4 FX, 2 UI icons) → **91 assets total** (82 files + 9 logo grids) when everything ships.
- **Runtime-generated (no file, do not commission):** banner text/XP bar canvas, plaque/price/label text, recipe note copy, station name plates, selection tinting, coin/robot frame animation, hash logos for custom materials, 2D-mode fallbacks.
- **Preview:** `a-cozy-play-v2.png`, 2560×1440 PNG, generated with `tools.generate_image` (`openrouter/sourceful/riverflow-v2.7-pro`) using `a-cozy-play.png` as reference, then one refinement pass over the first render. Known AI artifacts are listed in `docs/design/HUB-VISUAL-RULES.md` §11.
