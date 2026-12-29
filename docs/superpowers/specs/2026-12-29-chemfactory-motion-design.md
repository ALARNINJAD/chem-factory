# Chemfactory Motion Design

Date: 2026-12-29
Status: Approved 2026-12-29

## Intent and why

The user wants better animations inside Chemfactory and chose **all three**
directions at once:

1. **Reward / game-feel juice** — the moments a player waits for (coins arriving,
   a brew becoming ready, picking a result up, level-up, a first discovery,
   drag/drop feedback) should land with weight.
2. **Ambient world life** — the 3D factory room should feel inhabited even when
   nothing is being clicked.
3. **UI motion system** — panels, lists, tabs and controls should move with one
   consistent vocabulary instead of Tailwind defaults patched per component.

These are done in that order, on top of a shared motion vocabulary, so the
cozy candle-lit dark-fantasy tone stays coherent and the 3D frame budget is
respected.

## What exists today

- **3D hub** (`src/three/real/*`): per-frame `useFrame` motion already exists —
  flame/candle flicker, wall-banner sway, robot walk, chest-lid swing, mixer
  bubbles + result float, damped camera poses, pointer parallax, dust motes,
  chandelier/candelabra flicker. Each takers a `reducedMotion` prop. The canvas
  runs `frameloop="never"` driven by `FrameLimiter`, with `perfProbe` available.
- **DOM / UI**: Tailwind colour transitions and `active:scale-[0.98]`; Base UI +
  `tw-animate-css` for dialog/sheet/toast. `src/index.css` has **no keyframes**
  of its own. No animation library is installed. `src/lib/motion.ts` holds only
  reduced-motion helpers (`prefersReducedMotion`, `subscribeReducedMotion`).
  A global `prefers-reduced-motion` rule collapses animation/transition
  durations to 0.01 ms.
- **Reward moments**: `CoinAmount` renders a plain number (no count-up, no
  bump); the BannerPlaque `Level n!` badge simply appears for 1.5 s; `ReadyResult`
  and the mixer ready row are static; discoveries have no "new" highlight.
- **Drag/drop**: `DragGhost` follows the pointer with no trailing (by design);
  the doc's promised feedback in `docs/design/HUB-VISUAL-RULES.md §8` — drop-ring
  flash, 2 px ghost squash, 120 ms cancel return, 450 ms ease-out result arc —
  is **not implemented** (confirmed by grep: no arc / squash / flash code).
- **Projections**: `useProjectedAnchors` already projects world anchors to CSS
  pixels for DOM plates and drop zones (single rAF loop, no React state).
- **Tests**: Vitest + Testing Library; 3D has prop/helper tests. No Playwright
  config exists yet despite the `e2e` script.
- The repo has a large body of uncommitted WIP; this work must not touch
  unrelated files.

## Goals

1. One motion vocabulary — CSS tokens + keyframe utilities in `src/index.css`,
   matching constants and pure easing helpers in `src/lib/motion.ts`, and one
   reusable `useReducedMotion` hook.
2. Reward juice on every waiting moment: coin counter, level-up badge, mixer
   ready, result pick arc, first discovery, drag/drop feedback.
3. Ambient life in the real 3D room: 3–4 cheap additions, gated on
   `reducedMotion`, that add no new geometry if avoidable.
4. Apply the vocabulary to the existing DOM layer: world close-up panels,
   popovers and tags, list entrance stagger, tab content, progress fills.

## Non-goals

- No animation library dependency (no framer-motion / motion / gsap).
- No game logic, economy, API or optimistic-state change. Animation is
  presentation only.
- No rework of 3D models, geometry, lighting palette, or new art assets.
- No new sound effects.
- No change to the reduced-motion contract: every new animation is instant or
  frozen under `prefers-reduced-motion: reduce` (3D via `reducedMotion`, DOM via
  CSS media rule or `prefersReducedMotion()`).

## Anti-goals (what would make this a failure)

- Any animation that blocks or delays input; interactions stay immediate.
- Per-frame allocations or enough `useFrame` work to risk the frame limiter /
  perf budget.
- Motion that hides information from assistive tech, spams live regions, or
  breaks focus order.
- A grab-bag of bounces/confetti that clashes with the candle-lit, cozy tone.

## Constraints

- React 19, Vite, Tailwind v4, `tw-animate-css`, Base UI shadcn, zustand,
  R3F/three.
- Existing unit tests stay green; new pure helpers and components get Vitest
  tests; follow the 3D prop/helper test convention.
- Decorative motion is `aria-hidden`; existing announcements and live-region
  copy are unchanged (no double announcement). Animated digits must not change
  what assistive tech reads (final value stays in the accessible text).
- Don't touch the repo's unrelated WIP.

## Approaches considered

- **A. Reward juice only** — cheapest, strongest feel-per-effort, but leaves
  the room static and the UI incoherent.
- **B. Ambient 3D life only** — coziest, but spends frame budget and does
  nothing for the moments that feel flat.
- **C. UI motion system only** — consistent, but no memorable moments.
- **D. Layered (chosen)** — vocabulary first, then reward juice, then UI motion
  through the vocabulary, then ambient 3D within budget. User picked "all".

## Design

### 1. Shared motion vocabulary

**CSS (`src/index.css`, Tailwind v4 `@theme`)**

- Durations: `--duration-cf-fast: 120ms`, `--duration-cf-base: 200ms`,
  `--duration-cf-slow: 420ms`.
- Easings: `--ease-cf-out: cubic-bezier(0.22, 1, 0.36, 1)` (settle),
  `--ease-cf-pop: cubic-bezier(0.34, 1.56, 0.64, 1)` (slight overshoot, used
  sparingly), plus standard ease-in for exits.
- Keyframes + `--animate-cf-*` utilities:
  - `cf-rise` — fade + 6 px translate up (panel/popover entry)
  - `cf-pop` — scale 0.92 → 1.02 → 1 (badges, results, coin bump)
  - `cf-flash` — one-shot ring/glow flash (drop confirmation, level-up)
  - `cf-shimmer` — sheen sweep across a surface (ready rows, XP bar)
  - `cf-float-up` — `+N` delta drift up and fade
  - `cf-shake` — small one-shot wobble (invalid hover)
- The existing global reduced-motion rule collapses all of these; components
  must not rely on entrance animation to become visible.

**TypeScript (`src/lib/motion.ts`)**

- Matching JS constants: `MOTION_FAST_MS = 120`, `MOTION_BASE_MS = 200`,
  `MOTION_SLOW_MS = 420`, `RESULT_ARC_MS = 450`, `GHOST_RETURN_MS = 120`,
  `COIN_TICK_MS = 350`.
- Pure helpers (unit-tested): `easeOutCubic`, `easeInOutCubic`, `lerp`,
  `quadraticBezier(p0, p1, p2, t)` (for the pickup arc).
- `useReducedMotion()` hook wrapping the existing live subscription (consumed
  by the new DOM reward components; existing call sites can stay or adopt it).
- 3D keeps `dampFactor` from `cameraPoses.ts`; no second damping helper.

### 2. Reward juice

- **Coin counter (`CoinAmount`)**: opt-in via a `balance` prop, applied only to
  live balance readouts (banner, chest close-up/plaque, market/mixer/inventory
  headers, player menu). Prices, costs and previews stay static. When `value`
  changes after first mount, count the displayed number toward the new value
  over `COIN_TICK_MS` (rAF-driven, cleaned up on unmount; runs only on actual
  change) with a one-shot `cf-pop` bump; on increase also show a decorative
  `+N` chip (`cf-float-up`, ~700 ms). One chip per balance increase even when
  two balance displays are mounted at once (shared last-increase token, so
  only one display claims the chip). Final value is the accessible text;
  animated digits are `aria-hidden`. Reduced motion: new value instantly, no
  chip.
- **Level-up (`BannerPlaque` badge)**: `cf-pop` entry plus a gold `cf-flash`
  glow, within the existing `LEVEL_UP_BADGE_MS` (1500 ms) budget. Static under
  reduced motion. The XP fill transition is aligned to the tokens; a subtle
  shimmer on level-up is optional.
- **Mixer ready**: `ReadyResult` enters with `cf-pop` + rise; the ready row in
  `MixJobStatus` gets a one-shot `cf-shimmer`. The 3D gold/arcane pulse and
  floating result stay as they are.
- **Result pick arc** (HUB-VISUAL-RULES §8): a decorative `PickArc` overlay
  shows the result container travelling a shallow quadratic arc from the
  projected mixer result anchor to the projected shelf **bay** anchor
  (`ANCHORS["shelf-1".."shelf-4"]`, defaulting to the first owned bay; exact
  per-slot position is not in `PATCH /mixer`'s response and the inventory
  refetch is unbounded, so the bay is the target, not the slot).
  Over `RESULT_ARC_MS` with ease-out, landing with a 2 px squash, then
  unmounting. If the bay anchor is off-screen or behind the camera in the
  close-up pose, the arc heads toward it and fades out at the viewport edge.
  Fires on button/naming-driven picks only (close-up "Pick up", MixerCard,
  2D fallback, and the naming path after naming succeeds); picks made by
  dragging a ready chip already have the pointer ghost and get no arc. Uses
  the existing projection loop; `aria-hidden`; announcements unchanged.
  Reduced motion: no arc.
- **First discovery**: the seen-set is seeded on the first successful load of
  the discoveries list (everything already known counts as seen — a refresh
  must not flash the whole wall as "New"), persisted in `sessionStorage`
  alongside `robot.playedIds`; any entry id that appears afterwards is "new"
  until the board or card is opened, at which point all currently shown
  entries are marked seen together. Only the DOM entries are affected (the 3D
  wall-board notes are meshes and get no flash); unseen entries outside the 7
  pinned notes have no display surface and don't matter. No API change.
- **Drag/drop feedback** (`DragLayer`, `DragGhost`, `HotspotPlates`):
  - valid drop → zone ring `cf-flash` and the ghost snaps to the target with a
    2 px squash;
  - cancel → the ghost returns from the pointer to its source over
    `GHOST_RETURN_MS` (120 ms);
  - invalid drop hover → small `cf-shake` on the zone tag alongside the
    existing rejection toast;
  - reduced motion → ghost simply hides (current behavior).

### 3. UI motion through the vocabulary

- **World close-ups, popovers, tags**: enter with `cf-rise` (or `cf-pop` for
  popovers near their anchor, ~180–200 ms ease-out). Unmount stays immediate.
- **Lists** (market listings, inventory slots, discovery entries, mix rows):
  entrance stagger capped at ~5 items × 24 ms via a CSS custom property
  (`--cf-i`); instant under reduced motion.
- **Tabs** (`MixerTabs`): 120 ms crossfade/slide of content.
- **Progress fills / hover-press states**: transition to token durations and
  easings. Dialog/sheet/toast keep Base UI + `tw-animate-css`; align durations
  only where trivial.
- **Scope**: the hub only — 3D world overlay and the 2D fallback (they share
  the station cards, so the 2D workbench gets the same treatment through those
  components). Landing and auth pages are untouched; shared CSS tokens may be
  defined globally but no global selector defaults are changed.

### 4. Ambient world life (real scene, `reducedMotion`-gated)

Animate existing refs only (no new meshes, no per-frame allocation), 3 of:

- **Chandelier sway** — gentle pendulum on the visible chandelier meshes
  (`RealDressing`), slow ~7 s period, tiny amplitude. The room's single
  shadow-casting `spotLight` stays mounted outside the swaying group so the
  light and shadow map do not swing (and do not re-render shadows each frame).
- **Plant sway** — `DecorPlants` leaf groups rock slightly with per-plant phase.
- **Note flutter** — `DecorNotes` parchment pieces small rotation oscillation.
- **Optional, only if budget allows**: idle cauldron simmer.

Verify with the existing perf probe / frame limiter; if an effect costs too
much it is dropped, not optimised at length.

## Left to the builder

- Exact component boundaries and whether non-hook helpers stay in
  `motion.ts`; where the `PickArc` component lives.
- Stagger mechanics (CSS var vs data attribute) and popover origin mechanics.
- Which ambient extras survive the frame-budget check.
- Test file layout and names.

## Verification

- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`.
- Unit tests for new motion helpers, `CoinAmount` count-up/reduced-motion,
  `PickArc` trigger/instant path, drag feedback state transitions.
- Manual reduced-motion pass over each new moment; 3D perf check for the
  ambient additions.
