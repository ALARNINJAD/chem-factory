# Chem-Factory — Hub Visual Rules (Direction A · Cozy Hub v2)

> **Companion docs:** `frontend/design-previews/threejs/THREEJS-DESIGN-DIRECTIONS.md` (Direction A chosen) · `frontend/design-previews/threejs/ASSET-MANIFEST.md` (asset keys, sizes, slice/full split, logo grids, tier tokens) · `docs/design/04-gameplay-frontend.md` (scene graph, procedural meshes, drop zones, physics island: authoritative for *how it is built*) · `docs/design/cozy-gameplay-ux.md` (hub zones, flows, copy: authoritative for *what the player does*).
> **Evolved hub preview:** `frontend/design-previews/threejs/a-cozy-play-v2.png` (2560×1440, 16:9). Earlier mood boards: `a-cozy-landing.png`, `a-cozy-play.png`.
> **Rule zero:** the preview is a mood + composition reference. This document owns palette, pixel craft, readability and feedback; where the AI preview differs (§13) or where game values appear (costs, capacities, tier stats), the companion docs + server data win.

---

## 1. Palette tokens & contrast

| Token | Hex | Role | Notes |
|---|---|---|---|
| Night Walnut | `#241A14` | Text on parchment, outlines, dark UI, logo backing tile | 13.0:1 on Parchment; 9.16:1 on Brass Gold |
| Deep Wood | `#3A2214` | Panel borders (3 px), plaque base, bar tracks | `#F2DFB8` on it = 11.29:1 |
| Stage Shadow | `#120B07` | Hard offset shadows (`4px 4px 0`), vignette | never for body text |
| Stage Charcoal | `#1B1612` | Page/stage backdrop behind the diorama | warmer than the old `#14161d` |
| Oak Brown | `#6B4426` | Wood frames, beams, floor base, logo frames | `#F2DFB8` on it = 6.46:1 |
| Parchment | `#F2DFB8` | Overlay panels, banner cloth, labels | default light surface |
| Amber | `#E08A2C` | Primary buttons, awning stripes, embers | **walnut text only** (6.36:1); white on Amber fails (2.68:1) |
| Brass Gold | `#F2B33D` | Display title, XP fill, coins, affordable prices, level-up | 9.16:1 on Night Walnut; 7.96:1 on Deep Wood |
| Coin Highlight | `#FFE08A` | Coin/XP highlights, 1 px sparkle | 13.21:1 on Night Walnut |
| Frost | `#FFF3B0` | Selection-ring core, top highlight | decorative only |
| Moss Green | `#5E8C4A` | Plants, success accents | decorative — `#241A14` on `#8FC46B` (8.34:1) for text |
| Leaf Light | `#8FC46B` | Success text on dark, fresh growth | |
| Potion Blue | `#38B6FF` | Cauldron glow, **valid drop-zone rings**, focus ring, liquid accent | 7.55:1 on Night Walnut (focus ring: 3 px, 2 px offset) |
| Glass Blue | `#BFE9FF` | Gas bottles, diamond tier, glass highlights | decorative |
| Alert (on dark) | `#FF7A5C` | Unaffordable price on dark plaque, error icons on scene | 6.64:1 on Night Walnut |
| Alert (on parchment) | `#8F2A1A` | Error / insufficient text inside parchment overlays | 6.37:1 on Parchment |
| `PALETTE_8` (logo editor) | `#FFF6E5` Snow · `#F2B33D` Brass Gold · `#E08A2C` Amber · `#E05A7A` Berry · `#7DB85C` Moss Sprout · `#38B6FF` Potion Blue · `#A77BE0` Plum · `#2FBFAF` Teal | User-painted discovery logos + rainbow-magician rim cycle | swatch names match `04-gameplay-frontend.md` §7.3/§11 |

**Rules:** every text/background pair ships ≥ 4.5:1 (verified pairs above are ≥ 5.0:1); `#C8553D` fails on both surfaces (3.91 / 3.32) so it is **not** a text token; state is always triple-coded (colour + icon/shape + text). Focus indicator on parchment uses a two-tone ring (3 px `#38B6FF` outer + 2 px `#241A14` inner edge) because Potion Blue alone is weak against Parchment.

---

## 2. World pixel rules

- Render target ≈ 640 px wide backing (dpr-derived per `04-gameplay-frontend.md` §7.1) integer-upscaled with nearest filtering; `image-rendering: pixelated` on the canvas is not enough on its own. Pixel fonts in DOM stay crisp at native size.
- Textures 32/64 px (≤128), `NearestFilter`, `generateMipmaps=false`, `SRGBColorSpace`, `RepeatWrapping` when tiled. Sprites are pixel-true at 1 texel = 1 render pixel at hub pose; never scale sprites non-integer in 2D.
- Lighting stays warm: hemisphere + 1–2 lantern point lights `#FFC66B` + blue cauldron light `#38B6FF`. No bloom, no outlines, no shadow maps (flat blob shadows), no scanlines over DOM/overlays.
- DOM overlays (shadcn) are **not** pixelated: parchment fill, 3 px `#3A2214` border, notched corners, `4px 4px 0 #120B07` shadow, Press Start 2P (caps ≥ 12 px) / Pixelify Sans 600 / Nunito. World labels, name plates and the banner plaque are **DOM buttons anchored to projected 3D anchors** (crisp + accessible), not baked textures.
- Three.js may build props procedurally (`04-gameplay-frontend.md` §7.3–7.5); every procedural prop has a matching art token below and an optional sprite/texture file. Missing asset files never block the scene.

---

## 3. Material containers & logo decals

**Type → container mapping (art only; `type` comes from the backend, defaults per manifest §4; unknown → empty jar).**

| Material type | Silhouette (3D `ContainerMesh` / 32×32 sprite) | Logo placement | Sprite key (P0) · logo rect `(x, y, w, h)` |
|---|---|---|---|
| `solid` | Wide wooden **bowl** with heaped mound; front tag | Logo tile on the bowl front | `container-solid-bowl.png` · `(11, 14, 10, 10)` |
| `gas` | Stoppered **glassy gas bottle**: cylinder + cap + stopper, tinted vapour, bright glint | Logo tile on a hanging tag (front-bottom) | `container-gas-bottle.png` · `(11, 15, 10, 10)` |
| `liquid` | Round **bulb flask**: bulb + neck + cork, tinted liquid fill | Logo tile on the front label | `container-liquid-bottle.png` · `(11, 15, 10, 10)` |
| unknown / legacy | Sealed jar, `?` | `?` sigil | `container-empty.png` · `(11, 15, 10, 10)` |

- **Logo data (two formats, one renderer):** (a) seeded materials = manifest §4 grids with per-material palettes; (b) user-painted discoveries = 10×10 cells of `0–7` (`PALETTE_8`) or `.` transparent, stored/serialized as 10×10 hex (transparent = `#241A14` backing). Missing or malformed logo → deterministic symmetric 10×10 **sigil** from material id/key + type accent — never blank.
- **Decal integrity:** logo is its own nearest-filtered texture (10×10 `DataTexture`/`CanvasTexture`, no mips, sRGB) on a separate label plane/quad (or SVG `shapeRendering="crispEdges"` in DOM). 1 logo texel = 1 container texel = 1 render px at hub pose; DOM tiles integer-scaled (e.g. 40×40 = 4×). Never blurred, cropped, resampled non-integer, or drawn smaller than 10×10 render px.
- **Where logos appear:** shelf container, mixer wells (32–40 px), floating ready result, naming preview (96 px), market rows/crates, discovery notes/cards, plus a DOM tile (24–40 px) in every picker/list. The logo is decorative beside an always-present name; the parent control carries the accessible name. A favorite is a separate star sticker/icon **outside** the logo.
- **Shelf placement:** shelf bays are frames with no slot count baked (`shelf-section.png`). The engine lays containers into the bay grid (`HubScene`: 10 planks per bay, 2 rows × 5; reference art shows 6 per section). Server `slots_total` is authoritative. Order: favorites first, then type (solids → gases → liquids → unknown), then material id. Empty slot = dark plank groove; locked bay = frame dimmed ×0.65 + padlock/price tag, no containers.
- **Qty badge:** bottom-right corner chip (`×3`), parchment text on Deep Wood, 10 px Pixelify Sans minimum in 3D / 12 px in DOM; hidden when qty = 1.
- **States:** hover/focus = floor/hardware ring + plate lift (no lift-only info); drag source = dims to 60 % while a DOM ghost (logo + name + ×qty) follows the pointer; picking/collecting = brief gold ring pulse. Never colour-only.
- **Preview note:** in `a-cozy-play-v2.png` bowl logos sit on the bowl front while bottle logos read as small square tags beneath each bottle — the tag pattern is the approved "hanging tag" placement for gases and a legible alternative for liquids when the front label would be < 10 px; bottles in production carry the label on the flask front.

---

## 4. Mixer tiers & slots readability

- **Layout:** four mixer positions (1 owned cauldron + 3 locked pedestals at start; owned mixers in order 1→4, locked slots are purchased in order). One compact plate per pedestal, two short lines: line 1 `MIXER n · TIERNAME` (owned; short names `WOODY ROCKY IRON BRONZE SILVER GOLDEN DIAMOND RAINBOW`) or `MIXER n` (locked); line 2 status ≤ 14 chars (`IDLE`, `MIXING 00:24`, `FINISHING…`, `READY`, `READY · NAME ME`, `LOCKED · 800`). Stone numerals 1–4 are modelled on the pedestals so plates stay two lines.
- **State looks (match `04-gameplay-frontend.md` §7.5 and `cozy-gameplay-ux.md` §3.2):**

| State | 3D look | Plate / icon |
|---|---|---|
| Locked | Empty stone pedestal, desaturated clay, tarp strip + rope over the mouth, no glow/particles; padlock tag with server `purchase_cost` | `MIXER n` / `LOCKED · {cost}` + padlock |
| Idle (owned) | Tier look, faint ember dot `#E08A2C`, no bubbles; hover amber ring | `MIXER n · TIER` / `IDLE` |
| Mixing | Blue brew surface `#38B6FF`, glow rising 3→6, ≤14 bubbles + light steam; subtle progress ring | `MIXING mm:ss` + hourglass |
| Finishing | Brew settles, bubbles stop | `FINISHING…` |
| Ready · known | Gold glow `#F2B33D`, slow pulse ≥ 1.2 s, result container floats above the rim | `READY` (+ result name on hover) |
| Ready · unnamed | Mystery vessel with `?` seal, gold sparks (none under reduced motion) | `READY · NAME ME` |
| Selected | Brighter ring, camera pose, card title `MIXER n · {tier_name}` + `TIER k · ×speed` | overlay |

- **Tier readability test (must pass at hub scale and in greyscale):** each tier differs by **one unique silhouette cue** (manifest §5: bark staves + rope + moss / boulder + rune / round belly + 4 rivets / ring handles + patina / chevron band + tall rim / gem studs + winged handles / faceted 6-sided crystal + prism shards / wizard hat + stars + rainbow rim) plus a body-hue band and a liquid/glow colour. No two tiers share a cue. Check the 128×128 sprite (or procedural mesh) at its on-screen ~56×52 px: cue strokes ≥ 2 render px / ≥ 3 texels. Unknown `tier_key` → woody.
- **Animation limits:** bubbles ≤ 14 sprites, one material at a time; rainbow-magician rim cycles `PALETTE_8` at ≤ 2 Hz (body static), 6 sparkle sprites max; `prefers-reduced-motion` freezes all loops to a static frame.
- **Purchase / tier-up feedback:** 300 ms `upgrade-burst` + tarps drop away / body swaps; toast (“Mixer 2 unlocked!”, “Iron ready — ×1.5 speed.”) + live announcement; focus moves to the unlocked mixer card. Prices/speeds are server values.

---

## 5. Wall banner — player name, LEVEL, XP

- **What it is:** a true 3D hanging cloth on the back wall (2.2×1.9, gently swaying except under reduced motion) hanging **under the carved `CHEM FACTORY` wooden sign**, with a **DOM text plaque (`BannerPlaque`) locked to the projected banner anchor**. The DOM plaque is the button and the source of truth for the text; the canvas simply stays clean behind it. There is no persistent numeric HUD and the banner **never shows coins** (the chest owns money).
- **Content & layout:** `{username}` (middle-ellipsis after 16 code points, full name in `title` + accessible label) · `LEVEL n` · Brass Gold XP bar on Deep Wood track `#3A2214` · numeric `xp / next XP`. `nextXp` = server-provided threshold, fallback `level × 1000`; fill = `clamp(xp / nextXp, 0, 1)`. Typography: Pixelify Sans 600–700 (name, numbers) + Press Start 2P (short `LEVEL n` chip ≥ 12 px caps); text `#241A14`; bar fill `#F2B33D` with 2 px `#FFE08A` top highlight; 3 px `#3A2214` plate border and `4px 4px 0 #120B07` shadow so it reads as a plaque stitched onto the cloth.
- **On the cloth art (`banner-frame.png` 128×192):** text area `(14, 30, 100, 112)` stays plain parchment/weave — do not bake names, numbers or bar into the texture. The emblem glyph (flask/star) at the tail is decorative. `banner-sign.png` (128×40) carries `CHEM FACTORY` in gold pixel caps on dark oak.
- **Updates:** profile refresh keeps the last value and shows a subtle “Updating…” dot — no blank or dead state. **Level-up:** XP bar fill animates + a small `Level n!` badge appears for ≤ 1.5 s + live region announces “Level n!”; reduced motion = instant fill, static badge. Never animate XP per frame; update from server responses only.
- **Accessible name (example):** “Workshop banner — Wren, Level 7, 350 of 700 XP. Open player menu.” `Enter/Space` opens the Player menu popover/sheet (name, level, XP to next, Help, Sound, 2D view, Log out).
- **Optional baked canvas texture (P1 enhancement, not required):** 128×192 canvas, 1 canvas px = 1 render px, `NearestFilter`, no mips, sRGB; name in Press Start 2P 8 px (12 glyphs in 96 px) at y = 50, `LEVEL n` 8 px at y = 66, bar track `(22, 82, 84, 10)` fill `#F2B33D`, `XP` label at `(14, 82)`. If used, it is decorative only — the DOM plaque remains for text, focus and screen readers (or is visually swapped in under `prefers-contrast: more`).

---

## 6. Money chest — interaction feedback

- **What it is:** a physically opened wooden chest with brass bands at the front of the room below the robot lane. **At rest the chest is closed and shows no number** — no balance in the hub chrome, no coins on the chest. Balance is revealed by **opening the chest** in 3D and shown in a docked DOM plaque `CHEST · {n} coins` (coin icon + number, ≥ 24 px numeric) that stays live while open.
- **Open flow:** click / tap / `Enter` on the chest hotspot (or any **Open chest** shortcut in overlays) → camera nudges to the chest pose, lid rotates open ≤ 300 ms, coin bodies spill and settle (details below), plaque appears, `aria-live="polite"` announces once: “Chest open. {n} coins.” Closing (round **Close chest** button, `Esc`, or clicking the dimmed stage) closes the lid, removes bodies and returns focus to the Chest hotspot. No collecting clicks — coins are never a second wallet and never drag targets.
- **Coin spill:** cosmetic, count = `clamp(round(balance / 25), 0, 28)` (count is not the balance; 0 balance → empty chest + dust puff, still shows `CHEST · 0 coins`). 3D desktop without reduced motion / Save-Data loads the lazy Rapier island (floor + low tray walls around the chest mouth, cylinder coins, restitution 0.25, friction 0.7, 2.6 s then freeze, bodies disposed on close). Any fallback → pre-settled static heap (≤ 14 merged coin meshes) with the lid snapped open.
- **Visual tokens:** closed `chest-closed.png` / open `chest-open.png`; coin `#FFE08A` top, `#F2B33D` body, `#B8791A` rim, `#6B4426` outline; interior warm point light when open; soft `chest-glow` additive shimmer ≤ 1 Hz (off under reduced motion). Plaque: `CHEST · ` Parchment 600 + number Brass Gold 700 ≥ 24 px on Deep Wood `#3A2214` with 3 px `#241A14` border; offline keeps the last known value + offline ribbon.
- **Spending feedback lives in overlays, not on the chest:** before confirming a purchase show “In your chest: 250 coins → 180 after purchase.”; insufficient funds → primary disabled with “Not enough coins in your chest — you need {n} more.” + **Open chest**; after purchase/sale the profile balance refetches and the plaque updates live if open.
- **Formatting:** `1,250` (grouping `,`), full precision in text and aria; compact (`12.4K`, `1.2M`) only if the plaque is ever width-constrained.
- **Reduced motion:** lid snaps open, static pre-settled heap (or empty chest), no light pulse, badge/banners appear without sliding.
- **Preview note:** the `COINS 250` plaque beside the chest in `a-cozy-play-v2.png` illustrates the **open-state** plaque; production shows nothing at rest.

---

## 7. Tiny robot — scale, sheet, path

- **Scale & anchor:** frame 32×32, visible robot ≈ 18×22 px, feet baseline at `y = 30`, anchor bottom-centre `(16, 30)`; world height **≤ 0.5 u** vs cauldron 1.2 u (≈ 40 %): a wind-up helper, never a second character. Blob shadow 24×8 at the feet. `aria-hidden` — status always exists as DOM text.
- **Sprite sheet `robot-sheet.png` (256×128, 8 columns × 4 rows of 32×32):**

| Row (y) | Frames 0–3 | Frames 4–7 |
|---|---|---|
| 0 (idle / pickup) | idle: blink, antenna bob (1 fps, 4-frame loop) | pickup: reach → grab → lift crate overhead → hold (0.07 s each, one-shot) |
| 1 (walk empty) | 8-frame walk, 10 fps, contact poses at 0 and 4 | ← frames 4–7 of the same cycle |
| 2 (walk carrying) | 8-frame carry walk, 8 fps, crate (16×14 px) held overhead at frame-local `(8, 6)`, ±1 px bob | ← frames 4–7 of the same cycle |
| 3 (place / celebrate) | place: lower → release → stand → look (0.07 s each) | celebrate: hop, wave, antenna sparkle, idle (one-shot, last frame = idle 0) |

  Texture: `NearestFilter`, `generateMipmaps=false`; `map.repeat.set(1/8, 1/4)`; UV offset `(col/8, 1 − (row+1)/4)` with default `flipY`.
- **When it plays:** (a) **seller event** — one of the player's listings sells out; events are polled (15 s while `/play` visible, on focus, after market mutations), queued **FIFO, one robot at a time**, played only when the hub or Market stage is visible and no modal is open; (b) **buyer cue** — the player's own purchase empties a listing, same path once, with toast “Sold out! The robot is hauling the empty crate away.”
- **Path & timing (from `04-gameplay-frontend.md` §10.3):** hatch `(5.7, 0, −1.0)` → stall pickup `(4.0, 0, −0.9)` → lift bounce with the crate overhead → `(3.2, 0, 1.0)` → `(5.0, 0, 2.2)` → off right `(7.5, 0, 2.6)`, **2.8 s** total via damped lerp along a floor-projected track. A dotted brass track (procedural dash quads, `#F2B33D` at 45 % alpha) is drawn on the floor between hatch, stall, lane and exit; it never crosses mixer slots or the chest tray. Robot/crate are never drag targets; clicking the stall/crate opens Market.
- **DOM always exists:** top-right `Pickup notices · {n}` button (44 px, appears when unacked events exist) + live-announced arrival; notice text “Sold out! Your {name} crate is on its way. +{coins} coins are in your chest.” (`coins = amount × price`; omit the coins sentence if absent) + `Got it` (disabled “Collecting…” while the head robot still plays) → ack. 2D fallback: `Robot lane: hauling your {name} crate…` → `idle`.
- **Reduced motion / 2D:** no travel, no walk animation — the crate swaps out at the stall instantly, the notice still appears and still needs **Got it**; the head event counts as played when it becomes playable.

---

## 8. Drag/drop & cosmetic physics

World drag/drop is active **only in the hub pose** (`layer.kind === 'none'`). Once a card/sheet/dialog is open it is modal and every action is a normal control.

| Source | Valid target | Result | Rejection copy (toast + live region) |
|---|---|---|---|
| Shelf container (`slot`) | Owned **idle** mixer slot (1–4) with a free well (A or B) | Fills A, else B; opens Mixer card; announce “{Name} added to Mixer 1 as Ingredient A. Add a second ingredient.” | Locked: “Mixer 2 is locked — unlock it for 800 coins.” · busy: “That cauldron is busy.” · ready: “Collect the ready brew first.” · both wells: “Both wells are full. Remove one first.” |
| Shelf container | Market stall | Opens Market, Sell tab prefilled with that material | — (full stall handled inline in the card) |
| Ready result (`result`) | Unlocked shelves (any bay) | Known: Pick (arc to first empty/matching slot); unnamed: opens Naming, then pick | Shelves full: “Your shelves are full — sell something or unlock a shelf.” |
| Anything else | mixer/result, shelves, unknown | Never valid | “That doesn’t go there.” |

- **Valid targets highlight, invalid targets never do:** during a drag, valid zones show floor rings in **Potion Blue `#38B6FF`** (pulse ≤ 1 Hz) + uppercase label above (`ADD TO MIXER 1`, `SELL AT STALL`, `STORE ON SHELVES`); the hovered zone brightens. Invalid zones stay quiet and only answer when hovered with the reason toast + a small wobble.
- **Feel:** press + 6–8 px move arms the drag (pointer capture); a DOM ghost (logo + name + `×qty`) follows the pointer; the source mesh dims to 60 %; `cursor-hand-grab` on fine pointers. On a valid drop: ring flashes, ghost snaps to the target, 2 px squash, then the overlay/arc follows. On cancel (`Esc`, `pointercancel`, blur, empty floor): ghost returns in 120 ms. Dropped items are never physically simulated — no Rapier outside the chest coin island.
- **Result arc (pick):** 450 ms ease-out along a shallow arc to the server-placed slot; instant under reduced motion. **Physics is cosmetic:** drops emit intents (`setDraft`, `openLayer`, `pickMix`, `nameMix`); no economy state changes optimistically.
- **Touch:** tapping a shelf container selects it (no Inventory open) → selection bar “{logo} {name} ×{qty} — Tap a mixer to add, or open shelves · Cancel”; tapping an owned idle mixer fills the well, tapping the stall opens Sell prefilled; shelf **plaque** opens Inventory. Targets ≥ 44×44 px; hover-only affordances are forbidden.
- **Keyboard parity:** the hotspot group is one Tab stop (roving `tabindex`; arrows move, Home/End jump, Enter/Space activates, Esc closes the top layer and restores focus to the invoker). Shelf → mixer via Mixer card → **Add ingredient A/B** picker; result via Mixer card → **Pick up** / **Name & pick up**. No drag-only task (WCAG 2.5.7).

---

## 9. Upgrade surfaces & plaque rules

- **Surfaces (all values server-driven; never hardcode costs):** locked mixer pedestals (padlock tag + `LOCKED · {purchase_cost}`), locked shelf bays (dimmed bay, padlock + `LOCKED · {cost}`; next shelf bay shows the expansion hint), stall extension plank (`+10 · 500` / server `market_expansion_cost` → “Stall fully expanded · 20 spaces” at max), Mixer card Upgrades row for **tier** upgrades and the **10 → 20 capacity** upgrade, Market header for stall expansion. Every upgrade is reachable from a 3D hotspot **and** repeated inside its overlay; there is no separate global shop.
- **Slot / capacity 10 → 20:** art only renders a priced upgrade row/badge (`+10 capacity · {cost}`) and the result (`cap 20` badge on the slot); which entity owns the 10→20 upgrade is the reconciled UX/SE contract (`04-gameplay-frontend.md` §C2 vs `cozy-gameplay-ux.md` §4.5 — server values and backend contract `03` win; do not contradict the final API).
- **Shelf expansion:** each purchase adds one shelf bay (frame + empty slot grid, slide-in 200 ms) and moves the lock plaque to the next bay. Number of purchasable bays (SE: 2 more → 3 total; UX: 3 more → 4 total) is open between the two docs — the scene must render `ceil(slots_total / slotsPerBay)` bays plus any locked bays reported by server data, and must not hardcode a count.
- **Plaque text contract (DOM plate or canvas over `plaque.png`):** line 1 = object name (`MIXER 2`, `SHELF 2`, `MARKET · EXPAND`), line 2 = state/price (`LOCKED · 800`, `IDLE`, `+10 · 500`, `TOP TIER`, `MAX`). Affordable price Brass Gold `#F2B33D`; unaffordable Alert `#FF7A5C` + dim coin icon; owned/ready Parchment. Prefixed icons: padlock (locked), hourglass (mixing), star/flask (ready), coin (price). Text always states the condition — colour is never the only cue.
- **Confirmation dialogs:** title + what changes + purse preview (“In your chest: 750 → 250 coins after purchase.”) + price-named primary (`Unlock for 800`) + **Not now**; insufficient funds keeps the primary disabled with “Not enough coins in your chest — you need {n} more.” + **Open chest**; max states replace the button with a badge (`Top tier reached`, `Stall fully expanded · 20 spaces`).
- **Success feedback:** 300 ms `upgrade-burst` sparkle + 2 px bounce on the unlocked object, toast + live announcement, focus to the new object/card.
- **Preview note:** the three locked pedestals show `250` and no tier plates — placeholder values; production shows server costs and two-line plates.

---

## 10. Procedural vs file pixel art (save assets)

| Generated at runtime (no file) | How | Saving |
|---|---|---|
| 9 seeded logos + user-painted discovery logos + sigils | 10×10 `DataTexture`/`CanvasTexture` or inline SVG from grid + palette; FNV-1a-seeded symmetric sigil for missing | unlimited materials, 0 hand files in slice (9 optional PNG caches in P1) |
| Banner text / LEVEL / XP bar / `Level n!` badge | projection-anchored DOM plaque (primary); canvas texture only as optional decorative bake | no per-user images |
| Price / state plates, plaques, station labels, notices | DOM over 9-slice plaque or `CanvasTexture` over `plaque.png` | no per-price art |
| Recipe/discovery note copy, tooltips, toasts, overlays | DOM (shadcn) | no baked text sprites |
| 3D containers, pedestals, cauldron bodies, lanterns, pipes, awning, stall | `ContainerMesh`, lathe/cylinder/box primitives + procedural 32×32 textures (`textures.ts`) + `tierLooks.ts` | P0 sprites are for 2D/fallback; P1 files swap in where they beat procedural |
| Selection / drop-zone rings, robot dotted lane track | ring/torus meshes + instanced dash quads, Potion Blue / Brass Gold | optional `selection-ring.png` only if it reads better |
| Vignette, 2D awning stripes, fallback tiles, blob shadows, bubble circles | CSS gradients, shaders, canvas | P1 polish files replace these |
| Coin spill | 10-segment cylinder mesh instances (Rapier island only on chest open) | no coin-sheet needed for 3D; `coin.png` stays for DOM/2D |

**Commission as files:** hero/posters, 8 tier sprites (or use as `tierLooks` swap targets), pedestal, chest closed/open, coin, crate, stall, shelf bay, recipe board, 4 containers, robot sheet, banner frame + sign, tileable textures, UI icons, cursors, FX sprites.

---

## 11. WebGL-off / 2D fallback parity

- Landing: `landing-hero-1280.webp` + `logo-flask.png` + DOM copy; no scene chunk loaded; Save-Data/low-end starts in 2D.
- Hub (`/play?mode=2d`): top banner row (`username · LEVEL n · XP bar · xp/xp`) + utilities; responsive **Workbench** grid of station cards with icons (`mixer/shelf/market/chest/recipes/player`) and live status/lock prices; same Mixer / Inventory / Market / Discoveries / Naming / Confirm dialogs; chest card says only “Open chest” and opens a static coin-heap illustration + live balance text; logos render as inline 10×10 SVG/canvas tiles + container-type silhouettes; `Robot lane` status strip replaces the robot; pickup notices still require **Got it**.
- Missing WebGL2 or unrecoverable context loss → poster + “3D took a nap.” with **Reload 3D** / **Continue in 2D**; data and auth persist.

---

## 12. Accessibility & motion checklist

- [ ] Text pairs ≥ 4.5:1 (tokens §1); focus ring visible on scene plates (3 px `#38B6FF`, 2 px offset) and two-tone on parchment controls.
- [ ] Hotspots/plates ≥ 44×44 px; one roving Tab stop for stations (`banner → shelves → mixers 1–4 → chest → market → discoveries`), Enter/Space activates, Esc closes top layer and restores focus; canvas `aria-hidden`.
- [ ] Colour never carries state alone (text/icon on plates, tiers, drop zones, errors); valid zones blue, invalid zones silent.
- [ ] `prefers-reduced-motion: reduce`: poster only on landing, camera cuts, no parallax/sway/bob, bubbles frozen, no coin physics (static heap), no robot travel, no sparkle loops, instant bar/badge/ghost changes.
- [ ] One polite live region for non-toast events (drag pick/targets/drop/cancel, mix ready, chest opened, level-up, pickup arrival); errors inline `role="alert"`; timers never tick in live regions; toasts are not duplicated.
- [ ] Fonts: Press Start 2P ≥ 12 px in DOM (8 px grid only inside 128 px low-res canvas bakes); Pixelify Sans 600+ for numbers; body Nunito ≥ 14–16 px, 1.5 line height.
- [ ] Timers come from server `readyAt`; animation never gates logic; the robot/coins are never the only signal.

---

## 13. Preview generation record (`a-cozy-play-v2.png`)

- **Tool / model:** `tools.generate_image` → `openrouter/sourceful/riverflow-v2.7-pro`, 16:9, 2K tier → 2560×1440 WebP converted to PNG (4.4 MB) with `sips`. The local `draw-things` FLUX.3 klein edit was tried first (1344×768) but kept the old HUD bar and bottom panel, so it was not used.
- **Step 1 (first render, references `a-cozy-play.png` + `a-cozy-landing.png`), prompt:**
  > In the exact same cozy 16-bit pixel-art 3D isometric diorama style, palette and camera as the attached reference images, create the EVOLVED playable game hub of 'Chem Factory' (an upgrade of the first reference image). Full-bleed game scene only: NO HUD bar, NO top bar, NO bottom parchment panel, NO buttons, NO UI overlays, NO cursor. The whole frame is the warm walnut-and-brass alchemist workshop room on a dark charcoal stage, seen from the same three-quarter isometric angle, with wooden paneled back walls, hanging brass lanterns, potted plants, and a wooden plank floor. Elements to show clearly: 1. WALL BANNER (replaces the HUD): a large heraldic banner hanging on the center of the back wall, wooden rod and gold trim, parchment center, reading player name 'PIXEL_PIP' and 'LEVEL 7' with a gold XP progress bar. 2. MONEY CHEST: a big open wooden treasure chest with brass bands, lid lifted, overflowing with shiny gold coins, standing on the floor at front-right beside the market stall, with a small wooden plaque 'COINS 250'. 3. FOUR MIXER POSITIONS: arranged across the middle floor in a gentle row, four round stone pedestals. The central-left one is active: the big black cast-iron cauldron with bubbling glowing blue potion and a gold selection ring. The other three are empty round stone pedestals with a small padlock and a tiny wooden price plaque showing a price. 4. INVENTORY SHELVES on the left wall: wooden shelves holding material containers sorted by type: SOLID materials in small wooden bowls, GAS materials in round glassy corked bottles, LIQUID materials in lab glass bottles with blue and green liquids. Each container has a small square pixel-art emblem label (tiny 10x10 color pixel logo). 5. RECIPE BOARD on the back wall: a wooden board with pinned parchment recipe notes. 6. MARKET STALL on the right: wooden stall with an orange-and-cream striped awning, crates and coin stacks, and a TINY CUTE ROBOT (small rounded boxy brass-and-cream robot with glowing cyan eyes) carrying a small wooden crate beside the stall. Crisp chunky pixel art, warm lamp lighting, dark vignette. Minimal legible text only: 'PIXEL_PIP', 'LEVEL 7', 'XP', 'COINS 250'. No other text.
- **Step 2 (refinement over step 1 = final image), prompt:**
  > Refine this exact pixel-art 3D diorama game hub image with small targeted edits only; keep the composition, camera, all furniture, objects, text, colors and pixel-art style identical otherwise. Targeted edits: 1. Background: change the empty surround around the diorama room from dark blue-black to a warm dark charcoal-brown (#1b1612), matching a cozy warm charcoal stage. 2. Material logos: on the left-wall inventory shelves, move each small square pixel emblem so it sits directly ON the front of its wooden bowl or glass bottle (as a small square pixel-art label attached to the container itself), not hanging below on the shelf edge. Keep bowls for solids, round corked glass bottles for gases and lab bottles for liquids, and keep the color emblems. 3. Robot: make the little robot about 20% smaller and cuter, and have it hold a plain closed wooden crate (no coins visible inside the crate) as it carries the crate away from the market stall. 4. Add a small carved wooden hanging sign at the top center of the back wall above the banner, with gold pixel letters reading 'CHEM FACTORY'. Keep the wall banner text exactly 'PIXEL_PIP', 'LEVEL 7', 'XP' with the gold XP bar, keep 'COINS 250' sign by the open treasure chest, keep the three locked pedestals with padlock and '250' price plaques, keep recipe board, market stall with striped awning and lanterns. Crisp, clean pixel art, no HUD, no UI panels.
- **Verified in the final image (100 % crops of banner, chest/robot, shelves):** no HUD bar or bottom panel; carved `CHEM FACTORY` sign above the banner; banner `PIXEL_PIP` / `LEVEL 7` / `XP` with gold bar; open chest with coins + `COINS 250` plaque; 1 active cauldron with gold ring + 3 stone pedestals with padlock and crisp `250` plaques; recipe board with pinned notes; striped-awning market stall with coin stacks; small robot carrying a closed wooden crate beside the stall; shelves with bowls, corked bottles and lab bottles plus square pixel emblems; warm lanterns and plants. No garbled or noisy text was found.
- **Known deviations (companion docs + rules win):** (1) bowl emblems sit on the bowl front, bottle emblems read as small square tags below each bottle rather than on the glass (approved hanging-tag placement, §3); (2) the robot is beside the stall with the crate, not yet animated along the hatch → stall → lane → exit track, and reads slightly larger than the ≤ 0.5 u target; (3) pedestal plaques all show `250` and there are no two-line `MIXER n · TIER` plates — placeholder values; (4) the active cauldron is iron-like, not the starter `woody` look; (5) the `COINS 250` sign illustrates the open-state chest plaque — production shows no number at rest; (6) emblem shapes are illustrative rather than the 9 grid logos; (7) no logo decal on the robot's crate. None of these change the asset list or the contracts above.

---

## Appendix A — Expanded 10×10 logo grids (source of truth: manifest §4)

Legend: each char maps to the palette on its line (`B` = opaque logo background). Machine-readable form lives in `ASSET-MANIFEST.md` §4.

**water** (liquid) — `B=#1E5FA8 D=#2A7BC9 W=#38B6FF L=#9FE3FF`
```
BBBBBBBBBB
BBBBBWLBBB
BBBBWWLBBB
BBBBWWWLBB
BBBWWLWWBB
BBBWLWWWBB
BBBWLWWWBB
BBBBWWWWBB
BBBBBWWBBB
BBBBBBBBBB
```
**dirt** (solid) — `B=#2A1C12 A=#8B5A2B D=#5E3B1F S=#D9A066 G=#7FBF5A`
```
BBBBBBBBBB
BBBBGGBBBB
BBBBGGBBBB
BBBAAAAABB
BBAAAAAABB
BAAASAAAAB
BASAAAADAB
BAAADAAASB
BDAAADDDDB
BBBBBBBBBB
```
**weed_seed** (solid) — `B=#3A2E1C S=#D9B36A L=#F5E3B0 D=#8A6A34`
```
BBBBBBBBBB
BBBBSSSBBB
BBBSSSSSBB
BBSSLSSSSB
BBSSLLSSSB
BBSDSLSSSB
BBSDSSSSSB
BBBBSSSSBB
BBBBBSSBBB
BBBBBBBBBB
```
**warm_air** (gas) — `B=#245A73 W=#EAF7FF C=#9FE3FF A=#FFB86B`
```
BBBBBBBBBB
BBWWWWWBBB
BBBBBBCWBB
BBBBBCWBBB
BWWWWWWBBB
BCCCCCCBBB
BBBAWWWBBB
BBBBBBWWBB
BBBBBBCWBB
BBBBBBBBBB
```
**paper** (solid) — `B=#3F4A5A P=#F2DFB8 D=#B89B6A L=#FFF6DC`
```
BBBBBBBBBB
BBPPPPPPPB
BBPDDDDPPB
BBPPPPPPPB
BBPDDDDDPB
BBPPPPPPPB
BBPDDDPPLB
BBPPPPPPPB
BBPPPPPLLB
BBBBBBBBBB
```
**planted_weed** (solid) — `B=#2A1C12 G=#5E8C4A L=#8FC46B T=#B5651D S=#8F4E1A`
```
BBBBBBBBBB
BBBBGGBBBB
BBBGGLGGBB
BBBBBGBBBB
BBBTTTTBBB
BBTTTTTSBB
BBTTTTTSBB
BBTTTTTSBB
BBBTTTSBBB
BBBBBBBBBB
```
**weed** (solid) — `B=#1F3A22 G=#5E8C4A L=#8FC46B D=#3F6B34`
```
BBBBBBBBBB
BBBBGGBBBB
BBBGGLGGBB
BBBGLLGGBB
BBGGLGLGGB
BBGLLGDGGB
BBGGLGDGGB
BBBGLGDGBB
BBBBGGDBBB
BBBBBGGBBB
```
**dried_weed** (solid) — `B=#2E2016 A=#C98F3A L=#E8B95C R=#A0522D S=#5E3B1F`
```
BBBBBBBBBB
BBAALAAABB
BBAALAARBB
BBBAALARBB
BBAALARABB
BBBAARABBB
BBBBRARBBB
BBBBRRRRBB
BBBBBSBBBB
BBBBBBBBBB
```
**weed_cigarette** (solid) — `B=#2B2A4A G=#9AA0B5 A=#FFB020 E=#FF7A2F W=#F2EFE6 S=#B9B4A6 T=#A97142`
```
BBBBBGBBBB
BBBBGGBBBB
BBBGBBBBBB
BBBGBBBBBB
BBBBBBBBBB
BAEWWWWTBB
BAEWWWWTBB
BEESSSSTBB
BEESSSSTBB
BBBBBBBBBB
```
