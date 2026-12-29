import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/api/errors"
import type {
  InventoryExport,
  MarketExport,
  MixerSlot,
  MixersResponse,
  Profile,
  SlotItem,
} from "@/api/types"
import {
  affordability,
  canPurchaseUpgrade,
  classifyUpgradeError,
  deriveUpgradeOffer,
  errorCoveredByOffer,
  isUpgradeOffered,
  purseAfter,
  shortfallFor,
} from "@/lib/upgrades"
import type { UpgradeSnapshot, UpgradeTarget } from "@/lib/upgrades"
import {
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMixerStateAtTier,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeSlots,
} from "@/test/factories"

function makeSnapshot(
  overrides: {
    inventory?: Partial<InventoryExport>
    market?: Partial<MarketExport>
    mixers?: Partial<MixersResponse>
    profile?: Partial<Profile>
  } = {}
): UpgradeSnapshot {
  return {
    inventory: makeInventoryExport(overrides.inventory),
    market: makeMarketExport(overrides.market),
    mixers: makeMixersResponse(overrides.mixers),
    profile: makeProfile({ balance: 500, ...overrides.profile }),
  }
}

function slotsWith(capacityByIndex: Record<number, Partial<SlotItem>>): SlotItem[] {
  return makeSlots(10).map((slot) => ({
    ...slot,
    ...(capacityByIndex[slot.slot_index] ?? {}),
  }))
}

function mixersWithOwned(count: 1 | 2 | 3 | 4): MixerSlot[] {
  return ([1, 2, 3, 4] as MixerSlot[]).slice(0, count)
}

function mixersOwnedThrough(count: 1 | 2 | 3): MixersResponse {
  const owned = new Set(mixersWithOwned(count))
  return makeMixersResponse({
    mixers: ([1, 2, 3, 4] as MixerSlot[]).map((slot) =>
      owned.has(slot) ? makeOwnedMixerState(slot) : makeLockedMixerState(slot)
    ),
  })
}

describe("purse math", () => {
  it("purseAfter, shortfallFor and affordability clamp at zero", () => {
    expect(purseAfter(750, 300)).toBe(450)
    expect(purseAfter(100, 300)).toBe(0)
    expect(purseAfter(500, 0)).toBe(500)
    expect(shortfallFor(250, 300)).toBe(50)
    expect(shortfallFor(500, 300)).toBe(0)
    expect(affordability(750, 300)).toEqual({
      affordable: true,
      shortfall: 0,
      balanceAfter: 450,
    })
    expect(affordability(250, 300)).toEqual({
      affordable: false,
      shortfall: 50,
      balanceAfter: 0,
    })
  })
})

describe("shelf offers (C1)", () => {
  it("prices Shelf 2 at next_shelf_cost 300 and Shelf 3 at 600", () => {
    const shelf2 = deriveUpgradeOffer(makeSnapshot(), { kind: "shelf" })
    expect(shelf2).toMatchObject({
      id: "shelf",
      kind: "shelf",
      status: "available",
      cost: 300,
      balance: 500,
      balanceAfter: 200,
      shortfall: 0,
      affordable: true,
      blocked: null,
      currentSlots: 10,
      nextSlots: 20,
      section: 2,
    })
    expect(canPurchaseUpgrade(shelf2)).toBe(true)

    const shelf3 = deriveUpgradeOffer(
      makeSnapshot({ inventory: { slots_total: 20, next_shelf_cost: 600 } }),
      { kind: "shelf" }
    )
    expect(shelf3).toMatchObject({ cost: 600, section: 3, currentSlots: 20, nextSlots: 30 })

    const shelf4 = deriveUpgradeOffer(
      makeSnapshot({ inventory: { slots_total: 30, next_shelf_cost: 1200 } }),
      { kind: "shelf" }
    )
    expect(shelf4).toMatchObject({
      cost: 1200,
      section: 4,
      currentSlots: 30,
      nextSlots: 40,
      status: "blocked",
      blocked: "insufficient-balance",
      shortfall: 700,
    })
  })

  it("uses the server price for legacy extra shelves (no hardcoded 40-slot cap)", () => {
    const offer = deriveUpgradeOffer(
      makeSnapshot({ inventory: { slots_total: 40, next_shelf_cost: 2400 } }),
      { kind: "shelf" }
    )
    expect(offer).toMatchObject({
      cost: 2400,
      section: 5,
      currentSlots: 40,
      nextSlots: 50,
    })
  })

  it("is maxed when next_shelf_cost is null (40 slots or legacy more)", () => {
    for (const slotsTotal of [30, 40]) {
      const offer = deriveUpgradeOffer(
        makeSnapshot({ inventory: { slots_total: slotsTotal, next_shelf_cost: null } }),
        { kind: "shelf" }
      )
      expect(offer).toMatchObject({
        status: "maxed",
        blocked: "maxed",
        cost: null,
        balanceAfter: null,
        affordable: false,
        currentSlots: slotsTotal,
      })
      expect(offer?.section).toBeUndefined()
      expect(canPurchaseUpgrade(offer)).toBe(false)
    }
  })

  it("blocks on insufficient balance with the exact shortfall", () => {
    const offer = deriveUpgradeOffer(makeSnapshot({ profile: { balance: 250 } }), {
      kind: "shelf",
    })
    expect(offer).toMatchObject({
      status: "blocked",
      blocked: "insufficient-balance",
      affordable: false,
      shortfall: 50,
      cost: 300,
      balanceAfter: 0,
    })
    expect(canPurchaseUpgrade(offer)).toBe(false)
  })
})

describe("slot capacity offers (C2)", () => {
  const target: UpgradeTarget = { kind: "slot", slotIndex: 3 }

  it("upgrades any owned slot 10 → 20 for slot_upgrade_cost 150", () => {
    const ready = deriveUpgradeOffer(makeSnapshot(), target)
    expect(ready).toMatchObject({
      id: "slot:3",
      kind: "slot",
      status: "available",
      cost: 150,
      balanceAfter: 350,
      slotIndex: 3,
      fromCapacity: 10,
      toCapacity: 20,
      blocked: null,
    })
  })

  it("allows empty, filled and overfull legacy slots and marks capacity 20 maxed", () => {
    const snapshot = makeSnapshot({
      inventory: {
        slots: slotsWith({
          2: { capacity: 20, material_id: 101, material_name: "Glowing Dust", amount: 12 },
          4: { amount: 35, is_legacy_overfull: true },
          5: { capacity: 20, amount: 12, material_id: 101, material_name: "Glowing Dust" },
        }),
      },
    })
    // Slot 1 is empty, slot 4 is overfull legacy — both are upgradeable.
    expect(deriveUpgradeOffer(snapshot, { kind: "slot", slotIndex: 1 })).toMatchObject({
      status: "available",
      fromCapacity: 10,
      toCapacity: 20,
    })
    const overfull = deriveUpgradeOffer(snapshot, { kind: "slot", slotIndex: 4 })
    expect(overfull).toMatchObject({ fromCapacity: 10, toCapacity: 20, blocked: null })
    for (const slotIndex of [2, 5]) {
      const maxed = deriveUpgradeOffer(snapshot, { kind: "slot", slotIndex })
      expect(maxed).toMatchObject({
        id: `slot:${slotIndex}`,
        status: "maxed",
        blocked: "maxed",
        cost: null,
        slotIndex,
        fromCapacity: 20,
      })
      expect(maxed?.toCapacity).toBeUndefined()
    }
  })

  it("returns null for unknown slots and blocks when the purse is short", () => {
    expect(deriveUpgradeOffer(makeSnapshot(), { kind: "slot", slotIndex: 99 })).toBeNull()
    expect(deriveUpgradeOffer(makeSnapshot(), { kind: "slot" })).toBeNull()
    const short = deriveUpgradeOffer(makeSnapshot({ profile: { balance: 100 } }), target)
    expect(short).toMatchObject({
      status: "blocked",
      blocked: "insufficient-balance",
      shortfall: 50,
      cost: 150,
    })
  })
})

describe("market expand offers (C4)", () => {
  it("expands 10 → 20 listing spaces for market_expansion_cost 500", () => {
    const offer = deriveUpgradeOffer(makeSnapshot(), { kind: "market" })
    expect(offer).toMatchObject({
      id: "market",
      kind: "market",
      status: "available",
      cost: 500,
      balanceAfter: 0,
      currentSpaces: 10,
      nextSpaces: 20,
      blocked: null,
    })
  })

  it("is maxed when market_expansion_cost is null and blocks when short", () => {
    const maxed = deriveUpgradeOffer(
      makeSnapshot({ market: { market_slots_total: 20 } }),
      { kind: "market" }
    )
    expect(maxed).toMatchObject({
      status: "maxed",
      blocked: "maxed",
      cost: null,
      currentSpaces: 20,
    })
    expect(maxed?.nextSpaces).toBeUndefined()
    // Entry points hide the CTA when the offer is maxed (market_expansion_cost null).
    expect(isUpgradeOffered(maxed)).toBe(false)
    expect(isUpgradeOffered(deriveUpgradeOffer(makeSnapshot(), { kind: "market" }))).toBe(true)
    expect(isUpgradeOffered(null)).toBe(false)
    const short = deriveUpgradeOffer(makeSnapshot({ profile: { balance: 400 } }), {
      kind: "market",
    })
    expect(short).toMatchObject({ blocked: "insufficient-balance", shortfall: 100 })
  })
})

describe("mixer slot offers", () => {
  it("prices the next locked pedestal from purchase_cost (800 / 1600 / 3200)", () => {
    const expected = [
      { owned: 1, slot: 2, cost: 800, balanceAfter: 0 },
      { owned: 2, slot: 3, cost: 1600, balanceAfter: 0 },
      { owned: 3, slot: 4, cost: 3200, balanceAfter: 0 },
    ] as const
    for (const row of expected) {
      const offer = deriveUpgradeOffer(
        makeSnapshot({
          mixers: mixersOwnedThrough(row.owned),
          profile: { balance: row.cost + 50 },
        }),
        { kind: "mixerSlot" }
      )
      expect(offer).toMatchObject({
        id: `mixerSlot:${row.slot}`,
        kind: "mixerSlot",
        status: "available",
        mixerSlot: row.slot,
        cost: row.cost,
        balanceAfter: 50,
        blocked: null,
      })
    }
  })

  it("returns null when all four mixers are owned or the target is not the next pedestal", () => {
    const allOwned = makeMixersResponse({
      mixers: ([1, 2, 3, 4] as MixerSlot[]).map((slot) => makeOwnedMixerState(slot)),
    })
    expect(
      deriveUpgradeOffer(makeSnapshot({ mixers: allOwned }), { kind: "mixerSlot" })
    ).toBeNull()
    // Next pedestal is 2: explicit 2 resolves, owned 1 and out-of-order 3 do not.
    const snapshot = makeSnapshot()
    expect(
      deriveUpgradeOffer(snapshot, { kind: "mixerSlot", slot: 2 })
    ).toMatchObject({ mixerSlot: 2, cost: 800 })
    expect(
      deriveUpgradeOffer(snapshot, { kind: "mixerSlot", slot: 1 })
    ).toBeNull()
    expect(
      deriveUpgradeOffer(snapshot, { kind: "mixerSlot", slot: 3 })
    ).toBeNull()
  })

  it("blocks on insufficient balance", () => {
    const offer = deriveUpgradeOffer(makeSnapshot({ profile: { balance: 300 } }), {
      kind: "mixerSlot",
    })
    expect(offer).toMatchObject({
      status: "blocked",
      blocked: "insufficient-balance",
      shortfall: 500,
      cost: 800,
    })
  })
})

describe("mixer tier offers (C3)", () => {
  it("reads tier, next tier, speed and cost from the server mixer state", () => {
    const snapshot = makeSnapshot({
      mixers: {
        mixers: [
          makeMixerStateAtTier(1, 1),
          makeLockedMixerState(2),
          makeLockedMixerState(3),
          makeLockedMixerState(4),
        ],
      },
      profile: { balance: 500 },
    })
    const offer = deriveUpgradeOffer(snapshot, { kind: "mixerTier", mixerId: 1 })
    expect(offer).toMatchObject({
      id: "mixerTier:1",
      kind: "mixerTier",
      status: "available",
      mixerId: 1,
      mixerSlot: 1,
      tier: 1,
      tierKey: "rocky",
      tierName: "Rocky",
      speedFactor: 1.25,
      nextTierKey: "iron",
      nextTierName: "Iron",
      cost: 400,
      balance: 500,
      balanceAfter: 100,
      blocked: null,
    })
    // By pedestal slot resolves to the same mixer.
    expect(deriveUpgradeOffer(snapshot, { kind: "mixerTier", slot: 1 })?.id).toBe(
      "mixerTier:1"
    )
  })

  it("is maxed at the top tier (next_tier and upgrade_cost null)", () => {
    const snapshot = makeSnapshot({
      mixers: {
        mixers: [
          makeMixerStateAtTier(1, 7),
          makeLockedMixerState(2),
          makeLockedMixerState(3),
          makeLockedMixerState(4),
        ],
      },
    })
    const offer = deriveUpgradeOffer(snapshot, { kind: "mixerTier", mixerId: 1 })
    expect(offer).toMatchObject({
      status: "maxed",
      blocked: "maxed",
      cost: null,
      tier: 7,
      tierName: "Rainbow Magician",
      speedFactor: 5,
      mixerId: 1,
    })
    expect(offer?.nextTierName).toBeUndefined()
    expect(canPurchaseUpgrade(offer)).toBe(false)
  })

  it("blocks a busy mixer before balance (any active mix, mixing or ready)", () => {
    for (const status of ["mixing", "ready"] as const) {
      const busy = makeOwnedMixerState(1, {
        active_mix: {
          mix_id: 501,
          status,
          ready_at: "2026-01-15T12:00:30Z",
          remaining_seconds: status === "mixing" ? 24 : 0,
        },
      })
      const offer = deriveUpgradeOffer(
        makeSnapshot({
          mixers: { mixers: [busy, makeLockedMixerState(2), makeLockedMixerState(3), makeLockedMixerState(4)] },
          profile: { balance: 50 },
        }),
        { kind: "mixerTier", mixerId: 1 }
      )
      expect(offer).toMatchObject({
        status: "blocked",
        blocked: "mixer-busy",
        cost: 200,
        affordable: false,
        shortfall: 150,
      })
    }
    const idleAndShort = deriveUpgradeOffer(
      makeSnapshot({ profile: { balance: 50 } }),
      { kind: "mixerTier", mixerId: 1 }
    )
    expect(idleAndShort).toMatchObject({
      blocked: "insufficient-balance",
      shortfall: 150,
    })
  })

  it("returns null for locked or unknown mixers", () => {
    const snapshot = makeSnapshot()
    expect(
      deriveUpgradeOffer(snapshot, { kind: "mixerTier", mixerId: 2 })
    ).toBeNull()
    expect(
      deriveUpgradeOffer(snapshot, { kind: "mixerTier", mixerId: 999 })
    ).toBeNull()
    expect(deriveUpgradeOffer(snapshot, { kind: "mixerTier" })).toBeNull()
  })
})

describe("canPurchaseUpgrade", () => {
  it("requires a complete mutation target for slot and mixer tier offers", () => {
    const base = {
      id: "x",
      kind: "slot" as const,
      status: "available" as const,
      cost: 150,
      balance: 500,
      balanceAfter: 350,
      shortfall: 0,
      affordable: true,
      blocked: null,
    }
    expect(canPurchaseUpgrade({ ...base, slotIndex: 2 })).toBe(true)
    expect(canPurchaseUpgrade({ ...base })).toBe(false)
    const mixerTier = { ...base, kind: "mixerTier" as const, slotIndex: undefined }
    expect(canPurchaseUpgrade({ ...mixerTier, mixerId: 1 })).toBe(true)
    expect(canPurchaseUpgrade({ ...mixerTier })).toBe(false)
    expect(canPurchaseUpgrade({ ...base, slotIndex: 2, cost: null })).toBe(false)
    expect(canPurchaseUpgrade({ ...base, slotIndex: 2, affordable: false })).toBe(false)
    expect(canPurchaseUpgrade({ ...base, slotIndex: 2, blocked: "mixer-busy" })).toBe(false)
    expect(canPurchaseUpgrade(null)).toBe(false)
  })
})

describe("deriveUpgradeOffer edge cases", () => {
  it("returns null for a null target and an unknown kind", () => {
    const snapshot = makeSnapshot()
    expect(deriveUpgradeOffer(snapshot, null)).toBeNull()
    expect(deriveUpgradeOffer(snapshot, undefined)).toBeNull()
    expect(
      deriveUpgradeOffer(snapshot, { kind: "bogus" as UpgradeTarget["kind"] })
    ).toBeNull()
  })
})

describe("classifyUpgradeError (§12.2)", () => {
  const shelfOffer = deriveUpgradeOffer(
    makeSnapshot({ profile: { balance: 250 } }),
    { kind: "shelf" }
  )

  it("maps 409/402 insufficient balance to chest recovery with the shortfall", () => {
    for (const status of [409, 402]) {
      const info = classifyUpgradeError(
        new ApiError(status, "insufficient balance", "raw server text"),
        shelfOffer
      )
      expect(info).toEqual({
        kind: "insufficient-balance",
        status,
        code: "insufficient balance",
        shortfall: 50,
        refetch: "affected",
        recover: "chest",
      })
    }
    expect(classifyUpgradeError(new ApiError(409, "insufficient balance")).shortfall).toBe(0)
  })

  it("maps mixer busy, every maxed conflict code and unknown conflicts", () => {
    const busy = classifyUpgradeError(new ApiError(409, "mixer busy"))
    expect(busy).toMatchObject({ kind: "mixer-busy", refetch: "affected", recover: "none" })

    const maxedCodes = [
      "max inventory shelves reached",
      "max mixers reached",
      "market already expanded",
      "slot already upgraded",
      "mixer already at max tier",
    ]
    for (const code of maxedCodes) {
      expect(classifyUpgradeError(new ApiError(409, code))).toMatchObject({
        kind: "maxed",
        code,
        refetch: "affected",
        recover: "none",
      })
    }
    expect(classifyUpgradeError(new ApiError(409, "something new"))).toMatchObject({
      kind: "conflict",
      refetch: "affected",
    })
  })

  it("maps status codes, network failures and unknown throws", () => {
    expect(classifyUpgradeError(new ApiError(404, "slot not found"))).toMatchObject({
      kind: "not-found",
      status: 404,
      refetch: "affected",
    })
    expect(classifyUpgradeError(new ApiError(403, "forbidden"))).toMatchObject({
      kind: "forbidden",
      refetch: "none",
    })
    expect(classifyUpgradeError(new ApiError(401, "unauthorized"))).toMatchObject({
      kind: "session",
      refetch: "none",
    })
    expect(classifyUpgradeError(new ApiError(400, "invalid slot index"))).toMatchObject({
      kind: "invalid",
      refetch: "affected",
    })
    expect(classifyUpgradeError(new ApiError(500, "unexpected error"))).toMatchObject({
      kind: "server",
      status: 500,
      refetch: "affected",
    })
    expect(classifyUpgradeError(new NetworkError("timeout"))).toMatchObject({
      kind: "offline",
      status: 0,
      code: null,
      refetch: "all",
      recover: "none",
    })
    expect(classifyUpgradeError(new Error("boom"))).toMatchObject({
      kind: "server",
      status: 0,
      refetch: "affected",
    })
  })
})

describe("errorCoveredByOffer", () => {
  it("hides the transient banner once the refreshed offer shows the same conflict", () => {
    const shortOffer = deriveUpgradeOffer(
      makeSnapshot({ profile: { balance: 250 } }),
      { kind: "shelf" }
    )!
    const availableOffer = deriveUpgradeOffer(makeSnapshot(), { kind: "shelf" })!
    const maxedOffer = deriveUpgradeOffer(
      makeSnapshot({ inventory: { slots_total: 30, next_shelf_cost: null } }),
      { kind: "shelf" }
    )!
    const busyOffer = deriveUpgradeOffer(
      makeSnapshot({
        mixers: {
          mixers: [
            makeOwnedMixerState(1, {
              active_mix: {
                mix_id: 1,
                status: "mixing",
                ready_at: "2026-01-15T12:00:30Z",
                remaining_seconds: 10,
              },
            }),
            makeLockedMixerState(2),
            makeLockedMixerState(3),
            makeLockedMixerState(4),
          ],
        },
      }),
      { kind: "mixerTier", mixerId: 1 }
    )!

    const insufficient = classifyUpgradeError(
      new ApiError(409, "insufficient balance"),
      shortOffer
    )
    const busy = classifyUpgradeError(new ApiError(409, "mixer busy"))
    const maxed = classifyUpgradeError(new ApiError(409, "slot already upgraded"))
    const server = classifyUpgradeError(new ApiError(500, "unexpected error"))

    expect(errorCoveredByOffer(insufficient, shortOffer)).toBe(true)
    expect(errorCoveredByOffer(insufficient, availableOffer)).toBe(false)
    expect(errorCoveredByOffer(busy, busyOffer)).toBe(true)
    expect(errorCoveredByOffer(busy, availableOffer)).toBe(false)
    expect(errorCoveredByOffer(maxed, maxedOffer)).toBe(true)
    expect(errorCoveredByOffer(maxed, availableOffer)).toBe(false)
    expect(errorCoveredByOffer(server, maxedOffer)).toBe(false)
  })
})
