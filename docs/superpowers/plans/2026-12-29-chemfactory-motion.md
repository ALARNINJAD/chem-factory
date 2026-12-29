# Chemfactory Motion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a shared motion vocabulary, reward juice on the waiting moments, hub-wide UI entrance motion, and cheap ambient 3D life to Chemfactory.

**Architecture:** Tasks 1–2 define CSS motion tokens/keyframes and pure JS timing/easing helpers. Reward juice (Tasks 3–8) is DOM-only: rAF/timer-driven decorative overlays and class toggles, no logic changes. Task 9 applies the vocabulary to existing hub chrome. Task 10 adds `useFrame` sway to existing 3D groups, keeping the shadow-casting chandelier light steady.

**Tech Stack:** React 19, Vite, Tailwind v4 + `tw-animate-css`, R3F/three, Vitest + Testing Library (jsdom).

**Spec:** `docs/superpowers/specs/2026-12-29-chemfactory-motion-design.md`

## Global Constraints

- No new runtime dependency (no animation library).
- Presentation only: no game logic, economy, API or optimistic-state changes.
- Every animation is instant/frozen under `prefers-reduced-motion: reduce` (3D via `reducedMotion` prop, DOM via the global CSS rule or `useReducedMotion()`). Animated DOM elements also carry `motion-reduce:animate-none` / `motion-reduce:hidden` / `motion-reduce:transition-none` where the step says so.
- Decorative motion is `aria-hidden`; accessible text always reads the final value; live-region copy unchanged.
- Exact motion values: `--cf-dur-fast: 120ms`, `--cf-dur-base: 200ms`, `--cf-dur-slow: 420ms`, `--cf-ease-out: cubic-bezier(0.22, 1, 0.36, 1)`, `--cf-ease-pop: cubic-bezier(0.34, 1.56, 0.64, 1)`; JS: `MOTION_FAST_MS=120`, `MOTION_BASE_MS=200`, `MOTION_SLOW_MS=420`, `RESULT_ARC_MS=450`, `GHOST_RETURN_MS=120`, `GHOST_SNAP_MS=150`, `COIN_TICK_MS=350`, `DELTA_CHIP_MS=700`.
- Scope: hub only (3D overlay + 2D fallback via shared components). Landing/auth untouched; no global selector defaults changed.
- **The worktree has unrelated WIP.** Stage and commit each task by explicit file path only: `git add -- <files>` then `git commit -m "<msg>" -- <files>`. Never `git add -A` / `git add .`.
- Commands: frontend pnpm commands run from `frontend/` (the monorepo root has no `package.json`): single test file `pnpm test <path>`; full `pnpm test`; `pnpm typecheck`; `pnpm lint`; `pnpm build`. Tests are Vitest + Testing Library (`jest-dom` matchers).
- Never put a `-` or `→` in an animation-only span the existing tests query by text; keep existing text nodes unchanged unless a step says otherwise.

## Review Focus

1. **Reduced motion, including live toggle** — with `prefers-reduced-motion: reduce`, a balance change shows the final number instantly with no chip/pop (Task 3 tests with `matchMedia` matched).
2. **Two balance readouts on screen at once** (ChestPlaque + WorldChestCloseUp) — a single balance increase yields exactly one `+N` chip (Task 3 test).
3. **Unmount mid-animation** (layer changes while coin tick, pick arc or ghost exit runs) — no lingering rAF/timers, no state updates after unmount (Tasks 3, 6, 8 cleanup tests).
4. **Rapid repeat triggers** — a second pick replaces the running arc (newest wins, one overlay); a second balance change during a tick restarts from the displayed number with one chip element only (Tasks 3, 6 tests).
5. **Storage unavailable/corrupt** (private mode `sessionStorage` throws, bad JSON) — discovery "new" tracking still works in memory and never crashes; bad values reset to unseeded (Task 7 tests).

---

### Task 1: Motion CSS vocabulary

**Files:**
- Modify: `src/index.css`

**Interfaces:**
- Produces: CSS custom properties `--cf-dur-fast|base|slow`, `--cf-ease-out`, `--cf-ease-pop`; global `@keyframes cf-rise|cf-pop|cf-flash|cf-shimmer|cf-float-up|cf-shake`; Tailwind utilities `animate-cf-rise|cf-pop|cf-flash|cf-shimmer|cf-float-up|cf-shake`; utility class `cf-stagger` (direct children rise in sequence, capped at 5 items).

- [ ] **Step 1: Add tokens, keyframes, animation utilities, stagger**

In `src/index.css`:

1. Inside the existing `:root` block add:
```css
  --cf-dur-fast: 120ms;
  --cf-dur-base: 200ms;
  --cf-dur-slow: 420ms;
  --cf-ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --cf-ease-pop: cubic-bezier(0.34, 1.56, 0.64, 1);
```
2. Top-level (outside any `@layer`) add exact keyframes:
```css
@keyframes cf-rise {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: none; }
}
@keyframes cf-pop {
  0% { transform: scale(0.92); opacity: 0.6; }
  60% { transform: scale(1.02); opacity: 1; }
  100% { transform: scale(1); }
}
@keyframes cf-flash {
  0% { box-shadow: 0 0 0 0 rgb(242 179 61 / 0.75); }
  100% { box-shadow: 0 0 0 10px rgb(242 179 61 / 0); }
}
@keyframes cf-shimmer {
  from { transform: translateX(-120%); }
  to { transform: translateX(220%); }
}
@keyframes cf-float-up {
  0% { opacity: 0; transform: translate(-50%, 4px) scale(0.9); }
  15% { opacity: 1; transform: translate(-50%, 0) scale(1); }
  100% { opacity: 0; transform: translate(-50%, -22px) scale(1); }
}
@keyframes cf-shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-3px); }
  75% { transform: translateX(3px); }
}
```
3. Inside the existing `@theme { … }` block (the one starting at the top of the file) add:
```css
  --animate-cf-rise: cf-rise var(--cf-dur-base) var(--cf-ease-out) both;
  --animate-cf-pop: cf-pop var(--cf-dur-base) var(--cf-ease-pop) both;
  --animate-cf-flash: cf-flash var(--cf-dur-slow) var(--cf-ease-out) 1 both;
  --animate-cf-shimmer: cf-shimmer 700ms var(--cf-ease-out) both;
  --animate-cf-float-up: cf-float-up 700ms var(--cf-ease-out) both;
  --animate-cf-shake: cf-shake 320ms ease-in-out 1;
```
4. Append a utilities layer:
```css
@layer utilities {
  .cf-stagger > * {
    animation: cf-rise var(--cf-dur-base) var(--cf-ease-out) both;
  }
  .cf-stagger > :nth-child(2) { animation-delay: 24ms; }
  .cf-stagger > :nth-child(3) { animation-delay: 48ms; }
  .cf-stagger > :nth-child(4) { animation-delay: 72ms; }
  .cf-stagger > :nth-child(n + 5) { animation-delay: 96ms; }
}
```
The existing `@media (prefers-reduced-motion: reduce)` rule at the bottom of `index.css` already collapses every animation to 0.01 ms / 1 iteration — leave it as the backstop.

- [ ] **Step 2: Verify the CSS compiles**

Run: `pnpm build`
Expected: PASS (tsc + vite build, no CSS errors). `pnpm test` also still passes.

- [ ] **Step 3: Commit**

```bash
git add -- src/index.css
git commit -m "style: add cf motion tokens, keyframes and stagger utility" -- src/index.css
```

---

### Task 2: Motion JS helpers and `useReducedMotion`

**Files:**
- Modify: `src/lib/motion.ts`
- Modify: `src/lib/motion.test.ts`
- Create: `src/lib/useReducedMotion.ts`
- Test: `src/lib/useReducedMotion.test.ts`

**Interfaces:**
- Consumes: `prefersReducedMotion()`, `subscribeReducedMotion(listener)` from `src/lib/motion.ts` (existing).
- Produces (from `src/lib/motion.ts`):
  - constants `MOTION_FAST_MS=120`, `MOTION_BASE_MS=200`, `MOTION_SLOW_MS=420`, `RESULT_ARC_MS=450`, `GHOST_RETURN_MS=120`, `GHOST_SNAP_MS=150`, `COIN_TICK_MS=350`, `DELTA_CHIP_MS=700`
  - `interface Point2D { readonly x: number; readonly y: number }`
  - `easeOutCubic(t: number): number`, `easeInOutCubic(t: number): number` (clamp `t` to `[0,1]`)
  - `lerp(a: number, b: number, t: number): number` (clamp `t`)
  - `quadraticBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D` (clamp `t`)
- Produces (from `src/lib/useReducedMotion.ts`): `useReducedMotion(override?: boolean): boolean` — returns `override` when defined, otherwise live `prefers-reduced-motion` state (initial `prefersReducedMotion()`, subscribes via `subscribeReducedMotion`).

- [ ] **Step 1: Write the failing tests**

In `src/lib/motion.test.ts` extend the existing import from `./motion` with the new names (don't add a duplicate import from the same module), then append:

```ts
// names added to the existing import: COIN_TICK_MS, DELTA_CHIP_MS, GHOST_RETURN_MS,
// GHOST_SNAP_MS, MOTION_BASE_MS, MOTION_FAST_MS, MOTION_SLOW_MS, RESULT_ARC_MS,
// easeInOutCubic, easeOutCubic, lerp, quadraticBezier

describe("motion constants and easing", () => {
  it("pins the durations", () => {
    expect([MOTION_FAST_MS, MOTION_BASE_MS, MOTION_SLOW_MS, RESULT_ARC_MS, GHOST_RETURN_MS, GHOST_SNAP_MS, COIN_TICK_MS, DELTA_CHIP_MS])
      .toEqual([120, 200, 420, 450, 120, 150, 350, 700])
  })
  it("easeOutCubic clamps and hits its endpoints", () => {
    expect(easeOutCubic(0)).toBe(0)
    expect(easeOutCubic(1)).toBe(1)
    expect(easeOutCubic(-1)).toBe(0)
    expect(easeOutCubic(2)).toBe(1)
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875)
  })
  it("easeInOutCubic is a symmetric S-curve", () => {
    expect(easeInOutCubic(0)).toBe(0)
    expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625)
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5)
    expect(easeInOutCubic(0.75)).toBeCloseTo(0.9375)
    expect(easeInOutCubic(1)).toBe(1)
  })
  it("lerp interpolates and clamps t", () => {
    expect(lerp(100, 200, 0)).toBe(100)
    expect(lerp(100, 200, 0.5)).toBe(150)
    expect(lerp(100, 200, 2)).toBe(200)
  })
  it("quadraticBezier hits endpoints and the lifted midpoint", () => {
    const p0 = { x: 0, y: 0 }, p1 = { x: 50, y: -40 }, p2 = { x: 100, y: 0 }
    expect(quadraticBezier(p0, p1, p2, 0)).toEqual({ x: 0, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 1)).toEqual({ x: 100, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 2)).toEqual({ x: 100, y: 0 })
    expect(quadraticBezier(p0, p1, p2, 0.5)).toEqual({ x: 50, y: -20 })
  })
})
```
(`easeInOutCubic` for `t<0.5` is `4t³`; for `t>=0.5` is `1 - (-2t+2)³/2`.)

Create `src/lib/useReducedMotion.test.ts` using `renderHook` from `@testing-library/react`:
```ts
// stub matchMedia with a controllable matches + change listener (copy the pattern in motion.test.ts)
it("reads the initial matchMedia value", ...)
// rerender test: matches false initially; fire the change listener with true wrapped in act(); result.current === true
it("follows live changes", ...)
it("honours an explicit override", ...) // matches true, useReducedMotion(false) === false
it("is false when matchMedia is missing", ...)
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm test src/lib/motion.test.ts src/lib/useReducedMotion.test.ts`
Expected: FAIL (missing exports / hook module).

- [ ] **Step 3: Implement**

`src/lib/motion.ts`: add the constants and pure functions with the signatures above (each clamps `t` to `[0,1]`).

`src/lib/useReducedMotion.ts`:
```ts
import { useEffect, useState } from "react"
import { prefersReducedMotion, subscribeReducedMotion } from "./motion"

export function useReducedMotion(override?: boolean): boolean {
  const [reduced, setReduced] = useState(prefersReducedMotion)
  useEffect(() => (override === undefined ? subscribeReducedMotion(setReduced) : undefined), [override])
  return override ?? reduced
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm test src/lib/motion.test.ts src/lib/useReducedMotion.test.ts && pnpm typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- src/lib/motion.ts src/lib/motion.test.ts src/lib/useReducedMotion.ts src/lib/useReducedMotion.test.ts
git commit -m "feat: add motion timing helpers and useReducedMotion hook" -- src/lib/motion.ts src/lib/motion.test.ts src/lib/useReducedMotion.ts src/lib/useReducedMotion.test.ts
```

---

### Task 3: Coin counter count-up, pop and `+N` chip

**Files:**
- Create: `src/components/game/useCountUp.ts`
- Test: `src/components/game/useCountUp.test.ts`
- Modify: `src/components/game/CoinAmount.tsx`
- Modify: `src/components/game/primitives.test.tsx` (append to `describe("CoinAmount")`)
- Modify: `src/features/hub/stations/chest/ChestPlaque.tsx` (line ~187)
- Modify: `src/features/hub/world/WorldChestCloseUp.tsx` (line ~84)

**Interfaces:**
- Consumes: `COIN_TICK_MS`, `DELTA_CHIP_MS`, `lerp`, `easeOutCubic` (Task 2); `useReducedMotion` (Task 2).
- Produces:
  - `useCountUp(target: number, options?: { durationMs?: number; enabled?: boolean }): number` in `src/components/game/useCountUp.ts`. First render returns `target`. With `enabled === false` returns `target` immediately. When `target` changes and enabled: animates from the currently displayed value to `target` over `durationMs` (default `COIN_TICK_MS`) with `easeOutCubic`, rounded with `Math.round`, updating via `requestAnimationFrame`; cancels the rAF on a new change or unmount.
  - `CoinAmountProps` gains `balance?: boolean` (default `false`). Ignored when `after` is set.
  - `claimCoinDelta(delta: number, now: number): number | null` exported from `CoinAmount.tsx`: module-level claimer; returns an incrementing nonce if no claim with the same `delta` happened within `DELTA_CLAIM_WINDOW_MS = 150` ms of `now`, otherwise `null`. (Lets two mounted balance readouts emit one chip per increase.)

- [ ] **Step 1: Write the failing hook test**

`src/components/game/useCountUp.test.ts` — drive rAF manually:
```ts
let frame: FrameRequestCallback | null = null
let now = 0
beforeEach(() => {
  frame = null; now = 0
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { frame = cb; return 1 })
  vi.stubGlobal("cancelAnimationFrame", vi.fn())
  vi.spyOn(performance, "now").mockImplementation(() => now)
})
const tick = (t: number) => { now = t; act(() => { frame?.(t); frame = null }) }

it("returns the target on first render", () => {
  const { result } = renderHook(() => useCountUp(100))
  expect(result.current).toBe(100)
})
it("counts from the displayed value to the new target over durationMs", () => {
  const { result, rerender } = renderHook(({ v }) => useCountUp(v), { initialProps: { v: 100 } })
  rerender({ v: 300 }); tick(0); tick(175) // half of COIN_TICK_MS
  expect(result.current).toBe(275) // 100 + 200 * easeOutCubic(0.5)
  tick(350)
  expect(result.current).toBe(300)
})
it("is instant when disabled", () => {
  const { result, rerender } = renderHook(({ v }) => useCountUp(v, { enabled: false }), { initialProps: { v: 100 } })
  rerender({ v: 300 })
  expect(result.current).toBe(300)
})
it("cancels the frame on unmount", () => {
  const { rerender, unmount } = renderHook(({ v }) => useCountUp(v), { initialProps: { v: 100 } })
  rerender({ v: 300 }); unmount()
  expect(cancelAnimationFrame).toHaveBeenCalled()
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test src/components/game/useCountUp.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 3: Implement `useCountUp`**

Keep `displayed` in state plus refs for `from`, `start`, `raf`. On `target` change: if `!enabled`, cancel and `setDisplayed(target)`; else set `from = displayedRef.current`, `start = undefined`, schedule an rAF loop that computes `progress = min(1, (ts - start) / durationMs)` and `setDisplayed(Math.round(lerp(from, target, easeOutCubic(progress))))`, finishing exactly on `target`. Cleanup cancels the rAF.

- [ ] **Step 4: Verify it passes**

Run: `pnpm test src/components/game/useCountUp.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing CoinAmount tests**

Append to `describe("CoinAmount")` in `src/components/game/primitives.test.tsx` (use the same manual rAF harness as Step 1 in these tests, and `vi.stubGlobal("matchMedia", …)` matching the reduced-motion query only where stated):

1. `balance` first mount with `value={100}`: no `[data-slot="coin-delta"]`.
2. `balance` rerender `100 → 150`: after `tick(350)` the amount shows `150`, `[data-slot="coin-delta"]` has text `+50` and `aria-hidden="true"`; during the tick (after `tick(175)`) the visible digits are wrapped in `aria-hidden="true"` and a `.sr-only` copy carrying `150` exists.
3. `balance` rerender `150 → 100`: no delta chip, ends at `100`.
4. `balance` with matchMedia matching `(prefers-reduced-motion: reduce)`: rerender `100 → 150` shows `150` immediately, no `[data-slot="coin-delta"]`, value span does not carry `animate-cf-pop`.
5. Two `balance` `CoinAmount`s rendered together, both rerendered `100 → 150` in the same `act`: exactly one `[data-slot="coin-delta"]` in the document.
6. `<CoinAmount value={100} after={50} balance />` renders the preview (`100` + `50`, `to` text) with no delta chip after rerender to `after={40}`.
7. Rerender `100 → 150`, unmount mid-tick: `cancelAnimationFrame` called, no error thrown.
8. Rerender `100 → 150`, `tick(175)` (mid-tick, displayed 275), rerender `150 → 400`: the next tick starts from the displayed value (first frame at `tick(175)` yields a value strictly between 275 and 400, not a jump to 400), and only one `[data-slot="coin-delta"]` element exists.

- [ ] **Step 6: Run them to verify they fail**

Run: `pnpm test src/components/game/primitives.test.tsx`
Expected: new tests FAIL (`balance` prop has no effect).

- [ ] **Step 7: Implement the `balance` mode in `CoinAmount.tsx`**

- Add `balance?: boolean` to `CoinAmountProps`; `const live = balance && after === undefined && !reducedMotion` (`useReducedMotion()`).
- `const displayed = useCountUp(value, { enabled: live })`; keep `prevRef` of the previous `value` after first render; on an increase (`value > prev`) while `live`: `const nonce = claimCoinDelta(value - prev, performance.now())`; if non-null set `deltaChip = { delta: value - prev, nonce }` and clear it with a `DELTA_CHIP_MS` timeout (cleanup on unmount / next chip). Track `ticking = live && displayed !== value`.
- Root `<span>` gains `relative` when `live`.
- Value inner `<span>` gets `key={bumpKey}` (incremented on every `live` value change) and class `inline-block animate-cf-pop motion-reduce:animate-none` while bumping; when `ticking` the digits span gets `aria-hidden="true"` and immediately after it render `<span className="sr-only">{prefix}{formatCoins(value)}</span>`.
- Chip markup (sibling inside root, absolute):
```tsx
<span data-slot="coin-delta" aria-hidden="true" key={deltaChip.nonce}
  className="pointer-events-none absolute -top-2 left-1/2 font-pixel text-xs font-bold text-cf-coin animate-cf-float-up motion-reduce:hidden">
  +{formatCoins(deltaChip.delta)}
</span>
```
- Keep `formatCoins` (already exported) for the chip so the grouping matches.

- [ ] **Step 8: Run tests to verify they pass, then tag the two balance call sites**

Run: `pnpm test src/components/game/primitives.test.tsx src/components/game/useCountUp.test.ts`
Expected: PASS (all pre-existing CoinAmount tests unchanged).

Then add the `balance` prop to the two live balance readouts only:
- `src/features/hub/stations/chest/ChestPlaque.tsx`: `<CoinAmount value={displayCoins} tone="dark" size="lg" label="coins" balance />`
- `src/features/hub/world/WorldChestCloseUp.tsx`: `<CoinAmount value={coins} tone="dark" size="lg" label="coins" balance />`

Run: `pnpm test src/features/hub/stations/chest/ChestPlaque.test.tsx src/features/hub/world/WorldChestCloseUp.test.tsx`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -- src/components/game/useCountUp.ts src/components/game/useCountUp.test.ts src/components/game/CoinAmount.tsx src/components/game/primitives.test.tsx src/features/hub/stations/chest/ChestPlaque.tsx src/features/hub/world/WorldChestCloseUp.tsx
git commit -m "feat: animate balance coin counters with count-up, pop and +N chip" -- src/components/game/useCountUp.ts src/components/game/useCountUp.test.ts src/components/game/CoinAmount.tsx src/components/game/primitives.test.tsx src/features/hub/stations/chest/ChestPlaque.tsx src/features/hub/world/WorldChestCloseUp.tsx
```

---

### Task 4: Level-up badge pop and XP fill tokens

**Files:**
- Modify: `src/features/hub/stations/player/BannerPlaque.tsx`
- Test: `src/features/hub/stations/player/BannerPlaque.test.tsx`

**Interfaces:**
- Consumes: Task 1 utilities `animate-cf-pop` and `--cf-dur-slow` / `--cf-ease-out`.
- Produces: nothing new.

- [ ] **Step 1: Write the failing assertions**

In `BannerPlaque.test.tsx` add to the existing level-up test (or a new `it("pops the level-up badge and uses motion tokens for the XP fill")`):
```tsx
// render with levelUpLevel={3} (existing levelUp prop pattern in this file)
expect(document.querySelector('[data-slot="banner-level-up"]')).toHaveClass("animate-cf-pop")
const fill = document.querySelector('[data-slot="banner-xp-fill"]')
expect(fill).toHaveClass("ease-[var(--cf-ease-out)]")
expect(fill).toHaveClass("duration-[var(--cf-dur-slow)]")
```

- [ ] **Step 2: Run it to verify it fails**

Run: `pnpm test src/features/hub/stations/player/BannerPlaque.test.tsx`
Expected: FAIL on the missing classes.

- [ ] **Step 3: Implement**

- `banner-level-up` span className: append `animate-cf-pop motion-reduce:animate-none`.
- `banner-xp-fill` span className: replace `transition-[width] duration-500 ease-out` with `transition-[width] duration-[var(--cf-dur-slow)] ease-[var(--cf-ease-out)] motion-reduce:transition-none`.

- [ ] **Step 4: Run it to verify it passes**

Run: `pnpm test src/features/hub/stations/player/BannerPlaque.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- src/features/hub/stations/player/BannerPlaque.tsx src/features/hub/stations/player/BannerPlaque.test.tsx
git commit -m "feat: pop the level-up badge and align XP fill motion tokens" -- src/features/hub/stations/player/BannerPlaque.tsx src/features/hub/stations/player/BannerPlaque.test.tsx
```

---

### Task 5: Mixer ready pop and shimmer

**Files:**
- Modify: `src/features/hub/stations/mixer/ReadyResult.tsx`
- Test: `src/features/hub/stations/mixer/ReadyResult.test.tsx`
- Modify: `src/features/hub/stations/mixer/MixJobStatus.tsx`
- Test: `src/features/hub/stations/mixer/MixJobStatus.test.tsx`

**Interfaces:**
- Consumes: Task 1 `animate-cf-pop`, `animate-cf-shimmer`.
- Produces: `[data-slot="mix-job-shimmer"]` decorative span inside `[data-slot="mix-job-ready"]`.

- [ ] **Step 1: Write the failing tests**

- `ReadyResult.test.tsx`: in a test that renders a ready result (named or unnamed fixture already used in the file), assert `screen.getBy... / container.querySelector('[data-slot="ready-result"]')` `toHaveClass("animate-cf-pop")`.
- `MixJobStatus.test.tsx`: in the ready-phase test assert `container.querySelector('[data-slot="mix-job-ready"] [data-slot="mix-job-shimmer"]')` exists, is `aria-hidden="true"`, and has class `animate-cf-shimmer`; in a mixing-phase test assert it is absent.

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/features/hub/stations/mixer/ReadyResult.test.tsx src/features/hub/stations/mixer/MixJobStatus.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `ReadyResult.tsx`: prepend `animate-cf-pop motion-reduce:animate-none` to `CARD_BASE` (both `named` and `unnamed` roots use it).
- `MixJobStatus.tsx`: the `data-slot="mix-job-ready"` container gets `relative overflow-hidden`, and after `{readyContent}` add:
```tsx
<span data-slot="mix-job-shimmer" aria-hidden="true"
  className="pointer-events-none absolute inset-y-0 left-0 w-1/2 bg-gradient-to-r from-transparent via-cf-coin/25 to-transparent animate-cf-shimmer motion-reduce:hidden" />
```
(The container only renders when `ready`, so the sheen plays once on becoming ready.)

- [ ] **Step 4: Run them to verify they pass**

Run: `pnpm test src/features/hub/stations/mixer/ReadyResult.test.tsx src/features/hub/stations/mixer/MixJobStatus.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- src/features/hub/stations/mixer/ReadyResult.tsx src/features/hub/stations/mixer/ReadyResult.test.tsx src/features/hub/stations/mixer/MixJobStatus.tsx src/features/hub/stations/mixer/MixJobStatus.test.tsx
git commit -m "feat: pop ready results and shimmer the ready row" -- src/features/hub/stations/mixer/ReadyResult.tsx src/features/hub/stations/mixer/ReadyResult.test.tsx src/features/hub/stations/mixer/MixJobStatus.tsx src/features/hub/stations/mixer/MixJobStatus.test.tsx
```

---

### Task 6: Pickup result arc (`PickArc`)

**Files:**
- Create: `src/features/hub/world/pickArcBus.ts`
- Test: `src/features/hub/world/pickArcBus.test.ts`
- Create: `src/features/hub/world/PickArc.tsx`
- Test: `src/features/hub/world/PickArc.test.tsx`
- Modify: `src/features/hub/HubShell.tsx` (render `<PickArc />` once, sibling of `<DragLayer />` in the stage overlay)
- Modify: `src/features/hub/stations/mixer/ReadyResult.tsx`
- Modify: `src/features/hub/world/mixerCloseUpPanels.tsx`
- Modify: `src/features/hub/stations/naming/NamingDialog.tsx`

**Interfaces:**
- Consumes: `RESULT_ARC_MS`, `easeOutCubic`, `quadraticBezier`, `Point2D` (Task 2); `useReducedMotion` (Task 2); `mixerResultAnchor(slot)` (`@/three/hearthLayout`), `ANCHORS` / `HotspotId` (`@/three/anchors`), `useWorldAnchors(points, { enabled? })` (`./useWorldAnchors`), `ContainerPreview` (`@/components/game/ContainerPreview`); `usePickUpMix` (existing, in `ReadyResult.tsx`).
- Produces:
  - `pickArcBus.ts`:
```ts
export interface PickArcEvent {
  readonly nonce: number
  readonly slot: MixerSlot
  readonly to: HotspotId            // always "shelf-1" (first owned bay)
  readonly mixId: number
  readonly name: string
  readonly type: MaterialType | ""  // as ContainerPreview expects
  readonly logo: string | null
  readonly materialId: number
}
export function emitPickArc(input: Omit<PickArcEvent, "nonce" | "to"> & { to?: HotspotId }): number // returns nonce, notifies listeners
export function subscribePickArc(listener: (event: PickArcEvent) => void): () => void
```
  - `PickArc.tsx`: `export function pickArcPoint(start: Point2D, end: Point2D, progress: number): Point2D` — control point = midpoint of `start`/`end` lifted by `0.18 * distance(start,end)` upward (`y - 0.18 * dist`), result `quadraticBezier(start, control, end, easeOutCubic(progress))`.
  - `PickUpMixOptions` (in `ReadyResult.tsx`) gains `slot?: MixerSlot`; export `mixerSlotFromStation(id: StationId | undefined): MixerSlot | null` (`"mixer-1".."mixer-4"` → 1..4, else `null`).
  - On `is_picked` success inside `usePickUpMix` (when `slot` is provided) call `emitPickArc({ slot, mixId: mix.id, name: mix.material_name, type: mix.material_type, logo: mix.logo, materialId: mix.material_id })`.

- [ ] **Step 1: Write the failing bus and geometry tests**

`pickArcBus.test.ts`:
```ts
it("delivers the event with an incremented nonce and default target shelf-1", () => {
  const seen: PickArcEvent[] = []
  const off = subscribePickArc((e) => seen.push(e))
  const a = emitPickArc(baseInput) // baseInput: { slot: 2, mixId: 7, name: "X", type: "liquid", logo: null, materialId: 12 }
  const b = emitPickArc(baseInput)
  expect(b).toBe(a + 1)
  expect(seen.map((e) => e.slot)).toEqual([2, 2])
  expect(seen[0].to).toBe("shelf-1")
  off()
  emitPickArc(baseInput)
  expect(seen).toHaveLength(2)
})
it("respects an explicit to target", ...) // emitPickArc({ ...baseInput, to: "shelf-2" })
```
`PickArc.test.tsx`:
- `pickArcPoint({x:0,y:100}, {x:100,y:100}, 0)` equals start; `progress 1` equals end; `progress 0.5` has `x === 50` and `y < 100` (lifted).
- Render test: `vi.mock("./useWorldAnchors", …)` returning a fixed handle whose `get("start")` → `{ x: 100, y: 100, visible: true, onScreen: true }` and `get("end")` → `{ x: 300, y: 200, visible: true, onScreen: true }`; stub rAF/timers/performance.now like `useCountUp.test.ts`. Emit an event inside `act` → `[data-slot="pick-arc-layer"]` and `[data-slot="pick-arc"]` appear (`aria-hidden="true"`); advance past `RESULT_ARC_MS + 100` → unmounted. Second test: with `matchMedia` reduced-motion matched, emit → nothing renders. Third test: two emits back-to-back → still exactly one `[data-slot="pick-arc"]` showing the newer event's data. Fourth test: unmount mid-arc → rAF/timers cancelled, no error. Fifth test: mock `get("end")` as `{ x: 1500, y: 200, visible: true, onScreen: false }` → the element's opacity drops below 1 in the last 30% of the arc (fade at the viewport edge).

- [ ] **Step 2: Run them to verify they fail**

Run: `pnpm test src/features/hub/world/pickArcBus.test.ts src/features/hub/world/PickArc.test.tsx`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement the bus, `pickArcPoint` and `PickArc`**

- `pickArcBus.ts`: listener `Set`, module-level `nonce`.
- `PickArc.tsx`: `export function PickArc()` —
  - `const reduced = useReducedMotion()`; state `active: PickArcEvent | null`; subscribe in an effect (skip setting when `reduced`, and drop `active` when `reduced` becomes true).
  - Points `{ start: mixerResultAnchor(active.slot), end: ANCHORS[active.to] }` passed to `useWorldAnchors(points, { enabled: active !== null })` (memoize by `active?.slot`/`active?.to`).
  - On `active` change: read `start = anchors.get("start")`, `end = anchors.get("end")`; if `!start?.visible` return; if `!end?.visible` fall back to `{ x: (layerRef.current?.clientWidth ?? 1024) + 40, y: start.y }`; if `!end.onScreen` (but visible) use the projected end coordinates as the arc target. Start a rAF loop: `progress = min(1, (ts - t0) / RESULT_ARC_MS)`; write `transform: translate3d(${p.x - 24}px, ${p.y - 24}px, 0)` to the element ref (48 px box, `layerRef` on the layer root). When the target was off-screen (`!end.onScreen || !end.visible`), fade the element over the last 30%: `opacity = 1 - clamp01((progress - 0.7) / 0.3)`. When `progress === 1` hold the element at the end point with ` scaleY(0.96)` for 100 ms then clear `active`. Cancel rAF + timers on new event, reduced-motion, and unmount.
  - Markup when `active`:
```tsx
<div data-slot="pick-arc-layer" aria-hidden="true" className="pointer-events-none absolute inset-0 z-40 overflow-hidden">
  <div ref={arcRef} data-slot="pick-arc" className="absolute top-0 left-0 flex size-12 items-center justify-center will-change-transform">
    <ContainerPreview type={active.type} logo={active.logo} materialId={active.materialId} size="sm" decorative />
  </div>
</div>
```
  (initial style `transform: translate3d(-9999px, -9999px, 0)`, like `DragGhost`).

- [ ] **Step 4: Run them to verify they pass**

Run: `pnpm test src/features/hub/world/pickArcBus.test.ts src/features/hub/world/PickArc.test.tsx`
Expected: PASS.

- [ ] **Step 5: Wire the emit points and mount the overlay**

- `HubShell.tsx`: render `<PickArc />` once next to `<DragLayer … />` in the stage overlay (the same `absolute inset-0` container that hosts drop zones/plates). No change to layers.
- `ReadyResult.tsx`: add `slot?: MixerSlot` to `PickUpMixOptions`; add `mixerSlotFromStation`; in `usePickUpMix`'s success branch where `response.is_picked` call `emitPickArc(...)` when `slot !== undefined`; inside `ReadyResult` pass `slot: mixerSlotFromStation(invoker) ?? undefined`.
- `mixerCloseUpPanels.tsx`: pass `slot` into `usePickUpMix` options in `MixerResultPanel` and `LegacyPanelRow` (both already have `slot`). `MixerSlot` is `1 | 2 | 3 | 4` (import from `@/api/types`, same as `mixerCloseUpPanels.tsx`). `LegacyMixStrip.tsx`: if the row already knows its slot, pass it; otherwise leave unchanged.
- `NamingDialog.tsx` (`NamingDialogBody`): on the success paths where the pick completed (`picked === true`, both `submit("pick")` and `retryPick`), emit the arc using the layer invoker (`mixerSlotFromStation(invoker)`; default `1` when unknown) with the named mix's fields.
- Do **not** emit from `useDropIntent.ts` — drag-driven picks already have the pointer ghost.

Run: `pnpm test src/features/hub`
Expected: PASS (if a mocked `usePickUpMix` shape in a test breaks due to the new option, pass `slot` through the mock rather than changing behavior).

- [ ] **Step 6: Commit**

```bash
git add -- src/features/hub/world/pickArcBus.ts src/features/hub/world/pickArcBus.test.ts src/features/hub/world/PickArc.tsx src/features/hub/world/PickArc.test.tsx src/features/hub/HubShell.tsx src/features/hub/stations/mixer/ReadyResult.tsx src/features/hub/world/mixerCloseUpPanels.tsx src/features/hub/stations/naming/NamingDialog.tsx
git commit -m "feat: arc picked results from the mixer toward the shelves" -- src/features/hub/world/pickArcBus.ts src/features/hub/world/pickArcBus.test.ts src/features/hub/world/PickArc.tsx src/features/hub/world/PickArc.test.tsx src/features/hub/HubShell.tsx src/features/hub/stations/mixer/ReadyResult.tsx src/features/hub/world/mixerCloseUpPanels.tsx src/features/hub/stations/naming/NamingDialog.tsx
```

---

### Task 7: "New" discovery highlight

**Files:**
- Create: `src/lib/discoverySeen.ts`
- Test: `src/lib/discoverySeen.test.ts`
- Create: `src/features/hub/useNewDiscoveries.ts`
- Modify: `src/features/hub/stations/discoveries/DiscoveriesCard.tsx`
- Test: `src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx`
- Modify: `src/features/hub/world/WorldDiscoveriesCloseUp.tsx`
- Test: `src/features/hub/world/WorldDiscoveriesCloseUp.test.tsx`

**Interfaces:**
- Consumes: `storageKey` (`@/lib/storage`), `DiscoveryEntry` (`@/lib/discoveries`), Task 1 `animate-cf-flash`.
- Produces (`src/lib/discoverySeen.ts`):
```ts
export const DISCOVERY_SEEN_STORAGE_KEY = storageKey("discoverySeen", 1)
export interface DiscoverySeenState { readonly seeded: boolean; readonly seen: readonly number[] }
export function readDiscoverySeen(): DiscoverySeenState              // sessionStorage-backed; default { seeded: false, seen: [] }
export function writeDiscoverySeen(state: DiscoverySeenState): void
export function seedIfUnseeded(ids: readonly number[]): void         // if !seeded → write { seeded: true, seen: unique sorted ids }
export function unseenDiscoveryIds(ids: readonly number[]): number[] // ids not in seen (no write)
export function markDiscoveriesSeen(ids: readonly number[]): void    // union into seen + persist
export function clearDiscoverySeen(): void                           // remove key (tests)
```
All storage access is wrapped in try/catch: when `sessionStorage` is missing or throws, the module keeps the last state in memory (still functional, just not persisted across reloads). Corrupt JSON → treated as `{ seeded: false, seen: [] }` (then overwritten on the next write).
- Produces (`src/features/hub/useNewDiscoveries.ts`):
```ts
export function useNewDiscoveries(entries: readonly Pick<DiscoveryEntry, "materialId">[]): ReadonlySet<number>
```
On first render of the hook it calls `seedIfUnseeded(ids)` (seeds even when `ids` is empty), snapshots `new Set(unseenDiscoveryIds(ids))` in `useState`'s initializer, and in a mount effect calls `markDiscoveriesSeen(ids)` — the snapshot stays for this mount so the highlight shows once; the next mount finds those ids seen.

- [ ] **Step 1: Write the failing lib tests**

`src/lib/discoverySeen.test.ts` (clear `sessionStorage` + `clearDiscoverySeen()` in `beforeEach`):
1. fresh state: `seedIfUnseeded([1, 2])` then `unseenDiscoveryIds([1, 2, 3])` → `[3]`.
2. `seedIfUnseeded([])` marks seeded → `unseenDiscoveryIds([5])` → `[5]`; a second `seedIfUnseeded([5])` does not hide it (still `[5]`).
3. `markDiscoveriesSeen([3])` → `unseenDiscoveryIds([1, 2, 3])` → `[]` and the union persists in `sessionStorage.getItem(DISCOVERY_SEEN_STORAGE_KEY)`.
4. corrupt stored JSON (`"{nope"`) → reads as `{ seeded: false, seen: [] }`.
5. `sessionStorage` throwing on every call (stub `getItem`/`setItem` to throw) → functions do not throw and in-memory `seedIfUnseeded` / `unseenDiscoveryIds` / `markDiscoveriesSeen` still behave as in 1–3.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm test src/lib/discoverySeen.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `discoverySeen.ts` and `useNewDiscoveries.ts`**

- [ ] **Step 4: Verify it passes**

Run: `pnpm test src/lib/discoverySeen.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing component tests**

- `DiscoveriesCard.test.tsx`: call `seedIfUnseeded([existingId])` first, render the card with entries `[existing, fresh]`; assert the `li[data-slot="discovery-note"][data-material-id="<fresh>"]` has `data-new="true"` and class `animate-cf-flash`, the existing one has no `data-new`; unmount and render again with the same entries → no `data-new` anywhere.
- `WorldDiscoveriesCloseUp.test.tsx`: same seeding; assert `[data-slot="world-tag"][data-new="true"]` on the fresh note only and that it has class `animate-cf-flash`; second render has none. (Existing tests render with unseeded storage; seeding marks everything seen so their assertions remain valid.)

- [ ] **Step 6: Run to verify they fail**

Run: `pnpm test src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/world/WorldDiscoveriesCloseUp.test.tsx`
Expected: FAIL.

- [ ] **Step 7: Implement in both components**

- `DiscoveriesCard`: `const newIds = useNewDiscoveries(notes)`; on each `DiscoveryNote` `li` add `data-new={isNew ? "true" : undefined}` and append `isNew && "animate-cf-flash motion-reduce:animate-none"` to its `className` (`isNew = newIds.has(entry.materialId)`).
- `WorldDiscoveriesCloseUp`: `const newIds = useNewDiscoveries(notes)`; on each note `WorldTag` add `data-new={isNew ? "true" : undefined}` and `className={isNew ? "animate-cf-flash motion-reduce:animate-none" : undefined}`.

- [ ] **Step 8: Run to verify they pass**

Run: `pnpm test src/lib/discoverySeen.test.ts src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/world/WorldDiscoveriesCloseUp.test.tsx`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add -- src/lib/discoverySeen.ts src/lib/discoverySeen.test.ts src/features/hub/useNewDiscoveries.ts src/features/hub/stations/discoveries/DiscoveriesCard.tsx src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/world/WorldDiscoveriesCloseUp.tsx src/features/hub/world/WorldDiscoveriesCloseUp.test.tsx
git commit -m "feat: flash newly discovered entries once when the board opens" -- src/lib/discoverySeen.ts src/lib/discoverySeen.test.ts src/features/hub/useNewDiscoveries.ts src/features/hub/stations/discoveries/DiscoveriesCard.tsx src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/world/WorldDiscoveriesCloseUp.tsx src/features/hub/world/WorldDiscoveriesCloseUp.test.tsx
```

---

### Task 8: Drag/drop feedback (ring flash, ghost squash, cancel return)

**Files:**
- Modify: `src/features/hub/drag/DragLayer.tsx`
- Test: `src/features/hub/drag/DragLayer.test.tsx`

**Interfaces:**
- Consumes: `GHOST_RETURN_MS`, `GHOST_SNAP_MS` (Task 2); Task 1 `animate-cf-flash`; existing `DragGhost`, `DragGhostModel` (`./dragModel`), `latestZonesRef`/zone point access in `DragLayer`.
- Produces: `export const DROP_FLASH_MS = 280` in `DragLayer.tsx`; DOM `[data-slot="drop-flash"]` (one-shot ring at the drop point).
- The existing invalid-hover wobble (WAAPI on the ring, `REJECT_WOBBLE_MS`, skipped under reduced motion) stays as is — do not replace it.

- [ ] **Step 1: Write the failing tests**

In `DragLayer.test.tsx` (reuse the existing drag/drop/cancel setup helpers in that file; use `vi.useFakeTimers()` where the file doesn't already manage timers, and keep reducedMotion off for these cases):
1. Valid drop: after the drop completes, `document.querySelector('[data-slot="drop-flash"]')` exists and is `aria-hidden="true"`; after `DROP_FLASH_MS` it is gone.
2. Valid drop: the ghost element is still in the DOM right after the drop with `scaleY(0.96)` in its transform; after `GHOST_SNAP_MS` it is removed.
3. Cancel (Escape): the ghost element stays in the DOM, receives the class `transition-transform`, and its transform moves to the drag source point; after `GHOST_RETURN_MS` it is removed. Unmounting mid-return clears the timer/rAF without error.
4. Reduced motion: on a valid drop neither `drop-flash` nor a lingering ghost exists.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test src/features/hub/drag/DragLayer.test.tsx`
Expected: new tests FAIL (no `drop-flash`, ghost unmounts immediately).
Update any pre-existing assertion that says the ghost is gone synchronously after a drop/cancel — it now persists for `GHOST_SNAP_MS`/`GHOST_RETURN_MS` (advance timers first). Under reduced motion the old synchronous behavior stays.

- [ ] **Step 3: Implement in `DragLayer.tsx`**

- Add `DROP_FLASH_MS = 280`.
- Track `lastGhostPointRef` (updated in `applyGhostAt` with the `{ left, top }` written) and `sourcePointRef` (set from the first pointer position when the drag becomes active).
- Valid drop (`onUp`, `resolution.valid`, `!reducedMotion`): before `endDrag()` capture the hovered zone's current screen point (from the same zone-point lookup that positions the ring) and the ghost's last point + `ghostModel`. Then set `dropFlash = { point, nonce }` (cleared by a `DROP_FLASH_MS` timeout) and `ghostExit = { model, point, mode: "snap", nonce }` (cleared by a `GHOST_SNAP_MS` timeout). Render `dropFlash` as:
```tsx
<div data-slot="drop-flash" aria-hidden="true" style={{ transform: `translate3d(${point.x}px, ${point.y}px, 0)` }}
     className="pointer-events-none absolute top-0 left-0 z-20">
  <span className="absolute block size-24 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-cf-potion animate-cf-flash motion-reduce:hidden" />
</div>
```
- Cancel (`cancelDrag`, `!reducedMotion`): if a ghost is mounted and `sourcePointRef` exists, set `ghostExit = { model: ghostModel, point: lastGhostPointRef.current, mode: "return", nonce }` before `endDrag()`, cleared by a `GHOST_RETURN_MS` timeout.
- Ghost exit rendering: when `ghostExit !== null`, render `<DragGhost model={ghostExit.model} ghostRef={exitRef} />` (keep the existing `dragging` render too). In an effect keyed by `ghostExit.nonce`: write the initial transform; for `"snap"` set `exitRef.current.style.transform = translate3d(left, top, 0) scaleY(0.96)`; for `"return"` add `transition-transform duration-[var(--cf-dur-fast)] ease-[var(--cf-ease-out)]`, then on the next animation frame write `translate3d(source.left, source.top, 0)`. Remove the transition class and clear state on completion/unmount. Skip all of this when `reducedMotion` (current instant-hide behavior).
- Cleanup: clear the timeouts and rAF on unmount and when a new drag starts; a second drop/cancel replaces the pending `ghostExit` (newest nonce wins).

- [ ] **Step 4: Run to verify it passes**

Run: `pnpm test src/features/hub/drag/DragLayer.test.tsx src/features/hub/drag/dragModel.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add -- src/features/hub/drag/DragLayer.tsx src/features/hub/drag/DragLayer.test.tsx
git commit -m "feat: flash the drop ring and squash/return the drag ghost" -- src/features/hub/drag/DragLayer.tsx src/features/hub/drag/DragLayer.test.tsx
```

---

### Task 9: UI motion on hub chrome

**Files:**
- Modify: `src/features/hub/world/WorldPopover.tsx`
- Modify: `src/features/hub/world/WorldTag.tsx`
- Modify: `src/features/hub/stations/discoveries/DiscoveriesCard.tsx`
- Modify: `src/features/hub/stations/inventory/InventoryCard.tsx`
- Modify: `src/features/hub/stations/market/BuyTab.tsx` and `SellTab.tsx`
- Modify: `src/features/hub/stations/mixer/MixerCard.tsx`
- Modify: `src/components/ui/progress.tsx`
- Create: `src/components/ui/progress.test.tsx`
- Tests: `WorldPrimitives.test.tsx`, `DiscoveriesCard.test.tsx`, `MixerCard.test.tsx` (append), one of `BuyTab.test.tsx`/`SellTab.test.tsx` (append)

**Interfaces:**
- Consumes: Task 1 `animate-cf-rise`, `.cf-stagger`, `--cf-dur-slow`, `--cf-ease-out`.
- Produces: nothing new.

- [ ] **Step 1: Write the failing assertions**

- `WorldPrimitives.test.tsx`: WorldTag root (`[data-slot="world-tag"]`) `toHaveClass("animate-cf-rise")`.
- In an existing test that opens a world popover (e.g. `WorldInventoryCloseUp.test.tsx` or `WorldMarketCloseUp.test.tsx`): the `[data-slot="world-popover"]` `toHaveClass("animate-cf-rise")` (or add a tiny `WorldPopover.test.tsx` rendering it directly if no convenient test exists).
- `DiscoveriesCard.test.tsx`: the `<ul aria-label="Discovery notes">` has class `cf-stagger`; `BuyTab.test.tsx` (or `SellTab.test.tsx`): the rows' list container has class `cf-stagger`.
- `MixerCard.test.tsx`: the `[data-slot="mixer-panel"]` has class `animate-cf-rise`; switching `MixerTabs` to another slot gives a new panel element (`key` remount — assert the element identity changes or that the panel content updated).
- `progress.test.tsx`: render `Progress` + `ProgressTrack` + `ProgressIndicator` (follow the component's own exports/props); `[data-slot="progress-indicator"]` has `transition-[width]`, `duration-[var(--cf-dur-slow)]`, `ease-[var(--cf-ease-out)]` and not `transition-all`.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test src/features/hub/world/WorldPrimitives.test.tsx src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/stations/mixer/MixerCard.test.tsx src/components/ui/progress.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `WorldPopover.tsx`: append `animate-cf-rise motion-reduce:animate-none` to the root `className` (after `WORLD_POPOVER`).
- `WorldTag.tsx`: append `animate-cf-rise motion-reduce:animate-none` to the root button `className`.
- `cf-stagger`: add the class to these four list containers (the element that maps the rows/items): `DiscoveriesCard` `<ul aria-label="Discovery notes">`; the `InventoryCard` slot grid; the `BuyTab` and `SellTab` `ListingRow` list containers; the `MixerCard` mixer list container.
- `MixerCard.tsx`: on `<div role="tabpanel" data-slot="mixer-panel" …>` add `key={activeSlot}` and `animate-cf-rise motion-reduce:animate-none` to the className.
- `progress.tsx`: `ProgressIndicator` className `transition-all` → `transition-[width] duration-[var(--cf-dur-slow)] ease-[var(--cf-ease-out)] motion-reduce:transition-none`.

- [ ] **Step 4: Run to verify they pass (plus neighbors)**

Run: `pnpm test src/features/hub/world src/features/hub/stations src/components/ui`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
# include every test file this task touched (WorldPrimitives.test.tsx, DiscoveriesCard.test.tsx,
# MixerCard.test.tsx, the BuyTab/SellTab test, the close-up test that gains the popover
# assertion, and any new WorldPopover.test.tsx) in both commands below:
git add -- src/features/hub/world/WorldPopover.tsx src/features/hub/world/WorldTag.tsx src/features/hub/world/WorldPrimitives.test.tsx src/features/hub/stations/discoveries/DiscoveriesCard.tsx src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/stations/inventory/InventoryCard.tsx src/features/hub/stations/market/BuyTab.tsx src/features/hub/stations/market/SellTab.tsx src/features/hub/stations/mixer/MixerCard.tsx src/features/hub/stations/mixer/MixerCard.test.tsx src/components/ui/progress.tsx src/components/ui/progress.test.tsx
git commit -m "feat: apply cf motion vocabulary to hub panels, tags, lists, tabs and progress" -- src/features/hub/world/WorldPopover.tsx src/features/hub/world/WorldTag.tsx src/features/hub/world/WorldPrimitives.test.tsx src/features/hub/stations/discoveries/DiscoveriesCard.tsx src/features/hub/stations/discoveries/DiscoveriesCard.test.tsx src/features/hub/stations/inventory/InventoryCard.tsx src/features/hub/stations/market/BuyTab.tsx src/features/hub/stations/market/SellTab.tsx src/features/hub/stations/mixer/MixerCard.tsx src/features/hub/stations/mixer/MixerCard.test.tsx src/components/ui/progress.tsx src/components/ui/progress.test.tsx
```
(If a different existing test holds the popover assertion — e.g. `WorldInventoryCloseUp.test.tsx` — add that file to both commands too; list the exact files you changed in the commit message body.)

---

### Task 10: Ambient 3D life (chandelier, plants, notes)

**Files:**
- Create: `src/three/real/ambientMotion.ts`
- Test: `src/three/real/ambientMotion.test.ts`
- Create: `src/three/real/SwayGroup.tsx`
- Modify: `src/three/real/RealDressing.tsx` (`Chandelier`)
- Modify: `src/three/real/RealRoom.tsx` (`DecorPlants`, `DecorNotes`, and their usage sites in the `decor` block)

**Interfaces:**
- Consumes: `useFrame` from `@react-three/fiber`.
- Produces (`ambientMotion.ts`):
```ts
export const CHANDELIER_SWAY = { amplitudeRad: 0.012, periodSec: 7 } as const
export const PLANT_SWAY = { amplitudeRad: 0.025, periodSec: 5.5 } as const
export const NOTE_FLUTTER = { amplitudeRad: 0.05, periodSec: 3.2 } as const
export function ambientSway(t: number, amplitudeRad: number, periodSec: number, phase = 0, reducedMotion = false): number
export function chandelierSway(t: number, reducedMotion = false): { readonly x: number; readonly z: number }
// z = ambientSway(t, CHANDELIER_SWAY.amplitudeRad, CHANDELIER_SWAY.periodSec, 0, reducedMotion)
// x = ambientSway(t, CHANDELIER_SWAY.amplitudeRad * 0.6, CHANDELIER_SWAY.periodSec * 0.63, 0.9, reducedMotion)
```
- Produces (`SwayGroup.tsx`):
```tsx
export interface SwayGroupProps {
  amplitudeRad: number; periodSec: number; phase?: number
  axis?: "x" | "z"; reducedMotion?: boolean; children: ReactNode; name?: string
}
export function SwayGroup(props: SwayGroupProps) // <group ref name>; useFrame writes rotation[axis] = ambientSway(clock.elapsedTime, ...)
```

- [ ] **Step 1: Write the failing helper tests**

`src/three/real/ambientMotion.test.ts`:
```ts
it("pins the ambient values", () => expect([CHANDELIER_SWAY.amplitudeRad, CHANDELIER_SWAY.periodSec, PLANT_SWAY.amplitudeRad, PLANT_SWAY.periodSec, NOTE_FLUTTER.amplitudeRad, NOTE_FLUTTER.periodSec]).toEqual([0.012, 7, 0.025, 5.5, 0.05, 3.2]))
it("sways on a sine wave", () => {
  expect(ambientSway(0, 0.05, 4)).toBe(0)
  expect(ambientSway(1, 0.05, 4)).toBeCloseTo(0.05)   // quarter period
  expect(ambientSway(2, 0.05, 4)).toBe(0)
  expect(ambientSway(3, 0.05, 4)).toBeCloseTo(-0.05)
  expect(ambientSway(0, 0.05, 4, Math.PI / 2)).toBeCloseTo(0.05) // phase offset
})
it("freezes under reduced motion", () => {
  expect(ambientSway(1, 0.05, 4, 0, true)).toBe(0)
  expect(chandelierSway(1.75, true)).toEqual({ x: 0, z: 0 })
})
it("chandelierSway returns small x and z angles", () => {
  const { x, z } = chandelierSway(1.75)
  expect(Math.abs(z)).toBeLessThanOrEqual(0.012)
  expect(Math.abs(x)).toBeLessThanOrEqual(0.008)
})
```

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm test src/three/real/ambientMotion.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement `ambientMotion.ts` and `SwayGroup.tsx`**

`ambientSway` returns `0` when `reducedMotion`, else `Math.sin((t / periodSec) * Math.PI * 2 + phase) * amplitudeRad`.

- [ ] **Step 4: Verify helper tests pass**

Run: `pnpm test src/three/real/ambientMotion.test.ts`
Expected: PASS.

- [ ] **Step 5: Wire chandelier sway with a steady light**

In `RealDressing.tsx` `Chandelier`:
- Keep the outer `<group name="chandelier" position={[...position]}>` exactly where it is. Wrap the five meshes (including the `flamesRef` flames mesh) in `<group ref={swayRef} name="chandelier-body">`.
- Leave the conditional `<spotLight ref={spotRef} … castShadow … />` and `<ChandelierHalo … />` as direct children of the outer group (siblings of the sway group) so the light and its 1024 shadow map do not swing.
- In the existing `useFrame`: `const sway = chandelierSway(t, reducedMotion); if (swayRef.current) swayRef.current.rotation.set(sway.x, 0, sway.z)` (flame/spot intensity code unchanged).

In `RealRoom.tsx`:
- `function DecorPlants({ reducedMotion = false }: { reducedMotion?: boolean })` — wrap each plant's existing `<group>` content in `<SwayGroup key={…} amplitudeRad={PLANT_SWAY.amplitudeRad} periodSec={PLANT_SWAY.periodSec} phase={index * 1.7} reducedMotion={reducedMotion}>`.
- `function DecorNotes({ reducedMotion = false }: { reducedMotion?: boolean })` — wrap each hanging note's existing `<group>` in `<SwayGroup key={…} amplitudeRad={NOTE_FLUTTER.amplitudeRad} periodSec={NOTE_FLUTTER.periodSec} phase={index * 0.9} reducedMotion={reducedMotion}>` (axis `"z"`).
- Pass `reducedMotion={reducedMotion}` at the `<DecorPlants />` and `<DecorNotes />` usage sites in the `decor` block. No new meshes, no allocations inside `useFrame`.

- [ ] **Step 6: Verify**

Run: `pnpm test src/three/real && pnpm typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add -- src/three/real/ambientMotion.ts src/three/real/ambientMotion.test.ts src/three/real/SwayGroup.tsx src/three/real/RealDressing.tsx src/three/real/RealRoom.tsx
git commit -m "feat: add chandelier, plant and note sway to the 3D room" -- src/three/real/ambientMotion.ts src/three/real/ambientMotion.test.ts src/three/real/SwayGroup.tsx src/three/real/RealDressing.tsx src/three/real/RealRoom.tsx
```

---

### Task 11: Final verification

- [ ] **Step 1: Run the full suite**

Run: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`
Expected: all PASS. Fix any failure in the owning task's files and amend that task's commit (by path); do not rewrite unrelated WIP.

- [ ] **Step 2: Manual sanity pass (dev server)**

Run `pnpm dev` and check, in the hub: coin balance ticks/pops with a `+N` chip on a sale; level-up badge pops; a ready mixer shows shimmer + `ReadyResult` pop; a button "Pick up" arcs toward shelf-1 (not on a drag-pick); a new discovery flashes once; drop ring flashes and ghost squashes; cancel returns the ghost; chandelier sways while its spotlight shadows stay still; plants/notes sway. Enable OS "Reduce motion" and confirm every one of those is instant/static.

- [ ] **Step 3: Report**

Summarize the commits (by task), the full-suite result, and anything the manual pass changed.
