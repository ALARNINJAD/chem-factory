# 04 — Cozy Gameplay Frontend Design (SE-4)

Status: implementation-ready technical design for frontend developers, test-engineer and QA. No production code in this doc.
Binding inputs, in authority order: (1) backend contract `docs/design/03-gameplay-backend.md` (+ `01`/`02` for auth/profile/naming), (2) researcher-verified pins in the SE-4 brief, (3) designer `docs/design/cozy-gameplay-ux.md` (`UX`, final revision: backend-aligned Terms, §3.1 anchors, §10 resolution table), `frontend/design-previews/threejs/ASSET-MANIFEST.md` (`AM`, P0/P1 asset slice, logo grids, tier tokens), `docs/design/HUB-VISUAL-RULES.md` (`HVR`, final revision: banner/chest/robot/drag render rules), (4) `frontend/design-previews/threejs/THREEJS-DESIGN-DIRECTIONS.md` (Direction A "Alchemist's Workbench"), previews `a-cozy-landing.png`, `a-cozy-play-v2.png` (mood only). Authority: backend JSON > `UX` §10/terms/§3.1 > `AM` keys/decals/tier tokens > `HVR` render rules. The designer revised `UX`/`HVR` while this doc was written; the remaining differences (asset key prefix, shelf ordering, legacy-mix surfacing) are resolved in §2 and listed in §17 O4.

## 0. Scope

Frontend for the cozy gameplay release on `feat/cozy-factory-3d` (Vite 8, React 19.3.x, TS 6, Tailwind v4, shadcn Base UI `base-nova`): landing with 3D hero, login/register, `/play` 3D hub (Direction A), full 2D fallback, every gameplay flow of `03` §4, accessible drag/drop + click/tap/keyboard parity, reduced motion, responsive layouts, loading/empty/error/offline states, token expiry.

## 1. Decisions at a glance

| # | Topic | Decision |
|---|---|---|
| F1 | Routing | `react-router-dom` v7 (`BrowserRouter` + `Routes`). Routes `/`, `/login`, `/register`, `/play` (`?mode=2d`), `*` → `/`. Overlays are **not** routes (layer stack in Zustand). |
| F2 | Server state vs client state | TanStack Query v5 owns all server data; Zustand v5 owns only session, UI/layer stack, mixer drafts, drag state, robot queue, discoveries cache. No server payload is copied into Zustand. |
| F3 | API access | Single `api()` wrapper (`src/api/http.ts`), same-origin `/api` by default (Vite dev proxy → `http://localhost:8090`), `VITE_API_BASE_URL` override. Errors are `ApiError(status, code, serverMessage)`; raw backend names/statuses never reach the UI (§12.3). |
| F4 | 3D runtime | `three@0.188.0` + `@react-three/fiber@9.8.2`. Visuals follow the `AM` P0 sprite slice rendered as nearest-filtered textured planes/sprites on simple box assemblies (room, shelves, pedestals, stall, chest, robot sheet, containers, banner) + procedural canvas fallbacks for every asset, so the hub is complete with MinIO down. `@react-three/drei` stays installed but is not imported from its barrel; no postprocessing (`A` needs no bloom). |
| F5 | Pixel pipeline | `<Canvas flat gl={{ antialias:false, alpha:false, powerPreference:'high-performance' }} dpr={computeDpr(width, isMobile)} style={{ touchAction:'none', imageRendering:'pixelated' }}>`; `computeDpr = clamp((isMobile ? 640 : 480) / cssWidth, 0.35, 1)` (HVR §2: render target 480×270 desktop, 640×360 mobile; researcher low-DPR 0.35–0.5) → low-res backing store CSS-upscaled with nearest (`image-rendering: pixelated`); all textures/sprites `NearestFilter`, `generateMipmaps=false`, `SRGBColorSpace` (`flipY=false` for logo `DataTexture`s). `<FogVignette/>` = CSS overlay `game/v1/ui/fog-vignette.png` → `radial-gradient` fallback. |
| F6 | Physics boundary | `@react-three/rapier@2.2.0` is imported **only** by the lazy chunk `three/coin-physics/CoinChestIsland.tsx`, mounted on chest open when WebGL2 + no reduced motion + no Save-Data. Static coin heap fallback on any failure. No game rule depends on physics. |
| F7 | Drag/drop | Custom R3F pointer layer: pointerdown on source mesh → 7 px threshold → world-space drag plane via `Raycaster` → DOM ghost → pointerup resolves **screen-space drop zones** (projected anchors, radius 88 px / 96 px touch). No Rapier sensors, no mesh-drop raycasts. Touch/keyboard/2D have picker/button paths for every action. |
| F8 | 3D labels | Canvas is `aria-hidden`. Every station, plate, hotspot and notice is a **DOM button** positioned from projected 3D anchors (`useProjectedAnchors`). Text is never rendered in WebGL. |
| F9 | Banner/chest | Banner: 3D cloth plane (`banner-frame.png` under the `CHEM FACTORY` `banner-sign`), **DOM plaque is the button and source of truth** (`BannerPlaque` locked to the projected anchor: username middle-ellipsized after 16 code points, `LEVEL n`, Brass Gold XP bar, `xp / nextXp XP`, `nextXp = level × 1000`); the cloth texture stays clean with no baked text (a baked 128×192 canvas is optional P1 polish only). Chest: no number at rest; open → lid + `clamp(round(balance/25), 0, 28)` coin bodies (lazy Rapier) + DOM plaque `CHEST · N coins` from `profile.balance`. |
| F10 | Timers | All countdowns derive from server `ready_at` + `remaining_seconds` via `serverNow()` (offset from readably-available `Date` header **and** `ready_at − remaining_seconds` samples). `useFrame` never owns logic; a 1 s interval drives Finishing → `POST /api/mixer/check` → server-confirmed Ready. |
| F11 | Naming/logo | Internal cells are `(hex or null)[10][10]` (`null` = eraser); wire format is `#rrggbb[10][10]` with `null → #241a14` because the backend rejects transparent cells (§2). Naming always sends `type`, `logo`, `favorite` explicitly. |
| F12 | Tests | Vitest + jsdom + Testing Library (unit/component, stubbed `fetch`); Playwright E2E against a stateful in-memory mock API (`page.route`), optional real-API project gated by env. |
| F13 | Tokens/fonts | `@fontsource/press-start-2p`, `@fontsource-variable/pixelify-sans`, `@fontsource-variable/nunito` bundled locally (no runtime Google Fonts request); fonts swap by CSS variable in `index.css`. |
| F14 | Toasts | Base UI toast primitives behind `components/ui/toast.tsx` + `useToast()`; **no Sonner**. One polite live region for non-toast announcements; never announce the same event twice. |
| F15 | Direction A theme | Parchment panels, walnut border, pixel-notched corners, hard offset shadow, amber primary with walnut text; tokens as CSS variables in `index.css` (§13.5). |

## 2. Contract reconciliation (backend `03` is authoritative)

| # | `UX` says | Backend `03` says | Frontend resolution |
|---|---|---|---|
| C1 | 4 shelf bays; Shelves 1–2 owned at start; "Shelf 3/4" cost 300/600; "4 of 6 slots" example | New user = **10 slots** (capacity 10). Shelf #1 (300) appends slots 11–20; shelf #2 (600) appends slots 21–30. Max 30 slots, 10 per shelf | **3 shelf sections × 10 slots**: Shelf 1 owned; Shelf 2 = 300; Shelf 3 = 600. Left wall bank = 2×2 bays: S1 (bottom, near), S2 (bottom, far, locked · 300), S3 (top, far, locked · 600), top-near bay is decorative. Copy: "Unlock Shelf 2 — 300 coins", "Shelf 3 unlocked!". `slots_total` stays authoritative (legacy users may exceed 30; render `ceil(slots_total/10)` sections, no unlock CTA when `next_shelf_cost === null`). |
| C2 | "Bigger batch (10 → 20) per mixer — 150" | 150 is **inventory slot capacity** `POST /api/inventory/slots/:slot_index/upgrade` (capacity 10 → 20, works on empty/filled/overfull slots). Mix amount is always 1..10. No batch upgrade on mixers | Mixer card has **no** batch upgrade. Inventory slot inspector has "Bigger slot (capacity 20) — 150". Mix stepper is always 1..10. |
| C3 | Tier names Clay Cauldron…Philosopher's Kiln, speeds ×1.0–×4.0 | `MixerTiers`: `woody, rocky, iron, bronze, silver, golden, diamond, rainbow_magician`; speeds ×1, 1.25, 1.6, 2, 2.5, 3.2, 4, 5; 8 tiers (index 0..7). `GET /api/mixers` returns `tier_name`, `speed_factor`, `next_tier{key,name}`, `upgrade_cost` | UI renders **only server values** (`tier_name`, `next_tier.name`, `speed_factor`, costs). 3D tier look keyed by `tier_key` (§7.5). No hardcoded tier table. |
| C4 | Market space = one listed **unit**; sell cap `min(10, qty, free spaces)` | Space = one listing **row** (`market_slots_used = COUNT(*)` of own rows; 10 → 20). Each listing holds up to 10 units; buy/sell request caps 10 | Sell: `canList = ownListing ? ownListing.amount < 10 : used < total`; `max = min(10, ownedQty, 10 − existingListingQty)`. Helper: "Uses 1 of F free stall spaces" (new listing) / "Adds to your listing (E/10)" (existing). "Stall full" only when no own listing for that material **and** `used === total`. Spaces are never consumed by units. |
| C5 | Logo palette `0–7` + `.` transparent stored as row strings | `material_logo` = 10×10 **`#rrggbb`** (every cell must match; no transparency). `favorite`/`type` optional in PATCH body | Editor keeps `null` for erased cells; serialization maps `null → #241a14` (Night Walnut base, visually identical to the tile gap). Loading maps matching hex → palette index, others stay raw hex. Naming sends lowercase hex, 10 rows × 10. |
| C6 | Discovery board `found/total`, "Still a mystery" silhouettes, ingredient pairs, brew time | No recipes list / discoveries / materials-list endpoint. Material meta only carries `material_type, material_logo, favorite, sold_count` | **Client-side discoveries cache** (`localStorage`) built from materials seen in inventory, market, named mixes, robot events, naming responses. Board shows up to 7 notes (favorites first, then latest), plate `DISCOVERIES {n}` (no denominator), generic "Keep mixing to discover more." After a reload the board is empty until data loads again — accepted limitation, flagged (§17 O3). |
| C7 | Sell shows "Unit price" | `MaterialMeta` has no `price`/`mix_time`; `market_list[].price` is the material's current price; set-for-sell takes `{material_id, amount}` only | Sell shows the unit price line **only** when some `market_list` row has the same `material_id` (price = that row's `price`); otherwise "Sells at the stall's going price when a buyer purchases." No invented price. |
| C8 | Toast "+30 XP" after pick/naming | Pick response `{is_picked,is_new,remaining_seconds,message}`; naming returns `MixResponse` — neither carries XP | Toast omits XP unless a previous profile is cached: `totalXp(level,xp) = 1000·(level−1)·level/2 + xp`; delta shown only when both snapshots exist. Banner always shows server `level/xp`. |
| C9 | Buyer robot decision needs `sold_out` | Buy response has no `sold_out` field | Buyer side: purchase succeeded **and** `amount === listing.amount` captured before invalidation ⇒ sold out ⇒ buyer robot + toast. Seller side: robot events endpoint. |
| C10 | Pick after naming must not be blocked by the new `mix_time` | `duration_seconds` is stored at mix start; naming leaves mix row untouched; Pick checks effective stored duration | "Save & pick up" = `PATCH /api/mixer/new` then `PATCH /api/mixer {id}`; the second call can still fail 409 `inventory full` → "Named!" card (§11). |
| C11 | Balance errors may be 402 or 409 | Only **409** `insufficient balance` exists | Error adapter maps 409 `insufficient balance` and, defensively, 402 → same copy. |
| C12 | Notices show "+{coins} are in your chest" "if API supplies coins" | Event has `amount` (units in final purchase) and `price` (unit price) | `coins = event.amount * event.price`; always shown: "Sold out! Your {name} crate is on its way. +{coins} coins are in your chest." |
| C13 | Naming clears, type default | `type`/`logo`/`favorite` are "optional" in PATCH `/mixer/new`; omitted semantics not spelled out | Frontend always sends all three (type default `liquid`, logo default seeded pattern, favorite `false`). Flagged for backend confirmation (§17 O2). |
| C14 | Banner "server-provided next threshold" | Profile = `{id, username, balance, xp, level}`; level-up loop is `while xp >= level*1000 { xp -= level*1000; level++ }` | `nextXp = level * 1000`; bar = `xp / nextXp`. |
| C15 | Toasts via Sonner | — | Base UI toast (§1 F14). |
| C16 | Register returns no token | 201 `{message}`; login returns `{user_id, token, message}` | Register success → `/login?next=…&registered=1`. |
| C17 | Inventory export `id` of aggregate entry | `inventory_list[].id` = DB id of lowest slot holding the material | All frontend keys/logic use `material_id` / `slot_index`, never `inventory_list[].id`. |
| C18 | CORS | `01` §5 allow-methods list is `GET, POST, PATCH, OPTIONS`; no `Access-Control-Expose-Headers` | Favorites use **PUT/DELETE**: backend must add them to `Access-Control-Allow-Methods` (else cross-origin preflight fails). `Date` is not CORS-safelisted → offset also derived from `ready_at − remaining_seconds` (§5.4). Dev proxy makes both moot in dev. **Flagged (§17 O1).** |
| C19 | Asset keys: `AM` §1 uses `v1/<group>/<name>` under prefix `assets/` + a runtime `asset-manifest.json` | Backend uploader (`03` §7.3) accepts **only** keys under `game/` or `landing/`; bucket policy allows only those prefixes; no manifest endpoint in v1 | Local typed manifest in `src/assets/manifest.ts` (logical id → object key → fallback). Mechanical prefix map: `v1/images/landing-hero.png`, `v1/images/landing-hero-1280.webp`, `v1/images/landing-loading.png`, `v1/ui/logo-flask.png`, `v1/ui/logo-wordmark.png`, `v1/ui/og-card.png` → `landing/v1/...`; **all other** `AM` keys (`v1/textures/…`, `v1/sprites/…` incl. `sprites/ui/*`, `v1/ui/icons/…`, `v1/ui/fog-vignette.png`, `v1/logos/…`) → `game/v1/...`. Asset producer writes files to `assets/landing/v1/...` and `assets/game/v1/...`; no `asset-manifest.json` is uploaded or fetched. |
| C20 | Shelf contents: `HVR` §3 mentions "6 per section" in reference art and an order of favorites → type → material id | Backend slots are physical (`slot_index` 1..N); 10 per section; UI `Inventory` lists by `slot_index` | 10 grooves per section (2 rows × 5), containers rendered **at their `slot_index` position** (`slotIndex = (section−1)·10 + row·5 + col + 1`) so 3D, Inventory card and pickup-arc target all agree; favorites/type ordering applies only to lists (pickers, discoveries), never to the physical bay. `slots_total` authoritative; legacy sections > 30 render as extra bays. |
| C21 | Banner: earlier `HVR` drafts used `xpForNext` in profile + 12/14-glyph name limits | Profile = `{id, username, balance, xp, level}` (no `xpForNext`), username up to 50 runes; final `HVR` §5 = DOM plaque, `nextXp` fallback `level × 1000` | `nextXp = level × 1000` (formula pinned in `lib/profile.ts`); DOM plaque shows username middle-ellipsized after 16 code points, full name in `title`/aria-label and Player menu; never coins. |
| C22 | Chest at rest (earlier `HVR` §6 draft showed a `COINS` plaque at rest) | Final `UX` §3.1/§4.4 and `HVR` §6: closed chest, **no number at rest**; plaque `CHEST · N coins` only while open | No balance text anywhere in the hub at rest (DOM or canvas). Chest hotspot aria-label “Chest. Open to count your coins.”; hover/focus plate `CHEST`; open → plaque + announce once. |
| C23 | Coin physics: `HVR` §6 uses a deterministic ballistic arc (no physics engine) for payout coins; `UX` §4.4 requires coins spilling/tumbling on chest open | PO requirement: "chest with money (open + coins physics)" | Chest **open** spill = lazy Rapier island (§9). Payout coin flight (stall/overlay → chest, `HVR` §6) is cosmetic P1 polish (deterministic arc, no Rapier, FE-5c optional); not part of the acceptance checklist. Rapier stays purely cosmetic either way. |
| C24 | Tiers: `AM` §5 sprites `tier-01-woody` … `tier-08-rainbow-magician`, slot 8 "rainbow-magician" | Backend `tier` 0..7, `tier_key` `woody, rocky, iron, bronze, silver, golden, diamond, rainbow_magician` | `tierAssetKey(tier, tierKey)` → `game/v1/sprites/mixers/tier-0${tier+1}-${tierKey === 'rainbow_magician' ? 'rainbow-magician' : tierKey}.png`; unknown key → tier-01. Liquid/glow/ring colours and silhouette cues from `AM` §5. Only P0 ships `tier-01-woody` (others procedural tint fallback until P1 files land). |
| C25 | Robot: `UX` §3.3/§10 (final) and `HVR` §7 (final) agree on hatch → stall → lift → lane → off-right, **2.8 s**, `robot-sheet.png` (256×128, 8×4 of 32×32) | — (presentation only) | Path `hatch (5.7,0,−1.0) → stall pickup (4.0,0,−0.9) → lift bounce → (3.2,0,1.0) → (5.0,0,2.2) → off right (7.5,0,2.6)` in 2.8 s via damped lerp along the dotted brass floor track; sheet rows: 0 idle/pickup, 1 walk empty, 2 carry walk (crate overhead), 3 place/celebrate; `map.repeat=(1/8,1/4)`; robot height ≤ 0.5 u; hidden when idle. Reduced motion / 2D: no travel, crate swaps out instantly, notice still requires **Got it**. `Got it` enables when the walk ends (≤ 2.8 s). |
| C26 | Logos: `AM` §4 defines seeded 10×10 grids with per-material palettes; `HVR` §3 (final) says user-painted logos are 0–7/`.` internally but **stored/serialized as 10×10 hex** (transparent = `#241A14`) | `03` §3.1: `material_logo` = 10×10 `#rrggbb`; seeded materials get a server logo on migration/seed | Frontend renders **only** server `material_logo` (hex); `AM` §4 seeded grids are optional reference data (never needed at runtime, no PNG fetch). Missing/malformed logo → `sigilColors(materialId, type)` (§11.4). |
| C27 | Type source: `AM` §3 "backend `type` → else seeded map → else unknown" | `material_type` is `""` only for unnamed mixes; all real materials have `solid`, `gas` or `liquid` | `containerType(meta, name?)`: `material_type` if valid → seeded name map (`water`→liquid, `warm_air`→gas, other 7 seeds→solid) → `unknown` → `container-empty` sprite. |

## 3. Dependencies, env & tooling

**Runtime pins (exact, from researcher; no others):** `three@0.188.0`, `@react-three/fiber@9.8.2`, `@react-three/drei@10.7.9`, `@react-three/rapier@2.2.0`, `zustand@5.1.1`, `@tanstack/react-query@5.108.10`, `@types/three@0.188.0` (dev). Keep `react`/`react-dom` at `19.3.x` (`<19.4` for R3F; never bump). Additional approved deps: `react-router-dom` (v7 current at install), fonts `@fontsource/press-start-2p`, `@fontsource-variable/pixelify-sans`, `@fontsource-variable/nunito`, dev: `@playwright/test`, `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/user-event`, `@testing-library/jest-dom`. Not allowed: `@react-three/postprocessing`, Sonner, MSW, axe (unless PO approves), any other physics/UI/state lib. shadcn (Base UI `base-nova`) components via `pnpm dlx shadcn@latest add`: `card dialog sheet tabs select input field badge progress tooltip empty skeleton spinner toast`; if the registry has no Base UI `toast`, implement `components/ui/toast.tsx` on `@base-ui/react/toast` (Provider/Portal/Viewport/Root/Title/Description/Close/useToastManager).

**Scripts added:** `test` (`vitest run`), `test:watch`, `e2e` (`playwright test`), `e2e:ui`, `typecheck` (exists). `vite.config.ts`: keep React/Tailwind/alias; add `server.proxy = { '/api': 'http://localhost:8090' }`; add `test` block (`environment:'jsdom'`, `setupFiles:['./src/test/setup.ts']`, `include:['src/**/*.test.{ts,tsx}']`, `css:false`).

**`.env.example`:**
```
VITE_API_BASE_URL=                 # empty = same-origin /api (Vite dev proxy → localhost:8090)
VITE_ASSET_BASE_URL=http://localhost:9000/chem-factory-assets
VITE_ROBOT_POLL_MS=15000
```
`src/lib/env.ts` reads `import.meta.env` with defaults; trims trailing `/`.

## 4. Architecture

### 4.1 Layers, routes, data flow

```
Routes (router.tsx)
  /            LandingPage ──► HeroStage (lazy 3D | poster)         public
  /login       LoginPage (AuthCard)                                   public → next | /play
  /register    RegisterPage (AuthCard)                                public → /login?registered=1
  /play        RequireAuth → PlayPage ──► HubShell (3D) | Workbench2D (?mode=2d)
  *            → /

State:  api/http ──► ApiError / clock samples        stores/auth.store (session, exp)
        queries/* (TanStack Query: profile, inventory, market, mixers, mixes, robotEvents)
        stores/game.store (layer, drafts, drag, selection, robot queue, sound)
        lib/discoveries (localStorage cache)
View:   features/hub/three/* renders from query data; DOM plates/overlays call mutations only
```

Rules: (1) `useFrame` only animates (camera damping, bubbles, robot path, coin sim) — it never fetches, mutates or decides state. (2) Every 3D hotspot is mirrored by a DOM button with the same action; 2D mode reuses the **same** station components (`stations/*`), dialogs and mutations. (3) Mutations never optimistically change economy state (balance, slots, listings, mixers); only `favorite` is optimistic. (4) On an unknown outcome (network drop mid-mutation) the mutation's `onError` refetches the affected queries before re-enabling — no blind retry (§12.4).

### 4.2 Folder layout (`src/`)

```
src/
  main.tsx  App.tsx  router.tsx  index.css
  api/        types.ts  http.ts  errors.ts  errorCopy.ts  endpoints.ts
  assets/     manifest.ts  posterFallback.ts
  lib/        env.ts  clock.ts  format.ts  jwt.ts  logo.ts  safeNext.ts  storage.ts  webgl.ts  motion.ts
              slots.ts  upgrades.ts  naming.ts  market.ts  discoveries.ts  container.ts  profile.ts
  stores/     auth.store.ts  game.store.ts
  queries/    keys.ts  queries.ts  useMixClockSync.ts  useRobotQueue.ts
              mutations/{inventory,market,mixer,mixers,social}.ts
  features/
    landing/  LandingPage.tsx  HeroStage.tsx  hero/{HeroScene.tsx, useHeroAnimation.ts}
    auth/     LoginPage.tsx  RegisterPage.tsx  AuthCard.tsx  authCopy.ts
    hub/      PlayPage.tsx  HubShell.tsx  hubBoot.ts  useHubMode.ts  useHotkeys.ts  useDropIntent.ts
              useDiscoveriesRecorder.ts  useUnknownOutcome.ts  useRobotCue.ts
      plates/ HotspotPlates.tsx  hotspotModel.ts
      layers/ LayerStack.tsx
      stations/
        mixer/     MixerCard.tsx  MixerTabs.tsx  MixerWell.tsx  IngredientPicker.tsx  MixDraftFooter.tsx
                   MixJobStatus.tsx  ReadyResult.tsx  useMixDraft.ts
        inventory/ InventoryCard.tsx  SlotTile.tsx  SlotInspector.tsx
        market/    MarketCard.tsx  BuyTab.tsx  BuyPanel.tsx  SellTab.tsx  ListingRow.tsx
        discoveries/ DiscoveriesCard.tsx
        upgrades/  UpgradeDialog.tsx  upgradeSpecs.ts
        naming/    NamingDialog.tsx  LogoEditor.tsx  namingForm.ts
        chest/     ChestPlaque.tsx
        player/    BannerPlaque.tsx  PlayerMenu.tsx  HelpSheet.tsx  NoticesButton.tsx  NoticePanel.tsx
      fallback/ Workbench2D.tsx  StationCards.tsx  RobotLaneStatus.tsx
      a11y/     LiveRegion.tsx  SkipLink.tsx  announce.ts
      three/    GameCanvas.tsx  HubScene.tsx  CameraRig.tsx  cameraPoses.ts  anchors.ts
                useProjectedAnchors.ts  perfProbe.ts
        hearthLayout.ts  (cauldron/hearth world positions + zone anchors, shared by scene & dropZones)
        materials/ palette.ts  textures.ts  spriteLoader.ts  tierLooks.ts  geometries.ts
        props/     Room.tsx  Lantern.tsx  Decor.tsx  BlobShadow.tsx  FogVignette.tsx  ShelfBank.tsx  ShelfBay.tsx
                   Container.tsx  ContainerFallback.tsx  MixerStation.tsx  Pedestal.tsx  Cauldron.tsx  Bubbles.tsx
                   MarketStall.tsx  DiscoveryBoard.tsx  WallBanner.tsx  Chest.tsx  Robot.tsx  RobotTrack.tsx
        logos/     LogoTextureCache.ts  LogoDecal.tsx
        interaction/ dropRules.ts  dropZones.ts  useDragController.ts  ZoneRings.tsx  DragLabels.tsx
        coin-physics/ CoinChest.tsx  CoinChestIsland.tsx (lazy, only importer of @react-three/rapier)  CoinHeapStatic.tsx
        effects/   PayoutCoinArc.tsx (optional P1, pure fn, no Rapier)
  components/
    ui/     (shadcn Base UI files; button.tsx exists)
    game/   PixelPanel.tsx  WoodTitleBar.tsx  PendingButton.tsx  AlertBanner.tsx  CoinAmount.tsx
            LogoBadge.tsx  ContainerPreview.tsx  Stepper.tsx  StarToggle.tsx  UpgradeRow.tsx
            OfflineRibbon.tsx  RetryButton.tsx
  test/     setup.ts  fetchStub.ts  factories.ts
e2e/        fixtures.ts  mockApi.ts  a1-auth.spec.ts … a11.spec.ts
```

Existing files: `components/ui/button.tsx`, `lib/utils.ts` (`cn` from `cn` package) stay. `main.tsx` drops `ThemeProvider` (Direction A is fixed; file may be deleted by FE-1e after grep shows no other importer). `.agents/` (repo root), `frontend/design-previews/` untouched.

## 5. API layer, queries & clock

### 5.1 `api/types.ts` — wire types (exact JSON names from `03` §4)

```ts
export type MaterialType = 'solid' | 'gas' | 'liquid'
export type LogoGrid = string[][]                      // 10×10 "#rrggbb"
export interface ErrorEnvelope { error: string; message: string }
export interface Profile { id: number; username: string; balance: number; xp: number; level: number }
export interface LoginResponse { user_id: number; token: string; message: string }
export interface RegisterResponse { message: string }
export interface MaterialMeta { material_type: MaterialType | ''; material_logo: LogoGrid | null; favorite: boolean; sold_count: number }

export interface SlotItem extends MaterialMeta { slot_index: number; capacity: number; material_id: number | null; material_name: string; amount: number; date_time: string; is_legacy_overfull: boolean }
export interface InventoryListItem extends MaterialMeta { id: number; user_id: number; material_id: number; material_name: string; amount: number; date_time: string }
export interface InventoryExport { slots: SlotItem[]; slots_total: number; slots_used: number; shelves_owned: number; next_shelf_cost: number | null; slot_upgrade_cost: number; balance: number; inventory_list: InventoryListItem[] | null }
export interface BuyShelfResponse { message: string; slots_added: number; slots_total: number; shelves_owned: number; cost: number; balance: number; next_shelf_cost: number | null }
export interface UpgradeSlotResponse { message: string; slot: SlotItem; cost: number; balance: number }

export interface MarketListing extends MaterialMeta { id: number; user_id: number; material_id: number; username: string; material_name: string; amount: number; price: number; date_time: string }
export interface MarketExport { market_slots_used: number; market_slots_total: number; market_expansion_cost: number | null; market_list: MarketListing[] | null }
export interface ExpandMarketResponse { message: string; market_slots_used: number; market_slots_total: number; cost: number; balance: number }
export interface BuyResponse { message: string; material_id: number; amount: number; sold_count: number; favorite: boolean }

export interface ActiveMix { mix_id: number; status: 'mixing' | 'ready'; ready_at: string; remaining_seconds: number }
export interface NextTier { key: string; name: string }
export interface MixerState { slot: 1 | 2 | 3 | 4; owned: boolean; mixer_id: number | null; tier: number | null; tier_key: string | null; tier_name: string | null; speed_factor: number | null; next_tier: NextTier | null; upgrade_cost: number | null; purchase_cost: number | null; active_mix: ActiveMix | null }
export interface MixersResponse { mixers: MixerState[] }
export interface BuyMixerResponse { message: string; mixer: MixerState; balance: number }
export interface UpgradeMixerResponse { message: string; mixer: MixerState; cost: number; balance: number }

export interface Mix extends MaterialMeta { id: number; user_id: number; first_ingredient_id: number; second_ingredient_id: number; username: string; material_name: string; first_ingredient_name: string; second_ingredient_name: string; amount: number; date_time: string; remaining_seconds: number; is_new: boolean; mixer_id: number | null; duration_seconds: number; ready_at: string; material_id: number; message?: string }
export interface MixesResponse { mixes: Mix[] | null }
export interface PickResponse { is_picked: boolean; is_new: boolean; remaining_seconds: number; message?: string }
export interface NewMaterialRequest { id: number; name: string; price: number; mix_time: number; type: MaterialType; logo: LogoGrid; favorite: boolean }

export interface FavoriteResponse { material_id: number; favorite: boolean; message: string }
export interface RobotEvent { id: number; material_id: number; material_name: string; material_type: MaterialType | ''; material_logo: LogoGrid | null; amount: number; price: number; market_id: number; created_at: string; acknowledged_at: string | null }
export interface RobotEventsResponse { events: RobotEvent[] | null }
export interface AckRobotEventResponse { message: string; id: number; acknowledged_at: string }
```

`| null` collections (`mixes`, `events`, `inventory_list`, `market_list`) are normalized to `[]` at the endpoint-function boundary (`?? []`) so components never branch on null.

### 5.2 `api/http.ts`

```ts
export async function api<T>(path: string, opts?: { method?: 'GET'|'POST'|'PATCH'|'PUT'|'DELETE'; body?: unknown; auth?: boolean; skipAuthRedirect?: boolean; signal?: AbortSignal }): Promise<T>
```
- URL `${API_BASE_URL}/api${path}`; JSON body; `Authorization: Bearer ${authStore.token}` when `auth !== false` and a token exists.
- Always calls `observeHttpDate(res.headers.get('Date'))` (no-op when unreadable/null).
- `!res.ok`: parse `{error, message}` (fallback `{error:'unexpected error', message:''}`) → throw `ApiError(res.status, code, serverMessage)`. `res.status === 401 && auth !== false && !skipAuthRedirect` → `authStore.expireSession()` (which calls `onUnauthorized`, §6.1). Fetch `TypeError`/abort → `NetworkError` (distinct class, `status = 0`). Login/register pass `auth:false, skipAuthRedirect:true`.
- 200 with empty body → `undefined as T`.

### 5.3 `api/endpoints.ts` (one function per route; all auth unless noted)

| Function | Method & path | Body | Returns |
|---|---|---|---|
| `register` | POST `/auth/register` (no auth) | `{username,password}` | `RegisterResponse` |
| `login` | POST `/auth/login` (no auth, skip redirect) | `{username,password}` | `LoginResponse` |
| `getProfile` | GET `/user/profile` | — | `Profile` |
| `getInventory` | GET `/inventory/export` | — | `InventoryExport` |
| `buyShelf` | POST `/inventory/shelves` | — | `BuyShelfResponse` |
| `upgradeSlot` | POST `/inventory/slots/${slotIndex}/upgrade` | — | `UpgradeSlotResponse` |
| `getMarket` | GET `/market/export` | — | `MarketExport` |
| `buyMarket` | POST `/market/buy` | `{market_id, amount}` | `BuyResponse` |
| `setForSell` | POST `/market/set-for-sell` | `{material_id, amount}` | `{message}` |
| `expandMarket` | POST `/market/expand` | — | `ExpandMarketResponse` |
| `getMixers` | GET `/mixers` | — | `MixersResponse` → `observeMixerClocks` |
| `buyMixerSlot` | POST `/mixers/slots` | — | `BuyMixerResponse` |
| `upgradeMixer` | POST `/mixers/${mixerId}/upgrade` | — | `UpgradeMixerResponse` |
| `getMixes` | GET `/mixer` | — | `MixesResponse` (`mixes ?? []`) |
| `startMix` | POST `/mixer` | `{first_ingredient_id, second_ingredient_id, amount, mixer_id}` (first ≤ second normalized client-side) | `Mix` |
| `checkMix` | POST `/mixer/check` | `{id}` | `Mix` |
| `pickMix` | PATCH `/mixer` | `{id}` | `PickResponse` |
| `nameMix` | PATCH `/mixer/new` | `NewMaterialRequest` | `Mix` |
| `setFavorite` | PUT `/materials/${id}/favorite` | — | `FavoriteResponse` |
| `clearFavorite` | DELETE `/materials/${id}/favorite` | — | `FavoriteResponse` |
| `getRobotEvents` | GET `/robot-events` | — | `RobotEventsResponse` (`events ?? []`) |
| `ackRobotEvent` | PATCH `/robot-events/${id}/ack` | — | `AckRobotEventResponse` |

### 5.4 Server clock (`lib/clock.ts`)

```ts
export function serverNow(): number                         // Date.now() + offsetMs
export function observeHttpDate(header: string | null): void // offset = Date.parse(header) - Date.now(); ignore invalid; Date has 1 s resolution
export function observeMixerClocks(mixers: MixerState[]): void
export function resetClock(): void
```
`observeMixerClocks`: for every `active_mix` with `remaining_seconds > 0`, sample `serverNow ≈ Date.parse(ready_at) − remaining_seconds·1000 + 500`; take the median of samples (per response) and set `offsetMs = median − Date.now()` when it differs by > 1500 ms from the current offset. This works even when the `Date` header is unreadable cross-origin (C18). `readyAt(mix|active_mix) = Date.parse(ready_at)`; `remainingMs = max(0, readyAt − serverNow())`. Every mixer/mixes fetch (including polling) refreshes the offset. Unit tests cover Date-header parse, median with 1–4 mixers, clock skew both directions, reset on logout.

### 5.5 Query keys, options, polling (`queries/keys.ts`, `queries/queries.ts`)

```ts
export const qk = { profile:['profile'], inventory:['inventory'], market:['market'], mixers:['mixers'], mixes:['mixes'], robotEvents:['robot-events'] } as const
```
| Query | staleTime | refetchInterval | Other |
|---|---|---|---|
| profile | 30 s | false | refetchOnWindowFocus true |
| inventory | 15 s | false | refetchOnWindowFocus true |
| market | 10 s | 20 000 ms while a Market layer is open | refetchOnWindowFocus true |
| mixers | 3 s | `hasActiveMixing ? 5000 : false`; also invalidated by clock sync while finishing | `observeMixerClocks` on every success |
| mixes | 3 s | same as mixers | — |
| robotEvents | 0 | `Math.max(5000, VITE_ROBOT_POLL_MS)` (15 s) while `/play` visible | refetchOnWindowFocus + refetch on `visibilitychange` visible; invalidated after `buyMarket` |
- `enabled`: all hub queries only when authenticated; `mixes`/`mixers` enabled together (mixer cards need both).
- `refetchIntervalInBackground` stays `false` (no polling on hidden tabs). `retry`: 1 for queries (never for 4xx); mutations: 0.
- Boot gate: `profile + inventory + mixers + mixes` must have resolved (success or error) before the hub shell renders; `market` and `robotEvents` may still be loading (skeletons in their panels). Any 401 during boot lands on `/login?reason=expired` via the http hook.

### 5.6 Mutations → invalidation table (`queries/mutations/*.ts`)

| Hook | Endpoint | On success | `invalidateQueries` | Notes |
|---|---|---|---|---|
| `useBuyShelf` | buyShelf | toast `Shelf {n} unlocked!` | inventory, profile | 409 `insufficient balance` → balance copy + Open chest; 409 max → refetch inventory, close dialog |
| `useUpgradeSlot(i)` | upgradeSlot | toast `Slot {i} is bigger — holds 20 now.` | inventory, profile | same 409s |
| `useExpandMarket` | expandMarket | toast `Stall expanded to 20 spaces.` | market, profile | 409 already expanded → refetch |
| `useBuyMarket` | buyMarket | toast `Bought {a} × {name} for {total} coins.`; if `amount === row.amount` → buyer robot cue + sold-out toast | market, inventory, profile, robotEvents | caller passes the row snapshot; 409s handled in BuyPanel |
| `useSetForSell` | setForSell | toast `Listed {a} × {name}.` | market, inventory | 409 `insufficient items` / `listing limit reached` / `no free market spaces` → refetch both + inline alert |
| `useStartMix` | startMix | toast `Mixer {n} is brewing.`; clear draft | mixers, mixes, inventory | 409 `insufficient items`/`mixer busy`/`no idle mixer`, 404 `mixer not found`; unknown outcome → refetch mixers+mixes+inventory before re-enabling |
| `useCheckMix` | checkMix | `setQueryData(qk.mixes, replace mix)`; if `remaining_seconds === 0` → invalidate mixers, mixes | — | fired by clock sync only; deduped per mix id |
| `usePickMix` | pickMix | `is_picked` → toast `Picked up {a} × {name}.` (+XP delta if derivable, C8); `is_new && !is_picked` → open Naming layer | mixers, mixes, inventory, profile | 404 after refetch showing mix gone → treat as success (refresh); 409 `inventory full` → inline full-shelf state, mix stays Ready |
| `useNameMix` | nameMix | update caches with returned named `Mix`; record discovery | mixes, mixers, inventory, profile | errors §11.2 |
| `useBuyMixer` | buyMixerSlot | toast `Mixer {slot} unlocked!` | mixers, profile | 409 `insufficient balance` / `max mixers reached` |
| `useUpgradeMixer` | upgradeMixer | toast `{tier_name} ready — ×{speed_factor} speed.` | mixers, profile | 409 `mixer busy` → refetch mixers, show "Finish or collect the current brew first."; 409 `mixer already at max tier` → refetch |
| `useToggleFavorite` | PUT/DELETE favorite | optimistic `setQueriesData` on inventory/market/mixes/discoveries cache for `material_id`; rollback on error | on settle: inventory, market, mixes | idempotent server; disabled while pending |
| `useAckRobotEvent` | ackRobotEvent | remove id from `robotEvents` cache; `gameStore.removeRobot(id)`; announce `Pickup notice cleared.` | robotEvents | 404 = already gone → treat as success; failure keeps notice + inline retry; animation never replayed |
| `useLogin` | login | `authStore.setSession`, `queryClient.clear()`, navigate `safeNext(next)` | all | 401 → inline "That username or password didn’t match. Try again." |
| `useRegister` | register | navigate `/login?next=…&registered=1` | — | 403 → inline "That name is already taken in the workshop." |

After every mutation that changes profile balance/xp (all economy + pick/name), the banner/chest/market purse re-render from the refetched `profile` query.

## 6. Client state

### 6.1 `stores/auth.store.ts`

```ts
interface AuthState {
  token: string | null; userId: number | null; username: string | null; expMs: number | null
  setSession(r: { token: string; userId: number }): void       // username/exp decoded from JWT payload (base64url)
  logout(): void                                               // clear storage + queryClient.clear() + resetClock()
  expireSession(): void                                        // logout() + redirect handled by onUnauthorized listener
  isExpired(now?: number): boolean                             // expMs !== null && expMs <= (now ?? Date.now())
  hydrated: boolean                                            // true (localStorage read synchronously at store creation)
}
```
- Persistence: `localStorage['chem-factory.session.v1'] = {token, userId, expMs}` written in `setSession`, removed on logout (token never logged, never put in URLs).
- `lib/jwt.ts`: `decodeJwtPayload(token)` → `{user_id, username, exp}`; malformed token → clear session (treated as logged out).
- Expiry: `PlayPage` mounts a timeout for `expMs − Date.now()` (max 2^31−1 safe chunking); when it fires → `expireSession()`. Any protected 401 also calls it. `onUnauthorized` (registered in `router.tsx` to avoid circular imports): if current path isn't `/login` → `queryClient.cancelQueries()`, `queryClient.clear()`, `navigate('/login?next=' + encodeURIComponent(location.pathname + location.search) + '&reason=expired', {replace:true})`. Login/register calls never trigger it.
- `lib/safeNext.ts`: `safeNext(raw)` returns `raw` only when `raw` matches `^/play(\?[A-Za-z0-9_=&%-]*)?$` (preserves `?mode=2d`); otherwise `/play`.

### 6.2 `stores/game.store.ts`

```ts
type StationId = 'banner'|'shelf-1'|'shelf-2'|'shelf-3'|'mixer-1'|'mixer-2'|'mixer-3'|'mixer-4'|'chest'|'market'|'discoveries'
type Layer =
  | { kind:'none' }
  | { kind:'mixer'; slot:1|2|3|4; invoker: StationId }
  | { kind:'inventory'; section:number; invoker: StationId }
  | { kind:'market'; tab:'buy'|'sell'; materialId?: number; invoker: StationId }
  | { kind:'discoveries'; invoker: StationId }
  | { kind:'chest'; invoker: StationId }
  | { kind:'player'; invoker: 'banner' }
  | { kind:'notices'; invoker: 'notices' }
  | { kind:'name'; mixId:number; mode:'pick'|'nameOnly'; invoker: StationId }   // 'pick' = Save & pick up; 'nameOnly' = Name discovery from a full card
interface Draft { a: number | null; b: number | null; amount: number }
interface DragState { source: DragSource; pointerId:number; startX:number; startY:number; x:number; y:number; active:boolean; overZone: DropTargetId | null }
interface GameState {
  layer: Layer; mode: '3d'|'2d'; soundOn: boolean
  drafts: Record<number, Draft>                                  // keyed by mixer slot (session only)
  selection: { slotIndex: number; materialId: number } | null    // touch/tap-to-pick
  drag: DragState | null
  robot: { playingId: number | null; playedIds: number[]; noticesOpen: boolean } // playedIds persisted in sessionStorage
  levelUp: { level: number; at: number } | null
  openLayer(layer): void; closeLayer(): void                     // closeLayer → layer none + pendingFocus = invoker
  backToHub(): void; setMode(mode): void; toggleSound(): void
  setDraft(slot, patch: Partial<Draft>): void; clearDraft(slot): void
  setSelection(sel | null): void
  beginDrag(d: Omit<DragState,'active'|'overZone'>): void; moveDrag(x,y): void; setDragTarget(zone): void; cancelDrag(): void; endDrag(): DragState | null
  robotPlayStart(id): void; robotPlayEnd(id): void; robotRemove(id): void; robotResetIfUnknown(ids:number[]): void
  setLevelUp(level): void; clearLevelUp(): void
  pendingFocus: StationId | 'notices' | null; clearPendingFocus(): void
}
```
- `robotResetIfUnknown`: when the first `robotEvents` fetch returns ids, drop `playedIds` not in that list (acked elsewhere).
- Level-up detection: a `useLevelUpWatcher()` hook compares previous `profile.level` (ref) with new; on increase sets `levelUp` (auto-clear after 1500 ms; instant badge under reduced motion) and announces "Level {n}!".

### 6.3 Derived data helpers (`lib/`)

- `slots.ts`: `ownedTotals(slots): Map<materialId, qty>`; `canFitSlots(slots, materialId, amount): boolean` (mirror of backend `AddToSlots`: fill partial slots of same material asc, then empty slots; overfull slots never take); `firstEmptyOrMatchingSlot(slots, materialId)` for animation target.
- `market.ts`: `freeSpaces(m)`, `ownListing(m, me, materialId)`, `sellRules(slots, market, me, materialId)` → `{ownedQty, existingQty, canList, max, priceKnown}`; `buyRules(slots, profile, listing, me, amount)` → `{total, enoughCoins, fitsShelves, own, blocking: BlockReason[]}`.
- `upgrades.ts`: `UPGRADE_SPECS` builders producing `{ id, kind, title, body, cost, confirmLabel, blocked(snapshot), run() }` for `mixer-slot`, `mixer-tier`, `shelf`, `slot`, `market`; `purseAfter(balance, cost)`.
- `naming.ts`: `validateNaming(form)` → field errors, `runeLength(s) = [...s].length`.
- `discoveries.ts`: `recordDiscovery(entry)`, `readDiscoveries(): DiscoveryEntry[]`, `subscribe`; entry `{materialId, name, type, logo, favorite, seenAt}`; LRU cap 200; subscribes in `PlayPage` to inventory/market/mixes/robotEvents/nameMix responses (effect, not render); favorites synced from latest meta. `pinnedNotes(entries, max=7)` = favorites first then `seenAt` desc.

## 7. Direction A 3D scene

### 7.1 Canvas, pixel settings, camera

- `GameCanvas`: `<Canvas flat dpr={computeDpr(stageWidth, isMobile)} gl={{ antialias:false, alpha:false, stencil:false, powerPreference:'high-performance' }} camera={{ fov:32, near:0.1, far:60, position: HUB_POSE.pos }} onCreated={…} style={{ touchAction:'none', imageRendering:'pixelated' }} frameloop={paused ? 'never' : 'always'}>`. `paused = document.hidden || fullScreenSheetOpen || contextLost` (listeners in `useHubPause`).
- `computeDpr(cssWidth, isMobile) = clamp(round2((isMobile ? 640 : 480) / cssWidth), 0.35, 1)`: 1344 px desktop stage → 0.36 (≈480×274 backing, HVR §2), 390 px phone stage → 1 (≈390 px wide, CSS-upscaled). `perfProbe.ts` samples frame times over 3 s after 2 s warm-up; if avg fps < 45 → reduce dpr ×0.8 once; if still < 22 fps for 4 s → non-blocking prompt "3D is running slowly. Switch to 2D?" (Stay / Switch).
- `gl.domElement`: add `webglcontextlost` listener (preventDefault) → `onContextLost()` → unmount Canvas, show poster + "3D took a nap." with **Reload 3D** / **Continue in 2D** (router replace `/play?mode=2d`). `webglcontextrestored` is ignored (reload only).
- **Camera poses** (`cameraPoses.ts`): all poses keep the station + action lane in the band above the bottom overlay. `HUB_POSE = { pos:[11.2, 9.6, 12.4], target:[0.2, 1.3, -0.4], fov:32 }`. Per-station: `{ target:[x,y,z], distance, lift }` → `pos = target + normalize(HUB.pos − HUB.target) · distance + (0, lift, 0)`.
  | Pose | target | distance | lift |
  |---|---|---|---|
  | hub | `[0.2, 1.3, -0.4]` | 18.2 | 0 |
  | shelf-n | section center `[-4.6, 1.3, z]` | 10.5 | 0.4 |
  | mixer-n | cauldron `[x, 1.0, z]` | 11.0 | 0.3 |
  | chest | `[3.4, 0.6, 2.6]` (front-right, UX §3.1) | 7.5 | 0.5 |
  | market | `[4.2, 1.3, -2.4]` | 12.5 | 0.4 (keeps robot lane + chest visible) |
  | discoveries | `[1.4, 2.4, -3.9]` | 11.0 | 0 |
  | player (banner) | hub pose | — | — |
- `CameraRig`: `useFrame((_, dt) => { damp pos/target toward pose with lambda 5; if reducedMotion → snap })`. Pointer parallax: map normalized pointer to yaw offset ±6° around target, damped, applied only in hub pose, not while dragging, zero under reduced motion. `CameraRig` never reads game rules — only `layer`/`drag`.
- Mobile: compact/mobile pose = hub pose `distance × 1.12` (portrait ×1.18), target y lowered by 0.3 so the bank stays visible above the sheet.

### 7.2 World layout & scene graph (`HubScene.tsx`)

Room ≈ 10×8 world units (HVR §7), back wall `z=−4`, left wall `x=−5`. Layout follows `a-cozy-play-v2.png` and `UX` §3.1: shelves on the left wall; banner + `CHEM FACTORY` sign + discovery board on the back wall; four mixer pedestals in a diamond in the centre; market stall on the right; chest front-right; robot lane between stall, chest and the right exit.

```
<HubScene>                                   reads queries + game.store (view only)
├─ <Room/>                                   floor 10×8 (wood-floor, repeat 6×5), back wall z=−4, left wall x=−5 (wood-wall),
│                                            beams, brass pipes, 3 lanterns (PointLight #FFC66B, 8–12, dist 8), plants, rug
├─ <ShelfBank/>                              left wall x≈−4.6, faces +X; 2×2 bays: S1 near-bottom (slots 1–10), S2 far-bottom (11–20; locked·300),
│   │                                        S3 far-top (21–30; locked·600), near-top bay = decor pantry nook (no hotspot)
│   └─ <ShelfBay section/>                   shelf-section sprite plane (or plank boxes) + 10 grooves 2×5; slotIndex = (section−1)·10 + row·5 + col + 1
│       └─ <Container/>                      container sprite 32×32 + separate 10×10 logo decal quad + qty chip + star; empty slot = dashed groove
├─ <MixerStation slot/> ×4                   diamond: M1 (−1.4, 0, 0.2), M2 (1.0, 0, 0.2), M3 (−1.9, 0, 1.9), M4 (0.5, 0, 1.9)
│   ├─ <Pedestal/>                           pedestal sprite (empty / locked ×0.65) or stone-hearth cylinder; stone numeral 1–4; locked: padlock sprite
│   │                                        (bottom-right rim) + price plaque front-centre (always visible, text on CanvasTexture over plaque art)
│   ├─ <Cauldron tier tierKey state/>        owned only: tier sprite plane + brew PointLight (#38B6FF while mixing, tier colour otherwise)
│   ├─ <Bubbles/>                            ≤ 8 sprites @ 6 fps, tier liquid colour, only while mixing && !reducedMotion
│   └─ <Container/>                          ready result floats above the rim (known: type sprite + logo decal; unnamed: container-empty + "?" seal)
├─ <MarketStall/>                            ≈(4.2, 0, −2.4): market-stall sprite / box assembly, crates (crate sprite + logo decal), coin stacks,
│                                            extension plank "+10 · {market_expansion_cost}" when non-null (no expansion CTA when null)
├─ <DiscoveryBoard/>                         back wall (1.4, 2.4, −3.9): recipe-board sprite + ≤ 7 note planes (recipe-note-1/2) + logo decals
├─ <WallBanner/>                             back wall (−1.2, 3.0, −3.9): cloth plane with banner-frame sprite (text area clean) + banner-sign above; DOM BannerPlaque on top (§10.1)
├─ <Chest/>                                  front-right (3.4, 0, 2.6): chest-closed / chest-open sprite swap + warm inner light; opens <CoinChest/> (lazy island §9)
├─ <RobotTrack/> + <Robot/>                  dotted brass floor track hatch→stall→lane→exit (C25); robot-sheet sprite (8×4 frames, 32×32); hidden until robot.playingId (§10.3)
├─ <BlobShadow/>                             blob-shadow planes under chest, stall, robot, pedestals (no shadow maps anywhere)
├─ <DropZones/>                              floor ring meshes (Potion Blue #38B6FF valid, #FF7A5C hovered-invalid) + DOM labels for the active drag (§8)
└─ <FogVignette/>                            DOM overlay: game/v1/ui/fog-vignette.png → CSS radial-gradient fallback (pointer-events none)
```
Scene cost: ≤ 30k tris (boxes + ≤ 24 sprite planes), ≤ 80 draw calls (shared plane geometry, cached materials; `container-atlas.png` optional P1), ≤ 15 materials. Sprite planes use `MeshBasicMaterial({ map, transparent:true, alphaTest:0.5, toneMapped:false })` so colours stay exact under `flat`; box props use `MeshLambertMaterial` with tiled textures. All motion is cosmetic and frozen under `reducedMotion`.

### 7.3 Materials, sprite loader, tiers (`three/materials/`)

- `palette.ts`: HVR §1 tokens (`#241A14`, `#3A2214`, `#120B07`, `#1B1612`, `#6B4426`, `#F2DFB8`, `#E08A2C`, `#F2B33D`, `#FFE08A`, `#FFF3B0`, `#5E8C4A`, `#8FC46B`, `#38B6FF`, `#BFE9FF`, `#FF7A5C`, `#8F2A1A`, rainbow set) + `PALETTE_8` for the logo editor (§11.3) + type accents (`solid #A97142`, `gas #9FE3FF`, `liquid #38B6FF`).
- `textures.ts`: procedural fallback generators keyed by asset id (32/64 px `CanvasTexture`, `NearestFilter`, `generateMipmaps=false`, `RepeatWrapping`, `SRGBColorSpace`, deterministic mulberry32 seed): `wood-floor`, `wood-wall`, `stone-hearth`, `shelf-wood`, `awning-stripes`, `brass-trim`, `recipe-paper`, `banner-cloth`, `flat color` for sprites. Built synchronously so the scene renders before any network asset.
- `spriteLoader.ts`: `useSprite(assetId)` returns `{ texture, frame(col,row) }`. Starts with the procedural texture; when `ASSET_BASE_URL` is set, loads `assetUrl(manifest[assetId])` via `TextureLoader` (`setCrossOrigin('anonymous')`), applies nearest/no-mips/sRGB, stores in a module cache and notifies subscribers (`useSyncExternalStore`); on error keeps the procedural texture (silent). `SpritePlane({ assetId, w, h, frame?, flipX?, opacity?, tint? })` is the only way props mount art. Sheets (`robot-sheet`, `sparkle-sheet`, `coin-spin`, `container-atlas`) use `frame(col,row)` → `texture.repeat.set(1/cols, 1/rows)` + offset `(col/cols, 1 − (row+1)/rows)` (`flipY=true` default, HVR §7).
- `tierLooks.ts` (AM §5, keyed by backend `tier_key`): `woody`→`tier-01-woody`, ember `#E08A2C`, ring `#F2B33D`; `rocky`→`tier-02-rocky`, liquid `#38B6FF`; `iron`→`tier-03-iron`, liquid `#38B6FF`; `bronze`→`tier-04-bronze`, liquid `#5FD38A`; `silver`→`tier-05-silver`, liquid `#BFF3FF`, ring `#9FE3FF`; `golden`→`tier-06-golden`, liquid `#FFE08A`, ring `#FFF3B0`; `diamond`→`tier-07-diamond`, liquid `#EAFBFF`; `rainbow_magician`→`tier-08-rainbow-magician`, rim hue-cycle ≤ 2 Hz (static under reduced motion). Unknown key → `woody`. P0 only ships `tier-01-woody.png`; missing P1 sprites fall back to the woody sprite tinted by the tier body colour + a procedural cue ring (never blank), and `tier_name` text is always shown (colour is never the only signal).
- `geometries.ts`: memoized `BoxGeometry`/`PlaneGeometry`/`CylinderGeometry` per size bucket; disposed at scene unmount.

### 7.4 Containers and logo decals (AM §2.7, §4; HVR §3)

- `containerType(meta, name?)` (C27) selects the sprite: `solid` → `container-solid-bowl` (logo rect `(11,14,10,10)`), `gas` → `container-gas-bottle` (`(11,15,10,10)`), `liquid` → `container-liquid-bottle` (`(11,15,10,10)`), unknown → `container-empty` (`(11,15,10,10)`).
- `LogoDecal({ logo, materialId, type, size })`: separate 10×10 quad (`PlaneGeometry`, `renderOrder + 1`, `polygonOffset`) using `DataTexture(Uint8Array(10·10·4), 10, 10, RGBAFormat)` with `NearestFilter` min/mag, `generateMipmaps=false`, `colorSpace=SRGBColorSpace`, `flipY=false` — 1 logo texel = 1 sprite texel, never resampled (AM §4). Server `material_logo` hex is the source; `null`/malformed → `sigilColors(materialId, type)` (§11.4) — never blank. `LogoTextureCache` keeps LRU 48 keyed `${materialId}:${logoHash}` and disposes evicted textures.
- If a container sprite asset is missing, `ContainerFallback` (procedural bowl / bulb flask / gas bottle / sealed jar from simple lathe+box meshes) renders with the same decal quad. Slot qty chip = 32×16 `CanvasTexture` (Pixelify 8 px parchment chip, cached per qty, hidden when qty ≤ 1 and not overfull); favorite = `ui/icons/star` sprite. Overflow beyond 10 slots in a section is impossible (one slot = one container); > 30 legacy slots add bays.
- Hover on a container in hub pose = 1 px gold outline plane + name/type pill (DOM, projected); pressed/dragging = lift + scale 1.12 + `cursor-hand-grab` (fine pointers only, `cursor: url(assetUrl(...)) 6 2, grab` with `grabbing` fallback).

### 7.5 Mixer station states (`MixerStation.tsx`, HVR §4, AM §5)

| State (source) | Pedestal / cauldron | Ring / plaque |
|---|---|---|
| locked (`!owned`, next in order and `balance ≥ purchase_cost`) | pedestal ×0.65, padlock sprite, no cauldron, no glow, no bubbles | slow ring pulse ≤ 1 Hz; plaque `MIXER n / LOCKED · {cost}` price in Brass Gold |
| locked + unaffordable (`balance < purchase_cost`) | same pedestal; still clickable (opens Unlock dialog with shortfall) | plaque price in `#FF7A5C` + dim coin glyph |
| idle (`active_mix === null`) | tier cauldron sprite at 90 % brightness, ember/steam static, no bubbles | amber ring on hover/focus; plaque `MIXER n · {tier_name} / IDLE` |
| mixing (`status === 'mixing' && serverNow() < readyAt`) | tier liquid glow + PointLight, ≤ 8 bubbles @ 6 fps | `MIXING mm:ss` + hourglass; timer from `active_mix.ready_at` |
| finishing (local now ≥ readyAt, server still `mixing`) | bubbles stop, glow settles | `FINISHING…` |
| ready known (`status === 'ready'`, `!is_new`) | gold glow pulse ≥ 1.2 s; result container floats above rim | `READY`; hover/focus adds result name |
| ready unnamed (`status === 'ready'`, `is_new` or mix unresolved) | mystery vessel (`container-empty` + `?` seal) + `sparkle` sprites (none under reduced motion) | `READY · NAME ME` |
| selected (`layer.kind === 'mixer' && slot`) | brighter ring, camera pose | overlay title `MIXER n · {tier_name}` |
Active mix for a slot = `mixers[slot-1].active_mix`; details = `mixes.find(m => m.id === active_mix.mix_id)` (may lag one frame → show `MIXING` from `active_mix`; treat as unnamed only when resolved `mixes` lacks the id and `is_new` applies). Unlock/upgrade success swaps pedestal→cauldron over 300 ms with `upgrade-burst`/sparkle (instant under reduced motion) and announces "Mixer slot 2 unlocked: Rocky mixer" (server tier name).

### 7.6 Landing hero (`features/landing/hero/`)

`HeroStage` renders the `AM` hero art immediately as `<picture>`: `<source srcSet={assetUrl('landing/v1/images/landing-hero-1280.webp')} media="(max-width: 900px)" type="image/webp">` + `<img src={assetUrl('landing/v1/images/landing-hero.png')} alt="Cozy pixel-art alchemist workshop with a bubbling cauldron, ingredient shelves and a striped market stall.">`; missing/failed images → `posterFallback` (charcoal stage + CSS pixel flask + gradient, same alt text). When WebGL2 && !reducedMotion && !saveData, `HeroScene` lazy-loads on top of the poster: a miniature diorama built from the same sprite slice (woody cauldron + gold ring + bubbles, 2 shelf rows of containers with logo decals, mini stall, notes, lantern) with slow camera drift (±2°) and pointer parallax ±5°; `useHeroAnimation` is cosmetic only. No queries, no physics, no drei. The poster stays underneath as the loading and failure state; CTAs are never blocked by the hero.

## 8. Interaction: drag/drop, touch, keyboard, labels

### 8.1 Drag state machine (`three/interaction/useDragController.ts`)

`idle → armed (pointerdown on source mesh, 0–6 px) → dragging (> 7 px, pointer capture on canvas, store.drag.active=true) → resolved | cancelled`.
- Sources: shelf container mesh (`{kind:'slot', slotIndex, materialId}`) and ready-result container mesh (`{kind:'result', mixerId, mixId, materialId, isNew}`). Only when `layer.kind === 'none'` (hub pose). `drag.source` is set by R3F `onPointerDown` handlers on the meshes (DOM plates are `pointer-events:auto` siblings above the canvas, not inside it).
- Dragging: pointermove → `raycaster.setFromCamera(ndc, camera)` ∩ horizontal plane `y = sourceAnchorY` → store pointer for ghost trail; DOM `<DragGhost/>` (logo + name + ×qty) fixed at pointer (`transform: translate3d`, `pointer-events:none`); source mesh dims to 60 % opacity; zone rings + labels show. `drag.overZone` = nearest zone within radius (valid or not).
- Drop (pointerup): pick `target = nearest valid zone within radius` (`nearestZone(pointer, zones)` in `dropZones.ts`; radius 88 px, 96 px when `pointerType === 'touch'`, min 44 px anchor distance handled by anchors); call `canDrop(source, target, snapshot)` (§8.2). Valid → execute intent (§8.3) and `endDrag()`. Invalid zone within radius → toast its reason, wobble that zone, cancel. No zone → cancel silently (ghost snaps back 120 ms; instant under reduced motion). `Esc`/`pointercancel`/`blur` → cancel. Live region: on pick "Picked up {name} ×{qty}. Valid targets: Mixer 1, Market stall."; on target change only when target id changes; on drop/cancel (§8.2 messages).
- Click without drag on a shelf container → open Inventory focused on that section. Click on a mixer result → open its Mixer card. Click on station meshes → same as plate (`openLayer`).

### 8.2 Drop-zone contract (`dropRules.ts` — pure, unit-tested)

```ts
export type DragSource = { kind:'slot'; slotIndex:number; materialId:number } | { kind:'result'; mixerId:number; mixId:number; materialId:number|null; isNew:boolean }
export type DropTargetId = 'shelves' | 'stall' | 'mixer-1' | 'mixer-2' | 'mixer-3' | 'mixer-4'
export interface DropSnapshot { slots: SlotItem[]; mixers: MixerState[]; mixes: Mix[]; market: MarketExport; drafts: Record<number, Draft>; selection: null }
export function canDrop(source: DragSource, target: DropTargetId, s: DropSnapshot): { ok: true } | { ok: false; reason: string }
```
| Source → Target | `ok` when | `ok:false` reason (toast) |
|---|---|---|
| slot → mixer-n | owned && `active_mix === null` && draft has a free well (`a === null` or `b === null`) | locked: `Mixer {n} is locked — unlock it for {cost} coins.` · mixing/finishing: `That cauldron is busy.` · ready: `Collect the ready brew first.` · both wells: `Both wells are full. Remove one first.` |
| slot → stall | always (opens Sell tab prefilled; full-stall handled inline, §C4) | — |
| result → shelves | mix is ready (`active_mix.mix_id === mixId` or legacy `mixer_id === null`), `remainingMs === 0`/server-ready, and `canFitSlots(slots, materialId ?? NEW, amount)` where unnamed = needs an empty slot | `Your shelves are full — sell something or unlock a shelf.` |
| result → mixer-n / stall; slot → shelves; anything → unknown | never | `That doesn’t go there.` |
- Zone anchors (world, for projection): shelves `(-4.6, 1.4, -0.6)`, stall `(4.2, 1.0, -1.6)`, mixer-n `(x, 1.0, z)` from `hearthLayout.ts` (diamond M1–M4, §7.2), chest `(3.4, 0.6, 2.6)`. Rings sit on the floor (`y = 0.03`): valid zones **Potion Blue `#38B6FF`** (pulse ≤ 1 Hz, static under reduced motion) with uppercase DOM label (`ADD TO MIXER n`, `SELL AT STALL`, `STORE ON SHELVES`); hovered valid brightens; hovered invalid stays quiet except `#FF7A5C` ring + wobble + reason toast. Invalid zones never highlight blue.
- Zone → intent: `slot→mixer-n`: `setDraft(n, a===null ? {a: materialId} : {b: materialId}); openLayer({kind:'mixer', slot:n, invoker:'shelf-…'})`; announce "Glowmoss added to Mixer 1 as Ingredient A. Add a second ingredient." `slot→stall`: `openLayer({kind:'market', tab:'sell', materialId, invoker:'shelf-…'})`. `result→shelves`: if `isNew || materialId === null` → `openLayer({kind:'name', mixId, mode:'pick', invoker:'mixer-n'})`; else call `pickMix({id: mixId})` (§5.6). Post-pick animation target = `firstEmptyOrMatchingSlot(postInventory, materialId)` (server decides placement, not the drop bay — C1 note), arc 450 ms, instant under reduced motion.

### 8.3 Touch / tap-to-pick and keyboard parity

- **Tap-to-pick (touch)**: tapping a shelf container without dragging sets `selection` (no Inventory open). A selection bar appears above the sheet: "{logo} {name} ×{qty} — Tap a mixer to add, or open shelves · Cancel". Tapping an owned idle mixer consumes the selection like `slot→mixer-n`; tapping the stall opens Sell prefilled; tapping a shelf plaque opens Inventory; selection clears on cancel/back/Esc/timeout 30 s. Desktop pointer click on a container still opens Inventory (drag threshold path).
- **Keyboard**: `SkipLink` → top utilities (Help, Sound, 2D view, Notices when present) → hotspot group. The hotspot group is **one Tab stop** (roving `tabindex`, order in §8.4); arrows move, Home/End jump, Enter/Space activates, Esc closes topmost layer and restores focus to `invoker` (or `pendingFocus`). No single-key shortcuts. Every overlay uses native controls; steppers respond to ArrowUp/Down; tabs/radios use arrows (Base UI primitives).
- **Accessible names** (`hotspotModel.ts`, always current state, examples): `Workshop banner — Wren, Level 7, 350 of 700 XP. Open player menu.` · `Shelf 1, 4 of 10 slots used. Open shelves.` · `Shelf 2, locked. 300 coins to unlock.` · `Mixer 1, idle. Woody, batch up to 10. Open mixer.` · `Mixer 2, locked. 800 coins to unlock.` · `Mixer 1, mixing. Ready in 24 seconds. Open timer.` · `Mixer 1, ready. Glowmoss ×2. Open to collect.` · `Market stall. 4 of 10 stall spaces used. Open market.` (+ `1 pickup notice.`) · `Chest. Open to count your coins.` · `Discovery board. 3 discoveries. Open discoveries.`
- **Live region** (`a11y/LiveRegion.tsx`): one `role="status" aria-live="polite" aria-atomic="true"` region fed by `announce(text)`; toasts use the Base UI toast live region and are never duplicated in `announce`; timers never tick inside live regions (announce start + ready only).

### 8.4 Hotspot order, layers, plates

Order (updated `UX` §3.1): `banner → shelf-1 → shelf-2 → shelf-3* → mixer-1 → mixer-2 → mixer-3 → mixer-4 → chest → market → discoveries` — **11 station hotspots; 12 once Shelf 3 exists** (`*shelf-3` hotspot appears once Shelf 2 is owned or legacy `slots_total > 20`; the S3 bay is drawn dimmed before that but is not interactive; the near-top decor bay is never a hotspot). Locked shelves/mixers are hotspots that open the Unlock dialog; top utilities (Help, Sound, 2D view, Notices when present) sit outside the group. `HotspotPlates` renders one absolutely positioned button per current station at the projection of its anchor (re-projected every frame while the camera is moving via a single rAF loop that writes transforms directly to refs — no React re-render per frame; re-renders only when label text/state changes). Hidden/inert while a full overlay is open. Plates always visible on compact/mobile (no hover-only). `LayerStack.tsx` renders the single active `layer` (card docked bottom-center on desktop, bottom Sheet on mobile, modal Dialog for `name`), plus `<UpgradeDialog>` when opened from a station (local state inside the station component, layered above the card, focus-trapped by Base UI Dialog). Esc order: nested confirm → naming (dirty check) → upgrade dialog → card/sheet → hub.

## 9. Physics island & chest

- **Placement & states** (UX §4.4, HVR §6, C22): chest sits front-right at `(3.4, 0, 2.6)`, sprite `chest-closed` at rest — **no number** anywhere at rest (hub DOM or canvas); the hotspot label is "Chest. Open to count your coins." and its plate shows `CHEST` on hover/focus. Open → `chest-open` sprite + `chest-glow` (pulse ≤ 1 Hz, static under reduced motion) + warm inner light. Insufficient-funds feedback when a purchase is blocked by balance: 1-frame lid snap + 2 px shake, glint skipped (instant under reduced motion); never shows a number.
- **Boundary**: only `three/coin-physics/CoinChest.tsx` references the lazy component: `const CoinChestIsland = lazy(() => import('./CoinChestIsland'))`. `CoinChestIsland.tsx` is the **only** file importing `@react-three/rapier`. Rollup emits it as a separate chunk (verify in FE-5g: no `rapier` string in the hub chunk; the chunk is requested only after the first chest open in E2E `a8`).
- **When physics runs**: chest layer open && mode 3d && `!reducedMotion` && `!saveData` && WebGL2. Otherwise (or if the dynamic import rejects / the island throws) render `<CoinHeapStatic count={Math.min(heapCount(balance), 14)}/>` (≤ 14 merged coin planes from `coin.png`, pre-settled; lid snaps open).
- **Island**: `<Physics gravity={[0, -9.81, 0]} paused={paused} timeStep="vary">` with `<RigidBody type="fixed" colliders="cuboid">` floor + 4 invisible walls forming a tray (≈ 1.5 × 0.6 × 1.2 around the chest mouth, walls low so coins stay in the visible band); `count = clamp(round(balance / 25), 0, 28)` — **0** when `balance < 13` (empty chest + one-shot dust puff sprite; count is cosmetic, never equal to balance); each coin = `<RigidBody colliders="cylinder" restitution={0.25} friction={0.7} linearDamping={0.4} angularDamping={0.6}>` + brass coin mesh (cylinder r 0.1, h 0.03, 8 seg, `MeshStandardMaterial` `#F2B33D`) or a `coin.png` plane with fixed rotation; initial positions stacked above the chest mouth with seeded jitter. No sensors, no collision events, no game callbacks (the researcher sensor caveat is moot — nothing reads collisions). After 2.6 s the island sets `paused` (coins freeze); closing removes the whole `<Physics key={openNonce}>` so bodies are disposed. Paused when `document.hidden` or the chest is not the top layer. Reduced motion: `CoinHeapStatic`, lid snap.
- **Chest plaque**: `ChestPlaque` (DOM, docked bottom-left mini-card, not the centre card) shows coin icon + `CHEST · {formatNumber(balance)} coins` with the **full precision number** (no K/M compaction on the source-of-truth plaque); `aria-live="polite"` announces once on open: "Chest open. 250 coins."; `Close chest` 44 px, Esc, or clicking the dimmed stage closes, returns lid, clears bodies, focuses the Chest hotspot. Zero balance → `CHEST · 0 coins` + "The chest is empty." Profile refresh while open updates the plaque; offline keeps the last value with the ribbon. Balance text never lags behind `profile.balance` (no animated counter that could desync; tests assert exact text).
- **Coin flight from sales** (HVR §6, C23) is optional P1 polish: deterministic ballistic arc of `min(12, …)` `coin.png` sprites from the stall counter to the chest mouth, driven by a pure function (no Rapier), skipped under reduced motion. Not required for acceptance. **Coins are never drag targets** and never overlap hotspot plates or the chest plaque (they stay inside the tray bounds).
- **2D mode**: `ChestPanel` in the Workbench sheet — `game/v1/ui/chest-heap.png` (or inline SVG heap) + live balance text + Close; fully keyboard-operable.

## 10. Banner, discovery board, robot events

### 10.1 Wall banner (HVR §5, C21, F9)

- **3D**: `WallBanner` = cloth plane 2.2×1.9 on the back wall under the `banner-sign` sprite (`CHEM FACTORY`), `banner-frame.png` on top, gentle sway only when `!reducedMotion`. The cloth texture stays clean: **no baked name, numbers or bar** (text area `(14, 30, 100, 112)` plain parchment/weave).
- **DOM plaque = button + source of truth**: `BannerPlaque` is an absolutely positioned `<button>` locked to the projected banner anchor (re-projected every frame while the camera moves; plate look = parchment panel, 3 px `#3A2214` border, `4px 4px 0 #120B07` shadow): `{username}` (Pixelify Sans 600–700, middle-ellipsis after 16 code points, full name in `title` + aria-label), `LEVEL {n}` chip (Press Start 2P ≥ 12 px caps), Brass Gold XP bar on `#3A2214` track with 2 px `#FFE08A` top highlight, fill `clamp(xp / nextXp, 0, 1)`, numeric `{xp} / {nextXp} XP`. `nextXp = level × 1000` (`lib/profile.ts`). Never shows coins. On narrow/mobile layouts the same component renders as the compact banner row at the top of the Workbench sheet.
- **Accessible name**: “Workshop banner — Wren, Level 7, 350 of 700 XP. Open player menu.” Enter/Space/click opens `layer = {kind:'player'}`: Player menu (name, level, XP to next, Help → “How to play” one-card sheet, Sound toggle, 2D view / Try 3D, Log out).
- **Updates**: profile refresh keeps the last value and shows a subtle “Updating…” dot; offline keeps last values + `OFFLINE` chip (ribbon). Level-up: bar fill animates + “Level n!” badge ≤ 1.5 s + live announce “Level n!”; reduced motion = instant fill/static badge. XP updates only from server responses.
- **Optional P1 polish (FE-5c, not required)**: a 128×192 baked `CanvasTexture` per `HVR §5` (name Press Start 2P 8 px, ≤ 12 glyphs, bar at `(22,82,84,10)`) drawn on the cloth behind the DOM hotspot, automatically **replaced by the visible DOM plaque** under `prefers-contrast: more`, font-metric failure, or projected width < 140 px. The default build ships the DOM plaque only (crisper, zoom/translation-safe, less code).

### 10.2 Discovery board

`DiscoveryBoard.tsx` renders the frame + up to 7 note planes from `discoveries.pinnedNotes()` (planes 0.34×0.42 parchment with `LogoTexture`; re-renders when the cache version changes). Plate `DISCOVERIES {n}` opens `DiscoveriesCard`: list of discovered entries (logo 32 px, name, type badge, favorite star toggle, sold count if > 0) favorites first; empty state "No discoveries yet — your first named brew gets pinned here." + **Open mixers**; footer note "Keep mixing to discover more." No ingredient pairs, brew time, price or hidden silhouettes (C6). Collecting the "total" is out of scope.

### 10.3 Robot event flow (seller side) & buyer-side cue

- **Poll**: `useRobotEvents` (15 s while `/play` visible, on focus/visibility, after `buyMarket`). Response events ordered by id asc (server).
- **Queue** (`useRobotQueue.ts`): head = lowest-id event not in `robot.playedIds`/not acked. Playable when `mode === '3d' && layer.kind ∈ {'none','market'} && !robot.playingId`. On play start: `robotPlayStart(id)`; `RobotTrack` damps the robot (bottom-centre anchor, height ≤ 0.5 u, blob shadow 24×8 at feet) along the dotted brass floor track `hatch (5.7, 0, −1.0) → stall pickup (4.0, 0, −0.9) → lift bounce → (3.2, 0, 1.0) → (5.0, 0, 2.2) → off right (7.5, 0, 2.6)` in **2.8 s** (C25) via `useFrame`; `robot-sheet.png` rows (HVR §7): row 0 frames 4–7 pickup (0.07 s each), row 2 frames 0–7 carry walk at 8 fps (crate overhead + the sold material's logo decal on the carried crate), 0.3 s fade at exit; the track never crosses mixer slots or the chest tray. `robotPlayEnd(id)` on completion (adds `playedIds` in sessionStorage so a reload never replays a walk). **Reduced motion**: no travel, no walk frames — the crate swaps out at the stall instantly and `robotPlayEnd(id)` fires when the head becomes playable. **2D**: no sprite; `robotPlayEnd(id)` immediately, lane strip updates. Pause while a modal/naming/upgrade dialog is open (`layer.kind === 'name'` or upgrade dialog open flag); never blocks controls. Only one plays at a time; FIFO.
- **DOM**: `NoticesButton` top-right appears when any unacked event exists: `Pickup notices · {n}` (44 px), aria-label "Pickup notices, {n} unread."; live-announced once when the first event arrives. Opens `NoticePanel` (layer `notices`): head notice "Sold out! Your {name} crate is on its way. +{coins} coins are in your chest." (coins = `amount*price`), art (logo), `+{n} more` when more pending; primary button reads `Collecting…` (disabled) while the head robot is still playing, then **Got it**; pressing Got it → `useAckRobotEvent(id)` → pending "Dismissing…" → success: cache removes event, queue advances, announce "Pickup notice cleared.", focus moves to next Got it / NoticesButton / hub. Failure: notice stays, inline `role="alert"` "The robot couldn’t dismiss that notice. Try again."; animation is not replayed. 404 on ack → treat as acknowledged. Played/acked events are never shown again.
- **2D / fallback**: `RobotLaneStatus` (`aria-live="polite"` strip in Workbench2D): "Robot lane: hauling your {name} crate…" → "Robot lane: idle."; crate row in the market list swaps out instantly when the event arrives; the notice still requires **Got it**.
- **Buyer side**: after a successful buy that emptied the listing (C9): `gameStore.startBuyerRobotCue()` → robot plays the same stall path once (≤ 2.8 s; skipped in 2D/reduced motion) + toast "Sold out! The robot is hauling the empty crate away." No ack. `Robot.tsx` reads one cue at a time: seller event first, then buyer cue.

## 11. Naming & 10×10 logo editor

### 11.1 Data & state (`stations/naming/namingForm.ts`, `lib/logo.ts`)

```ts
interface NamingForm { name: string; price: string; mixTime: string; type: MaterialType; cells: LogoCell[][]; favorite: boolean } // LogoCell = string /*hex*/ | null
const PRICE_DEFAULT = '25', MIX_TIME_DEFAULT = '30', TYPE_DEFAULT = 'liquid'          // UX defaults
```
- Inputs: Name (autofocus, `maxLength=50`, counter from 40, `aria-describedby`), Price (text `inputMode="numeric"` + −/+ 44 px, default 25), Brew time seconds (default 30), Type segmented radio `Solid | Gas | Liquid` (Base UI radio group; updates `ContainerPreview`), `LogoEditor`, Favorite `StarToggle`. Live `ContainerPreview` (96 px) = bowl / gas bottle / bulb flask (inline SVG, §11.4) filled with current type + logo tile; updates per stroke.
- Validation (`validateNaming`): name `runeLength(name) > 0` after trim-prefix check (`name.trim().length > 0`) and `runeLength(name) <= 50`; price integer `0..1_000_000`; mixTime integer `1..3600`; logo always valid after `serializeLogo` (100 cells, `/^#[0-9a-f]{6}$/`). Errors focus the first invalid field and set `aria-invalid`.
- Dirty tracking: any change from initial → Esc/back/close opens confirm "Discard this name?" (**Keep editing** / **Discard**); untouched closes immediately and restores focus to invoker/plate.

### 11.2 Submit flows (`NamingDialog.tsx`)

1. **Save & pick up** (primary in `mode:'pick'`, entered from a ready result click/drag/“Pick up / Name & pick up”): validate → pending "Saving…" (all controls locked) → `nameMix({id: mixId, name, price, mix_time, type, logo: serializeLogo(cells), favorite})`. Success: record discovery, `setQueryData` named mix, then call `pickMix({id})`: `is_picked` → close, toast "Named ‘{name}’! Picked up {a} × {name}.", arc to `firstEmptyOrMatchingSlot`; 409 `inventory full` → modal switches to **Named!** card: "{name} is saved. Your shelves are full — pick it up when you have room." + **Open market** (Sell tab), **Unlock shelf** (when `next_shelf_cost !== null`), **Try pick up again**, **Done for now**. Name is never lost. Any other pick failure after the name was saved shows the same card with the error text.
2. **Save name only** (secondary in `mode:'pick'`): `nameMix` only → close; result stays Ready, now named; no pick.
3. **Save name** (primary in `mode:'nameOnly'`, opened by **Name discovery** on a Ready unknown result whose shelves are full): `nameMix` only → close, announce "Named ‘{name}’. Pick it up when you have room."; result stays Ready, now named; no pick attempt.
- **Server error mapping** (inline, preserves all fields/logo): 409 `material name already taken` → under Name "Another alchemist already used that name. Try a different one." + focus Name; 409 `mix already named` → refetch mixes, close naming, show named Ready result; 404 `mix not found` / 403 → "This brew isn’t on the stove anymore." + close + refetch; 400 (`invalid material name/price/mix time/logo/type`) → field-specific inline; network → keep form, "The workshop is offline. Your name is still here — try again." Never blind-retry a successfully-applied name (refetch on unknown outcome).

### 11.3 `LogoEditor.tsx`

- State: `cells`, `tool: 'brush'|'eraser'`, `color: PaletteHex` (default `#38b6ff` Potion Blue), `cursor {r,c}` (default `{0,0}`), `undoStack: LogoCell[][][]` (cap 20 snapshots), `gridRef`. `Fill`, `Clear`, `Random`, `Undo` are action buttons (each push a snapshot first). `Random` = new mirror-symmetric pattern from `randomSeed()` (crypto/Date), `defaultPattern(seed)` mirrors cols 0–4 → 9–5, each cell palette[hash%8] with p≈0.55 else null; initial pattern = `defaultPattern('mix-' + mixId)`. `hash` = FNV-1a 32 + xorshift (pinned test vectors).
- Pointer: `onPointerDown` on a cell → `setPointerCapture`, push snapshot once per stroke, `apply(r,c)`; `onPointerMove` while captured → compute cell from `gridRef.getBoundingClientRect()` (`col = floor((x−left)/width*10)` etc.), apply if changed; `onPointerUp/Cancel` end stroke; CSS `touch-action:none` on the grid. `apply`: brush → `color`, eraser → `null`.
- Keyboard (composite widget): grid `role="grid" aria-label="Logo, 10 rows by 10 columns" tabIndex={0} aria-activedescendant={`logo-r${cursor.r}-c${cursor.c}`}`; cells `role="gridcell" id=… aria-selected={cursor}`; Arrow keys move cursor (clamped), Home/End row ends, Enter/Space `apply(cursor)` (with snapshot), Backspace/Delete erase at cursor. Cell accessible label: `Row {r+1}, column {c+1}: {paletteName | 'custom colour' | 'empty'}`. Instructions via `aria-describedby`; polite status (separate small span, not the global live region) announces tool/colour changes, Fill/Clear/Random/Undo, not each painted cell.
- Toolbar/buttons 44 px; 8 swatches + eraser with `aria-pressed`, check icon on active, tooltip + colour name; "Current" swatch 44 px previews active choice. Grid cells 30–32 px (`grid-template-columns: repeat(10, minmax(0,1fr))`, max width 320 px, aspect-square; 26 px min at 320 px viewport). Cursor indicator = 3 px `#38B6FF` inset + corner ticks (two-tone, not colour-only). Cell background for `null` = `#241a14`.
- Serialization: `serializeLogo(cells) = cells.map(r => r.map(c => c ?? ERASER_HEX))` (`ERASER_HEX='#241a14'`); `toEditorCells(logo)` lowercases and keeps raw hex; `isValidLogo(logo)` checks 10×10 + regex. `paletteName(hex)` maps the 8 `PALETTE_8` hexes to names (Snow, Brass Gold, Amber, Berry, Moss Sprout, Potion Blue, Plum, Teal).

### 11.4 2D logo & container rendering (`components/game/`)

- `LogoBadge({logo, materialId, type, size})`: inline `<svg viewBox="0 0 10 10" shapeRendering="crispEdges" aria-hidden>` with a `#241a14` backdrop, one `<path>` per distinct hex colour (≤ 9 paths, unit-square cells) and a 1-unit `#6b4426` frame. Decorative only; the parent button/card/row carries the name. Sizes are multiples of 10 at the 40 px reference (40×40 = 4× integer, HVR §3); 32 px chips use a 10×10 canvas with `image-rendering: pixelated` (or the 3.2× SVG, visually equivalent). Missing/malformed logo → `sigilColors(materialId, type)`: deterministic symmetric 10×10 inside the box tinted by the type accent (`solid #A97142`, `gas #9FE3FF`, `liquid #38B6FF`) with pinned test vectors — never blank (AM §4.4).
- `ContainerPreview({type, logo, materialId, size})`: inline SVG silhouettes per AM §2.7 — **solid** bowl with heaped contents, **liquid** lab bottle with fill, **gas** corked glass bottle, **unknown** sealed jar — logo tile placed in the label rect; 96 px in Naming, 32–40 px in wells. Mirrors the 3D `Container` sprites.
- Favourite = separate star icon (`StarToggle`, `aria-pressed`, 44 px hit area) outside the logo everywhere.

## 12. Timing, errors, offline & states

### 12.1 Mix job state machine (`queries/useMixClockSync.ts`)

Per mixer slot, from `mixers[slot-1].active_mix` + `mixes` + `serverNow()` (tick = 1000 ms `setInterval`, only while some active mix exists; manual `tick()` on visibilitychange visible):

| Server `active_mix` | Local clock | Derived UI state | Side effect (once per edge) |
|---|---|---|---|
| `null` | — | idle (or locked when `!owned`) | clear finishing flag |
| `status:'mixing'`, `now < readyAt` | — | **mixing** (`MIXING mm:ss`, mm:ss = `ceil(remainingMs/1000)`) | none (5 s poll backs multi-tab) |
| `status:'mixing'`, `now ≥ readyAt` | — | **finishing** (`FINISHING…`, interactions disabled) | `POST /mixer/check {id}` once per 2 s max → response `Mix`: if `remaining_seconds > 0` → `setQueryData` ready_at = `new Date(serverNow()+remaining_seconds*1000)` and back to mixing; if `0` → invalidate `mixers`,`mixes` |
| `status:'ready'` | — | **ready** (known if mix resolved: `material_id > 0 && !is_new`; unnamed if `is_new`) | announce once "Mixer 1 is ready: Glowmoss."; stop checking |
- Legacy mixes (`mixer_id === null`) appear in `GET /api/mixer` but never in `active_mix`. They occupy no cauldron, so the Mixer card (any owned slot tab) shows a compact "Legacy brews" section listing them with their own timer, Pick and Name actions; every rule applies unchanged (`pickMix`/`nameMix` with `mix.id`).
- `useFrame`/rAF never computes game state. The 1 s tick only re-renders text (timer is outside `aria-live`). If the tab was hidden: on return, `tick()` + invalidate mixers/mixes resyncs instantly. If a check fails offline: stay **finishing** with a "Retry" button; never show Ready without server confirmation.
- Ready → Pick → after success refetch, slot shows idle. `Picking up…` pending disables Pick/Name/Upgrade. Upgrade requests are blocked in UI unless `active_mix === null` (server also enforces `mixer busy`).

### 12.2 Error adapter (`api/errorCopy.ts`)

`toUserError(err, ctx: 'buy'|'sell'|'mix'|'name'|'upgrade'|'favorite'|'ack'|'generic'): { title: string; detail?: string; recover?: 'chest'|'market'|'shelves'|'refresh'|'retry'; field?: 'name'|'price'|'mix_time' }`. Only `title`/`detail` are shown; raw `error` codes and HTTP numbers never appear.

| Status + `error` | Copy (title) | Recovery |
|---|---|---|
| 409 `insufficient balance` (or 402) | "Not enough coins in your chest." + "You need {n} more." (n from local cost check when known) | refetch profile; keep panel/dialog open; **Open chest** |
| 409 `insufficient items` (buy) | "Only {n} left — amount adjusted." / "That crate just sold out." | refetch market; clamp or remove row; buyer robot if it emptied |
| 409 `insufficient items` (mix/sell) | "You don’t have enough of that ingredient for this batch." / "Your shelves changed — you don’t have that many to sell." | refetch inventory; keep draft; clamp amount |
| 409 `cannot buy own item` | "That’s your own crate. You can’t buy it back." | refetch market; disable row |
| 409 `inventory full` | "Your shelves are full — sell something or unlock a shelf." | **Open market** (Sell), **Unlock shelf** |
| 409 `no free market spaces` | "Your stall is full ({used} of {total})." | **Expand stall** (when cost present) / wait |
| 409 `listing limit reached` | "That listing already holds 10 units — sell the rest later." | refetch market; clamp |
| 409 `material name already taken` | "Another alchemist already used that name. Try a different one." | inline under Name, focus Name |
| 409 `mix already named` | "This brew already has a name." | refetch mixes; show named Ready result |
| 409 `mixer busy` | "Finish or collect the current brew first." | refetch mixers; close/disable upgrade |
| 409 `no idle mixer` / `mixer not found` (mix) | "That cauldron is busy right now." | refetch mixers; keep draft |
| 409 `max inventory shelves reached` / `max mixers reached` / `market already expanded` / `slot already upgraded` / `mixer already at max tier` | "Already yours — updated." | refetch inventory/market/mixers; close dialog |
| 404 `mix not found` / `market not found` / `material not found` / `slot not found` | "That brew isn’t on the stove anymore." / "That crate has already left the stall." | refetch owning list; close stale panel |
| 404 `robot event not found` (ack) | treated as acknowledged | remove notice |
| 403 (any) | "That belongs to another alchemist’s workshop." | refetch + close stale layer |
| 400 (naming/validation) | field-specific copy (§11.2) | focus first invalid field |
| 401 | session expiry flow (§6.1) | login with `next` + `reason=expired` |
| 500 / unknown | "The workshop lamp flickered. Nothing was lost — try again." | refetch affected queries before re-enabling; retry |
| NetworkError | "The workshop is offline. We’ll reconnect when we can." | offline ribbon; refetch on reconnect; mutation outcome unknown → §12.3 |

### 12.3 Offline & unknown mutation outcomes

- `useOnline()` (navigator.onLine + `online`/`offline` events) drives `OfflineRibbon` under the top bar with **Try again** (invalidates all six queries). While offline, mutation buttons are disabled with the ribbon visible; cached data renders read-only with "Last seen" marker on the banner.
- Unknown outcome (NetworkError or timeout after a mutation was sent): never blind-retry. The mutation marks `{unknown:true}`, shows "Checking what happened…", calls `Promise.allSettled([invalidate profile, inventory, market, mixers, mixes, robotEvents])`, then resolves the local UI from fresh server state (e.g. mix exists → timer; listing gone → sold; mix picked → success toast). Only then re-enable controls.
- Double-submit guard: every mutation button is disabled while `mutation.isPending`; handlers early-return when pending (belt and braces).

### 12.4 Loading / empty states (backend-driven)

| Area | Loading | Empty |
|---|---|---|
| `/` | title, copy, CTAs, poster immediately; hero "Lighting the lanterns…" until chunk ready | — (logged-out copy per UX §2) |
| `/play` boot | poster + progress + "Opening your workshop…" (no hub controls until profile/inventory/mixers/mixes settle) | — |
| shelves | 3D bay frame with skeleton containers; Inventory card skeleton tiles | "Your shelves are bare." + "Buy a few ingredients from the market to start mixing." → **Visit the market** (Buy), **Back** |
| mixer picker | — | "No ingredients yet. Visit the market to stock your shelves." → **Visit the market**; locked slot → price + **Unlock** |
| market Buy | row skeletons ("Updating…" keeps old rows during refetch) | "The market is quiet today. No crates on the stall yet — check back soon, or list something from your shelves." → **Refresh**, **Go to Sell** (only when inventory non-empty) |
| market Sell / stall | spaces meter skeleton | no own listing → helper "Uses 1 of F free stall spaces"; `used === total` → full-stall alert |
| discoveries | skeleton notes | "No discoveries yet — your first named brew gets pinned here." → **Open mixers** |
| notices | button hidden until data | — |
| any query error | `RetryButton` in that panel only (other stations stay usable); if boot queries all fail → full offline state | — |

## 13. Assets, fallback, motion, theme & a11y

### 13.1 Asset URL & local manifest (`src/assets/manifest.ts`)

`assetUrl(key) = ${ASSET_BASE_URL}/${key}` (`VITE_ASSET_BASE_URL`, default `http://localhost:9000/chem-factory-assets`; trailing `/` stripped). Object keys are the `AM` logical keys with the C19 prefix map (`landing/v1/...` for the 6 landing/brand files, `game/v1/...` for everything else) — uploader-legal (`game/*`, `landing/*`) and immutable-versioned. No `asset-manifest.json` is uploaded or fetched in v1: `ASSET_ID → object key` is compiled into the bundle as `export const ASSETS = {...} as const; export type AssetId = keyof typeof ASSETS`. **Every asset is optional**; the app is complete with zero remote assets (procedural fallbacks below). P0 = `AM` §2 vertical slice (ship first); P1 = `AM` §3 extras — the loader simply picks them up when the files exist.

| Logical ids (`AssetId`) | `AM` key → object key | Slice | Procedural / DOM fallback |
|---|---|---|---|
| `heroLanding`, `heroLandingSmall` | `v1/images/landing-hero.png` (2560×1440), `v1/images/landing-hero-1280.webp` → `landing/v1/images/...` | P0 | `posterFallback`: charcoal stage + CSS pixel flask + gradient, same alt text |
| `logoFlask` | `v1/ui/logo-flask.png` (32×32) → `landing/v1/ui/logo-flask.png` | P0 | `FlaskConical` lucide icon in brass |
| `landingLoading`, `logoWordmark`, `ogCard` | `v1/images/landing-loading.png`, `v1/ui/logo-wordmark.png`, `v1/ui/og-card.png` → `landing/v1/...` | P1 | hero poster; Press Start 2P DOM title; no OG tag |
| `woodFloor`, `woodWall`, `stoneHearth`, `shelfWood`, `awningStripes`, `fogVignette` | `v1/textures/{wood-floor,wood-wall,stone-hearth,shelf-wood,awning-stripes}.png`, `v1/ui/fog-vignette.png` → `game/v1/...` | P0 | procedural 32/64 px canvas textures (`textures.ts`); CSS `radial-gradient` vignette |
| `tierWoody` (P0) · `tierRocky` … `tierRainbow` (P1) | `v1/sprites/mixers/tier-01-woody.png` … `tier-08-rainbow-magician.png` (128×128) → `game/v1/sprites/mixers/...` | P0/P1 | woody sprite for P0; P1 missing → woody sprite tinted by tier body colour + tier ring; `tier_name` text always shown |
| `pedestalEmpty`, `padlock` (P0) · `pedestalLocked`, `selectionRing` (P1) | `v1/sprites/mixers/pedestal-empty.png`, `v1/sprites/ui/{padlock,selection-ring}.png` | P0/P1 | stone-hearth cylinder pedestal (×0.65 tint when locked); torus ring mesh + padlock glyph plane |
| `chestClosed`, `chestOpen`, `coin`, `plaque`, `marketStall`, `shelfSection`, `crate`, `crateOpen` | `v1/sprites/props/*.png` → `game/v1/sprites/props/...` | P0 | box assemblies in palette colours (chest, counter, awning, shelf boards, crates) |
| `chestGlow`, `coinSpin`, `recipeBoard`, `recipeNote1`, `recipeNote2`, `lantern`, `plantPot`, `cursorHand`, `cursorHandGrab` | `v1/sprites/props/*.png`, `v1/sprites/ui/cursor-*.png` | P1 | pulse omitted; static frame; board = oak box + parchment planes; lantern = emissive cylinder + PointLight; CSS cursor |
| `bannerFrame`, `bannerSign` | `v1/sprites/banner/{banner-frame,banner-sign}.png` → `game/v1/sprites/banner/...` | P0 | flat parchment plane + gold trim boxes; DOM wordmark in Press Start 2P |
| `robotSheet` | `v1/sprites/robot/robot-sheet.png` (256×128, 8×4 of 32×32) → `game/v1/sprites/robot/robot-sheet.png` | P0 | static `crate-open` plane moved along the path (no walk frames) |
| `containerSolidBowl`, `containerGasBottle`, `containerLiquidBottle`, `containerEmpty` (P0; `containerAtlas` P1) | `v1/sprites/containers/*.png` (32×32) → `game/v1/sprites/containers/...` | P0 | procedural bowl / bulb flask / gas bottle / sealed jar meshes + logo decal |
| `bubble`, `sparkle` (P0) · `sparkleSheet`, `steamSheet`, `upgradeBurst`, `blobShadow` (P1) | `v1/sprites/fx/*.png` → `game/v1/sprites/fx/...` | P0/P1 | canvas circle / 4-point star textures; flat dark ellipse shadows |
| 11 UI icons `typeSolid, typeGas, typeLiquid, coin, chest, star, robotPickup, mixer, shelf, market, recipes` (P0) · `back`, `xp` (P1) | `v1/ui/icons/*.png` (24×24) → `game/v1/ui/icons/...` | P0/P1 | Lucide glyph inside a wood plaque (or matching sprite ×2) |
| seeded logo PNGs (9, optional) | `v1/logos/seeded/*.png` → `game/v1/logos/seeded/...` | P1 | never loaded for gameplay: logos come from server hex grids or `sigilColors` (C26) |

### 13.2 Loader & fallback rules

- **Textures & sprites**: procedural texture is returned synchronously; `useSprite` loads `${ASSET_BASE_URL}/${ASSETS[id]}` via `TextureLoader` (`setCrossOrigin('anonymous')`), applies `NearestFilter` min/mag, `generateMipmaps=false`, `colorSpace=SRGBColorSpace`, then swaps. Failure/timeout (8 s) is silent → procedural stays. MinIO CORS must allow the app origin (`MINIO_API_CORS_ALLOW_ORIGIN` defaults to `http://localhost:5173,http://127.0.0.1:5173`; other dev ports need that env var updated) — the only symptom is the procedural look.
- **Sprite sheets**: `frame(col,row)` sets `repeat=(1/cols,1/rows)` and `offset=(col/cols, 1−(row+1)/rows)` on a clone of the sheet texture (`flipY=true` default, HVR §7). Missing sheet → procedural fallback, no frame math.
- **Logo decals**: always runtime `DataTexture` from `material_logo` (or `sigilColors`) — no network, no mipmaps, 1:1 texels (AM §4).
- **Hero art / logo / icons**: `<img onError>` → `posterFallback` / Lucide icon. Custom cursors are applied only after the cursor image loads (`new Image()`), else CSS `grab`/`grabbing`; fine pointers only (`@media (pointer: fine)`).
- **No Suspense gate on the scene**: assets never block first render; the hub renders procedurally on frame 1 and upgrades in place. A MinIO outage or missing bucket therefore never bricks landing or the hub.

### 13.3 Mode selection & WebGL fallback

- `lib/webgl.ts`: `hasWebGL2()` (cached; creates a canvas and tests `getContext('webgl2')`), `prefersReducedData()` (`navigator.connection?.saveData === true`).
- `/play` without `?mode=2d`: if `!hasWebGL2() || prefersReducedData()` → `navigate('/play?mode=2d', {replace:true})` + toast "3D isn’t available here, so we opened your 2D workshop."; manual switch from PlayerMenu (`2D view` → `/play?mode=2d`; `Try 3D` → `/play` only when `hasWebGL2()`, else disabled with "3D isn’t available in this browser."). Mode lives in the URL only; switching never reloads data or logs out and keeps drafts (store is not reset).
- Context loss (§7.1) or 3D chunk load failure → poster overlay "3D took a nap." + **Reload 3D** / **Continue in 2D**; robot queue pauses (head remains pending).
- `/play?mode=2d` (`Workbench2D.tsx`): banner row (username, level, XP bar, numeric XP, player menu) + top utilities + responsive Workbench grid of station cards: Mixers 1–4 (state, tier name, speed, lock price), Shelf sections (used/total, lock price, slot tiles with logos + open Inventory), Market (spaces + notice badge), Chest ("Open chest" — no number), Discoveries (count). Opening a card renders the **same** `stations/*` components in a bottom Sheet / Dialog; naming is a full-height Sheet with sticky footer (LogoEditor grid 100 % width). Chest = `ChestPanel` with static heap illustration + live balance text. `RobotLaneStatus` strip. Zero imports of `three`, `@react-three/*` from the 2D route chunk (verify bundle).

### 13.4 Reduced motion (`lib/motion.ts`)

`usePrefersReducedMotion()` subscribes to `matchMedia('(prefers-reduced-motion: reduce)')` (live). When true: landing shows the hero poster only (no `HeroScene`); camera cuts (no damping/parallax/drift); bubbles/sparkle/smoke/glow pulse/sway/banner shimmer/rainbow rim cycle disabled; result placement instant (no arc); robot does not travel or animate — the crate swaps out at the stall instantly and the event counts as played when it becomes playable (no sprite in 2D); chest lid snaps + coins are a pre-settled static heap (physics island not mounted); toasts appear without slide; hover/press transitions ≤ 80 ms; level-up badge instant; timer text still ticks (never in a live region); loading indicators use opacity pulse/static text. No state change depends on motion. CSS: `@media (prefers-reduced-motion: reduce) { *,*::before,*::after { animation-duration:.01ms !important; transition-duration:.01ms !important; scroll-behavior:auto !important } }`.

### 13.5 Theme tokens, responsive layout

- `src/index.css` (Tailwind v4 `@theme` + `:root`) — HVR §1 tokens as `--cf-*`: `--cf-walnut:#241A14; --cf-deepwood:#3A2214; --cf-stage:#1B1612; --cf-shadow:#120B07; --cf-oak:#6B4426; --cf-parchment:#F2DFB8; --cf-amber:#E08A2C; --cf-brass:#F2B33D; --cf-coin:#FFE08A; --cf-frost:#FFF3B0; --cf-moss:#5E8C4A; --cf-leaf:#8FC46B; --cf-potion:#38B6FF; --cf-glass:#BFE9FF; --cf-alert-dark:#FF7A5C; --cf-alert:#8F2A1A; --cf-berry:#E05A7A; --cf-rainbow:#FF5A5F,#FFB020,#5E8C4A,#38B6FF,#A66BFF`; fonts `--font-display:'Press Start 2P'; --font-pixel:'Pixelify Sans Variable'; --font-body:'Nunito Variable'` (imported from `@fontsource` in `main.tsx`/`index.css`). Never use `#C8553D` as text (fails contrast); amber text on parchment forbidden; error text on parchment is `--cf-alert #8F2A1A`.
- `PixelPanel`: parchment bg, `3px solid var(--cf-frame)`, pixel-notched corners (`clip-path: polygon(...)` cut 6 px corners), `box-shadow: 4px 4px 0 var(--cf-shadow)`, radius 0–2 px. `WoodTitleBar`: oak gradient bar, Press Start 2P ≥ 12 px caps, parchment text. Buttons: amber fill + walnut text + 3 px walnut border, pressed `translate(2px,2px)` + 2 px shadow; min-height 44 px for all game controls (`h-11`). Base UI `Button` gets a `variant="pixel"`/`size` addition or `PixelPanel` wrappers; existing `button.tsx` default variants stay for auth pages. Focus: `outline: 3px solid var(--cf-potion); outline-offset: 2px` on dark/wood; two-tone on parchment (`box-shadow: 0 0 0 2px var(--cf-walnut), 0 0 0 5px var(--cf-potion)`).
- Layout breakpoints: Desktop ≥1024 px wide & ≥640 px high → full 3D + docked bottom card (`min(760px,58vw)`, Inventory/Market up to 860 px, max-height 34 dvh, internal scroll) + centred dialogs (720–860 px). Compact 641–1023 px or short desktop → card becomes Sheet ≤92 vw, ≤46 dvh; camera pulls back 12 %. Mobile portrait ≤640 px → stage top 0–40 dvh (camera ×1.18), lower 56–60 dvh Workbench Sheet (station cards grid 2 columns ≥56 px tall at rest; station overlay replaces sheet; naming/logo editor full-height sheet, sticky footer). Mobile landscape (height ≤520 px) → stage left 58 vw, side sheet right 42 vw (dialogs full-screen). Sheets use `100dvh`, `env(safe-area-inset-*)`, `max-h`, scroll focused input into view (`scrollIntoView({block:'center'})` on focusin). Breakpoint hook `useViewportMode()` (matchMedia, `'desktop'|'compact'|'mobile'|'landscape'`).
- Targets: all interactive controls ≥44×44 CSS px (`size-11`), except the logo grid (30–32 px composite cells, keyboard-operable). 320 px reflow and 200 % zoom: no horizontal scroll, overlays scroll internally, sticky primary footers reachable.

### 13.6 Accessibility checklist for developers

Canvas `aria-hidden="true"`; skip link "Skip to workshop stations"; one roving-tabindex hotspot group; `role="dialog" aria-modal="true"` via Base UI Dialog/Sheet with visible title, focus on heading/first field, trap, Esc, focus restore; tabs/radio/stepper ARIA patterns from Base UI; live region atomic polite; alerts `role="alert"`; form labels + `aria-describedby` + `aria-invalid`; timers not live; logos `aria-hidden`; toasts never steal focus and are never the only error surface; text pairs per UX §8 (walnut on parchment 13:1, walnut on amber 6.36:1, never amber text on parchment, never white on amber; Moss Green only with icon/label).

## 14. Test strategy

| Level | Tooling | Location | What must be covered |
|---|---|---|---|
| Unit (pure) | Vitest | `src/lib/*.test.ts`, `api/*.test.ts`, `stores/*.test.ts`, `queries/*.test.ts`, `three/interaction/dropRules.test.ts`, `stations/naming/namingForm.test.ts`, `upgrades/upgradeSpecs.test.ts` | clock offset (Date header, mixer samples, median, reset); `format` (mmss, middle-ellipsis, locale numbers); `logo` (serialize null→`#241a14`, validate, palette, defaultPattern/random/deterministic sigil vectors, hash); `jwt` decode; `safeNext`; `slots.canFitSlots` mirrors backend plan (stack partial, open empty, overfull frozen, new material with full shelves); `market` sell/buy rules (row-based spaces, cap 10, existing-listing merge); `dropRules` full matrix (§8.2); `errorCopy` every row of §12.2; `http` envelope parsing, 401 hook, network error; `endpoints` path/method/body (fetch stub); auth store (persist, expire, logout clears); game store (drafts, selection, drag cancel, robot queue dedupe/reset); `useMixClockSync` fake timers (mixing→finishing→check→ready, check remaining>0, offline finishing); `useRobotQueue` (FIFO, pause on modal, 2D instant, ack failure keeps). |
| Component | Vitest + jsdom + RTL + user-event | colocated `*.test.tsx` | Login/Register (inline errors, `registered=1`, `reason=expired`, pending disable); `NamingDialog` (validation, dirty discard confirm, name-taken inline, save-then-pick, inventory-full → Named! card, Save name only); `LogoEditor` (pointer-less keyboard paint, arrows/Home/End, Backspace erase, Fill/Clear/Random/Undo, `aria-pressed`, serialized output); `MixerCard` (idle/mixing/finishing/ready known/unnamed, locked tab, draft max/usage, Start disabled reasons, pick + full shelf); `InventoryCard` (10/20/30 slots, locked sections, upgrade slot button, overfull badge); `MarketCard` Buy (blocking reasons, own row, total, sold-out detection) and Sell (existing-listing rule, full stall + expand) ; `UpgradeDialog` (purse before→after, insufficient → Open chest, pending, errors); `DiscoveriesCard` empty/list; `BannerPlaque` (level/XP, ellipsis, never coins); `Workbench2D` (all stations reachable, robot lane strip); `HotspotPlates` labels (from `hotspotModel` with fixture data). 3D components are not rendered in jsdom (test pure helpers + `hotspotModel`); `GameCanvas` gets a smoke test with `@react-three/fiber` mocked. |
| E2E | Playwright (Chromium; mobile viewport projects) | `e2e/` | `mockApi.ts`: stateful in-memory fake implementing every route of §5.3 with the exact JSON shapes of `03` (slots, capacity, listing rows, mixers/mixes timers driven by a controllable clock, robot events, ack idempotency, fault injection: `failNext(route, status, error)`, `delay(route)`, `dropConnection(route)`). Specs mirror UX §9: `a1-auth`, `a2-hub-nav`, `a3-mix`, `a4-naming-logo`, `a5-market-sell`, `a6-market-buy`, `a7-robot-events` (two browser contexts: seller + buyer), `a8-chest` (asserts rapier chunk requested only after chest open; 2D/reduced shows static heap), `a9-upgrades`, `a10-errors-offline` (401 mid-flow, 409s, offline ribbon, unknown outcome refetch, double-click sends one request), `a11-reduced-motion-a11y-responsive` (3 viewports, keyboard-only run through A2–A9, accessible names, no horizontal scroll, reduced-motion poster/no travel). WebGL-off run: `page.addInitScript` forcing `getContext('webgl2') → null` → auto `/play?mode=2d`. |
| Real-API smoke (optional) | Playwright project `real-api` gated by `E2E_REAL_API=1` | `e2e/real/` | Register → login → buy admin listing → mix → fast-forward impossible (skip timers) → verify export shapes; skipped in CI unless backend + MinIO are up. |
| Manual / QA | — | — | Quality gates: code-reviewer → test-engineer → qa (UX §9 matrix, four columns), security review for token storage/expiry/401 flow. |

Commands: `pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm e2e`. Every brief adds/updates tests for its own pure logic; FE-5 completes missing coverage.

## 15. Performance budget

| Budget | Target | How verified |
|---|---|---|
| Landing initial JS (shell, landing, auth; no 3D) | ≤ 130 kB gz | `vite build` output table in FE-5g |
| 3D runtime chunk (three + R3F, shared by hero/hub) | ≤ 450 kB gz (researcher: hub chunk ≈ 244 kB gz) | chunk size gate |
| Rapier chunk | lazy only; loaded **only** on chest open without reduced motion/Save-Data | Playwright network log (`a8`), grep `dist/assets` for rapier only in the lazy chunk |
| 2D route | never requests three/R3F/Rapier chunks | Playwright `request` list on `/play?mode=2d` |
| Scene | ≤ 150 draw calls, ≤ 120k tris, ≤ 15 materials, textures ≤ 128 px, no shadow maps | `gl.info.render` logged once in dev (`perfProbe`) |
| Frame rate | 60 fps desktop, 30–45 fps mobile; slow-FPS prompt < 22 fps for 4 s | `perfProbe`, manual on mid hardware |
| Render target | backing width ≈ 640 px (`computeDpr`), `frameloop` off when hidden/covered | code review + profile |
| Polling | mixers/mixes 5 s only while mixing; robot events 15 s; market 20 s only while open; none when hidden | TanStack devtools/manual network |
| Fonts | local `@fontsource` woff2 subsets, `font-display: swap`, only weights used (Press Start 2P 400, Pixelify 600, Nunito 500/700) | build output |
| DOM | no per-frame React re-render of hotspot plates (rAF writes transforms to refs); logo SVG ≤ 9 paths | code review + React Profiler |

## 16. Implementation plan — small developer briefs (≤ 200–250 LOC each)

Rules for every brief: no commits/pushes, no dependency additions beyond §3 (exact pins), stay inside listed files, tests for the brief's pure logic, `pnpm typecheck && pnpm lint && pnpm test` green before reporting, never edit backend or another brief's files. Parallel groups: **P0** = FE-0a → then FE-0b, FE-0c, FE-0d in parallel (FE-0e after 0a). **P1** = FE-1a → FE-1b → FE-1c → {1d, 1f, 1g} → 1e → 1h. **P2** (after 1c/1e) = 2a → {2b, 2c} → {2d, 2e, 2f, 2g} → 2h → {2i, 2j}. **P3** (after 2h) = 3a → 3b → {3c, 3e} → {3d, 3f}. **P4** (after 2j/3c; station files are disjoint) = {4a, 4i, 4j, 4k} → {4b, 4f, 4g} → {4c, 4h} → 4d → 4e; 4l after 3f and 4k. **P5** = 5a, 5b, 5c → 5d → 5e → 5f → 5g.

| ID | Brief (one deliverable) | Files (new unless noted) | Depends | Done when |
|---|---|---|---|---|
| FE-0a | Install pinned deps, fonts, test deps; scripts; Vite proxy + Vitest config; env helper | `package.json`, `vite.config.ts`, `.env.example`, `src/lib/{env,webgl,motion,storage,safeNext}.ts` (+ tests) | — | `pnpm install` clean, `pnpm test` runs 1 dummy pass, `safeNext` tests pass, React stays 19.3.x |
| FE-0b | Direction A theme tokens/fonts + pixel primitives + shadcn add | `src/index.css`, `src/components/ui/*` (shadcn), `components/game/{PixelPanel,WoodTitleBar,PendingButton,AlertBanner,CoinAmount}.tsx` | 0a | tokens/contrast per §13.5; primitives render in a Vitest snapshot-free smoke test |
| FE-0c | API wire types, `ApiError`/`NetworkError`, `api()` wrapper | `src/api/{types,errors,http}.ts` (+ http tests) | 0a | envelope parsing, 401 hook, network error, Date capture tested |
| FE-0d | Clock, format, logo pure libs | `src/lib/{clock,format,logo}.ts` (+ tests) | 0a | §5.4/§11 vectors pinned; ≥ 95 % lines on these modules |
| FE-0e | Test infra | `src/test/{setup,fetchStub,factories}.ts` | 0a | factories build every §5.1 type; fetch stub routes by method+path |
| FE-1a | Auth store + JWT decode + expiry helpers | `src/stores/auth.store.ts`, `src/lib/jwt.ts` (+ tests) | 0d | persist/restore/logout/expire tested; token never in URLs |
| FE-1b | Endpoint functions for every §5.3 route | `src/api/endpoints.ts` (+ tests) | 0c | method/path/body asserted for all 22 calls; null collections normalized |
| FE-1c | Query keys, query hooks, polling rules, clock sync wiring | `src/queries/{keys,queries}.ts` (+ tests for poll predicates) | 1b | each hook uses options of §5.5; `observeMixerClocks` called on mixers success |
| FE-1d | Mutation hooks (split in 2 files if > 220 LOC: `mutations/economy.ts`, `mutations/session.ts`) | `src/queries/mutations/{inventory,market,mixer,mixers,social}.ts` | 1c | invalidation table §5.6 implemented exactly; favorite optimistic + rollback tested |
| FE-1e | Router, providers, auth guard, `onUnauthorized`, session-expiry timer, remove ThemeProvider | `src/router.tsx`, `src/App.tsx`, `src/main.tsx`, `features/auth/RequireAuth.tsx` | 1a, 1c, 1d | unauthenticated `/play` → `/login?next=/play`; expired token → `reason=expired`; `*` → `/` |
| FE-1f | Landing page (copy, CTAs, session table) with poster stage | `features/landing/LandingPage.tsx`, `HeroStage.tsx` (poster branch), `assets/posterFallback.ts` | 1c, 1e, 0b | logged-in/out/checking states per UX §2; mobile single column; CTAs work without hero |
| FE-1g | Login + Register pages | `features/auth/{LoginPage,RegisterPage,AuthCard,authCopy}.tsx` | 1e | inline 401/403 copy, `registered=1`, `reason=expired`, next preserved to Register and back |
| FE-1h | Tests for http/auth/endpoints | colocated tests | 1d, 1e | ≥ 90 % lines on `api/` + `auth.store` |
| FE-2a | Scene palette, procedural fallback textures, sprite/asset loader, local manifest, tier looks | `assets/manifest.ts`, `three/materials/{palette,textures,spriteLoader,tierLooks,geometries}.ts` (+ tests for manifest keys / tierAssetKey) | 1c | `ASSETS` map per §13.1 (C19 prefix map); `useSprite` swaps remote→procedural with silent failure; `tierAssetKey` covers all 8 backend keys |
| FE-2b | Anchors, camera poses, `CameraRig`, projection hook | `three/{anchors,cameraPoses,CameraRig,useProjectedAnchors}.ts(x)` | 2a | pose table §7.1; reduced motion snaps; parallax off while dragging |
| FE-2c | `Room` (10×8, textures), lanterns, decor, `FogVignette`, blob shadows | `three/props/{Room,Lantern,Decor,BlobShadow,FogVignette}.tsx` | 2a | room shell renders; ≤ 20 draw calls for shell; vignette fallback is CSS `radial-gradient` |
| FE-2d | `ShelfBank`/`ShelfBay`/`Container` (sprite + 10×10 logo decal + qty chip/star), `LogoTextureCache`, container type resolver | `three/props/{ShelfBank,ShelfBay,Container,ContainerFallback}.tsx`, `three/logos/{LogoTextureCache.ts,LogoDecal.tsx}`, `lib/container.ts` (+ tests) | 2a, 2b, 2c | 3 bays + decor bay; 2×5 grooves; decal via `DataTexture` 1:1; missing sprite → procedural container; sigil fallback; LRU ≤ 48 |
| FE-2e | `MixerStation` (pedestal, cauldron, bubbles) for 4 slots: locked/unaffordable/idle/mixing/finishing/ready/unnamed/selected + tier looks | `three/props/{MixerStation,Pedestal,Cauldron,Bubbles}.tsx`, `three/hearthLayout.ts` | 2a, 2b, 2d | §7.5 states visually distinct; padlock + price plaque always visible; tier sprite/fallback tint; no animation when reduced motion |
| FE-2f | Stall, discovery board, wall banner (cloth + frame + sign), chest sprites, robot sheet + track; `HubScene` assembly | `three/props/{MarketStall,DiscoveryBoard,WallBanner,Chest,Robot,RobotTrack}.tsx`, `three/HubScene.tsx` | 2c, 2d, 2e | full scene renders from fixture data; no physics import; draw calls ≤ 80; banner cloth has no baked text; robot follows the C25 track |
| FE-2g | `GameCanvas` (flat/no-AA/DPR target 480·640/pause/context-loss/perfProbe) + landing `HeroStage` (`<picture>` hero art + fallback) with lazy `HeroScene` | `three/{GameCanvas,perfProbe}.tsx/.ts`, `features/landing/hero/{HeroScene.tsx,useHeroAnimation.ts}`, `HeroStage.tsx` (edit) | 2b, 2f, 1f | hero art paints first and works with MinIO off; hero lazy chunk; context-loss overlay actions; no scene chunk when WebGL off/reduced motion/Save-Data |
| FE-2h | PlayPage boot/mode logic, HubShell, hotspot plates + model, live region, skip link | `hub/{PlayPage,HubShell,useHubMode}.tsx`, `hub/plates/{HotspotPlates,hotspotModel}.ts(x)`, `hub/a11y/{LiveRegion,SkipLink,announce}.tsx` | 1e, 2g | boot gate; plates positioned from projected anchors with §8.3 names; 11 hotspots (12 with Shelf 3) in §8.4 order |
| FE-2i | Workbench2D + station cards + robot lane strip | `hub/fallback/{Workbench2D,StationCards,RobotLaneStatus}.tsx` + test | 2h, 0b | every station card shows live status; no three import in 2D chunk |
| FE-2j | Shared game components: LogoBadge, ContainerPreview, Stepper, StarToggle, UpgradeRow, RetryButton, OfflineRibbon | `components/game/*.tsx` (+ tests for LogoBadge/sigil) | 0d, 0b | LogoBadge ≤ 9 paths + sigil fallback; Stepper 44 px + ArrowUp/Down; StarToggle aria-pressed |
| FE-3a | Drop rules + zone definitions (pure) | `three/interaction/{dropRules,dropZones}.ts` (+ tests) | 0d, 1c | full matrix §8.2 tested; nearest-zone resolution tested (radius, validity, invalid reason) |
| FE-3b | Drag controller hook + DOM ghost + mesh pointer handlers | `three/interaction/{useDragController.ts,DragGhost.tsx}` | 3a, 2h | threshold 7 px, pointer capture, Esc/pointercancel, click-vs-drag, touch tap-select works |
| FE-3c | Zone rings + labels in scene; intent execution (draft fill / open Sell / pick / naming) | `three/interaction/{ZoneRings,DragLabels}.tsx`, `hub/useDropIntent.ts` | 3b, 2j | valid zones highlight only; invalid hover toast; draft/ingredient announcements |
| FE-3d | Keyboard system: roving hotspots, Esc layering, focus restore, pendingFocus | `hub/useHotkeys.ts`, edits in `HotspotPlates.tsx`, `HubShell.tsx` | 2h | keyboard-only: Tab→utilities→group, arrows, Enter, Home/End, Esc restore; tests for focus helper |
| FE-3e | Chest layer UI + lazy physics island + static heap + ErrorBoundary | `three/coin-physics/{CoinChest,CoinChestIsland,CoinHeapStatic}.tsx`, `stations/chest/ChestPlaque.tsx` | 2f, 2j | rapier imported only in island; reduced motion/2D/error → static heap; paused when hidden; closes dispose |
| FE-3f | Chest open/close integration (hotspot, announce on open, focus restore, heap count) | edits `HubShell.tsx`, `LayerStack.tsx`, `Chest.tsx` | 3e, 3d | plaque shows profile balance; 0 balance = empty chest; aria-live once |
| FE-4a | Mixer card shell + tabs + wells (read-only/busy modes) + legacy mixes strip | `stations/mixer/{MixerCard,MixerTabs,MixerWell}.tsx` | 2h, 2j, 1d | tab states incl. locked price; card mirrors job state; legacy mixes listed with their own actions |
| FE-4b | Draft hook + ingredient picker + batch/usage footer + Start | `stations/mixer/{useMixDraft.ts,IngredientPicker,MixDraftFooter}.tsx` | 4a | max/min(10) rules, same-ingredient 2×, disabled reasons, picker search + empty → market |
| FE-4c | Job status (timer/finishing/check) + Ready result actions + full-shelf alerts | `stations/mixer/{MixJobStatus,ReadyResult}.tsx`, `queries/useMixClockSync.ts` | 4b | fake-timer tests of §12.1; Pick/Name/Name-only branches; 409 full-shelf state |
| FE-4d | Naming dialog + form validation + dirty guard + save→pick + Named! card | `stations/naming/{NamingDialog,namingForm}.ts(x)` (+ tests) | 4c, 0d | §11.2 flows; errors keep fields; discard confirm |
| FE-4e | Logo editor (grid, tools, palette, undo, keyboard, status) | `stations/naming/LogoEditor.tsx` (+ tests) | 4d | keyboard-only painting, Undo ≥ 10 steps, serialization; 30–32 px cells |
| FE-4f | Inventory card: section tabs, slot tiles, inspector, upgrade slot, unlock shelf | `stations/inventory/{InventoryCard,SlotTile,SlotInspector}.tsx` | 2h, 2j, 1d, 4i | 10/20/30+ sections; capacity/overfull/favorite; "Bigger slot — 150" opens UpgradeDialog |
| FE-4g | Market card shell + tabs + Buy tab + BuyPanel | `stations/market/{MarketCard,BuyTab,BuyPanel,ListingRow}.tsx` | 2h, 2j, 1d, 4i | blocking reasons with recovery, purse before→after, sold-out cue, errors §12.2 |
| FE-4h | Sell tab + market math | `stations/market/SellTab.tsx`, `lib/market.ts` (+ tests) | 4g | row-based space rules (C4), existing-listing merge, full-stall + expand, price only when known |
| FE-4i | Upgrade specs + confirm dialog | `stations/upgrades/{upgradeSpecs.ts,UpgradeDialog.tsx}`, `lib/upgrades.ts` (+ tests) | 0d, 1d, 2j | 5 kinds; purse line; insufficient → Open chest; pending/Working…; max states |
| FE-4j | Discoveries cache + card | `lib/discoveries.ts`, `stations/discoveries/DiscoveriesCard.tsx`, `hub/useDiscoveriesRecorder.ts` (+ tests) | 2h, 2j | records from all sources; favorites first; empty state; no denominator |
| FE-4k | Banner DOM plaque + player menu + Help sheet + notices button/panel | `stations/player/{BannerPlaque,PlayerMenu,HelpSheet,NoticesButton,NoticePanel}.tsx` (+ tests) | 2h, 2j, 1d | plaque locked to anchor: username (16-cp middle ellipsis, full in title/aria), `LEVEL n`, XP bar `xp / (level·1000)`, `Updating…`/`OFFLINE` states, never coins; menu incl. Help/2D/sound/logout; notice copy with `amount·price` coins |
| FE-4l | Robot queue runner + track animation + ack flow + buyer cue | `queries/useRobotQueue.ts`, `hub/useRobotCue.ts`, edits `RobotTrack.tsx`, `Robot.tsx` (+ tests) | 3f, 4k | FIFO; pauses on modal; 2D/reduced instant swap (no travel); sheet-row frames along C25 track in ≤ 2.8 s; Got it disabled while Collecting…; ack failure keeps notice, no replay |
| FE-5a | LayerStack integration: station switching, Esc order, invoker focus, upgrade dialog layering, paused frameloop when sheet covers stage | `hub/layers/LayerStack.tsx`, edits in `HubShell.tsx`, `GameCanvas.tsx` | 4a–4l | every layer opens/closes with correct focus; Esc nesting per §8.4 |
| FE-5b | Error copy adapter + offline ribbon + unknown-outcome helper + global error boundaries | `api/errorCopy.ts` (+ tests), `hub/useUnknownOutcome.ts`, edits `OfflineRibbon`, `router.tsx` | 1d, 2j | every §12.2 row mapped; tests for table; unknown outcome refetches before re-enable |
| FE-5c | Asset hardening + optional P1 polish: verify every `AM` P0/P1 key with MinIO up/down; custom cursors; optional baked banner canvas (HVR §5); optional payout coin arc (HVR §6, pure fn, no Rapier); P1 sprites slot in without code changes | `three/materials/spriteLoader.ts` (edit), `assets/manifest.ts` (edit), optional `lib/bannerTexture.ts`, `three/effects/PayoutCoinArc.tsx`, tests | 2g, 2f | MinIO off → identical gameplay + procedural visuals; MinIO up → P0 slice sprites/textures load; no `asset-manifest.json` dependency; key table matches §13.1 |
| FE-5d | Vitest completion (2 briefs if needed: libs/stores, then components) | `*.test.ts(x)` | 4–5a | coverage targets: `lib/` ≥ 95 %, components of §14 exercised |
| FE-5e | Playwright infra + stateful mock API + fixtures | `e2e/{mockApi,fixtures}.ts`, `playwright.config.ts` | 5a | mock implements all routes + fault injection; baseURL + webServer `pnpm preview` |
| FE-5f | Playwright specs A1–A6, then A7–A11 (2 briefs) | `e2e/a*.spec.ts` | 5e | all UX §9 rows pass in Chromium desktop + mobile project + WebGL-off project |
| FE-5g | Perf & bundle pass, lazy chunk assertions, README dev section | `README.md`, small edits | 5f | §15 budgets met or deviations reported with numbers; `pnpm build` chunk table attached |

## 17. Risks, open issues & dependencies

| # | Type | Item | Owner / mitigation |
|---|---|---|---|
| O1 | Backend gap | CORS `Access-Control-Allow-Methods` (`01` §5) lacks **PUT/DELETE** needed by favorites; `Date` header not exposed cross-origin | Backend dev adds `PUT, DELETE` (and optionally `Access-Control-Expose-Headers: Date`). Frontend dev proxy avoids it in dev; clock has payload-based fallback (C18). |
| O2 | Backend ambiguity | PATCH `/mixer/new` "optional `type`, `logo`, `favorite`": defaults when omitted (`type` → solid? `logo` → `DefaultLogo(name)`? `favorite` absent → none) | Frontend always sends all three explicitly (C13); backend to confirm in T-1. |
| O3 | Contract gap | No recipes/discoveries list, no material price/mix_time in meta | Discovery board is a client cache without denominator (C6); Sell price shown only when known (C7). A future `GET /api/materials` or discoveries endpoint would lift both. |
| O4 | Designer docs (reconciled; 3 items to confirm) | (a) `AM` §1 keys `v1/<group>/<name>` + `asset-manifest.json` vs backend uploader/bucket policy allowing only `game/*` and `landing/*` with no manifest; (b) `HVR` §3 shelf order “favorites → type → material id” vs physical `slot_index`; (c) `UX` §10 item 6: are legacy mixes (`mixer_id: null`) surfaced? `HVR` §9 still calls the 10→20 owner “open”. | Resolved by C19 (prefix map `landing/v1/...` + `game/v1/...`, no runtime manifest), C20 (render at `slot_index`), C2 (inventory slot, 150), §12.1 (compact “Legacy brews” strip in the Mixer card with Pick/Name so legacy mixes are never lost). PO/designer to confirm (c) or drop the strip; designer to note the prefix map in `AM`. |
| O5 | Assets | `AM` (P0: 39 files + 9 logo grids; P1: 42 files) and `HVR` are final; no asset files are uploaded yet | Frontend builds against procedural fallbacks and the §13.1 manifest (C19: files go to `assets/landing/v1/...` and `assets/game/v1/...`). Asset producer delivers P0 first; sprites slot in when present; FE-5c verifies with MinIO up and down. |
| O6 | Performance | Rapier chunk ≈ 850 kB gz; low-end mobile WebGL | Lazy island only on chest open, skipped for reduced motion/Save-Data/2D; slow-FPS prompt to 2D. |
| O7 | Testing | Headless Chromium WebGL may be unavailable/flaky; canvas pixel assertions brittle | E2E asserts DOM/ARIA/network, not pixels; 3D-only flows tested via DOM plates; mock API deterministic clock. |
| O8 | React/deps | `react` must stay `19.3.x`; `@react-three/drei` not on the critical path; shadcn registry may lack Base UI `toast` | Lockfile pins; no barrel imports from drei; toast fallback on `@base-ui/react/toast`. |
| O9 | Multi-tab | Two tabs polling timers/events | Server is authoritative; 5 s mixer poll + refetch on focus reconcile; robot events deduped by id server-side (ack idempotent). |
| O10 | UX | XP deltas not returned by pick/name (C8); unit price unknown in Sell (C7) | Copy avoids invented numbers; optional derived XP delta only when snapshot exists. |
| O11 | Legacy data | Legacy mixes (`mixer_id: null`), overfull slots, grandfathered > 30 slots | Legacy strip in Mixer card; overfull badge + no capacity CTA for `capacity > 20`; sections rendered from `slots_total`. |
| O12 | Dependency | Backend gameplay endpoints (`03`) not yet implemented/merged when FE-4/E2E runs | E2E runs against `mockApi`; real-API smoke gated by `E2E_REAL_API=1`. |

## 18. Acceptance checklist (requirement → design → briefs)

| # | Requirement | Design | Briefs | Pass criterion |
|---|---|---|---|---|
| R1 | Landing 3D cozy hero + Play/Login | §7.6, §13.1–13.3, UX §2 | FE-1f, 2g, 5c | `landing-hero` art + copy/CTAs paint immediately; lazy `HeroScene` over poster when WebGL2 && !reducedMotion && !Save-Data; poster/fallback on any failure; Play/Log in never blocked; logged-in Log out |
| R2 | Auth flows, session, token expiry | §4.1, §5.2, §6.1, §12.2 | FE-1a, 1e, 1g | Register → login `registered=1`; login → `next`; 401 anywhere → `/login?next=…&reason=expired`; expired timer logs out; logout clears caches; open redirect rejected |
| R3 | Hub with 4 mixer slots (1 owned, 3 locked with prices) | §7.2, §7.5, §8.4 | FE-2e, 2h, 4a, 4i | Mixer 1 owned/Idle; 2–4 locked showing 800/1600/3200 from `purchase_cost`; unlock order enforced; unlock dialog + success state |
| R4 | Inventory slots 10 → 30, physical slots, drag ingredients | §2 C1, §7.2 (ShelfBank), §8.1–8.2 | FE-2d, 3a–3c, 4f | 3 sections × 10 physical tiles from `slots`; Shelf 2/3 locked at 300/600; containers draggable to mixer/stall; legacy qty > 30 respected |
| R5 | Wall banner (username / level / XP) | §10.1, §6.2, C21 | FE-2h, 2f, 4k | DOM plaque locked to banner anchor: username (16-cp middle ellipsis, full name in title/aria), `LEVEL n`, Brass Gold bar `xp / (level·1000)` + numeric XP; cloth carries no baked text; never coins; player menu + level-up badge/announcement; compact banner row in Workbench |
| R6 | Chest with money (open + coins physics) | §9, §13.4, C22 | FE-2f, 3e, 3f | No balance in hub at rest (DOM or canvas); open → chest-open sprite + `clamp(round(balance/25), 0, 28)` coins (Rapier lazy, only when allowed) + plaque `CHEST · N coins` = `profile.balance`; low/zero balance → empty chest + empty copy; close disposes bodies and restores focus; static heap in 2D/reduced/error |
| R7 | Market stall buy/sell, 10 → 20 spaces | §2 C4/C7/C9/C12, §5.6 | FE-2f, 4g, 4h, 4i | Buy with amount 1..min(10, qty), purse before→after, blocking reasons + recoveries, sold-out cue; Sell row-based space rules; expand 500 → total 20; `market_expansion_cost null` hides expand |
| R8 | Discovery board | §10.2, §2 C6, §6.3 | FE-2f, 4j | Pinned notes from discoveries cache (≤ 7, favorites first); plate count; card list with empty state + Open mixers; no invented totals |
| R9 | Tiny robot picks up sold-out crate (+ seller notice) | §10.3, C9, C12, C25 | FE-2f, 4k, 4l | Buyer: robot path once when `amount === listing.amount` + toast; Seller: poll ≤ 15 s, notice button `Pickup notices · N`, sprite-sheet walk along C25 track ≤ 2.8 s FIFO (reduced motion/2D: instant swap + lane strip), Got it → ack, failure keeps notice, ack 404 treated as done |
| R10 | Naming form with type selector + preview containers | §11.1–11.2, §11.4 | FE-2j, 4d | Name/price/brew time/type/favorite validated; preview switches bowl/gas bottle/bulb flask + logo; Save & pick up, Save name only, Named! card, all §11.2 errors |
| R11 | 10×10 logo editor (palette, eraser, clear, random, preview) | §11.3, §2 C5 | FE-4e | Brush/Eraser/Fill/Clear/Random/Undo (≥ 10 steps); 8 swatches + eraser; pointer drag painting with capture; preview updates per stroke; serialized 10×10 `#rrggbb`, erased cells `#241a14`; server accepts payload |
| R12 | Favorite toggle | §5.6, §11.4 | FE-1d, 2j, 4f/4g/4j | Star control everywhere a material appears; PUT/DELETE; optimistic + rollback; persists to inventory/market/mixes/discoveries caches |
| R13 | Upgrades (shelves, slot 10→20, market expand, mixer buy/tier) | §2 C1–C3, §4.2 `lib/upgrades.ts`, §5.6 | FE-4f, 4i, 4a | All five kinds reachable from hotspot and overlay; confirm shows price + purse before→after; insufficient → Open chest; busy/max/prereq states as text; refetch after success |
| R14 | Material logos on containers | §7.4, §11.4, §13.1, C26 | FE-2d, 2j, 5c | Container sprites (solid bowl / gas bottle / liquid bottle / sealed jar) + separate 10×10 `DataTexture` decal at 1:1 texels in the AM logo rect; DOM `LogoBadge` in lists/pickers/naming preview; missing/malformed logo → deterministic type-tinted sigil; favorites separate star |
| R15 | Drag/drop + click/tap/keyboard parity | §8.1–8.4, §5 (UX) | FE-3a–3d, 2h | Pointer drag with threshold, ghost, valid-zone highlight, drop intents, cancel reasons; click, tap-select, and keyboard-only paths complete every flow; no drag-only action |
| R16 | WebGL fallback 2D mode with all operations | §13.3, §7.1 | FE-2i, 5a, 5f | No WebGL2/Save-Data/context loss/chunk failure → poster + `/play?mode=2d` or prompt; 2D exposes all stations/overlays/mutations; no three/rapier chunks loaded; Try 3D only when supported |
| R17 | Reduced motion | §13.4, §7.1, §9, §10.3 | FE-2g, 3e, 4l, 5f | Live `prefers-reduced-motion`: poster landing, camera cuts, no bubbles/parallax/sway/sparks/robot travel/coin sim/arc flight; static heap; timers/notices still work |
| R18 | Responsive | §13.5, UX §3.4 | FE-2h, 2i, 5a, 5f | Desktop docked card, compact/mobile Sheets, landscape side sheet; Workbench cards on mobile; 44 px targets; 320 px + 200 % zoom no horizontal scroll; rotation keeps drafts/layers |
| R19 | Loading / empty / error states | §12.2–12.4 | FE-1f, 2h, 5b | Boot poster/progress; per-area skeletons keep old rows; every empty state has an exit; mapped human copy only; offline ribbon + retry; unknown outcome refetch; double-submit guard |
| R20 | Token expiry handling | §6.1, §5.2 | FE-1a, 1e, 1h | Covered by R2; token only in memory + localStorage; 401 clears session, cancels queries, redirects with `next` + `reason=expired`, login returns to `next` |
| R21 | Backend JSON field reconciliation | §2, §5.1–5.3 | FE-0c, 1b | Every type/route matches `03` §4; null collections normalized; C1–C18 resolved or flagged in §17 |
| R22 | Assets from MinIO with local fallback | §13.1–13.2, C19 | FE-2a, 2g, 5c | With MinIO up, P0 sprites/textures/hero art load from `game/v1/...` and `landing/v1/...`; with MinIO down/keys absent/asset-manifest absent, procedural scene + poster fallback, zero gameplay impact, no permission/tech wording |
| R23 | Performance budget | §15 | FE-2g, 5g | Chunk budgets, lazy Rapier, 2D loads no 3D, draw-call/tri caps, polling only while needed, frameloop paused |
| R24 | Quality gates | §14 | FE-5d–5g, gates | code-reviewer → test-engineer (Vitest + Playwright A1–A11) → qa (UX §9 four-column matrix) → security review (token/expiry/401); no open blockers |

