/**
 * `ShelfBank` — the left-wall 2×2 shelf bank (design 04 §7.2; C1/C20; HVR §3,
 * §9). Renders the functional bays planned from server inventory data
 * (`planShelfBays`): 4 standard shelves × 10 slots, plus legacy extra bays.
 *
 * - Fresh account (`slotsTotal = 10`, `nextShelfCost = 300`): S1 owned
 *   (bottom-near), S2 locked · 300 (bottom-far, interactive), S3 locked · 600
 *   (top-far, dimmed — not interactive until Shelf 2 is owned), S4 locked ·
 *   1200 (top-near, dimmed).
 * - Shelf 2 owned (`slotsTotal = 20`, `nextShelfCost = 600`): S3 becomes the
 *   interactive locked bay, S4 stays dimmed · 1200.
 * - Shelf 3 owned (`slotsTotal = 30`, `nextShelfCost = 1200`): S4 becomes
 *   the interactive locked bay.
 * - `nextShelfCost = null` (`slotsTotal = 40`): S1–S4 owned, no locked bay.
 * - Legacy `slotsTotal > 40`: `ceil(slotsTotal / 10)` owned sections; sections
 *   ≥ 5 continue in extra columns towards "far" (`bankBayPosition`).
 *
 * Orientation: the bank faces +X (out of the left wall, x ≈ −4.6) by default
 * via `rotation = [0, +π/2, 0]`. Bank-local +X (far) maps to world −Z, −X
 * (near) to world +Z, +Y stays up. So relative to the bank origin:
 * S1 `(0, −0.96, +1.26)`, S2 `(0, −0.96, −1.26)`, S3 `(0, +0.96, −1.26)`,
 * S4 `(0, +0.96, +1.26)` (`bankBayWorldOffset` in `lib/container.ts`).
 * HubScene (FE-2f) only has to choose `position` (and optionally `scale`).
 */
import { useMemo } from "react"
import type { ThreeElements } from "@react-three/fiber"

import type { SlotItem } from "@/api/types"
import {
  bankBayPosition,
  planShelfBays,
  type BayPlan,
} from "@/lib/container"
import { ShelfBay } from "./ShelfBay"

/** Default wall orientation of the bank: faces +X out of the left wall. */
export const SHELF_BANK_DEFAULT_ROTATION = [0, Math.PI / 2, 0] as const

/** Props of {@link ShelfBank} (design 04 §7.2, FE-2d). */
export interface ShelfBankProps {
  /** Inventory slots (`inventory.slots`), any order; each bay slices its own section. */
  slots: readonly SlotItem[]
  /** `inventory.slots_total` — authoritative slot count (C1). */
  slotsTotal: number
  /** `inventory.next_shelf_cost`; `null` = fully expanded, no locked bay. */
  nextShelfCost: number | null
  /** Optional `inventory.shelves_owned` fallback when `slotsTotal` is unusable. */
  shelvesOwned?: number | null
  /** Group position in world space (left wall x ≈ −4.6). Default `[0, 0, 0]`. */
  position?: readonly [number, number, number]
  /** Group rotation; default `[0, +π/2, 0]` (faces +X). */
  rotation?: readonly [number, number, number]
  /** Optional uniform scale of the whole bank. */
  scale?: number
  /**
   * Hotspot callback for interactive bays only (every owned bay + the next
   * locked bay; dimmed future bays never call it). The DOM hotspot plates
   * (FE-2h) remain the primary accessible control.
   */
  onBayHotspot?: (section: number) => void
}

/**
 * Left-wall shelf bank: one `ShelfBay` per functional section (from
 * `planShelfBays`; S1–S4 fill the 2×2 bank, legacy sections continue to the far side).
 */
export function ShelfBank({
  slots,
  slotsTotal,
  nextShelfCost,
  shelvesOwned,
  position = [0, 0, 0],
  rotation,
  scale,
  onBayHotspot,
}: ShelfBankProps) {
  const plans = useMemo<BayPlan[]>(
    () => planShelfBays({ slotsTotal, nextShelfCost, shelvesOwned }),
    [slotsTotal, nextShelfCost, shelvesOwned]
  )
  const rot: [number, number, number] = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : [SHELF_BANK_DEFAULT_ROTATION[0], SHELF_BANK_DEFAULT_ROTATION[1], SHELF_BANK_DEFAULT_ROTATION[2]]
  const pos: [number, number, number] = [position[0], position[1], position[2]]

  return (
    <group position={pos} rotation={rot} scale={scale} name="shelf-bank">
      {plans.map((plan) => {
        const bay = bankBayPosition(plan.section)
        return (
          <ShelfBay
            key={plan.section}
            slots={slots}
            sectionIndex={plan.section}
            sectionOwned={plan.owned}
            locked={plan.locked}
            lockCost={plan.cost}
            dimmed={plan.dimmed}
            position={bay ? [bay.x, bay.y, 0] : [0, 0, 0]}
            onHotspot={plan.interactive ? onBayHotspot : undefined}
          />
        )
      })}
    </group>
  )
}

/** R3F element type re-exported for HubScene host typing. */
export type ShelfBankElements = ThreeElements["group"]
