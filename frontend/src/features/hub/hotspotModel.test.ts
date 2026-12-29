import { describe, expect, it } from "vitest"

import type { Layer } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeSlotItem,
  makeSlots,
  makeUnnamedMix,
} from "@/test/factories"
import {
  FALLBACK_SHELF_COSTS,
  HOTSPOT_IDS,
  buildHotspotModel,
  buildHotspotModels,
  formatSpeedFactor,
  hasShelf3Hotspot,
  hasShelf4Hotspot,
  hotspotIdsForState,
  isNamedReadyMix,
  shelfPlansFor,
  type HotspotModelState,
} from "./plates/hotspotModel"

const NOW = Date.parse("2026-01-15T12:00:10Z")
const HUB: Layer = { kind: "none" }

function baseState(overrides: Partial<HotspotModelState> = {}): HotspotModelState {
  const slots = [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 4 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 2 }),
    ...Array.from({ length: 8 }, (_, i) => anEmptySlotItem({ slot_index: i + 3 })),
  ]
  return {
    layer: HUB,
    nowMs: NOW,
    profile: makeProfile({ username: "Wren", level: 7, xp: 350, balance: 500 }),
    inventory: makeInventoryExport({ slots, slots_total: 10 }),
    mixers: makeMixersResponse(),
    mixes: { mixes: [] },
    market: makeMarketExport({ market_slots_used: 4, market_slots_total: 10 }),
    notices: 0,
    discoveryCount: 3,
    finishingIds: [],
    ...overrides,
  }
}

describe("hotspotModel — visibility and order", () => {
  it("lists the 10 default hotspots in §8.4 order and adds shelf-3 once Shelf 2 is owned", () => {
    const ids = buildHotspotModels(baseState()).map((model) => model.id)
    expect(ids).toEqual([
      "banner",
      "shelf-1",
      "shelf-2",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
      "chest",
      "market",
      "discoveries",
    ])
    expect(hasShelf3Hotspot(makeInventoryExport({ slots_total: 10 }))).toBe(false)

    const shelf2Owned = makeInventoryExport({
      slots_total: 20,
      next_shelf_cost: 600,
    })
    expect(shelfPlansFor(shelf2Owned).find((p) => p.section === 3)).toMatchObject({
      locked: true,
      interactive: true,
      cost: 600,
    })
    expect(hasShelf3Hotspot(shelf2Owned)).toBe(true)
    expect(hotspotIdsForState({ inventory: shelf2Owned })).toHaveLength(11)

    const legacy = makeInventoryExport({ slots_total: 25, next_shelf_cost: null })
    expect(hasShelf3Hotspot(legacy)).toBe(true)
    const models = buildHotspotModels(baseState({ inventory: legacy }))
    expect(models.map((m) => m.id)).toContain("shelf-3")
  })

  it("adds shelf-4 once Shelf 3 is owned (12 hotspots, shelf-4 after shelf-3)", () => {
    // Shelf 4 does not exist yet at 10 or 20 slots (Shelf 3 is not owned).
    expect(hasShelf4Hotspot(makeInventoryExport({ slots_total: 10 }))).toBe(false)
    expect(hasShelf4Hotspot(makeInventoryExport({ slots_total: 20, next_shelf_cost: 600 }))).toBe(false)
    expect(
      hotspotIdsForState({
        inventory: makeInventoryExport({ slots_total: 20, next_shelf_cost: 600 }),
      })
    ).toHaveLength(11)

    const shelf3Owned = makeInventoryExport({
      slots_total: 30,
      next_shelf_cost: 1200,
    })
    expect(hasShelf3Hotspot(shelf3Owned)).toBe(true)
    expect(hasShelf4Hotspot(shelf3Owned)).toBe(true)

    const ids = hotspotIdsForState({ inventory: shelf3Owned })
    expect(ids).toHaveLength(12)
    expect(ids).toEqual([...HOTSPOT_IDS])
    expect(ids.indexOf("shelf-4")).toBe(ids.indexOf("shelf-3") + 1)
    expect(ids.indexOf("mixer-1")).toBe(ids.indexOf("shelf-4") + 1)

    const models = buildHotspotModels(baseState({ inventory: shelf3Owned }))
    expect(models.map((m) => m.id)).toEqual([...HOTSPOT_IDS])
    const shelf4 = models.find((m) => m.id === "shelf-4")!
    expect(shelf4.caption).toBe("LOCKED · 1,200")

    // Legacy users above 30 slots already own Shelf 4 (hotspot present).
    const legacy = makeInventoryExport({ slots_total: 35, next_shelf_cost: null })
    expect(hasShelf4Hotspot(legacy)).toBe(true)
    expect(hotspotIdsForState({ inventory: legacy })).toHaveLength(12)
    const owned = buildHotspotModels(baseState({ inventory: legacy })).find(
      (m) => m.id === "shelf-4"
    )!
    expect(owned.locked).toBe(false)
    expect(owned.action).toEqual({
      type: "openLayer",
      layer: { kind: "inventory", section: 4, invoker: "shelf-4" },
    })
  })
})

describe("hotspotModel — banner & player", () => {
  it("builds the stateful banner label and opens the player layer", () => {
    const model = buildHotspotModel("banner", baseState())
    expect(model.kind).toBe("banner")
    expect(model.label).toBe("Wren")
    expect(model.caption).toBe("LEVEL 7")
    expect(model.ariaLabel).toBe(
      "Workshop banner — Wren, Level 7, 350 of 7,000 XP. Open player menu."
    )
    expect(model.action).toEqual({
      type: "openLayer",
      layer: { kind: "player", invoker: "banner" },
    })
    expect(model.active).toBe(false)
    expect(
      buildHotspotModel("banner", baseState({ layer: { kind: "player", invoker: "banner" } }))
        .active
    ).toBe(true)
  })

  it("handles a missing profile without throwing", () => {
    const model = buildHotspotModel("banner", baseState({ profile: null }))
    expect(model.ariaLabel).toBe(
      "Workshop banner — profile unavailable. Open player menu."
    )
    expect(model.label).toBe("WORKSHOP")
  })
})

describe("hotspotModel — shelves", () => {
  it("maps owned Shelf 1 to usage + inventory layer", () => {
    const model = buildHotspotModel("shelf-1", baseState())
    expect(model.state).toBe("default")
    expect(model.locked).toBe(false)
    expect(model.label).toBe("SHELF 1")
    expect(model.caption).toBe("2 of 10 used")
    expect(model.ariaLabel).toBe("Shelf 1, 2 of 10 slots used. Open shelves.")
    expect(model.action).toEqual({
      type: "openLayer",
      layer: { kind: "inventory", section: 1, invoker: "shelf-1" },
    })
    expect(
      buildHotspotModel(
        "shelf-1",
        baseState({ layer: { kind: "inventory", section: 1, invoker: "shelf-1" } })
      ).active
    ).toBe(true)
  })

  it("maps locked Shelf 2 to a lock + cost and the shelf upgrade dialog", () => {
    const model = buildHotspotModel("shelf-2", baseState())
    expect(model.state).toBe("locked")
    expect(model.locked).toBe(true)
    expect(model.label).toBe("SHELF 2")
    expect(model.caption).toBe("LOCKED · 300")
    expect(model.ariaLabel).toBe("Shelf 2, locked. 300 coins to unlock.")
    expect(model.price).toBe(300)
    expect(model.affordable).toBe(true)
    expect(model.action).toEqual({
      type: "openUpgrade",
      target: { kind: "shelf" },
    })
  })

  it("marks locked shelves unaffordable when the balance is short", () => {
    const state = baseState({
      profile: makeProfile({ balance: 100 }),
      inventory: makeInventoryExport({ slots_total: 20, next_shelf_cost: 600 }),
    })
    const model = buildHotspotModel("shelf-3", state)
    expect(model.caption).toBe("LOCKED · 600")
    expect(model.affordable).toBe(false)
    expect(model.price).toBe(600)
    expect(model.ariaLabel).toBe("Shelf 3, locked. 600 coins to unlock.")
  })

  it("maps owned Shelf 2/3 to inventory sections", () => {
    const state = baseState({
      inventory: makeInventoryExport({ slots_total: 30, next_shelf_cost: null }),
      layer: { kind: "inventory", section: 3, invoker: "shelf-3" },
    })
    const shelf2 = buildHotspotModel("shelf-2", state)
    expect(shelf2.locked).toBe(false)
    expect(shelf2.action).toEqual({
      type: "openLayer",
      layer: { kind: "inventory", section: 2, invoker: "shelf-2" },
    })
    const shelf3 = buildHotspotModel("shelf-3", state)
    expect(shelf3.locked).toBe(false)
    expect(shelf3.active).toBe(true)
    expect(shelf3.action).toEqual({
      type: "openLayer",
      layer: { kind: "inventory", section: 3, invoker: "shelf-3" },
    })
  })

  it("maps locked Shelf 4 to a lock · 1,200 and the shelf upgrade dialog", () => {
    expect(FALLBACK_SHELF_COSTS[4]).toBe(1200)

    // Dimmed while Shelf 3 is still locked: still shows its reference price.
    const dimmed = buildHotspotModel("shelf-4", baseState())
    expect(dimmed.id).toBe("shelf-4")
    expect(dimmed.kind).toBe("shelf")
    expect(dimmed.state).toBe("locked")
    expect(dimmed.locked).toBe(true)
    expect(dimmed.label).toBe("SHELF 4")
    expect(dimmed.caption).toBe("LOCKED · 1,200")
    expect(dimmed.ariaLabel).toBe("Shelf 4, locked. 1,200 coins to unlock.")
    expect(dimmed.price).toBe(1200)
    expect(dimmed.affordable).toBe(false)
    expect(dimmed.active).toBe(false)
    expect(dimmed.action).toEqual({
      type: "openUpgrade",
      target: { kind: "shelf" },
    })

    // Interactive once Shelf 3 is owned: the server price is authoritative.
    const interactive = buildHotspotModel(
      "shelf-4",
      baseState({
        profile: makeProfile({ balance: 1500 }),
        inventory: makeInventoryExport({ slots_total: 30, next_shelf_cost: 1200 }),
      })
    )
    expect(interactive.caption).toBe("LOCKED · 1,200")
    expect(interactive.ariaLabel).toBe("Shelf 4, locked. 1,200 coins to unlock.")
    expect(interactive.price).toBe(1200)
    expect(interactive.affordable).toBe(true)
    expect(interactive.state).toBe("locked")
    expect(interactive.action).toEqual({
      type: "openUpgrade",
      target: { kind: "shelf" },
    })

    // Not hardcoded to 1,200: a server price override is shown verbatim.
    const priced = buildHotspotModel(
      "shelf-4",
      baseState({
        inventory: makeInventoryExport({ slots_total: 30, next_shelf_cost: 1350 }),
      })
    )
    expect(priced.caption).toBe("LOCKED · 1,350")
    expect(priced.price).toBe(1350)
  })

  it("maps owned Shelf 4 (slots 31–40) to its usage, section and active state", () => {
    // Slots 1..33 filled → Shelf 4 holds 3 of its 10 slots.
    const inventory = makeInventoryExport({
      slots: makeSlots(40, 33),
      slots_total: 40,
      next_shelf_cost: null,
    })
    const closed = buildHotspotModel("shelf-4", baseState({ inventory }))
    expect(closed.state).toBe("default")
    expect(closed.locked).toBe(false)
    expect(closed.label).toBe("SHELF 4")
    expect(closed.caption).toBe("3 of 10 used")
    expect(closed.ariaLabel).toBe("Shelf 4, 3 of 10 slots used. Open shelves.")
    expect(closed.price).toBeNull()
    expect(closed.active).toBe(false)
    expect(closed.action).toEqual({
      type: "openLayer",
      layer: { kind: "inventory", section: 4, invoker: "shelf-4" },
    })

    const openState = baseState({
      inventory,
      layer: { kind: "inventory", section: 4, invoker: "shelf-4" },
    })
    expect(buildHotspotModel("shelf-4", openState).active).toBe(true)
    // Shelf 3 is no longer highlighted while Shelf 4 is open.
    expect(buildHotspotModel("shelf-3", openState).active).toBe(false)

    // Legacy sections ≥ 5 collapse onto the shelf-4 plate (invoker shelf-4).
    const legacyOpen = baseState({
      inventory,
      layer: { kind: "inventory", section: 6, invoker: "shelf-4" },
    })
    expect(buildHotspotModel("shelf-4", legacyOpen).active).toBe(true)
    expect(buildHotspotModel("shelf-3", legacyOpen).active).toBe(false)
  })
})

describe("hotspotModel — mixers", () => {
  it("maps owned idle mixer 1 with tier name and speed", () => {
    const model = buildHotspotModel("mixer-1", baseState())
    expect(model.state).toBe("idle")
    expect(model.label).toBe("MIXER 1 · WOODY")
    expect(model.caption).toBe("IDLE")
    expect(model.ariaLabel).toBe("Mixer 1, idle. Woody, ×1 speed. Open mixer.")
    expect(model.action).toEqual({
      type: "openLayer",
      layer: { kind: "mixer", slot: 1, invoker: "mixer-1" },
    })
  })

  it("maps locked mixers to a lock, price and the mixerSlot upgrade target", () => {
    const model = buildHotspotModel("mixer-2", baseState())
    expect(model.state).toBe("locked")
    expect(model.caption).toBe("LOCKED · 800")
    expect(model.ariaLabel).toBe("Mixer 2, locked. 800 coins to unlock.")
    expect(model.affordable).toBe(false)
    expect(model.action).toEqual({
      type: "openUpgrade",
      target: { kind: "mixerSlot", slot: 2 },
    })
    // 1,600 / 3,200 use locale separators on the plate.
    expect(buildHotspotModel("mixer-3", baseState()).caption).toBe("LOCKED · 1,600")
    expect(buildHotspotModel("mixer-4", baseState()).caption).toBe("LOCKED · 3,200")
  })

  it("maps a mixing brew to a countdown that depends on the server clock", () => {
    const mixers = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({
            mix_id: 501,
            status: "mixing",
            ready_at: "2026-01-15T12:00:34Z",
            remaining_seconds: 24,
          }),
        }),
        makeLockedMixerState(2),
        makeLockedMixerState(3),
        makeLockedMixerState(4),
      ],
    })
    const model = buildHotspotModel("mixer-1", baseState({ mixers }))
    expect(model.state).toBe("mixing")
    expect(model.caption).toBe("MIXING 00:24")
    expect(model.timerText).toBe("00:24")
    expect(model.ariaLabel).toBe(
      "Mixer 1, mixing. Ready in 24 seconds. Open timer."
    )
  })

  it("maps finishing when the clock passed ready_at or the clock hook says so", () => {
    const mixers = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({
            mix_id: 501,
            status: "mixing",
            ready_at: "2026-01-15T12:00:05Z",
          }),
        }),
        makeLockedMixerState(2),
        makeLockedMixerState(3),
        makeLockedMixerState(4),
      ],
    })
    const model = buildHotspotModel("mixer-1", baseState({ mixers }))
    expect(model.state).toBe("finishing")
    expect(model.caption).toBe("FINISHING…")
    expect(model.timerText).toBeNull()

    const future = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({
            mix_id: 501,
            status: "mixing",
            ready_at: "2026-01-15T12:05:00Z",
          }),
        }),
        ...makeMixersResponse().mixers.slice(1),
      ],
    })
    const flagged = buildHotspotModel(
      "mixer-1",
      baseState({ mixers: future, finishingIds: [501] })
    )
    expect(flagged.state).toBe("finishing")
  })

  it("maps a ready named result and a ready unnamed discovery", () => {
    const readyMixers = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({ mix_id: 501, status: "ready" }),
        }),
        ...makeMixersResponse().mixers.slice(1),
      ],
    })
    const named = makeMix({
      id: 501,
      is_new: false,
      material_id: 101,
      material_name: "Glowmoss",
      amount: 2,
    })
    const namedModel = buildHotspotModel(
      "mixer-1",
      baseState({ mixers: readyMixers, mixes: { mixes: [named] } })
    )
    expect(namedModel.state).toBe("ready")
    expect(namedModel.caption).toBe("READY")
    expect(namedModel.readyName).toBe("Glowmoss")
    expect(namedModel.ariaLabel).toBe(
      "Mixer 1, ready. Glowmoss ×2. Open to collect."
    )

    const unnamed = makeUnnamedMix({ id: 501, mixer_id: 1 })
    const unnamedModel = buildHotspotModel(
      "mixer-1",
      baseState({ mixers: readyMixers, mixes: { mixes: [unnamed] } })
    )
    expect(unnamedModel.state).toBe("ready-unnamed")
    expect(unnamedModel.caption).toBe("READY · NAME ME")
    expect(unnamedModel.readyName).toBeNull()
    expect(unnamedModel.ariaLabel).toContain("New discovery")
    expect(isNamedReadyMix(named)).toBe(true)
    expect(isNamedReadyMix(unnamed)).toBe(false)
    expect(isNamedReadyMix(null)).toBe(false)
  })

  it("uses the plate label to mark the selected mixer layer", () => {
    const model = buildHotspotModel(
      "mixer-3",
      baseState({
        mixers: makeMixersResponse({
          mixers: [
            makeOwnedMixerState(1),
            makeOwnedMixerState(2),
            makeOwnedMixerState(3, { tier_name: "Rainbow Magician" }),
            makeLockedMixerState(4),
          ],
        }),
        layer: { kind: "mixer", slot: 3, invoker: "mixer-3" },
      })
    )
    expect(model.label).toBe("MIXER 3 · RAINBOW MAGICIAN")
    expect(model.active).toBe(true)
    expect(model.action).toMatchObject({
      type: "openLayer",
      layer: { kind: "mixer", slot: 3, invoker: "mixer-3" },
    })
  })
})

describe("hotspotModel — chest, market, discoveries", () => {
  it("never puts a coin balance on the chest plate (closed or open)", () => {
    const closed = buildHotspotModel("chest", baseState())
    expect(closed.label).toBe("CHEST")
    expect(closed.ariaLabel).toBe("Chest. Open to count your coins.")
    expect(closed.action).toEqual({
      type: "openLayer",
      layer: { kind: "chest", invoker: "chest" },
    })
    const raw = JSON.stringify(closed)
    expect(raw).not.toContain("500")
    const open = buildHotspotModel(
      "chest",
      baseState({ layer: { kind: "chest", invoker: "chest" } })
    )
    expect(open.active).toBe(true)
    expect(open.ariaLabel).not.toContain("500")
  })

  it("maps market spaces + pickup notices badge/aria and opens Buy", () => {
    const model = buildHotspotModel("market", baseState({ notices: 1 }))
    expect(model.label).toBe("MARKET")
    expect(model.caption).toBe("4 of 10 spaces")
    expect(model.badge).toBe(1)
    expect(model.ariaLabel).toBe(
      "Market stall. 4 of 10 stall spaces used. Open market. 1 pickup notice."
    )
    expect(model.action).toEqual({
      type: "openLayer",
      layer: { kind: "market", tab: "buy", invoker: "market" },
    })
    expect(
      buildHotspotModel("market", baseState({ notices: 3 })).ariaLabel
    ).toContain("3 pickup notices.")
  })

  it("maps discoveries count and opens the discoveries layer", () => {
    const model = buildHotspotModel("discoveries", baseState({ discoveryCount: 3 }))
    expect(model.label).toBe("DISCOVERIES 3")
    expect(model.ariaLabel).toBe(
      "Discovery board. 3 discoveries. Open discoveries."
    )
    expect(model.action).toEqual({
      type: "openLayer",
      layer: { kind: "discoveries", invoker: "discoveries" },
    })
    expect(
      buildHotspotModel("discoveries", baseState({ discoveryCount: 1 }))
        .ariaLabel
    ).toBe("Discovery board. 1 discovery. Open discoveries.")
  })
})

describe("hotspotModel — helpers", () => {
  it("formats speed factors without trailing zeros and rejects invalid values", () => {
    expect(formatSpeedFactor(1)).toBe("×1")
    expect(formatSpeedFactor(1.25)).toBe("×1.25")
    expect(formatSpeedFactor(1.6)).toBe("×1.6")
    expect(formatSpeedFactor(0)).toBeNull()
    expect(formatSpeedFactor(null)).toBeNull()
  })
})
