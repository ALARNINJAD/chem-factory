import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import type { ActiveMix } from "@/api/types"
import { planShelfBays } from "@/lib/container"
import {
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeOwnedMixerState,
  makeSlots,
  makeUnnamedMix,
} from "@/test/factories"
import {
  ChestStationCard,
  DiscoveriesStationCard,
  HelpStationCard,
  InventoryStationCard,
  MarketStationCard,
  MixerSlotCard,
  NoticesStationCard,
  ShelfSectionCard,
  buildMixerCardModel,
  mixerSpeedLabel,
} from "./StationCards"

const READY_AT = "2026-01-15T12:00:30.000Z"

function activeMix(overrides: Partial<ActiveMix> = {}): ActiveMix {
  return {
    mix_id: 501,
    status: "mixing",
    ready_at: READY_AT,
    remaining_seconds: 24,
    ...overrides,
  }
}

/** Shelf plans for a fresh player: S1 owned, S2 locked (300), S3 dimmed (600), S4 dimmed (1,200). */
const FRESH_PLANS = planShelfBays({ slotsTotal: 10, nextShelfCost: 300 })
/** Shelf plans at 20 slots: S1–S2 owned, S3 locked (600), S4 dimmed (1,200). */
const OWNED_PLANS = planShelfBays({ slotsTotal: 20, nextShelfCost: 600 })
/** Shelf plans at 30 slots: S1–S3 owned, S4 locked (1,200, next purchasable). */
const THREE_OWNED_PLANS = planShelfBays({ slotsTotal: 30, nextShelfCost: 1200 })
/** Shelf plans at 40 slots: all four shelves owned, no locked card. */
const FULL_PLANS = planShelfBays({ slotsTotal: 40, nextShelfCost: null })

describe("buildMixerCardModel", () => {
  it("describes locked slots with their server price, and unknown slots by loading/error", () => {
    const locked = buildMixerCardModel({
      slot: 2,
      mixer: makeLockedMixerState(2),
    })
    expect(locked.state).toBe("locked")
    expect(locked.lockCost).toBe(800)
    expect(locked.ariaLabel).toBe("Mixer 2, locked. 800 coins to unlock.")

    const unpriced = buildMixerCardModel({
      slot: 3,
      mixer: makeLockedMixerState(3, { purchase_cost: null }),
    })
    expect(unpriced.state).toBe("locked")
    expect(unpriced.lockCost).toBeNull()
    expect(unpriced.ariaLabel).toBe("Mixer 3, locked.")

    expect(
      buildMixerCardModel({ slot: 3, mixer: null, loading: true }).ariaLabel
    ).toBe("Mixer 3, loading.")
    const failed = buildMixerCardModel({ slot: 3, mixer: null })
    expect(failed.state).toBe("unknown")
    expect(failed.ariaLabel).toBe(
      "Mixer 3, status unavailable. Open mixer to retry."
    )
  })

  it("describes an owned idle mixer with tier, server speed and next tier", () => {
    const model = buildMixerCardModel({
      slot: 1,
      mixer: makeOwnedMixerState(1),
    })
    expect(model.state).toBe("idle")
    expect(model.tierName).toBe("Woody")
    expect(model.speedLabel).toBe("×1.00")
    expect(model.nextTierName).toBe("Rocky")
    expect(model.upgradeCost).toBe(200)
    expect(model.ariaLabel).toBe(
      "Mixer 1, idle. Woody, ×1.00 speed. Open mixer."
    )
    expect(mixerSpeedLabel(1.25)).toBe("×1.25")
    expect(mixerSpeedLabel(null)).toBe("×1.00")
  })

  it("splits mixing, finishing and ready (named vs mystery brew) from the clock phase", () => {
    const mixer = makeOwnedMixerState(1, { active_mix: activeMix() })
    const mixing = buildMixerCardModel({
      slot: 1,
      mixer,
      phase: "mixing",
      remainingSeconds: 24.2,
      progress: 0.4,
      mix: makeMix({ remaining_seconds: 24 }),
    })
    expect(mixing.state).toBe("mixing")
    expect(mixing.remainingSeconds).toBe(25)
    expect(mixing.progress).toBe(0.4)
    expect(mixing.ariaLabel).toBe(
      "Mixer 1, mixing. Ready in 25 seconds. Open timer."
    )

    const finishing = buildMixerCardModel({
      slot: 1,
      mixer,
      phase: "finishing",
    })
    expect(finishing.state).toBe("finishing")
    expect(finishing.ariaLabel).toBe(
      "Mixer 1, finishing. Checking the brew. Open timer."
    )

    const readyMixer = makeOwnedMixerState(1, {
      active_mix: activeMix({ status: "ready", remaining_seconds: 0 }),
    })
    const unnamed = buildMixerCardModel({
      slot: 1,
      mixer: readyMixer,
      phase: "ready",
      mix: makeUnnamedMix(),
    })
    expect(unnamed.state).toBe("ready")
    expect(unnamed.mixName).toBeNull()
    expect(unnamed.ariaLabel).toBe(
      "Mixer 1, ready. Mystery brew. Open to collect."
    )

    const named = buildMixerCardModel({
      slot: 1,
      mixer: readyMixer,
      phase: "ready",
      mix: makeMix(),
    })
    expect(named.mixName).toBe("Sunlit Tonic")
    expect(named.ariaLabel).toBe(
      "Mixer 1, ready. Sunlit Tonic ×2. Open to collect."
    )
  })
})

describe("MixerSlotCard", () => {
  it("opens the unlock dialog from a locked card with its price", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const onUnlock = vi.fn()
    const model = buildMixerCardModel({
      slot: 2,
      mixer: makeLockedMixerState(2),
    })
    render(<MixerSlotCard model={model} onOpen={onOpen} onUnlock={onUnlock} />)
    const card = screen.getByRole("button", {
      name: "Mixer 2, locked. 800 coins to unlock.",
    })
    expect(card).toHaveTextContent("Unlock Mixer 2 — 800 coins")
    expect(card).toHaveClass("min-h-36")
    await user.click(card)
    expect(onUnlock).toHaveBeenCalledWith(2)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it("opens the mixer dialog for an idle slot and shows the timer while mixing", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const { rerender } = render(
      <MixerSlotCard
        model={buildMixerCardModel({ slot: 1, mixer: makeOwnedMixerState(1) })}
        onOpen={onOpen}
        onUnlock={vi.fn()}
      />
    )
    await user.click(
      screen.getByRole("button", {
        name: "Mixer 1, idle. Woody, ×1.00 speed. Open mixer.",
      })
    )
    expect(onOpen).toHaveBeenCalledWith(1)

    rerender(
      <MixerSlotCard
        model={buildMixerCardModel({
          slot: 1,
          mixer: makeOwnedMixerState(1, { active_mix: activeMix() }),
          phase: "mixing",
          remainingSeconds: 24,
          progress: 0.5,
          mix: makeMix(),
        })}
        onOpen={onOpen}
        onUnlock={vi.fn()}
      />
    )
    const card = screen.getByRole("button", {
      name: "Mixer 1, mixing. Ready in 24 seconds. Open timer.",
    })
    expect(card).toHaveAttribute("data-state", "mixing")
    expect(
      card.querySelector('[data-slot="mixer-card-timer"]')
    ).toHaveTextContent("00:24")
  })
})

describe("Inventory + shelf section cards", () => {
  it("summarises shelf usage and opens the inventory", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(
      <InventoryStationCard
        inventory={makeInventoryExport({ slots: makeSlots(10, 2) })}
        onOpen={onOpen}
      />
    )
    const card = screen.getByRole("button", {
      name: "Inventory, 2 of 10 slots used. Open shelves.",
    })
    expect(card).toHaveTextContent("2 of 10 slots used · 8 free")
    expect(card).toHaveTextContent("Glowing Dust ×4")
    expect(card).toHaveTextContent("Next shelf: 300 coins.")
    await user.click(card)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it("shows loading vs unavailable states without a dead click", () => {
    const onOpen = vi.fn()
    const { rerender } = render(
      <InventoryStationCard inventory={null} loading onOpen={onOpen} />
    )
    expect(
      screen.getByRole("button", { name: "Inventory, loading." })
    ).toBeInTheDocument()
    rerender(<InventoryStationCard inventory={null} onOpen={onOpen} />)
    expect(
      screen.getByRole("button", {
        name: "Inventory, status unavailable. Open shelves to retry.",
      })
    ).toBeInTheDocument()
  })

  it("renders an owned shelf section with 2×5 mini tiles and opens inventory at it", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(
      <ShelfSectionCard
        plan={FRESH_PLANS[0]}
        slots={makeSlots(10, 2)}
        onOpen={onOpen}
        onUnlock={vi.fn()}
      />
    )
    const card = screen.getByRole("button", {
      name: "Shelf 1, 2 of 10 slots used. Open shelves.",
    })
    expect(card).toHaveTextContent("2 of 10 slots used · 8 free")
    expect(
      card.querySelectorAll('span[aria-hidden="true"] > span')
    ).toHaveLength(10)
    await user.click(card)
    expect(onOpen).toHaveBeenCalledWith(1)
  })

  it("opens the shelf upgrade dialog from the next locked shelf and keeps later shelves dimmed", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const onUnlock = vi.fn()
    render(
      <>
        <ShelfSectionCard
          plan={FRESH_PLANS[1]}
          onOpen={onOpen}
          onUnlock={onUnlock}
        />
        <ShelfSectionCard
          plan={FRESH_PLANS[2]}
          onOpen={onOpen}
          onUnlock={onUnlock}
        />
      </>
    )
    const locked = screen.getByRole("button", {
      name: "Shelf 2, locked. 300 coins to unlock.",
    })
    expect(locked).toHaveTextContent("Unlock Shelf 2 — 300 coins")
    await user.click(locked)
    expect(onUnlock).toHaveBeenCalledWith(2)

    const dimmed = screen.getByRole("group", {
      name: "Shelf 3, locked. 600 coins to unlock.",
    })
    expect(dimmed).toHaveAttribute("data-state", "locked-dimmed")
    expect(dimmed).toHaveTextContent("Unlock Shelf 2 first")
    expect(
      screen.queryByRole("button", {
        name: "Shelf 3, locked. 600 coins to unlock.",
      })
    ).toBeNull()
  })

  it("offers Shelf 3 once Shelf 2 is owned", async () => {
    const user = userEvent.setup()
    const onUnlock = vi.fn()
    render(<ShelfSectionCard plan={OWNED_PLANS[2]} onUnlock={onUnlock} />)
    await user.click(
      screen.getByRole("button", {
        name: "Shelf 3, locked. 600 coins to unlock.",
      })
    )
    expect(onUnlock).toHaveBeenCalledWith(3)
  })

  it("enumerates all 4 shelves from planShelfBays with Shelf 4 dimmed (1,200) on a fresh account", () => {
    expect(FRESH_PLANS.map((plan) => plan.section)).toEqual([1, 2, 3, 4])
    render(
      <>
        {FRESH_PLANS.map((plan) => (
          <ShelfSectionCard key={plan.section} plan={plan} onOpen={vi.fn()} />
        ))}
      </>
    )
    expect(
      screen.getByRole("button", { name: "Shelf 1, 0 of 10 slots used. Open shelves." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Shelf 2, locked. 300 coins to unlock." })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Shelf 3, locked. 600 coins to unlock." })
    ).toHaveAttribute("data-state", "locked-dimmed")
    const shelf4 = screen.getByRole("group", {
      name: "Shelf 4, locked. 1,200 coins to unlock.",
    })
    expect(shelf4).toHaveAttribute("data-state", "locked-dimmed")
    expect(shelf4).toHaveTextContent("Unlock Shelf 3 first")
    expect(shelf4).toHaveTextContent("1,200")
  })

  it("offers Shelf 4 at 1,200 coins once Shelf 3 is owned, then shows it owned at 40 slots", async () => {
    const user = userEvent.setup()
    const onUnlock = vi.fn()
    const { unmount } = render(
      <ShelfSectionCard plan={THREE_OWNED_PLANS[3]} onUnlock={onUnlock} />
    )
    const unlock = screen.getByRole("button", {
      name: "Shelf 4, locked. 1,200 coins to unlock.",
    })
    expect(unlock).toHaveTextContent("Unlock Shelf 4 — 1,200 coins")
    await user.click(unlock)
    expect(onUnlock).toHaveBeenCalledWith(4)
    unmount()

    // 40 slots: Shelf 4 is owned with its own tiles (slots 31–40).
    expect(FULL_PLANS.every((plan) => plan.owned)).toBe(true)
    render(
      <ShelfSectionCard
        plan={FULL_PLANS[3]}
        slots={makeSlots(40, 31).slice(30)}
        onOpen={vi.fn()}
      />
    )
    const owned = screen.getByRole("button", {
      name: "Shelf 4, 1 of 10 slots used. Open shelves.",
    })
    expect(owned).toHaveTextContent("1 of 10 slots used · 9 free")
    expect(
      owned.querySelectorAll('span[aria-hidden="true"] > span')
    ).toHaveLength(10)
  })
})

describe("Market, chest, discoveries, notices and help cards", () => {
  it("shows market space usage, a pickup badge and opens the market", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const { rerender } = render(
      <MarketStationCard
        market={makeMarketExport({
          market_slots_used: 3,
          market_slots_total: 10,
        })}
        onOpen={onOpen}
      />
    )
    const card = screen.getByRole("button", {
      name: "Market stall. 3 of 10 stall spaces used. Open market.",
    })
    expect(card).toHaveTextContent("3 of 10 stall spaces used · 7 free")
    expect(card).not.toHaveTextContent("pickup notice")

    rerender(
      <MarketStationCard
        market={makeMarketExport({ market_slots_used: 3 })}
        pendingNotices={2}
        onOpen={onOpen}
      />
    )
    const withNotices = screen.getByRole("button", {
      name: "Market stall. 3 of 10 stall spaces used. 2 pickup notices. Open market.",
    })
    expect(withNotices).toHaveTextContent("2 pickup notices waiting")
    await user.click(withNotices)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it("never shows a balance on the chest card at rest", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(<ChestStationCard onOpen={onOpen} />)
    const card = screen.getByRole("button", {
      name: "Chest. Open to count your coins.",
    })
    expect(card).toHaveTextContent("Open chest")
    expect(card.textContent ?? "").not.toMatch(/\d/)
    await user.click(card)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it("uses singular/plural discovery counts with no denominator", () => {
    const { rerender } = render(
      <DiscoveriesStationCard count={1} onOpen={vi.fn()} />
    )
    const single = screen.getByRole("button", {
      name: "Discovery board. 1 discovery. Open discoveries.",
    })
    expect(single).toHaveTextContent("1 discovery")
    expect(single).toHaveTextContent(
      "Pinned recipe notes from your named brews."
    )
    rerender(<DiscoveriesStationCard count={3} onOpen={vi.fn()} />)
    expect(
      screen.getByRole("button", {
        name: "Discovery board. 3 discoveries. Open discoveries.",
      })
    ).toHaveTextContent("3 discoveries")
  })

  it("summarises pickup notices and help with 44 px CTAs", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    render(
      <>
        <NoticesStationCard pendingCount={2} onOpen={onOpen} />
        <HelpStationCard onOpen={onOpen} />
      </>
    )
    const notices = screen.getByRole("button", {
      name: "Pickup notices, 2 unread.",
    })
    expect(notices).toHaveTextContent("2 pickup notices waiting")
    expect(
      screen.getByRole("button", { name: "Help. Open how to play." })
    ).toHaveTextContent("Open help")
    await user.click(notices)
    expect(onOpen).toHaveBeenCalledTimes(1)

    render(<NoticesStationCard pendingCount={0} onOpen={onOpen} />)
    await user.click(
      screen.getByRole("button", { name: "Pickup notices. Open notices." })
    )
    expect(onOpen).toHaveBeenCalledTimes(2)
  })
})
