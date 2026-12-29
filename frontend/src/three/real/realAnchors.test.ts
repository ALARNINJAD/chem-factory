import { describe, expect, it } from "vitest"

import type { SlotItem } from "@/api/types"
import { MARKET_STALL } from "../anchors"
import { MIXER_STATIONS } from "../hearthLayout"
import { makeSlotItem } from "@/test/factories"
import {
  MARKET_BUY_ITEM_SIZE,
  MARKET_BUY_MAX,
  MARKET_BUY_SHELF,
  MARKET_SELL_MAX,
  MARKET_SELL_TABLE,
  MIXER_PROP_LAYOUT,
  aggregateSellTray,
  marketBuyItemBaseLocal,
  marketBuyItemWorldPositions,
  marketSellItemTransforms,
  marketSellItemWorldPositions,
  mixerLeverAnchor,
  mixerStationAnchors,
  mixerUpgradeAnchor,
  mixerWellAnchor,
} from "./realAnchors"

const SLOTS = [1, 2, 3, 4] as const

function distinct(points: readonly (readonly number[])[]): boolean {
  const keys = new Set(points.map((p) => p.map((v) => v.toFixed(3)).join(",")))
  return keys.size === points.length
}

describe("mixer close-up anchors", () => {
  it("exposes finite, distinct, station-relative anchors for every slot", () => {
    for (const slot of SLOTS) {
      const station = MIXER_STATIONS[slot].position
      const anchors = mixerStationAnchors(slot)
      const all = [anchors.wellA, anchors.wellB, anchors.lever, anchors.upgrade, anchors.result, anchors.ring]
      for (const point of all) {
        expect(point.every(Number.isFinite)).toBe(true)
      }
      expect(distinct([anchors.wellA, anchors.wellB, anchors.lever, anchors.upgrade, anchors.result])).toBe(true)

      // Local offsets match the rendered props + station floor position.
      const wellA = mixerWellAnchor(slot, "a")
      const wellB = mixerWellAnchor(slot, "b")
      expect(wellA[0]).toBeCloseTo(station[0] + MIXER_PROP_LAYOUT.wellA.position[0], 3)
      expect(wellA[2]).toBeCloseTo(station[2] + MIXER_PROP_LAYOUT.wellA.position[2], 3)
      expect(wellB[0]).toBeCloseTo(station[0] + MIXER_PROP_LAYOUT.wellB.position[0], 3)
      expect(wellA[0]).toBeLessThan(wellB[0])
      expect(wellA[1]).toBeCloseTo(MIXER_PROP_LAYOUT.wellA.anchorY, 3)

      expect(anchors.lever).toEqual(mixerLeverAnchor(slot))
      expect(anchors.upgrade).toEqual(mixerUpgradeAnchor(slot))
      expect(anchors.result).toBe(MIXER_STATIONS[slot].resultAnchor)
      // Lever sits in front of the pedestal (towards +Z), upgrade behind-right.
      expect(anchors.lever[2]).toBeGreaterThan(station[2] + 0.6)
      expect(anchors.upgrade[2]).toBeLessThan(station[2])
      expect(anchors.upgrade[0]).toBeGreaterThan(station[0])
    }
  })

  it("does not collide the anchors of different stations", () => {
    const leverPoints = SLOTS.map((slot) => mixerLeverAnchor(slot))
    const wellPoints = SLOTS.map((slot) => mixerWellAnchor(slot, "a"))
    expect(distinct(leverPoints)).toBe(true)
    expect(distinct(wellPoints)).toBe(true)
    // Well A of station 1 vs station 3 (closest neighbours) stay apart.
    const a1 = mixerWellAnchor(1, "a")
    const a3 = mixerWellAnchor(3, "a")
    expect(Math.hypot(a1[0] - a3[0], a1[2] - a3[2])).toBeGreaterThan(0.8)
  })
})

describe("market stall BUY display anchors", () => {
  it("lays out 10 distinct slots on two shelf tiers in front of the counter", () => {
    const points = marketBuyItemWorldPositions()
    expect(points).toHaveLength(MARKET_BUY_MAX)
    expect(marketBuyItemWorldPositions(0)).toEqual([])
    expect(marketBuyItemWorldPositions(4)).toHaveLength(4)
    expect(marketBuyItemWorldPositions(99)).toHaveLength(MARKET_BUY_MAX)
    expect(distinct(points)).toBe(true)

    const [ox, oy, oz] = MARKET_STALL.ground
    for (let i = 0; i < points.length; i++) {
      const base = marketBuyItemBaseLocal(i)
      expect(base).not.toBeNull()
      if (!base) continue
      const p = points[i]
      expect(p[0]).toBeCloseTo(ox + base.x, 3)
      expect(p[1]).toBeCloseTo(oy + base.y + MARKET_BUY_SHELF.anchorLift, 3)
      expect(p[2]).toBeCloseTo(oz + base.z, 3)
      // Inside the stall footprint on the customer (+Z) side.
      expect(Math.abs(base.x)).toBeLessThanOrEqual(1.0)
      expect(base.z).toBeGreaterThan(0.6)
      expect(base.z).toBeLessThan(1.1)
    }
    // Upper row is higher and further back than the lower row.
    expect(marketBuyItemBaseLocal(0)?.y).toBeGreaterThan(marketBuyItemBaseLocal(5)?.y ?? 99)
    expect(marketBuyItemBaseLocal(0)?.z).toBeLessThan(marketBuyItemBaseLocal(5)?.z ?? 0)
    expect(marketBuyItemBaseLocal(-1)).toBeNull()
    expect(marketBuyItemBaseLocal(10)).toBeNull()
    expect(MARKET_BUY_ITEM_SIZE).toBeGreaterThan(0.3)
    expect(MARKET_BUY_SHELF.colSpacing).toBeGreaterThan(MARKET_BUY_ITEM_SIZE)
  })
})

describe("market stall SELL tray + side table", () => {
  it("places 8 distinct vessels on the stepped side table with rotation preserved", () => {
    const transforms = marketSellItemTransforms()
    expect(transforms).toHaveLength(MARKET_SELL_MAX)
    expect(marketSellItemTransforms(0)).toEqual([])
    expect(marketSellItemWorldPositions(3)).toHaveLength(3)
    const positions = transforms.map((t) => t.position)
    const anchors = transforms.map((t) => t.anchor)
    expect(distinct(positions)).toBe(true)
    expect(distinct(anchors)).toBe(true)
    for (const t of transforms) {
      expect(t.position.every(Number.isFinite)).toBe(true)
      expect(Number.isFinite(t.rotationY)).toBe(true)
      // Anchor is anchorLift above the vessel base.
      expect(t.anchor[1] - t.position[1]).toBeCloseTo(MARKET_SELL_TABLE.anchorLift, 3)
      // Vessel stays within the table footprint radius around its centre.
      const dist = Math.hypot(
        t.position[0] - MARKET_SELL_TABLE.center[0],
        t.position[2] - MARKET_SELL_TABLE.center[2]
      )
      expect(dist).toBeLessThan(0.9)
    }
    expect(transforms[0].position[1]).toBeCloseTo(MARKET_SELL_TABLE.topY, 3)
    expect(transforms[4].position[1]).toBeCloseTo(MARKET_SELL_TABLE.riserTopY, 3)
  })

  it("aggregates owned slots: sums amounts, favourites first, then name, capped at 8", () => {
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 11, material_name: "Zinc", amount: 2, favorite: false, material_type: "solid" }),
      makeSlotItem({ slot_index: 2, material_id: 12, material_name: "Amber", amount: 3, favorite: false, material_type: "liquid" }),
      makeSlotItem({ slot_index: 3, material_id: 11, material_name: "Zinc", amount: 4, favorite: true, material_type: "solid" }),
      makeSlotItem({ slot_index: 4, material_id: null, material_name: "", amount: 0 }),
      makeSlotItem({ slot_index: 5, material_id: 13, material_name: "dew", amount: 1, favorite: false, material_type: "liquid" }),
    ]
    const tray = aggregateSellTray(slots)
    expect(tray.map((t) => t.materialId)).toEqual([11, 12, 13])
    expect(tray[0].amount).toBe(6) // summed across slots 1 + 3
    expect(tray[0].item.favorite).toBe(true)
    expect(tray[1].item.material_name).toBe("Amber")
    expect(tray[2].item.material_name).toBe("dew")

    const many = Array.from({ length: 14 }, (_, i) =>
      makeSlotItem({
        slot_index: i + 1,
        material_id: 100 + i,
        material_name: `Mat ${String(i).padStart(2, "0")}`,
        favorite: i === 12,
      })
    )
    const capped = aggregateSellTray(many)
    expect(capped).toHaveLength(8)
    expect(capped[0].materialId).toBe(112) // favourite first
    expect(aggregateSellTray(many, 0)).toEqual([])
  })
})
