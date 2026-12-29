import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix, MixerState, SlotItem } from "@/api/types"
import { resetClock } from "@/lib/clock"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makeSlotItem,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { MixerCard } from "./MixerCard"
import type { MixerCardProps } from "./MixerCard"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

let http: InstalledFetchStub
let client: QueryClient

function fixtureSlots(): SlotItem[] {
  return [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 3 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 5 }),
    makeSlotItem({ slot_index: 3, material_id: 101, material_name: "Glowmoss", amount: 4 }),
    ...Array.from({ length: 7 }, (_, i) => anEmptySlotItem({ slot_index: i + 4 })),
  ]
}

function lockedSlots(): MixerState[] {
  return [makeLockedMixerState(2), makeLockedMixerState(3), makeLockedMixerState(4)]
}

function idleMixer(overrides: Partial<MixerState> = {}): MixerState {
  return makeOwnedMixerState(1, { mixer_id: 11, ...overrides })
}

interface ServerState {
  mixers: MixerState[]
  slots: SlotItem[]
  mixes: Mix[]
}

/** Stateful GET routes for the card's three queries; returns the mutable state. */
function stubServer(initial: Partial<ServerState> = {}): ServerState {
  const state: ServerState = {
    mixers: initial.mixers ?? [idleMixer(), ...lockedSlots()],
    slots: initial.slots ?? fixtureSlots(),
    mixes: initial.mixes ?? [],
  }
  http.stub.on("GET", "/mixers", () => reply.json({ mixers: state.mixers }))
  http.stub.on(
    "GET",
    "/inventory/export",
    () => reply.json(makeInventoryExport({ slots: state.slots }))
  )
  http.stub.on("GET", "/mixer", () => reply.json({ mixes: state.mixes }))
  return state
}

function renderCard(props: MixerCardProps = {}) {
  return render(
    <QueryClientProvider client={client}>
      <MixerCard {...props} />
    </QueryClientProvider>
  )
}

function well(letter: "A" | "B") {
  return screen.getByRole("region", { name: `Ingredient ${letter}` })
}

beforeEach(() => {
  toastSpy.mockReset()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0 } },
  })
  useAuthStore.setState({ token: "test-token", userId: 7 })
  resetGameStore()
})

afterEach(() => {
  http.restore()
  client.clear()
  useAuthStore.setState({ token: null })
  resetGameStore()
  resetClock()
})

describe("MixerCard", () => {
  it("drafts two wells through the picker, applies the same-ingredient 2× rule and starts the mix", async () => {
    const user = userEvent.setup()
    const state = stubServer()
    const onClose = vi.fn()
    const onBuyMixer = vi.fn()
    const onOpenMarket = vi.fn()
    http.stub.on("POST", "/mixer", () => {
      state.mixers = [
        idleMixer({
          active_mix: makeActiveMix({ mix_id: 601, status: "mixing", remaining_seconds: 30 }),
        }),
        ...lockedSlots(),
      ]
      state.mixes = [makeMix({ id: 601, mixer_id: 11, remaining_seconds: 30 })]
      return reply.json(makeMix({ id: 601, mixer_id: 11, remaining_seconds: 30 }))
    })
    renderCard({ onClose, onBuyMixer, onOpenMarket })

    // Title + tab + empty wells + disabled Start with a visible reason.
    expect(await screen.findByRole("heading", { name: /Mixer 1 · Woody/i })).toBeInTheDocument()
    const tabs = within(screen.getByRole("tablist", { name: "Mixer slots" })).getAllByRole("tab")
    expect(tabs).toHaveLength(4)
    expect(within(well("A")).getByRole("button", { name: /Drop or pick an ingredient/ })).toBeInTheDocument()
    expect(within(well("B")).getByRole("button", { name: /Drop or pick an ingredient/ })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Start mix" })).toBeDisabled()
    expect(screen.getByText("Add your first ingredient.")).toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Amount" })).not.toBeInTheDocument()

    // Fill Ingredient A from the picker dialog.
    await user.click(within(well("A")).getByRole("button", { name: /Drop or pick an ingredient/ }))
    const picker = await screen.findByRole("dialog")
    expect(within(picker).getByRole("heading", { name: "Add ingredient A" })).toBeInTheDocument()
    await user.click(await within(picker).findByRole("button", { name: "Pick Glowmoss, 7 owned" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(within(well("A")).getByRole("button", { name: "Change ingredient A: Glowmoss" })).toBeInTheDocument()
    expect(within(well("A")).getByText("Owned:")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Start mix" })).toBeDisabled()
    expect(screen.getByText("Add a second ingredient.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Max" })).toBeDisabled()

    // Fill Ingredient B with the same material → 2× helper and usage line.
    await user.click(within(well("B")).getByRole("button", { name: /Drop or pick an ingredient/ }))
    const pickerB = await screen.findByRole("dialog")
    expect(within(pickerB).getByText("Using the same ingredient twice? This uses 2× the amount.")).toBeInTheDocument()
    await user.click(
      await within(pickerB).findByRole("button", {
        name: "Pick Glowmoss, 7 owned, same as Ingredient A",
      })
    )
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(screen.getByText("Using the same ingredient twice? This uses 2× the amount.")).toBeInTheDocument()
    expect(screen.getByText("Uses 2 × Glowmoss")).toBeInTheDocument()
    expect(screen.getByText("Largest batch your shelves cover right now: 3.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Start mix" })).toBeEnabled()

    // Max jumps to 3 (floor(7 / 2)); the usage line doubles to 6.
    await user.click(screen.getByRole("button", { name: "Max" }))
    expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("3")
    expect(screen.getByText("Uses 6 × Glowmoss")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Max" })).toBeDisabled()

    await user.click(screen.getByRole("button", { name: "Start mix" }))
    await waitFor(() => expect(state.mixers[0].active_mix).not.toBeNull())

    expect(http.stub.calls("POST", "/mixer").map((call) => call.json)).toEqual([
      { first_ingredient_id: 101, second_ingredient_id: 101, amount: 3, mixer_id: 11 },
    ])
    expect(toastSpy).toHaveBeenCalledWith({ title: "Mixer 1 is brewing.", type: "success" })
    expect(useGameStore.getState().drafts[1]).toBeUndefined()
    // The card now mirrors the job (fallback until FE-4c plugs renderJob/jobSlot).
    expect(await screen.findByText("Mixing…")).toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Amount" })).not.toBeInTheDocument()
    expect(screen.getByRole("tab", { name: "Mixer 1, Woody, mixing" })).toHaveAttribute(
      "aria-selected",
      "true"
    )

    await user.click(screen.getByRole("button", { name: "Close mixer" }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onBuyMixer).not.toHaveBeenCalled()
    expect(onOpenMarket).not.toHaveBeenCalled()
  })

  it("renders jobSlot / renderJob for a busy or ready mixer instead of the draft", async () => {
    stubServer({
      mixers: [
        idleMixer({ active_mix: makeActiveMix({ mix_id: 501, status: "ready", remaining_seconds: 0 }) }),
        ...lockedSlots(),
      ],
      mixes: [makeMix({ id: 501, mixer_id: 11, material_name: "Sunlit Tonic", amount: 2 })],
    })

    const withSlot = renderCard({ jobSlot: <div data-testid="job-slot">FE-4c job UI</div> })
    expect(await screen.findByTestId("job-slot")).toHaveTextContent("FE-4c job UI")
    expect(screen.queryByRole("button", { name: /Drop or pick an ingredient/ })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Start mix" })).not.toBeInTheDocument()
    withSlot.unmount()

    const withRender = renderCard({
      jobSlot: <div data-testid="ignored-slot">ignored</div>,
      renderJob: (mixer, activeMix) => (
        <div data-testid="render-job">
          Mixer {mixer.slot} · mix {activeMix.mix_id}
        </div>
      ),
    })
    expect(await screen.findByTestId("render-job")).toHaveTextContent("Mixer 1 · mix 501")
    expect(screen.queryByTestId("ignored-slot")).not.toBeInTheDocument()
    withRender.unmount()

    renderCard()
    expect(await screen.findByText("Ready!")).toBeInTheDocument()
    expect(screen.getByText("Sunlit Tonic ×2 is ready to collect.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Start mix" })).not.toBeInTheDocument()
  })

  it("shows the locked panel with price and delegates the Unlock CTA to onBuyMixer", async () => {
    const user = userEvent.setup()
    stubServer({
      mixes: [
        makeMix({
          id: 801,
          mixer_id: null,
          material_name: "Legacy Tonic",
          amount: 2,
          remaining_seconds: 0,
        }),
      ],
    })
    const onBuyMixer = vi.fn()
    const view = renderCard({ onBuyMixer, onSlotChange: vi.fn() })

    // Legacy brews strip shows on the owned tab.
    const legacy = await screen.findByRole("region", { name: "Legacy brews" })
    expect(within(legacy).getByText(/Legacy Tonic/)).toBeInTheDocument()
    expect(within(legacy).getByText("Ready")).toBeInTheDocument()

    await user.click(screen.getByRole("tab", { name: "Mixer 2, locked, 800 coins to unlock" }))
    expect(await screen.findByRole("heading", { name: "Mixer 2 is locked" })).toBeInTheDocument()
    expect(screen.getByText("Price:")).toBeInTheDocument()
    expect(screen.getByText("800")).toBeInTheDocument()
    expect(screen.queryByRole("region", { name: "Legacy brews" })).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Start mix" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Unlock Mixer 2 — 800 coins" }))
    expect(onBuyMixer).toHaveBeenCalledWith(2)
    view.unmount()

    // Without onBuyMixer the price is still shown, but there is no buy button.
    renderCard({ slot: 3 })
    expect(await screen.findByRole("heading", { name: "Mixer 3 is locked" })).toBeInTheDocument()
    expect(screen.getByText("1,600")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Unlock Mixer 3/ })).not.toBeInTheDocument()
  })

  it("supports controlled slot/onSlotChange and uncontrolled tab switching through the game-store layer", async () => {
    const user = userEvent.setup()
    stubServer()
    const onSlotChange = vi.fn()
    const controlled = renderCard({ slot: 1, onSlotChange })
    await screen.findByRole("tab", { name: "Mixer 1, Woody, idle" })
    await user.click(screen.getByRole("tab", { name: "Mixer 4, locked, 3,200 coins to unlock" }))
    expect(onSlotChange).toHaveBeenCalledWith(4)
    // Controlled: the prop still pins the selection to slot 1.
    expect(screen.getByRole("tab", { name: "Mixer 1, Woody, idle" })).toHaveAttribute(
      "aria-selected",
      "true"
    )
    controlled.unmount()

    // Uncontrolled inside a `mixer` layer: switching keeps the original invoker.
    useGameStore.getState().openLayer({ kind: "mixer", slot: 1, invoker: "mixer-2" })
    renderCard({ onSlotChange })
    expect(await screen.findByRole("heading", { name: /Mixer 1 · Woody/i })).toBeInTheDocument()
    const panelBefore = document.querySelector('[data-slot="mixer-panel"]')
    expect(panelBefore).toHaveClass("animate-cf-rise")
    await user.click(screen.getByRole("tab", { name: "Mixer 3, locked, 1,600 coins to unlock" }))
    expect(document.querySelector('[data-slot="mixer-panel"]')).not.toBe(panelBefore)
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 3,
      invoker: "mixer-2",
    })
    expect(screen.getByRole("heading", { name: "Mixer 3" })).toBeInTheDocument()
    expect(onSlotChange).toHaveBeenLastCalledWith(3)
  })

  it("lets legacySlot / renderLegacy replace the built-in strip and shows renderUpgrade only while idle", async () => {
    const legacy = makeMix({ id: 802, mixer_id: null, material_name: "Old Brew", remaining_seconds: 12 })
    stubServer({ mixes: [legacy], mixers: [idleMixer(), ...lockedSlots()] })

    const withSlot = renderCard({
      legacySlot: <div data-testid="legacy-slot">Custom legacy slot</div>,
      renderUpgrade: (mixer) => <div data-testid="upgrade-row">Upgrade mixer {mixer.mixer_id}</div>,
    })
    expect(await screen.findByTestId("legacy-slot")).toHaveTextContent("Custom legacy slot")
    expect(screen.queryByRole("region", { name: "Legacy brews" })).not.toBeInTheDocument()
    expect(screen.getByTestId("upgrade-row")).toHaveTextContent("Upgrade mixer 11")

    // renderLegacy wins over legacySlot.
    withSlot.rerender(
      <QueryClientProvider client={client}>
        <MixerCard
          legacySlot={<div data-testid="legacy-slot">ignored</div>}
          renderLegacy={(mixes) => (
            <div data-testid="render-legacy">
              {mixes.length} legacy brews
            </div>
          )}
        />
      </QueryClientProvider>
    )
    expect(await screen.findByTestId("render-legacy")).toHaveTextContent("1 legacy brews")
    expect(screen.queryByTestId("legacy-slot")).not.toBeInTheDocument()
    withSlot.unmount()

    // Built-in fallback for a legacy brew that is still brewing.
    stubServer({ mixes: [legacy] })
    renderCard()
    const strip = await screen.findByRole("region", { name: "Legacy brews" })
    expect(within(strip).getByText("Old Brew")).toBeInTheDocument()
    expect(within(strip).getByText("Brewing")).toBeInTheDocument()
  })

  it("wires the picker's empty state to onOpenMarket and recovers from a mixers load error", async () => {
    const user = userEvent.setup()
    const onOpenMarket = vi.fn()
    stubServer({ slots: Array.from({ length: 10 }, (_, i) => anEmptySlotItem({ slot_index: i + 1 })) })
    const empty = renderCard({ onOpenMarket })
    await user.click(
      within(await screen.findByRole("region", { name: "Ingredient A" })).getByRole("button", {
        name: /Drop or pick an ingredient/,
      })
    )
    const picker = await screen.findByRole("dialog")
    expect(
      await within(picker).findByText("No ingredients yet. Visit the market to stock your shelves.")
    ).toBeInTheDocument()
    await user.click(within(picker).getByRole("button", { name: "Visit the market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    empty.unmount()

    // Fresh cache + routes: 404 on GET /mixers → inline error with Retry.
    client.clear()
    http.stub.reset()
    http.stub.on("GET", "/mixers", [
      reply.error(404, "not found"),
      reply.json(makeMixersResponse()),
    ])
    http.stub.on("GET", "/inventory/export", reply.json(makeInventoryExport({ slots: fixtureSlots() })))
    http.stub.on("GET", "/mixer", reply.json({ mixes: [] }))
    renderCard()
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent("The workshop lamp flickered. Nothing was lost — try again.")
    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }))
    expect(await screen.findByRole("tab", { name: "Mixer 1, Woody, idle" })).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})
