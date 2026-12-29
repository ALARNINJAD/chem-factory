# Chem-Factory — Three.js Playable Pixel-Art Directions

> **Status:** preview concepts only (no implementation). Supersedes the flat 2D previews, which are kept in `../2d-archive/`.
> **Previews (1344×768, AI-generated with local FLUX.3 klein):** `a-cozy-landing.png`, `a-cozy-play.png`, `b-labcore-landing.png`, `b-labcore-play.png`, `c-toyfactory-landing.png`, `c-toyfactory-play.png`.
> Previews are mood references: tiny backdrop text (recipe notes, screen labels) is AI texture noise and will be real UI copy in production.

---

## 1. The playable loop (shared by all three directions)

**One scene = the game hub.** The 3D diorama is the menu. Five diegetic stations replace 2D navigation:

| Station | Diegetic object | Overlay it opens |
|---|---|---|
| **Mixer** | cauldron / reactor pod / mixing tank | two ingredient pickers, Mix button, live timer, result reveal + name form |
| **Inventory** | shelves & crates / storage bays / shelf + crates | item grid: pick up, inspect, choose as ingredient |
| **Market** | market stall / terminal kiosk / market counter | buy/sell tabs, price list, quantity stepper, balance |
| **Discoveries** | recipe note board / data-core tower / recipe board | discovered recipes + silhouettes of unknown ones |
| **Profile / XP** | HUD level badge + journal / operator chip / star badge | level, XP progress, balance, logout |

**Interaction model**

1. **Hub** — three-quarter isometric camera with a small pointer parallax (±6–8°, smooth damped). Hovering a station shows a highlight ring on the floor + a floating name plate + `cursor: pointer`; hovering never opens anything.
2. **Select** — click / tap / `Enter` on a focused station → the camera eases to that station's framed pose (~450–600 ms, cubic ease, interruptible), the station plays a short reaction (lid opens, lights up), and a pixel-framed shadcn overlay rises: **docked card (bottom-center/right) on desktop, bottom Sheet (≈55–65 vh) on mobile**. A back button / `Esc` returns to the hub pose. No free-roam camera, no WASD movement.
3. **Play in 3D, decide in HUD** — the 3D scene is the view and the feedback; the overlay is the accessible control surface. Mixing animates in 3D (flasks tip, liquid blends, bubbles, timer ring), and the overlay holds the same state as text (`MIXING 00:24`, button disabled). Discoveries pop as a glowing object that flies to the shelf/crate. Buying/selling moves crates or canisters in the scene.
4. **Keyboard fallback (complete)** — `Tab`/`Shift+Tab` cycles five station hotspots (roving tab index, visible ring on the station's name plate); `Enter`/`Space` selects; `Esc` backs out. Inside an overlay every action is a normal shadcn control (Select, Button, Input), so the whole game is playable with zero pointer use. A visually hidden `aria-live="polite"` region announces state changes.
5. **Mobile / touch** — same tap-to-select and bottom Sheet; hit targets ≥ 44 px; DPR capped at 1–1.5, no shadows, no post FX besides low-res upscaling; landscape recommended for the hub, portrait still works (camera pulls back).
6. **Reduced motion** — `prefers-reduced-motion: reduce` → camera cuts instead of tweening, no parallax, no idle bobbing/floating, bubbles frozen, no screen shake; timer still ticks as text. Timers are always derived from the server `readyAt` timestamp, never from frame counts.
7. **States** — loading: pixel-art poster of the diorama + progress bar; WebGL missing: poster + the same overlays as a plain 2D station picker; API error: shadcn toast + station stays available; empty inventory: one crate with a “MIX YOUR FIRST MATERIAL” label.

---

## 2. Direction A — “Alchemist's Workbench” (Cozy 3D Pixel Diorama Lab)

**Mood:** *A warm 16-bit potion shop you can reach out and touch — lamp-lit walnut, brass, bubbling blue.*

- **Landing:** floating voxel diorama on a dark charcoal stage; left column holds the chunky gold `CHEM FACTORY` title over a quiet backdrop, top nav (HOME · PLAY · MARKET · LOGIN), amber `PLAY` button. The scene plays the hero: cauldron with gold selection ring, cursor, ingredient shelves, striped-awning stall, recipe notes.
- **Play hub:** camera closer; stations labelled with dark wood name plates (`MIXER`, `INVENTORY`, `MARKET`); top HUD bar shows coins `250`, `LEVEL 7`, amber XP bar; bottom-center parchment panel `MIXER` with two flasks, `+`, result preview, timer bar, amber `MIX` button; round back button bottom-left. (Profile lives in the HUD level badge/journal.)
- **Station objects:** cauldron on a stone hearth · shelves + crates of flasks · market stall with striped awning and coin stacks · pinned recipe board · optional journal stand for profile.

| Palette | Hex | Use |
|---|---|---|
| Night Walnut | `#241A14` | page backdrop, text on parchment (13.0:1 on parchment) |
| Oak Brown | `#6B4426` | wood frames, beams, floor |
| Parchment | `#F2DFB8` | overlay panels, labels |
| Amber | `#E08A2C` | primary buttons (use `#241A14` text, 6.36:1 — white on amber fails) |
| Brass Gold | `#F2B33D` | display title, selection/hover ring, XP fill |
| Moss Green | `#5E8C4A` | plants, secondary accents, success |
| Potion Blue | `#38B6FF` | cauldron glow, focus ring (7.55:1 on walnut) |

- **Typography:** Display **Press Start 2P** (titles, station plates, ≥ 12 px, caps only) · HUD/labels **Pixelify Sans** 600 · body & forms **Nunito** 500–700. All Google Fonts (OFL); fall back to `ui-monospace` / `system-ui`.
- **shadcn overlay treatment:** parchment fill, 3 px `#3A2214` border, pixel-notched corners (`clip-path`), hard offset shadow `4px 4px 0 #120B07`, radius 0–2 px. Buttons: amber fill, walnut 3 px border, inner top highlight, pressed = `translate(2px,2px)` + 2 px shadow. Focus: 3 px `#38B6FF` outline, 2 px offset. Dialog/Sheet: wooden title bar + parchment body. Badges: small wood plaques.
- **3D pixel treatment:** voxel-ish low-poly (boxes, 8–12-segment cylinders), 32–64 px nearest-filtered textures (wood grain, stone, awning stripes), flat Lambert/low-roughness shading, warm hemisphere + 1–2 lantern point lights (`#FFC66B`) + blue cauldron light, soft dark fog, low-res render target (≈ 480×270) upscaled with `image-rendering: pixelated`.
- **3D reactions:** flasks lift and pour, cauldron bubbles + glow intensifies while mixing, result orb arcs to a shelf, coins drop at the stall, new card pins itself to the board.
- **Pros:** unmistakably a chemistry game; warm palette is pleasant for long sessions; forgiving lighting (no bloom/outlines needed); parchment overlays are extremely legible; diorama-on-dark reads beautifully as a landing hero; easiest art direction to keep consistent.
- **Cons:** less “techy”; needs the most bespoke props (shelves, bottles, awning) to look rich; proportions must stay chunky or voxel detail turns noisy at low resolution; amber CTA needs dark text.

---

## 3. Direction B — “Lab Core” (Neo-Retro 3D Chemical Terminal)

**Mood:** *A CRT control room for a top-secret soda lab — midnight teal, neon lime, zero clutter.*

- **Landing:** floating dark metal platform in black space, left-aligned neon-lime `CHEM FACTORY` title and lime `PLAY` button with dark text, minimal mint nav; the hero is a glowing glass reactor pod with a lime selection ring, storage bays of glowing canisters, an amber-screen terminal kiosk and a data-core tower.
- **Play hub:** floating dark name plates (`REACTOR`, `STORAGE`, `MARKET`, `DATA CORE`); HUD top bar: flask icon, coins `250`, `LEVEL 7`, lime `XP` bar; bottom-center dark teal panel `MIXER` with two canisters, `+`, flask preview, `00:30` timer, lime `MIX` button; square back button bottom-left. (Profile = operator chip in the HUD.)
- **Station objects:** cylindrical reactor pod · storage bays with canisters · market terminal kiosk with amber holo-screens · data-core tower (recipes + discoveries) · HUD operator chip (profile).

| Palette | Hex | Use |
|---|---|---|
| Void Teal | `#061012` | page backdrop, text on lime (14.5:1) |
| Panel Teal | `#12262A` | overlay panels, dark metal |
| Steel Teal | `#1D3A40` | bevel highlights, secondary surfaces |
| Neon Lime | `#B6F24A` | primary actions, reactor liquid, selection ring (11.8:1 on panel) |
| Signal Amber | `#FFB020` | warnings, market screens, focus ring (8.6:1 on panel) |
| Mint Text | `#CFEADF` | body text on teal (12.3:1) |
| Reactor Cyan | `#2FD6C9` | secondary liquid, info/links (8.7:1 on panel) |

- **Typography:** Display **Silkscreen** 700 (or Press Start 2P if shared with A) · numeric readouts **VT323** (timers, prices, counters at 20 px+) · body/labels **IBM Plex Mono** 500. All Google Fonts.
- **shadcn overlay treatment:** `#12262A` fill, 2–3 px bevel border (light `#3C6B70` top-left, dark `#081214` bottom-right), 6 px corner cut, radius 0. Primary: lime fill + `#061012` text, hover `#C9FF63`, active `translateY(2px)`. Focus: 2 px `#FFB020` outline, 2 px offset. Inputs `#0B1A1D` with lime caret. Scanlines only on the canvas (~5 % opacity), never over overlays.
- **3D pixel treatment:** hard-surface low-poly, dark metal + emissive lime/amber screens, 32 px pixel textures (grid plating, hazard stripes, LCD), nearest filter, emissive reactor light, optional mild bloom/vignette on desktop only, low-res RT upscale.
- **3D reactions:** liquid level/colour shifts with timer, holographic countdown rises from the pod, canisters travel along pipes to storage after purchase, data core flashes and stamps a new recipe row.
- **Pros:** strongest “lab computer” identity; highest contrast set (all text pairs ≥ 8.5:1); selection glow is native to the style; dark scene makes HUD overlays and neon focus states pop; landing looks premium.
- **Cons:** reads “sci-fi game” before “chemistry” unless props lean into flasks/hazard labels; emissive + bloom easily gets blurry and fights crisp pixels; all-dark can feel cold to casual players; scanlines/pixelation must be restrained; more post-processing tuning.

---

## 4. Direction C — “Chem-Factory Floor” (Toy Factory Tycoon 3D)

**Mood:** *A bright toy-factory playset you can click — pipes, conveyors, potions, Saturday-morning energy.*

- **Landing:** cream backdrop, chunky orange `CHEM FACTORY` title with navy outline, orange `PLAY` button, navy nav; the hero is a toy factory floor: cyan mixing tank with yellow selection ring + cursor, orange pipes, conveyor of potion bottles, gears, recipe board with star cards, striped-awning market counter with coins and bottles.
- **Play hub:** cream name plates (`MIXER`, `STORAGE`, `MARKET`, `RECIPES`); HUD plates: flask icon, coins `250`, star badge, `LEVEL 7`, cyan `XP` bar; bottom-center cream panel `MIXER` with two flasks, `+`, cyan preview, `00:30` timer, chunky orange `MIX` button; square back button bottom-left.
- **Station objects:** glass mixing tank with propeller · wooden shelves + crates · market counter with awning, register and coins · recipe board · star/level badge for profile.

| Palette | Hex | Use |
|---|---|---|
| Cream | `#FBF1DA` | page backdrop, overlay panels |
| Deep Navy | `#1E2A4A` | outlines, body text on cream (12.6:1), button text on orange (5.45:1) |
| Factory Orange | `#F5821F` | primary buttons & title (white on orange fails at 2.6:1 — use navy text, or white with navy outline only for large display) |
| Sky Cyan | `#35C6E0` | mixing liquid, XP fill, focus accents (navy text 6.9:1) |
| Sunny Yellow | `#FFC93C` | selection ring, star badges (navy text 9.2:1) |
| Leaf Green | `#5CBF4A` | success, fresh ingredients |
| Berry Pink | `#E84A8A` | potion variety, sale highlights |

- **Typography:** Display **Silkscreen** 700 (alternatively **Jersey 15**) · buttons/plates **Pixelify Sans** 700 · body **Nunito** 700/600. All Google Fonts.
- **shadcn overlay treatment:** cream fill, 3 px `#1E2A4A` border, 6–8 px radius (chunky rounded pixel corners), hard offset shadow `5px 5px 0 #1E2A4A`. Primary: orange fill, navy border, navy label, 4 px hard shadow, pressed = `translate(3px,3px)` + 1 px shadow. Focus: 3 px `#35C6E0` ring + 2 px navy halo (cyan alone disappears on cream). Inputs `#FFF9EC` with 2 px navy border. Panels never float on the cream scene without a navy frame.
- **3D pixel treatment:** toy-like low-poly with flat saturated materials (roughness 0.5–0.7, no PBR realism), navy inverted-hull outlines (desktop only — doubles draw calls), pixel textures for floor tiles, awning stripes and labels; bright hemisphere + one directional sun with a 512–1024 shadow map (desktop) or baked blob shadows (mobile); low-res RT upscale; optional posterize pass.
- **3D reactions:** flasks tip into the tank, propeller spins up, liquid colour blends between the two ingredients, conveyor carries the result to a crate, coins pop into the register on a sale, recipe card slaps onto the board with a star bounce.
- **Pros:** broadest, friendliest appeal; clearest “game” read at thumbnail size; chunky HUD maps naturally onto shadcn buttons/badges; best for marketing screenshots and younger players; scene stays readable when small.
- **Cons:** brightest scene is hardest to light (blown highlights, shadow acne on cream); outlines add geometry cost; cream overlays need navy frames or they vanish; high saturation fatigues over long play; orange CTA contrast needs discipline.

---

## 5. Three.js technical feasibility (common to A/B/C)

**Recommended stack (on the existing Vite + React + TS app, no framework change):**
`three` · `@react-three/fiber` · `@react-three/drei` (+ `@react-three/postprocessing`, `postprocessing` only if a pixelation/bloom pass is used). shadcn/Base UI handles overlays only: `Button, Badge, Progress, Dialog, Sheet, Tabs, Select, Input, Tooltip, Sonner`. Optional: `zustand` for UI/selection state, TanStack Query for API caching. Lazy-load the 3D route/chunk (`React.lazy` + `Suspense`) so the landing page shell paints first.

**Separation of concerns:** game logic never lives in `useFrame`. A `<GameCanvas>` component renders the scene from React state/query data (`stations`, `inventory`, `mixJob { status, readyAt, result }`, `marketPrices`, `profile`) and calls intents (`selectStation(id)`, `startMix(a, b)`, `nameDiscovery(...)`, `buy/sell`). All mutations and timers go through the Go REST API; the 3D layer is a pure view plus local cosmetic animation.

**Camera:** one perspective camera (~30–35° FOV, isometric framing) or orthographic; hub pose + one pose per station; tween with `maath` `easing.damp3` in `useFrame` or a 500 ms spring; `OrbitControls`/`PresentationControls` locked to ±8° pointer parallax (no pan/zoom on hub); reduced motion = instant cut.

**Pixel-3D pipeline (the look that sells it):**
- Geometry: procedural primitives (boxes, cylinders ≤ 12 segments, lathe for flasks) or small voxel GLBs; total scene under ~120k triangles.
- Textures: 16–64 px canvas-generated or tiny PNGs, `NearestFilter`, `generateMipmaps = false`, `colorSpace = SRGBColorSpace`; maintain a 7-swatch material palette per direction.
- Render: `<Canvas antialias={false} dpr={[1, 1.5]} gl={{ powerPreference: 'high-performance' }}>` drawn into a low-res target (≈ 480×270–640×360) and upscaled with nearest filtering — either `<Pixelation pixelSize={3–4} />` or a hand-rolled `WebGLRenderTarget` blit (cheapest, zero extra deps, exact integer scaling). CSS `image-rendering: pixelated` on the canvas is **not** sufficient alone.
- Lighting: hemisphere + 1 directional/point key + 1–2 accent point lights; no HDRI; shadows = contact/blob shadows by default, at most one 512–1024 map on desktop. A/B need no bloom; C needs thin outlines (inverted hull) desktop-only.
- Posterize/dither: optional `postprocessing` LUT or tiny shader pass; skip on mobile.

**Performance budget (per direction):** 60 fps desktop, 30–45 fps mobile · ≤ 150 draw calls · ≤ 120k tris · ≤ 15 materials · tiny textures (≤ 128 px) · scene chunk ≤ ~1.5 MB gzip · `frameloop` paused when the tab is hidden or the scene is covered by a full-screen Sheet · `PerformanceMonitor`/`AdaptiveDpr` to drop resolution on slow GPUs. **Fallback:** if WebGL is unavailable, show the static landing poster and render the five stations as a 2D shadcn menu — same overlays, game still fully playable.

**Raw `three` alternative:** viable (own renderer, `Raycaster` for stations, manual resize/dispose) and saves ~40 KB gzip versus R3F + drei, but costs weeks of React-lifecycle boilerplate and loses drei's controls/`Html`/instancing helpers. **Recommendation: three + R3F + drei**; add `@react-three/postprocessing` only if the chosen direction needs bloom/outline (B, C); A can ship with the zero-dependency low-res blit.

---

## 6. Pixel art without hurting usability

- **World is pixel art; controls are clean.** Pixelation, scanlines, outlines and posterize apply to the 3D canvas only — never to DOM overlays or text.
- **Type floors:** pixel display fonts only for titles, station plates and counters ≥ 12 px caps; all body copy, prices, forms and helper text in Nunito / IBM Plex Mono ≥ 14–16 px with 1.5 line-height.
- **Triple-coded states:** hover = floor ring + name plate glow + pointer; selected = brighter ring + camera pose + overlay title; always pair colour with text or icon (`MIXING 00:24`, `READY`, `SOLD OUT`).
- **Contrast:** every text/background pair above is verified ≥ 5.4:1 except deliberately excluded white-on-orange/lime cases; CTAs use dark text on bright fills. Focus rings use the direction's cool accent with a 2 px offset and are visible on both scene and panel.
- **Targets and motion:** interactive stations and buttons ≥ 44×44 px; motion is short (≤ 600 ms) and interruptible; nothing flashes above 3 Hz; reduced-motion path specified per direction.

## 7. Recommendation

**Pick A — “Alchemist's Workbench.”** It is the only direction where the 3D scene itself explains the product: cauldron = mixer, shelves = inventory, stall = market, pinned notes = discoveries. Its warm palette keeps long play sessions comfortable, its materials are the most forgiving in Three.js (no bloom, no outlines, few lights), and the dark stage + parchment panels give the highest legibility for shadcn overlays. **Choose C** instead if the priority is mass-market, playful tycoon energy and marketing thumbnails; **choose B** if the brand wants a sharper, techy “lab terminal” edge and a darker, premium landing. Any direction can borrow B's VT323 readouts for timers or C's hard-shadow buttons without changing its identity.

**Open questions for the PO:** (1) confirm direction; (2) is profile/XP acceptable as a HUD badge + overlay (as previewed) or should it get its own 3D station; (3) target minimum device (affects whether bloom/outlines/shadows ship on mobile).
