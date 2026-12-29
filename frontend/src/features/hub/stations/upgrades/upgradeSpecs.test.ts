import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/api/errors"
import type { InventoryExport, MarketExport, MixersResponse, Profile } from "@/api/types"
import {
  classifyUpgradeError,
  deriveUpgradeOffer,
  MARKET_EXPANDED_SPACES,
  SLOTS_PER_SHELF,
  SLOT_UPGRADED_CAPACITY,
} from "@/lib/upgrades"
import type { UpgradeOffer, UpgradeSnapshot, UpgradeTarget } from "@/lib/upgrades"
import { qk } from "@/queries/keys"
import {
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMixerStateAtTier,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
} from "@/test/factories"
import {
  UPGRADE_AFFECTED_KEYS,
  UPGRADE_ICONS,
  upgradeBlockedCopy,
  upgradeCompletedLabel,
  upgradeCopy,
  upgradeErrorCopy,
  upgradeSummary,
} from "./upgradeSpecs"

function snapshot(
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
    profile: makeProfile({ balance: 1000, ...overrides.profile }),
  }
}

function offer(target: UpgradeTarget, snap: UpgradeSnapshot = snapshot()): UpgradeOffer {
  const result = deriveUpgradeOffer(snap, target)
  if (result == null) throw new Error("offer did not resolve")
  return result
}

describe("upgradeSpecs — UX copy per kind", () => {
  it("shelf: Unlock Shelf 2 — 300 coins / Unlock Shelf 2?", () => {
    const copy = upgradeCopy(offer({ kind: "shelf" }))
    expect(copy).toMatchObject({
      title: "Unlock Shelf 2?",
      actionLabel: "Unlock Shelf 2 — 300 coins",
      body: "Adds 10 empty slots to Shelf 2.",
      confirmLabel: "Unlock for 300",
      pendingLabel: "Working…",
      successToast: "Shelf 2 unlocked!",
      maxedLabel: "All shelves are unlocked.",
    })
    expect(copy.icon).toBe(UPGRADE_ICONS.shelf)
    expect(upgradeSummary(offer({ kind: "shelf" }))).toBe("Slots 10 → 20")

    const shelf3 = upgradeCopy(
      offer({ kind: "shelf" }, snapshot({ inventory: { slots_total: 20, next_shelf_cost: 600 } }))
    )
    expect(shelf3).toMatchObject({
      title: "Unlock Shelf 3?",
      actionLabel: "Unlock Shelf 3 — 600 coins",
      confirmLabel: "Unlock for 600",
      successToast: "Shelf 3 unlocked!",
    })

    // Shelf 4 (slots 31–40) is priced from the server's next_shelf_cost (1,200).
    const shelf4Offer = offer(
      { kind: "shelf" },
      snapshot({ inventory: { slots_total: 30, next_shelf_cost: 1200 } })
    )
    expect(shelf4Offer).toMatchObject({ section: 4, cost: 1200, currentSlots: 30, nextSlots: 40 })
    expect(upgradeCopy(shelf4Offer)).toMatchObject({
      title: "Unlock Shelf 4?",
      actionLabel: "Unlock Shelf 4 — 1,200 coins",
      body: "Adds 10 empty slots to Shelf 4.",
      confirmLabel: "Unlock for 1,200",
      successToast: "Shelf 4 unlocked!",
    })
    expect(upgradeSummary(shelf4Offer)).toBe("Slots 30 → 40")

    // Nothing is hardcoded: a different server price is shown verbatim.
    const priced = upgradeCopy(
      offer(
        { kind: "shelf" },
        snapshot({ inventory: { slots_total: 30, next_shelf_cost: 1350 } })
      )
    )
    expect(priced.actionLabel).toBe("Unlock Shelf 4 — 1,350 coins")
    expect(priced.confirmLabel).toBe("Unlock for 1,350")

    const maxed = offer(
      { kind: "shelf" },
      snapshot({ inventory: { slots_total: 40, next_shelf_cost: null } })
    )
    expect(upgradeCopy(maxed)).toMatchObject({
      title: "All shelves unlocked",
      actionLabel: "All shelves are unlocked.",
      maxedLabel: "All shelves are unlocked.",
      body: "Every shelf is yours — all 40 slots are open for ingredients.",
    })
    expect(upgradeSummary(maxed)).toBeNull()
  })

  it("slot: Bigger slot 3? / Bigger slot (capacity 20) — 150 coins", () => {
    const ready = offer({ kind: "slot", slotIndex: 3 })
    expect(upgradeCopy(ready)).toMatchObject({
      title: "Bigger slot 3?",
      actionLabel: "Bigger slot (capacity 20) — 150 coins",
      body: "This slot will hold up to 20 units.",
      confirmLabel: "Upgrade for 150",
      successToast: "Slot 3 is bigger — holds 20 now.",
      maxedLabel: "Holds 20 · upgraded",
    })
    expect(upgradeSummary(ready)).toBe("Capacity 10 → 20")
  })

  it("market: Expand your stall? / Expand stall +10 spaces — 500 coins", () => {
    const ready = offer({ kind: "market" })
    expect(upgradeCopy(ready)).toMatchObject({
      title: "Expand your stall?",
      actionLabel: "Expand stall +10 spaces — 500 coins",
      body: "Adds 10 listing spaces to your stall.",
      confirmLabel: "Expand for 500",
      successToast: "Stall expanded to 20 spaces.",
      maxedLabel: "Stall fully expanded · 20 spaces",
    })
    expect(upgradeSummary(ready)).toBe("Spaces 10 → 20")

    const maxed = offer({ kind: "market" }, snapshot({ market: { market_slots_total: 20 } }))
    expect(upgradeCopy(maxed)).toMatchObject({
      title: "Stall fully expanded",
      actionLabel: "Stall fully expanded · 20 spaces",
      maxedLabel: "Stall fully expanded · 20 spaces",
    })
  })

  it("mixerSlot: Unlock Mixer 2? / Unlock Mixer 2 — 800 coins", () => {
    const ready = offer({ kind: "mixerSlot" })
    expect(upgradeCopy(ready)).toMatchObject({
      title: "Unlock Mixer 2?",
      actionLabel: "Unlock Mixer 2 — 800 coins",
      body: "Robots haul in a fresh cauldron. It starts at Tier 1 Woody.",
      confirmLabel: "Unlock for 800",
      successToast: "Mixer 2 unlocked!",
      maxedLabel: "All four cauldrons are yours.",
    })
    expect(upgradeSummary(ready)).toBeNull()
  })

  it("mixerTier: Upgrade to Rocky? with server names and display-only speed hint", () => {
    const rocky = offer({ kind: "mixerTier", mixerId: 1 })
    expect(upgradeCopy(rocky)).toMatchObject({
      title: "Upgrade to Rocky?",
      actionLabel: "Upgrade to Rocky — 200 coins",
      body: "Future batches brew ×1.25 faster.",
      confirmLabel: "Upgrade for 200",
      successToast: "Rocky ready — ×1.25 speed.",
      maxedLabel: "Top tier reached",
    })
    expect(upgradeSummary(rocky)).toBe("Woody ×1 → Rocky")

    const ironSnapshot = snapshot({
      mixers: {
        mixers: [
          makeMixerStateAtTier(1, 1),
          makeLockedMixerState(2),
          makeLockedMixerState(3),
          makeLockedMixerState(4),
        ],
      },
    })
    const iron = offer({ kind: "mixerTier", mixerId: 1 }, ironSnapshot)
    expect(upgradeCopy(iron)).toMatchObject({
      title: "Upgrade to Iron?",
      actionLabel: "Upgrade to Iron — 400 coins",
      body: "Future batches brew ×1.6 faster.",
      confirmLabel: "Upgrade for 400",
      successToast: "Iron ready — ×1.6 speed.",
    })
    expect(upgradeSummary(iron)).toBe("Rocky ×1.25 → Iron")

    // Unknown server tier key → generic copy, still no hardcoded speed.
    const unknownNext = offer(
      { kind: "mixerTier", mixerId: 1 },
      snapshot({
        mixers: {
          mixers: [
            makeOwnedMixerState(1, {
              next_tier: { key: "mystery_tier", name: "Mystery" },
              upgrade_cost: 999,
            }),
            makeLockedMixerState(2),
            makeLockedMixerState(3),
            makeLockedMixerState(4),
          ],
        },
      })
    )
    expect(upgradeCopy(unknownNext)).toMatchObject({
      title: "Upgrade to Mystery?",
      actionLabel: "Upgrade to Mystery — 999 coins",
      body: "Future batches brew faster with Mystery.",
      successToast: "Mystery ready — future brews are faster.",
    })

    const maxed = offer(
      { kind: "mixerTier", mixerId: 1 },
      snapshot({
        mixers: {
          mixers: [
            makeMixerStateAtTier(1, 7),
            makeLockedMixerState(2),
            makeLockedMixerState(3),
            makeLockedMixerState(4),
          ],
        },
      })
    )
    expect(upgradeCopy(maxed)).toMatchObject({
      title: "Top tier reached",
      actionLabel: "Top tier reached",
      body: "Rainbow Magician is already the top tier.",
      maxedLabel: "Top tier reached",
    })
    expect(upgradeSummary(maxed)).toBeNull()
  })

  it("uses server costs in copy (no hardcoded 150 / 500 prices)", () => {
    const custom = offer(
      { kind: "slot", slotIndex: 1 },
      snapshot({ inventory: { slot_upgrade_cost: 175 } })
    )
    expect(upgradeCopy(custom).actionLabel).toBe("Bigger slot (capacity 20) — 175 coins")
    expect(upgradeCopy(custom).confirmLabel).toBe("Upgrade for 175")
  })
})

describe("upgradeSpecs — blocked & error copy", () => {
  it("describes each blocked reason as visible text", () => {
    const short = offer({ kind: "shelf" }, snapshot({ profile: { balance: 250 } }))
    expect(upgradeBlockedCopy(short)).toBe(
      "Not enough coins in your chest — you need 50 more."
    )
    const busy = offer(
      { kind: "mixerTier", mixerId: 1 },
      snapshot({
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
      })
    )
    expect(upgradeBlockedCopy(busy)).toBe("Finish or collect the current brew first.")
    expect(upgradeBlockedCopy(offer({ kind: "shelf" }))).toBeNull()
  })

  it("maps classified errors to friendly copy with chest recovery only for balance", () => {
    const affordable = offer({ kind: "shelf" })
    const insufficient = upgradeErrorCopy(
      classifyUpgradeError(new ApiError(409, "insufficient balance"), affordable)
    )
    expect(insufficient).toEqual({
      title: "Not enough coins in your chest.",
      detail: "Your purse changed while you were shopping — nothing was charged.",
      openChest: true,
    })
    const shortOffer = offer({ kind: "shelf" }, snapshot({ profile: { balance: 250 } }))
    expect(
      upgradeErrorCopy(classifyUpgradeError(new ApiError(409, "insufficient balance"), shortOffer)).detail
    ).toBe("You need 50 more. Nothing was charged.")

    expect(
      upgradeErrorCopy(classifyUpgradeError(new ApiError(409, "mixer busy"), offer({ kind: "mixerTier", mixerId: 1 })))
    ).toMatchObject({ title: "Finish or collect the current brew first.", openChest: false })
    expect(
      upgradeErrorCopy(classifyUpgradeError(new ApiError(500, "unexpected error")))
    ).toMatchObject({ title: "The workshop lamp flickered. Nothing was lost — try again." })
    expect(
      upgradeErrorCopy(classifyUpgradeError(new NetworkError("network")))
    ).toMatchObject({ title: "The workshop is offline." })
  })

  it("uses canonical completed labels for maxed conflicts regardless of stale snapshot", () => {
    const staleSlot = offer({ kind: "slot", slotIndex: 3 }) // snapshot still says capacity 10
    const slotConflict = upgradeErrorCopy(
      classifyUpgradeError(new ApiError(409, "slot already upgraded"), staleSlot),
      staleSlot
    )
    expect(slotConflict.title).toBe("Holds 20 · upgraded")
    expect(slotConflict.detail).toBe("Nothing was charged. Your workshop has been refreshed.")

    const staleMarket = offer({ kind: "market" })
    expect(upgradeCompletedLabel(staleMarket)).toBe("Stall fully expanded · 20 spaces")
    const marketConflict = upgradeErrorCopy(
      classifyUpgradeError(new ApiError(409, "market already expanded"), staleMarket),
      staleMarket
    )
    expect(marketConflict.title).toBe("Stall fully expanded · 20 spaces")
    expect(upgradeCompletedLabel(offer({ kind: "shelf" }))).toBe("All shelves are unlocked.")
    expect(upgradeCompletedLabel(offer({ kind: "mixerSlot" }))).toBe("All four cauldrons are yours.")
    expect(upgradeCompletedLabel(offer({ kind: "mixerTier", mixerId: 1 }))).toBe("Top tier reached")
    expect(upgradeCompletedLabel(null)).toBe("Already yours — updated.")
  })
})

describe("upgradeSpecs — refetch keys & invariants", () => {
  it("maps each kind to the resources its mutation invalidates (§5.6)", () => {
    expect(UPGRADE_AFFECTED_KEYS).toEqual({
      shelf: [qk.inventory, qk.profile],
      slot: [qk.inventory, qk.profile],
      market: [qk.market, qk.profile],
      mixerSlot: [qk.mixers, qk.profile],
      mixerTier: [qk.mixers, qk.profile],
    })
  })

  it("documents the backend structural limits used by copy", () => {
    expect(SLOTS_PER_SHELF).toBe(10)
    expect(SLOT_UPGRADED_CAPACITY).toBe(20)
    expect(MARKET_EXPANDED_SPACES).toBe(20)
  })
})
