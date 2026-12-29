/**
 * CoinChest — orchestrator for the chest's cosmetic coin bodies (design 04 §9,
 * §1 F6, §2 C22/C23, §13.3–13.4; HVR §6; UX §4.4; FE-3e).
 *
 * Rendered by the hub as `HubScene.chestChildren` (inside `<Chest>`, at the
 * chest mouth — `CHEST_COIN_ORIGIN`), inside the R3F `<Canvas>`. It owns the
 * decision of HOW the coins are drawn and nothing else:
 *
 * | Condition                                   | Result                                   |
 * |---------------------------------------------|------------------------------------------|
 * | `open === false` (chest at rest)            | `null` — no coins, no numbers (C22)      |
 * | `coinCountForBalance(balance) === 0`        | `null` — empty chest (balance < 13)      |
 * | reduced motion / Save-Data / no WebGL2      | `<CoinHeapStatic coins={min(n, 14)} />`  |
 * | eligible: lazy `CoinChestIsland` (Rapier)   | `<Suspense fallback={heap}>` + boundary  |
 *
 * - The Rapier island is loaded ONLY through `React.lazy(() => import(
 *   "./CoinChestIsland"))`. This module has no static import of the island and
 *   never imports `@react-three/rapier` / `@dimforge/*` itself (F6 — the
 *   isolation is asserted by `CoinChest.test.tsx`). Rollup therefore emits
 *   Rapier as a separate chunk that is requested only after an eligible chest
 *   open; the first open shows the static heap while the chunk + WASM load.
 * - Reduced motion (prop `reducedMotion` or live system preference) turns
 *   physics off entirely and falls back to the pre-settled static heap.
 * - While the lazy island loads, and after ANY island failure (dynamic import
 *   rejected, Rapier WASM init failed, render error), the static heap is shown
 *   instead — a broken chest never happens.
 * - `paused` is derived from `document.hidden` (visibilitychange) and passed
 *   to the island; closing the chest (`open` false) or unmounting disposes the
 *   whole physics world and its bodies.
 * - `className` is forwarded to the rendered group's `userData.className`
 *   (R3F has no CSS classes).
 *
 * Count: `coinCountForBalance(balance) = clamp(round(balance / 25), 0, 28)` —
 * cosmetic only, never equal to the balance and never read by game logic. The
 * balance itself is shown by the DOM `ChestPlaque` while open.
 */
import {
  Component,
  Suspense,
  lazy,
  useSyncExternalStore,
  type ReactNode,
} from "react"

import { prefersReducedMotion, subscribeReducedMotion } from "@/lib/motion"
import { hasWebGL2, prefersReducedData } from "@/lib/webgl"
import { chestCoinCount } from "../props/Chest"
import {
  COIN_HEAP_DEFAULT_SEED,
  COIN_HEAP_MAX_COINS,
  CoinHeapStatic,
} from "./CoinHeapStatic"

/**
 * The one and only reference to the lazy Rapier island. Never turn this into
 * a static import: `@react-three/rapier` must stay out of the hub chunk (F6).
 */
const CoinChestIsland = lazy(() => import("./CoinChestIsland"))

// ── Pure helpers (unit-tested) ───────────────────────────────────────────────

/** Inputs of the physics capability gate (design 04 §1 F6, §9, §13.3–13.4). */
export interface CoinPhysicsGate {
  /** `hasWebGL2()` — the 3D hub already needs it, checked defensively. */
  webgl2: boolean
  /** Live `prefers-reduced-motion` (prop override or system preference). */
  reducedMotion?: boolean
  /** Save-Data (`prefersReducedData()`). */
  saveData?: boolean
}

/**
 * Physics runs only when WebGL2 is available, motion is not reduced and
 * Save-Data is off. Every other combination → static heap (HVR §6, §13.4).
 */
export function shouldUseCoinPhysics({
  webgl2,
  reducedMotion = false,
  saveData = false,
}: CoinPhysicsGate): boolean {
  return webgl2 === true && reducedMotion !== true && saveData !== true
}

/**
 * Cosmetic coin-body count for a balance: `clamp(round(balance / 25), 0, 28)`
 * (same truth as `chestCoinCount` in `props/Chest.tsx`; 0 when balance < 13,
 * 28 from balance ≥ 688). Non-finite / negative balances → 0.
 */
export function coinCountForBalance(balance: number): number {
  return chestCoinCount(balance)
}

/** Coins drawn by the fallback heap: `min(coinCountForBalance(balance), 14)`. */
export function coinHeapCountForBalance(balance: number): number {
  return Math.min(coinCountForBalance(balance), COIN_HEAP_MAX_COINS)
}

// ── External stores: tab visibility + system reduced motion ──────────────────

function subscribeDocumentHidden(onChange: () => void): () => void {
  if (typeof document === "undefined") return () => {}
  document.addEventListener("visibilitychange", onChange)
  return () => {
    document.removeEventListener("visibilitychange", onChange)
  }
}

function getDocumentHidden(): boolean {
  return typeof document !== "undefined" && document.hidden === true
}

function getServerHidden(): boolean {
  return false
}

function getServerReducedMotion(): boolean {
  return false
}

// ── Error boundary ───────────────────────────────────────────────────────────

interface CoinChestBoundaryProps {
  fallback: ReactNode
  children: ReactNode
}

interface CoinChestBoundaryState {
  failed: boolean
}

/**
 * Catches dynamic-import, WASM-init and render errors from the lazy Rapier
 * island and renders the static heap instead. The boundary lives only while
 * the chest is open (CoinChest returns `null` when closed), so closing and
 * reopening gives the island a fresh attempt.
 */
class CoinChestErrorBoundary extends Component<
  CoinChestBoundaryProps,
  CoinChestBoundaryState
> {
  state: CoinChestBoundaryState = { failed: false }

  static getDerivedStateFromError(): CoinChestBoundaryState {
    return { failed: true }
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link CoinChest}. Mounted inside the R3F `<Canvas>` (chest mouth). */
export interface CoinChestProps {
  /** Live `profile.balance` — drives only the cosmetic coin count. */
  balance: number
  /** Chest layer open (`layer.kind === "chest"`). Closed → renders nothing. */
  open: boolean
  /**
   * Reduced motion override. When omitted, the live system
   * `prefers-reduced-motion` preference is used. Either way physics is skipped
   * and the pre-settled static heap is rendered.
   */
  reducedMotion?: boolean
  /** Recorded on the rendered group's `userData.className` (R3F, no CSS). */
  className?: string
}

/**
 * Chooses between the lazy Rapier coin island and the static heap; renders
 * nothing while the chest is closed or empty (0 coins).
 */
export function CoinChest({
  balance,
  open,
  reducedMotion,
  className,
}: CoinChestProps) {
  const systemReducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    prefersReducedMotion,
    getServerReducedMotion
  )
  const hidden = useSyncExternalStore(
    subscribeDocumentHidden,
    getDocumentHidden,
    getServerHidden
  )
  const effectiveReducedMotion = reducedMotion ?? systemReducedMotion

  // At rest the chest shows no coins and no number (C22).
  if (!open) return null

  const coins = coinCountForBalance(balance)
  // 0 coins → empty chest: no bodies, no heap, no physics (balance < 13).
  if (coins === 0) return null

  const heapCoins = Math.min(coins, COIN_HEAP_MAX_COINS)
  const fallback = (
    <CoinHeapStatic
      coins={heapCoins}
      seed={COIN_HEAP_DEFAULT_SEED}
      className={className}
    />
  )

  const physics = shouldUseCoinPhysics({
    webgl2: hasWebGL2(),
    reducedMotion: effectiveReducedMotion,
    saveData: prefersReducedData(),
  })
  if (!physics) return fallback

  return (
    <CoinChestErrorBoundary fallback={fallback}>
      <Suspense fallback={fallback}>
        {/* key={coins}: a count change while open replays the spill cleanly. */}
        <CoinChestIsland
          key={coins}
          balance={balance}
          paused={hidden}
          reducedMotion={effectiveReducedMotion}
          className={className}
        />
      </Suspense>
    </CoinChestErrorBoundary>
  )
}

export default CoinChest
