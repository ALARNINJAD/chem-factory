import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix, MixerSlot, MixerState, SlotItem } from "@/api/types"
import {
  resetAnnounceForTests,
  subscribeAnnounce,
} from "@/features/hub/a11y/announce"
import { resetClock } from "@/lib/clock"
import type { UpgradeTarget } from "@/lib/upgrades"
import { useAuthStore } from "@/stores/auth.store"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeMixerStateAtTier,
  makeOwnedMixerState,
  makePickResponse,
  makeProfile,
  makeSlotItem,
  makeUnnamedMix,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import { WorldMixerCloseUp } from "./WorldMixerCloseUp"
import type { WorldMixerCloseUpProps } from "./WorldMixerCloseUp"

const { toastSpy } = vi.hoisted(() => ({ toastSpy: vi.fn() }))
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

/* -------------------------------------------------------------------------- */
/* Harness                                                                    */
/* -------------------------------------------------------------------------- */

const T0 = Date.parse("2026-01-15T12:00:00.000Z")
const iso = (ms: number) => new Date(ms).toISOString()

let http: InstalledFetchStub
let client: QueryClient
let announcements: string[] = []
let unsubscribeAnnounce: (() => void) | null = null

interface ServerState {
  mixers: MixerState[]
  slots: SlotItem[]
  mixes: Mix[]
  balance: number
}

interface Handlers {
  onClose: ReturnType<typeof vi.fn<() => void>>
  onOpenUpgrade: ReturnType<typeof vi.fn<(target: UpgradeTarget) => void>>
  onOpenMarket: ReturnType<typeof vi.fn<(materialId?: number) => void>>
  onOpenChest: ReturnType<typeof vi.fn<() => void>>
}

/** Glowmoss 3 + 4 = 7 across two slots, Dewroot 5, Amber Sand 2 (favorite). */
function fixtureSlots(): SlotItem[] {
  return [
    makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 3 }),
    makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 5 }),
    makeSlotItem({ slot_index: 3, material_id: 101, material_name: "Glowmoss", amount: 4 }),
    makeSlotItem({ slot_index: 4, material_id: 103, material_name: "Amber Sand", amount: 2, favorite: true }),
    ...Array.from({ length: 6 }, (_, i) => anEmptySlotItem({ slot_index: i + 5 })),
  ]
}

function idleMixer(overrides: Partial<MixerState> = {}): MixerState {
  return makeOwnedMixerState(1, { mixer_id: 11, ...overrides })
}

function lockedSlots(): MixerState[] {
  return [makeLockedMixerState(2), makeLockedMixerState(3), makeLockedMixerState(4)]
}

function idleMixers(): MixerState[] {
  return [idleMixer(), ...lockedSlots()]
}

/** Mirrors the server's live countdown so clock sampling never drifts in tests. */
function liveRemaining(readyAt: string, remaining: number): number {
  if (!(remaining > 0)) return 0
  const ms = Date.parse(readyAt) - Date.now()
  return ms > 0 ? Math.ceil(ms / 1000) : 0
}

function stubServer(state: ServerState): void {
  http.stub.on("GET", "/user/profile", () =>
    reply.json(makeProfile({ balance: state.balance }))
  )
  http.stub.on("GET", "/inventory/export", () =>
    reply.json(makeInventoryExport({ slots: state.slots }))
  )
  http.stub.on("GET", "/market/export", () => reply.json(makeMarketExport()))
  http.stub.on("GET", "/mixers", () =>
    reply.json({
      mixers: state.mixers.map((mixer) =>
        mixer.active_mix
          ? {
              ...mixer,
              active_mix: {
                ...mixer.active_mix,
                remaining_seconds: liveRemaining(
                  mixer.active_mix.ready_at,
                  mixer.active_mix.remaining_seconds
                ),
              },
            }
          : mixer
      ),
    })
  )
  http.stub.on("GET", "/mixer", () =>
    reply.json({
      mixes: state.mixes.map((mix) => ({
        ...mix,
        remaining_seconds: liveRemaining(mix.ready_at, mix.remaining_seconds),
      })),
    })
  )
}

interface SetupOptions {
  slot?: MixerSlot
  balance?: number
  mixers?: MixerState[]
  slots?: SlotItem[]
  mixes?: Mix[]
  overrides?: Partial<WorldMixerCloseUpProps>
}

function setup(options: SetupOptions = {}) {
  const state: ServerState = {
    mixers: options.mixers ?? idleMixers(),
    slots: options.slots ?? fixtureSlots(),
    mixes: options.mixes ?? [],
    balance: options.balance ?? 500,
  }
  const slot: MixerSlot = options.slot ?? 1
  stubServer(state)
  const handlers: Handlers = {
    onClose: vi.fn<() => void>(),
    onOpenUpgrade: vi.fn<(target: UpgradeTarget) => void>(),
    onOpenMarket: vi.fn<(materialId?: number) => void>(),
    onOpenChest: vi.fn<() => void>(),
  }
  const tree = () => (
    <QueryClientProvider client={client}>
      <WorldMixerCloseUp
        slot={slot}
        inventory={makeInventoryExport({ slots: state.slots })}
        mixers={{ mixers: state.mixers }}
        mixes={{ mixes: state.mixes }}
        {...handlers}
        {...options.overrides}
      />
    </QueryClientProvider>
  )
  return { state, slot, handlers, tree }
}

async function renderMixer(options: SetupOptions = {}) {
  const harness = setup(options)
  const view = render(harness.tree())
  await waitFor(() =>
    expect(document.querySelector('[data-part="loading"]')).toBeNull()
  )
  return {
    ...view,
    ...harness,
    rerenderWithState: () => view.rerender(harness.tree()),
  }
}

/** Advances fake timers and flushes pending query microtasks. */
async function flush(advanceMs = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(advanceMs)
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 8; i++) await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    }
  })
}

function part<T extends HTMLElement = HTMLElement>(name: string): T | null {
  return document.querySelector<T>(`[data-part="${name}"]`)
}

function parts<T extends HTMLElement = HTMLElement>(name: string): T[] {
  return Array.from(document.querySelectorAll<T>(`[data-part="${name}"]`))
}

function wellTag(well: "a" | "b"): HTMLButtonElement {
  return document.querySelector<HTMLButtonElement>(
    `[data-part="well-tag"][data-well="${well}"]`
  ) as HTMLButtonElement
}

function root(): HTMLElement {
  return document.querySelector<HTMLElement>(
    '[data-slot="world-mixer-closeup"]'
  ) as HTMLElement
}

function deferred() {
  let resolve!: (value: StubReply) => void
  const promise = new Promise<StubReply>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

beforeEach(() => {
  toastSpy.mockReset()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0, gcTime: Number.POSITIVE_INFINITY },
    },
  })
  useAuthStore.setState({ token: "test-token", userId: 7 })
  resetGameStore()
  resetClock()
  announcements = []
  resetAnnounceForTests()
  unsubscribeAnnounce = subscribeAnnounce((message) => announcements.push(message))
})

afterEach(() => {
  unsubscribeAnnounce?.()
  resetAnnounceForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
  http.restore()
  client.clear()
  useAuthStore.setState({ token: null })
  resetGameStore()
  resetClock()
})

/* -------------------------------------------------------------------------- */
/* Loading & locked                                                           */
/* -------------------------------------------------------------------------- */

describe("WorldMixerCloseUp — loading & locked cauldrons", () => {
  it("shows the anchored loading pill, back chip and announcement while mixers are null", async () => {
    const user = userEvent.setup()
    // No session → the hub queries stay disabled, so `mixers: null` is loading.
    useAuthStore.setState({ token: null })
    const onClose = vi.fn()
    render(
      <QueryClientProvider client={client}>
        <WorldMixerCloseUp
          slot={1}
          inventory={null}
          mixers={null}
          mixes={null}
          onClose={onClose}
          onOpenUpgrade={vi.fn()}
        />
      </QueryClientProvider>
    )

    expect(root()).toHaveAttribute("data-slot-number", "1")
    expect(root()).toHaveAttribute("data-state", "loading")
    expect(root().className).toContain("pointer-events-none absolute inset-0 overflow-hidden")

    const loading = part("loading")!
    expect(loading).toHaveAttribute("role", "status")
    expect(loading).toHaveTextContent("Opening the cauldron…")
    expect(loading.closest('[data-world-spot="mixer:station"]')).not.toBeNull()
    expect(parts("well-tag")).toHaveLength(0)
    expect(part("lever-tag")).toBeNull()
    expect(part("unlock")).toBeNull()

    const back = screen.getByRole("button", { name: "Back to workshop" })
    expect(back).toHaveTextContent("Cauldron 1")
    await user.click(back)
    expect(onClose).toHaveBeenCalledTimes(1)

    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(2)
    expect(announcements).toEqual(["Opening the cauldron."])
  })

  it("shows the primary unlock tag for the next pedestal and opens the mixerSlot upgrade", async () => {
    const user = userEvent.setup()
    // Balance 500 < 800: still openable — the UpgradeDialog shows the shortfall.
    const { handlers } = await renderMixer({ slot: 2, balance: 500 })

    expect(root()).toHaveAttribute("data-state", "locked")
    expect(root()).toHaveAttribute("data-slot-number", "2")
    expect(parts("well-tag")).toHaveLength(0)
    expect(part("lever-tag")).toBeNull()
    expect(part("upgrade-tag")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()

    const unlock = part<HTMLButtonElement>("unlock")!
    expect(unlock).toHaveAttribute("data-slot", "world-tag")
    expect(unlock).toHaveAttribute("data-tone", "primary")
    expect(unlock).toHaveTextContent("Unlock mixer · 800 coins")
    expect(unlock).toHaveTextContent("Cauldron 2 is locked")
    expect(unlock).toHaveAccessibleName("Unlock Mixer 2 for 800 coins")
    expect(unlock.getAttribute("title")).toContain("Robots haul in a fresh cauldron")
    expect(unlock.closest('[data-world-spot="mixer:station"]')).not.toBeNull()
    expect(unlock).toBeEnabled()

    await user.click(unlock)
    expect(handlers.onOpenUpgrade).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenUpgrade).toHaveBeenCalledWith({
      kind: "mixerSlot",
      slot: 2,
    })
    expect(announcements).toEqual(["Cauldron 2 closeup."])
  })

  it("shows a readable dark-glass locked tag for a pedestal that is not next in line", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer({ slot: 3, balance: 5000 })

    const locked = part<HTMLButtonElement>("locked")!
    expect(part("unlock")).toBeNull()
    expect(locked).toBeDisabled()
    expect(locked).toHaveAttribute("data-tone", "default")
    expect(locked).toHaveTextContent("Locked · 1,600 coins")
    expect(locked).toHaveAccessibleName("Cauldron 3 locked, 1,600 coins")
    expect(locked).toHaveTextContent("Cauldron 3 is locked")

    // QA D4: solid dark-glass panel, full-opacity parchment text, brass cost
    // (never the low-opacity ghost/disabled fade).
    expect(locked.className).toContain("bg-cf-walnut/90")
    expect(locked.className).toContain("text-cf-parchment")
    expect(locked.className).toContain("border-solid")
    expect(locked.className).toContain("disabled:opacity-100")
    expect(locked.className).not.toContain("bg-cf-walnut/55")
    expect(locked.className).not.toContain("text-cf-parchment/75")
    expect(locked.className).not.toContain("disabled:opacity-55")
    expect(locked.className).not.toContain("border-dashed")
    const cost = locked.querySelector<HTMLElement>('[data-part="locked-cost"]')!
    expect(cost).toHaveTextContent("1,600 coins")
    expect(cost.className).toContain("text-cf-brass")
    const icon = locked.querySelector("svg")!
    expect(icon.getAttribute("class")).toContain("text-cf-brass")

    await user.click(locked)
    expect(handlers.onOpenUpgrade).not.toHaveBeenCalled()
  })
})

/* -------------------------------------------------------------------------- */
/* Idle: wells, picker & brew                                                 */
/* -------------------------------------------------------------------------- */

describe("WorldMixerCloseUp — idle cauldron, wells & picker", () => {
  it("renders the idle object tags in DOM order (well A, well B, lever, upgrade) with copy", async () => {
    await renderMixer()

    expect(root()).toHaveAttribute("data-state", "idle")
    const group = screen.getByRole("group", { name: "Cauldron 1 objects" })
    const tags = within(group).getAllByRole("button")
    expect(tags.map((tag) => tag.getAttribute("data-part"))).toEqual([
      "well-tag",
      "well-tag",
      "lever-tag",
      "upgrade-tag",
    ])

    const a = wellTag("a")
    expect(a).toHaveAttribute("data-filled", "false")
    expect(a).toHaveAttribute("data-tone", "ghost")
    expect(a).toHaveTextContent("＋ Ingredient A")
    expect(a).toHaveAccessibleName("Ingredient A: empty, pick an ingredient")
    expect(a).toHaveAttribute("aria-pressed", "false")
    expect(a.closest('[data-world-spot="mixer:well-a"]')).not.toBeNull()

    const b = wellTag("b")
    expect(b).toHaveTextContent("＋ Ingredient B")
    expect(b).toHaveAccessibleName("Ingredient B: empty, pick an ingredient")
    expect(b.closest('[data-world-spot="mixer:well-b"]')).not.toBeNull()

    const lever = part<HTMLButtonElement>("lever-tag")!
    expect(lever).toHaveAttribute("data-tone", "default")
    expect(lever).toHaveAttribute("data-can-start", "false")
    expect(lever).toHaveTextContent("Start brew")
    expect(lever).toHaveTextContent("Add your first ingredient.")
    expect(lever).toHaveAccessibleName("Start brew, Add your first ingredient.")
    expect(lever.closest('[data-world-spot="mixer:lever"]')).not.toBeNull()

    const upgrade = part<HTMLButtonElement>("upgrade-tag")!
    expect(upgrade).toHaveAttribute("data-state", "available")
    expect(upgrade).toHaveAttribute("data-tone", "default")
    expect(upgrade).toHaveTextContent("Tier Rocky · 200")
    expect(upgrade).toHaveAccessibleName("Tier Rocky · 200")
    expect(upgrade.getAttribute("title")).toBe("Upgrade to Rocky for 200 coins")
    expect(upgrade.closest('[data-world-spot="mixer:upgrade"]')).not.toBeNull()
    expect(upgrade).toBeEnabled()

    expect(part("legacy-tag")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(screen.getByRole("button", { name: "Back to workshop" })).toHaveTextContent(
      "Cauldron 1"
    )
    expect(announcements).toEqual(["Cauldron 1 closeup."])
  })

  it("fills well A from the anchored picker (favorites first, owned aggregated) and closes on pick", async () => {
    const user = userEvent.setup()
    await renderMixer()

    await user.click(wellTag("a"))
    const dialog = screen.getByRole("dialog", { name: "Ingredient A picker" })
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveTextContent("Ingredient A")
    expect(document.querySelector('[data-world-spot="mixer:well-a-pop"]')).not.toBeNull()
    // 3 materials → no filter input.
    expect(part("picker-filter")).toBeNull()

    const rows = parts<HTMLButtonElement>("picker-row")
    expect(rows.map((row) => row.getAttribute("data-material-id"))).toEqual([
      "103",
      "102",
      "101",
    ])
    expect(rows[0]).toHaveAttribute("data-favorite", "true")
    expect(rows[0].querySelector('[data-part="favorite-mark"]')).not.toBeNull()
    expect(rows[0]).toHaveAccessibleName("Pick Amber Sand, 2 owned, favorite")
    expect(rows[1]).toHaveAccessibleName("Pick Dewroot, 5 owned")
    expect(rows[2]).toHaveAccessibleName("Pick Glowmoss, 7 owned")
    expect(rows[2]).toHaveTextContent("7 owned")
    for (const row of rows) {
      expect(row.className).toContain("min-h-11")
      expect(row.className).toContain("focus-visible:outline-cf-brass")
    }

    await user.click(rows[2])
    expect(useGameStore.getState().drafts[1]).toEqual({ a: 101, b: null, amount: 1 })
    expect(screen.queryByRole("dialog")).toBeNull()

    const filled = wellTag("a")
    expect(filled).toHaveAttribute("data-filled", "true")
    expect(filled).toHaveAttribute("data-tone", "default")
    expect(filled).toHaveTextContent("Glowmoss")
    expect(filled).toHaveTextContent("Owned 7")
    expect(filled).toHaveAccessibleName("Ingredient A: Glowmoss, 7 owned")
    expect(filled).toHaveAttribute("aria-pressed", "false")
    expect(filled.querySelector('[data-slot="logo-badge"]')).not.toBeNull()

    // Re-opening marks the material "In A" and offers "Clear well".
    await user.click(filled)
    const reopened = screen.getByRole("dialog", { name: "Ingredient A picker" })
    expect(reopened).toHaveTextContent("Ingredient A · Glowmoss")
    const glow = document.querySelector<HTMLButtonElement>(
      '[data-part="picker-row"][data-material-id="101"]'
    )!
    expect(glow).toHaveAccessibleName(
      "Pick Glowmoss, 7 owned, in Ingredient A"
    )
    expect(within(glow).getByText("In A")).toHaveAttribute("data-part", "marker")
    expect(glow).toHaveAttribute("data-current", "true")
    expect(within(reopened).getByRole("button", { name: "Clear well" })).toBeInTheDocument()

    // Clicking the same tag toggles the popover closed.
    await user.click(wellTag("a"))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("fills well B, marks the shared ingredient and doubles the caption and usage", async () => {
    const user = userEvent.setup()
    await renderMixer()

    await user.click(wellTag("a"))
    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="picker-row"][data-material-id="101"]'
      )!
    )
    await user.click(wellTag("b"))
    const dialog = screen.getByRole("dialog", { name: "Ingredient B picker" })
    expect(dialog).toHaveFocus()
    expect(part("same-ingredient-helper")).toHaveTextContent(
      "Using the same ingredient twice? This uses 2× the amount."
    )

    const glow = document.querySelector<HTMLButtonElement>(
      '[data-part="picker-row"][data-material-id="101"]'
    )!
    expect(glow).toHaveAccessibleName(
      "Pick Glowmoss, 7 owned, in Ingredient A"
    )
    expect(within(glow).getByText("In A")).toBeInTheDocument()

    await user.click(glow)
    expect(useGameStore.getState().drafts[1]).toEqual({ a: 101, b: 101, amount: 1 })
    expect(screen.queryByRole("dialog")).toBeNull()

    for (const well of ["a", "b"] as const) {
      const tag = wellTag(well)
      expect(tag).toHaveTextContent("Glowmoss")
      expect(tag).toHaveTextContent("Owned 7 · ×2")
      expect(tag).toHaveAttribute("data-tone", "default")
    }
    expect(wellTag("a")).toHaveAccessibleName(
      "Ingredient A: Glowmoss, 7 owned, same as Ingredient B"
    )

    const lever = part<HTMLButtonElement>("lever-tag")!
    expect(lever).toHaveAttribute("data-can-start", "true")
    expect(lever).toHaveAttribute("data-tone", "primary")
    expect(lever).toHaveTextContent("×1")
    expect(lever).toHaveAccessibleName("Start brew, ×1")
    expect(lever.getAttribute("title")).toBeNull()
  })

  it("keeps only one popover open at a time: same tag toggles, another tag swaps", async () => {
    const user = userEvent.setup()
    await renderMixer()

    await user.click(wellTag("a"))
    expect(screen.getByRole("dialog", { name: "Ingredient A picker" })).toBeInTheDocument()

    await user.click(part<HTMLButtonElement>("lever-tag")!)
    expect(screen.getAllByRole("dialog")).toHaveLength(1)
    expect(screen.getByRole("dialog", { name: "Start brew" })).toHaveFocus()
    expect(wellTag("a")).toHaveAttribute("aria-pressed", "false")
    expect(part("lever-tag")).toHaveAttribute("aria-pressed", "true")
    expect(part("lever-tag")).toHaveAttribute("data-tone", "selected")

    await user.click(part<HTMLButtonElement>("lever-tag")!)
    expect(screen.queryByRole("dialog")).toBeNull()

    await user.click(wellTag("b"))
    expect(screen.getByRole("dialog", { name: "Ingredient B picker" })).toBeInTheDocument()
    await user.click(
      screen.getByRole("button", { name: "Close Ingredient B picker" })
    )
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("clears a filled well from the picker footer and keeps the picker open", async () => {
    const user = userEvent.setup()
    await renderMixer()
    await user.click(wellTag("a"))
    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="picker-row"][data-material-id="101"]'
      )!
    )
    expect(wellTag("a")).toHaveTextContent("Glowmoss")

    await user.click(wellTag("a"))
    await user.click(screen.getByRole("button", { name: "Clear well" }))

    expect(useGameStore.getState().drafts[1]).toEqual({ a: null, b: null, amount: 1 })
    const dialog = screen.getByRole("dialog", { name: "Ingredient A picker" })
    expect(dialog).not.toHaveTextContent("Ingredient A · Glowmoss")
    expect(part("clear-well")).toBeNull()
    // The picker is still open → the well tag shows its selected tone.
    expect(wellTag("a")).toHaveAttribute("data-tone", "selected")
    expect(wellTag("a")).toHaveAttribute("data-filled", "false")
    expect(wellTag("a")).toHaveTextContent("＋ Ingredient A")

    // Closing the picker returns the empty tag to its ghost tone.
    await user.click(screen.getByRole("button", { name: "Close Ingredient A picker" }))
    expect(wellTag("a")).toHaveAttribute("data-tone", "ghost")
    expect(wellTag("a")).toHaveAttribute("aria-pressed", "false")
  })

  it("keeps a stale drafted ingredient clearable when it is no longer on the shelves", async () => {
    const user = userEvent.setup()
    useGameStore.getState().setDraft(1, { a: 999, b: null, amount: 1 })
    await renderMixer()

    const a = wellTag("a")
    expect(a).toHaveAttribute("data-filled", "true")
    expect(a).toHaveTextContent("Missing ingredient")
    expect(a).toHaveTextContent("Not on your shelves")
    expect(a).toHaveAccessibleName(
      "Ingredient A: Missing ingredient, 0 owned, not on your shelves"
    )

    await user.click(a)
    expect(screen.getByRole("dialog", { name: "Ingredient A picker" })).toBeInTheDocument()
    expect(part("clear-well")).not.toBeNull()
    await user.click(screen.getByRole("button", { name: "Clear well" }))
    expect(useGameStore.getState().drafts[1]?.a).toBeNull()
    expect(wellTag("a")).toHaveTextContent("＋ Ingredient A")
    expect(wellTag("a")).toHaveAttribute("data-filled", "false")
  })

  it("shows the bare-shelves state with a 'Visit the market' shortcut", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer({
      slots: Array.from({ length: 10 }, (_, i) => anEmptySlotItem({ slot_index: i + 1 })),
    })

    await user.click(wellTag("a"))
    const dialog = screen.getByRole("dialog", { name: "Ingredient A picker" })
    expect(dialog).toHaveTextContent("Your shelves are bare.")
    expect(parts("picker-row")).toHaveLength(0)
    expect(part("picker-filter")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Visit the market" }))
    expect(handlers.onOpenMarket).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenMarket).toHaveBeenCalledWith()
  })

  it("filters long material lists (more than 8 materials) with a text input", async () => {
    const user = userEvent.setup()
    const slots = Array.from({ length: 10 }, (_, i) =>
      makeSlotItem({
        slot_index: i + 1,
        material_id: 201 + i,
        material_name: `Herb ${String.fromCharCode(65 + i)}`,
        amount: 2,
      })
    )
    await renderMixer({ slots })

    await user.click(wellTag("a"))
    expect(parts("picker-row")).toHaveLength(10)
    const filter = screen.getByLabelText("Filter ingredients")
    expect(filter).toHaveAttribute("data-part", "picker-filter")

    await user.type(filter, "herb c")
    expect(parts("picker-row")).toHaveLength(1)
    expect(part("picker-row")).toHaveTextContent("Herb C")

    await user.clear(filter)
    await user.type(filter, "zzz")
    expect(parts("picker-row")).toHaveLength(0)
    expect(part("picker-no-results")).toHaveTextContent(
      "No ingredients match “zzz”."
    )

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(parts("picker-row")).toHaveLength(10)
    expect(filter).toHaveValue("")
  })
})

describe("WorldMixerCloseUp — start brew popover", () => {
  it("shows usage, stepper bounds, Max, coverable hint and the shortfall reason; Max enables Start", async () => {
    const user = userEvent.setup()
    // Dewroot 3, Glowmoss 7 → maxMix = min(5? no) = 3 for { Dewroot, Glowmoss }.
    const slots: SlotItem[] = [
      makeSlotItem({ slot_index: 1, material_id: 101, material_name: "Glowmoss", amount: 3 }),
      makeSlotItem({ slot_index: 2, material_id: 102, material_name: "Dewroot", amount: 3 }),
      makeSlotItem({ slot_index: 3, material_id: 101, material_name: "Glowmoss", amount: 4 }),
      ...Array.from({ length: 7 }, (_, i) => anEmptySlotItem({ slot_index: i + 4 })),
    ]
    // Dewroot in A (id 102), Glowmoss in B (id 101), asking for 4 > maxMix 3.
    useGameStore.getState().setDraft(1, { a: 102, b: 101, amount: 4 })
    await renderMixer({ slots })

    const lever = part<HTMLButtonElement>("lever-tag")!
    expect(lever).toHaveAttribute("data-can-start", "false")
    expect(lever).toHaveAttribute("data-tone", "default")
    expect(lever).toHaveTextContent("You only have 3 of Dewroot.")
    expect(lever).toHaveAccessibleName("Start brew, You only have 3 of Dewroot.")
    expect(lever.getAttribute("title")).toBe("You only have 3 of Dewroot.")

    await user.click(lever)
    const dialog = screen.getByRole("dialog", { name: "Start brew" })
    expect(dialog).toHaveFocus()
    expect(document.querySelector('[data-world-spot="mixer:lever-pop"]')).not.toBeNull()
    expect(part("usage")).toHaveTextContent("Uses 4 × Dewroot and 4 × Glowmoss")
    expect(part("max-hint")).toHaveTextContent("Shelves cover up to 3.")

    const amountInput = screen.getByRole("textbox", { name: "Amount" })
    expect(amountInput).toHaveValue("4")
    expect(screen.getByRole("group", { name: "Amount" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Increase amount" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Decrease amount" })).toBeEnabled()
    const max = screen.getByRole("button", { name: "Max" })
    expect(max).toBeEnabled()
    expect(max.className).toContain("min-h-11")

    const reason = part("disabled-reason")!
    expect(reason).toHaveTextContent("You only have 3 of Dewroot.")
    const start = screen.getByRole("button", { name: "Start brew" })
    expect(start).toBeDisabled()
    expect(start).toHaveAttribute("aria-describedby", reason.id)
    expect(start.className).toContain("min-h-11")
    expect(part("mixer-brew-error")).toBeNull()

    // Max jumps to the coverable batch (3): shortfall clears and Start enables.
    await user.click(max)
    expect(amountInput).toHaveValue("3")
    expect(part("usage")).toHaveTextContent("Uses 3 × Dewroot and 3 × Glowmoss")
    expect(part("disabled-reason")).toBeNull()
    expect(screen.getByRole("button", { name: "Start brew" })).toBeEnabled()
    expect(screen.getByRole("button", { name: "Max" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Increase amount" })).toBeDisabled()
    expect(useGameStore.getState().drafts[1]?.amount).toBe(3)

    await user.click(screen.getByRole("button", { name: "Decrease amount" }))
    expect(amountInput).toHaveValue("2")
    expect(part("usage")).toHaveTextContent("Uses 2 × Dewroot and 2 × Glowmoss")
    expect(useGameStore.getState().drafts[1]?.amount).toBe(2)
    await user.click(screen.getByRole("button", { name: "Increase amount" }))
    expect(amountInput).toHaveValue("3")
    expect(useGameStore.getState().drafts[1]?.amount).toBe(3)
  })

  it("disables Start with 'Add a second ingredient.' until both wells are filled", async () => {
    const user = userEvent.setup()
    useGameStore.getState().setDraft(1, { a: 102, b: null, amount: 1 })
    await renderMixer()

    await user.click(wellTag("b"))
    await user.click(
      document.querySelector<HTMLButtonElement>(
        '[data-part="picker-row"][data-material-id="101"]'
      )!
    )
    await user.click(part<HTMLButtonElement>("lever-tag")!)
    expect(part("usage")).toHaveTextContent("Uses 1 × Dewroot and 1 × Glowmoss")
    expect(part("max-hint")).toHaveTextContent("Shelves cover up to 5.")
    expect(screen.getByRole("button", { name: "Start brew" })).toBeEnabled()
    expect(part("disabled-reason")).toBeNull()
  })

  it("starts the brew with normalized ingredient order + amount, toasts, closes the popover and shows the brewing tag", async () => {
    const user = userEvent.setup()
    const readyAt = iso(Date.now() + 30_000)
    const harness = setup()
    const { state } = harness
    http.stub.on("POST", "/mixer", (request) => {
      const mix = makeMix({
        id: 601,
        mixer_id: 11,
        material_name: "Sunlit Tonic",
        amount: 2,
        ready_at: readyAt,
        remaining_seconds: 30,
        duration_seconds: 30,
      })
      state.mixers = [
        idleMixer({
          active_mix: makeActiveMix({
            mix_id: 601,
            status: "mixing",
            ready_at: readyAt,
            remaining_seconds: 30,
          }),
        }),
        ...lockedSlots(),
      ]
      state.mixes = [mix]
      return reply.json({ ...mix, request: request.json })
    })
    // Dewroot in A (102), Glowmoss in B (101): the request must be sorted 101, 102.
    useGameStore.getState().setDraft(1, { a: 102, b: 101, amount: 1 })
    const view = render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    await user.click(part<HTMLButtonElement>("lever-tag")!)
    await user.click(screen.getByRole("button", { name: "Increase amount" }))
    expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("2")
    expect(part("usage")).toHaveTextContent("Uses 2 × Dewroot and 2 × Glowmoss")

    await user.click(
      within(screen.getByRole("dialog", { name: "Start brew" })).getByRole(
        "button",
        { name: "Start brew" }
      )
    )

    await waitFor(() => expect(http.stub.calls("POST", "/mixer")).toHaveLength(1))
    expect(http.stub.calls("POST", "/mixer")[0].json).toEqual({
      first_ingredient_id: 101,
      second_ingredient_id: 102,
      amount: 2,
      mixer_id: 11,
    })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Mixer 1 is brewing.",
      type: "success",
    })
    expect(useGameStore.getState().drafts[1]).toBeUndefined()
    expect(screen.queryByRole("dialog")).toBeNull()

    // The hook cache refetch flips the close-up to mixing: wells/lever
    // disappear, the brewing pill replaces them (the host then re-renders
    // with the refreshed `mixes` prop, resolving the brew name).
    await waitFor(() => expect(part("brewing-tag")).not.toBeNull())
    expect(root()).toHaveAttribute("data-state", "mixing")
    expect(part("brewing-tag")).toHaveAttribute("data-phase", "mixing")
    expect(part("brewing-label")).toHaveTextContent("Brewing… 00:30")
    view.rerender(harness.tree())
    expect(part("brewing-label")).toHaveTextContent("Brewing Sunlit Tonic · 00:30")
    expect(screen.getByRole("progressbar", { name: "Brew progress" })).toHaveAttribute(
      "aria-valuenow",
      "0"
    )
    expect(parts("well-tag")).toHaveLength(0)
    expect(part("lever-tag")).toBeNull()
    expect(part("result-tag")).toBeNull()
    expect(part("brewing-tag")!.closest('[data-world-spot="mixer:result"]')).not.toBeNull()

    // The tier rune stays visible but explains why it is blocked while busy.
    const upgrade = part<HTMLButtonElement>("upgrade-tag")!
    expect(upgrade).toBeDisabled()
    expect(upgrade).toHaveAttribute("data-state", "blocked")
    expect(upgrade).toHaveAttribute("data-tone", "ghost")
    expect(upgrade).toHaveTextContent("Tier Rocky · 200")
    expect(upgrade).toHaveTextContent("Finish or collect the current brew first.")
    expect(upgrade.getAttribute("title")).toBe("Finish or collect the current brew first.")
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
  })

  it("shows the start error inline (AlertBanner), keeps the draft and dismisses via clearError", async () => {
    const user = userEvent.setup()
    http.stub.on("POST", "/mixer", () =>
      reply.error(409, "insufficient items")
    )
    useGameStore.getState().setDraft(1, { a: 102, b: 101, amount: 1 })
    await renderMixer()

    await user.click(part<HTMLButtonElement>("lever-tag")!)
    await user.click(
      within(screen.getByRole("dialog", { name: "Start brew" })).getByRole(
        "button",
        { name: "Start brew" }
      )
    )

    const alert = await screen.findByRole("alert")
    expect(alert).toHaveAttribute("data-slot", "mixer-brew-error")
    expect(alert).toHaveTextContent(
      "You don't have enough of that ingredient for this mix."
    )
    expect(alert).toHaveTextContent(
      "Your shelves changed — lower the amount and try again."
    )
    expect(useGameStore.getState().drafts[1]).toEqual({ a: 102, b: 101, amount: 1 })
    expect(screen.getByRole("dialog", { name: "Start brew" })).toBeInTheDocument()

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start brew" })).toBeEnabled()
    )
    const dismiss = screen.getByRole("button", { name: "Dismiss" })
    expect(dismiss.className).toContain("min-h-11")
    await user.click(dismiss)
    expect(part("mixer-brew-error")).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})

/* -------------------------------------------------------------------------- */
/* Mixing & ready                                                             */
/* -------------------------------------------------------------------------- */

describe("WorldMixerCloseUp — mixing & ready", () => {
  it("counts down the brewing pill, then shows Finishing… while the server confirms", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(T0)
    // The first confirmation check fails; the manual Retry fires a second one.
    const secondCheck = deferred()
    http.stub.on("POST", "/mixer/check", [
      reply.error(500, "server error"),
      () => secondCheck.promise,
    ])

    const readyAt = iso(T0 + 12_000)
    const harness = setup({
      mixers: [
        idleMixer({
          active_mix: makeActiveMix({
            mix_id: 501,
            status: "mixing",
            ready_at: readyAt,
            remaining_seconds: 12,
          }),
        }),
        ...lockedSlots(),
      ],
      mixes: [
        makeMix({
          id: 501,
          mixer_id: 11,
          material_name: "Sunlit Tonic",
          amount: 2,
          ready_at: readyAt,
          remaining_seconds: 12,
          duration_seconds: 30,
        }),
      ],
    })
    render(harness.tree())
    await flush(0)

    expect(root()).toHaveAttribute("data-state", "mixing")
    expect(part("brewing-tag")).toHaveAttribute("data-phase", "mixing")
    expect(part("brewing-label")).toHaveTextContent("Brewing Sunlit Tonic · 00:12")
    expect(screen.getByRole("progressbar", { name: "Brew progress" })).toHaveAttribute(
      "aria-valuenow",
      "60"
    )
    expect(parts("well-tag")).toHaveLength(0)
    expect(part("lever-tag")).toBeNull()
    expect(part("result-tag")).toBeNull()
    expect(announcements).toEqual(["Cauldron 1 closeup."])

    await flush(2000)
    expect(part("brewing-label")).toHaveTextContent("Brewing Sunlit Tonic · 00:10")
    expect(screen.getByRole("progressbar", { name: "Brew progress" })).toHaveAttribute(
      "aria-valuenow",
      "67"
    )
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)

    // Crossing ready_at → local phase "finishing" (never Ready without server confirmation).
    await flush(10_000)
    expect(part("brewing-tag")).toHaveAttribute("data-phase", "finishing")
    expect(part("brewing-label")).toHaveTextContent("Finishing…")
    expect(root()).toHaveAttribute("data-state", "finishing")
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
    expect(http.stub.calls("POST", "/mixer/check")[0].json).toEqual({ id: 501 })
    expect(screen.queryByRole("button", { name: /Pick up/ })).toBeNull()

    // A failed check keeps "Finishing…" (never Ready without confirmation) and
    // offers a 44 px Retry that fires the check again.
    expect(part("brewing-check-failed")).toHaveTextContent("Couldn’t confirm yet.")
    const retry = part<HTMLButtonElement>("brewing-retry")!
    expect(retry).toHaveAccessibleName("Retry")
    expect(retry.className).toContain("min-h-11")
    fireEvent.click(retry)
    await flush(0)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(part("brewing-retry")).toBeNull()
    expect(part("brewing-label")).toHaveTextContent("Finishing…")
    expect(root()).toHaveAttribute("data-state", "finishing")
  })

  it("shows the named ready result tag, opens the anchored result popover and picks up the brew", async () => {
    const user = userEvent.setup()
    const harness = setup({
      mixers: [
        idleMixer({
          active_mix: makeActiveMix({ mix_id: 501, status: "ready", remaining_seconds: 0 }),
        }),
        ...lockedSlots(),
      ],
      mixes: [
        makeMix({
          id: 501,
          mixer_id: 11,
          material_name: "Sunlit Tonic",
          amount: 2,
          material_price: 25,
          material_type: "liquid",
          first_ingredient_name: "Glowing Dust",
          second_ingredient_name: "Fizzy Tonic",
        }),
      ],
    })
    const { state } = harness
    http.stub.on("PATCH", "/mixer", () => {
      state.mixers = idleMixers()
      state.mixes = []
      return reply.json(makePickResponse({ is_picked: true, is_new: false }))
    })
    render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    expect(root()).toHaveAttribute("data-state", "ready")
    const result = part<HTMLButtonElement>("result-tag")!
    expect(result).toHaveAttribute("data-state", "named")
    expect(result).toHaveAttribute("data-mix-id", "501")
    expect(result).toHaveAttribute("data-tone", "primary")
    expect(result).toHaveTextContent("Sunlit Tonic")
    expect(result).toHaveTextContent("Ready · ×2")
    expect(result).toHaveAccessibleName("Ready: Sunlit Tonic, ×2")
    expect(result.querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(result.closest('[data-world-spot="mixer:result"]')).not.toBeNull()
    expect(result).toHaveAttribute("aria-pressed", "false")
    expect(parts("well-tag")).toHaveLength(0)
    expect(part("lever-tag")).toBeNull()
    expect(part("brewing-tag")).toBeNull()
    expect(screen.queryByRole("dialog")).toBeNull()

    await user.click(result)
    const dialog = screen.getByRole("dialog", { name: "Ready brew: Sunlit Tonic" })
    expect(dialog).toHaveFocus()
    expect(document.querySelector('[data-world-spot="mixer:result-pop"]')).not.toBeNull()
    expect(part("result-name")).toHaveTextContent("Sunlit Tonic")
    expect(part("result-meta")).toHaveTextContent(
      "Liquid · Glowing Dust + Fizzy Tonic · ×2 · 25 coins each"
    )
    expect(dialog.querySelector('[data-slot="container-preview"]')).not.toBeNull()
    expect(part("result-tag")).toHaveAttribute("data-tone", "selected")
    expect(part("result-tag")).toHaveAttribute("aria-pressed", "true")

    const pickUp = screen.getByRole("button", { name: "Pick up" })
    expect(pickUp).toBeEnabled()
    expect(pickUp.className).toContain("min-h-11")
    await user.click(pickUp)

    await waitFor(() => expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1))
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 501 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 2 × Sunlit Tonic.",
      type: "success",
    })
    // The picked brew disappears → popover closes and the idle objects return.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(root()).toHaveAttribute("data-state", "idle")
    await waitFor(() => expect(parts("well-tag")).toHaveLength(2))
    expect(part("lever-tag")).not.toBeNull()
    expect(part("result-tag")).toBeNull()
  })

  it("shows the full-shelves pick feedback with an 'Open market' action and keeps the result popover open", async () => {
    const user = userEvent.setup()
    http.stub.on("PATCH", "/mixer", () => reply.error(409, "inventory full"))
    const harness = setup({
      mixers: [
        idleMixer({
          active_mix: makeActiveMix({ mix_id: 501, status: "ready", remaining_seconds: 0 }),
        }),
        ...lockedSlots(),
      ],
      mixes: [makeMix({ id: 501, mixer_id: 11, material_name: "Sunlit Tonic", amount: 2 })],
    })
    render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    await user.click(part<HTMLButtonElement>("result-tag")!)
    await user.click(screen.getByRole("button", { name: "Pick up" }))

    const feedback = await waitFor(() => {
      const node = document.querySelector<HTMLElement>(
        '[data-slot="mixer-pick-feedback"]'
      )
      expect(node).not.toBeNull()
      return node as HTMLElement
    })
    expect(feedback).toHaveAttribute("data-kind", "inventory-full")
    expect(feedback).toHaveAttribute("role", "alert")
    expect(feedback).toHaveTextContent(
      "Your shelves are full — sell something or unlock a shelf."
    )
    expect(feedback).toHaveTextContent(
      "Nothing was picked up — your brew stays ready in the cauldron."
    )
    expect(part("result-tag")).not.toBeNull()
    expect(screen.getByRole("dialog", { name: "Ready brew: Sunlit Tonic" })).toBeInTheDocument()

    await user.click(within(feedback).getByRole("button", { name: "Open market" }))
    expect(harness.handlers.onOpenMarket).toHaveBeenCalledTimes(1)
    expect(harness.handlers.onOpenMarket).toHaveBeenCalledWith()
  })

  it("opens the naming layer from an unnamed ready brew's 'Name & pick up'", async () => {
    const user = userEvent.setup()
    const harness = setup({
      slot: 3,
      mixers: [
        makeOwnedMixerState(1),
        makeLockedMixerState(2),
        makeOwnedMixerState(3, {
          mixer_id: 13,
          active_mix: makeActiveMix({ mix_id: 502, status: "ready", remaining_seconds: 0 }),
        }),
        makeLockedMixerState(4),
      ],
      mixes: [makeUnnamedMix({ id: 502, mixer_id: 13, amount: 2 })],
    })
    render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    const result = part<HTMLButtonElement>("result-tag")!
    expect(result).toHaveAttribute("data-state", "unnamed")
    expect(result).toHaveAttribute("data-mix-id", "502")
    expect(result).toHaveAttribute("data-tone", "primary")
    expect(result).toHaveTextContent("Mystery brew · Ready")
    expect(result).toHaveAccessibleName("Mystery brew ready, ×2")

    await user.click(result)
    const dialog = screen.getByRole("dialog", { name: "New material" })
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveTextContent("A new material!")
    expect(dialog).toHaveTextContent("Something new is bubbling.")
    expect(part("mystery-vessel")).not.toBeNull()
    expect(part("mystery-amount")).toHaveTextContent("Mystery brew ×2")
    expect(part("naming-note")).toHaveTextContent(
      "Naming doesn't free the cauldron until you pick it up."
    )
    expect(screen.queryByRole("button", { name: "Pick up" })).toBeNull()
    expect(part("pick-up")).toBeNull()

    const nameAndPickUp = screen.getByRole("button", { name: "Name & pick up" })
    expect(nameAndPickUp.className).toContain("min-h-11")
    await user.click(nameAndPickUp)

    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 502,
      mode: "pick",
      invoker: "mixer-3",
    })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(0)
  })

  it("renders a subtle disabled 'Ready' tag while the mix row is still loading, then the named tag", async () => {
    const harness = setup({
      mixers: [
        idleMixer({
          active_mix: makeActiveMix({ mix_id: 501, status: "ready", remaining_seconds: 0 }),
        }),
        ...lockedSlots(),
      ],
      mixes: [],
    })
    const view = render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    expect(root()).toHaveAttribute("data-state", "ready")
    const loading = part<HTMLButtonElement>("result-tag")!
    expect(loading).toHaveAttribute("data-state", "loading")
    expect(loading).toHaveAttribute("data-tone", "ghost")
    expect(loading).toBeDisabled()
    expect(loading).toHaveTextContent("Ready")
    expect(part("brewing-tag")).toBeNull()

    harness.state.mixes = [
      makeMix({ id: 501, mixer_id: 11, material_name: "Sunlit Tonic", amount: 2 }),
    ]
    view.rerender(harness.tree())
    const named = part<HTMLButtonElement>("result-tag")!
    expect(named).toHaveAttribute("data-state", "named")
    expect(named).toHaveTextContent("Sunlit Tonic")
    expect(named).toHaveTextContent("Ready · ×2")
  })
})

/* -------------------------------------------------------------------------- */
/* Upgrade rune, legacy brews & keyboard                                      */
/* -------------------------------------------------------------------------- */

describe("WorldMixerCloseUp — upgrade rune, legacy brews & keyboard", () => {
  it("opens the tier upgrade dialog from the rune tag", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer()

    await user.click(part<HTMLButtonElement>("upgrade-tag")!)
    expect(handlers.onOpenUpgrade).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenUpgrade).toHaveBeenCalledWith({
      kind: "mixerTier",
      mixerId: 11,
      slot: 1,
    })
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("keeps the rune tag clickable when coins are short (UpgradeDialog handles the chest)", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer({ balance: 50 })

    const upgrade = part<HTMLButtonElement>("upgrade-tag")!
    expect(upgrade).toHaveAttribute("data-state", "short")
    expect(upgrade).toHaveTextContent("Tier Rocky · 200")
    expect(upgrade).toHaveTextContent("Short 150 coins")
    expect(upgrade).toHaveAccessibleName("Tier Rocky · 200, Short 150 coins")
    expect(upgrade.getAttribute("title")).toBe(
      "Not enough coins in your chest — you need 150 more."
    )
    expect(upgrade).toBeEnabled()
    await user.click(upgrade)
    expect(handlers.onOpenUpgrade).toHaveBeenCalledWith({
      kind: "mixerTier",
      mixerId: 11,
      slot: 1,
    })
  })

  it("shows a dim, disabled 'Max tier' rune tag at the top tier", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer({
      mixers: [makeMixerStateAtTier(1, 7), ...lockedSlots()],
    })

    const upgrade = part<HTMLButtonElement>("upgrade-tag")!
    expect(upgrade).toHaveAttribute("data-state", "maxed")
    expect(upgrade).toHaveAttribute("data-tone", "ghost")
    expect(upgrade).toHaveTextContent("Max tier")
    expect(upgrade).toHaveTextContent("Rainbow Magician")
    expect(upgrade).toBeDisabled()
    expect(upgrade).toHaveAccessibleName("Max tier, Rainbow Magician")
    await user.click(upgrade)
    expect(handlers.onOpenUpgrade).not.toHaveBeenCalled()
  })

  it("lists legacy brews with their status and Pick / Name actions", async () => {
    const user = userEvent.setup()
    const readyAt = iso(Date.now() + 30_000)
    const harness = setup({
      mixes: [
        makeMix({ id: 701, mixer_id: null, material_name: "Old Tonic", amount: 3 }),
        makeUnnamedMix({ id: 702, mixer_id: null, amount: 2 }),
        makeMix({
          id: 703,
          mixer_id: null,
          material_name: "Still Brewing",
          amount: 1,
          ready_at: readyAt,
          remaining_seconds: 30,
        }),
      ],
    })
    const { state } = harness
    http.stub.on("PATCH", "/mixer", () => {
      state.mixes = state.mixes.filter((mix) => mix.id !== 701)
      return reply.json(makePickResponse({ is_picked: true, is_new: false }))
    })
    const view = render(harness.tree())
    await waitFor(() => expect(part("loading")).toBeNull())

    const legacyTag = part<HTMLButtonElement>("legacy-tag")!
    expect(legacyTag).toHaveAttribute("data-tone", "ghost")
    expect(legacyTag).toHaveTextContent("Legacy brews (3)")
    expect(legacyTag.closest('[data-world-spot="mixer:legacy"]')).not.toBeNull()

    await user.click(legacyTag)
    const dialog = screen.getByRole("dialog", { name: "Legacy brews" })
    expect(dialog).toHaveFocus()
    expect(dialog).toHaveTextContent("Legacy brews (3)")
    expect(document.querySelector('[data-world-spot="mixer:legacy-pop"]')).not.toBeNull()
    expect(part("legacy-tag")).toHaveAttribute("data-tone", "selected")
    expect(part("legacy-tag")).toHaveAttribute("aria-pressed", "true")

    const rows = parts("legacy-row")
    expect(rows.map((row) => row.getAttribute("data-mix-id"))).toEqual([
      "701",
      "702",
      "703",
    ])

    const oldRow = rows[0]
    expect(within(oldRow).getByText("Old Tonic")).toBeInTheDocument()
    expect(oldRow).toHaveTextContent("×3")
    expect(oldRow).toHaveTextContent("Ready")
    const brewingRow = rows[2]
    expect(brewingRow).toHaveAttribute("data-phase", "mixing")
    expect(brewingRow).toHaveTextContent("Still Brewing")
    expect(brewingRow).toHaveTextContent("Brewing 00:30")
    expect(within(brewingRow).queryByRole("button")).toBeNull()

    // Pick up a named legacy brew.
    await user.click(within(oldRow).getByRole("button", { name: "Pick up" }))
    await waitFor(() => expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1))
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 701 })
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 3 × Old Tonic.",
      type: "success",
    })

    view.rerender(harness.tree())
    await waitFor(() => expect(part("legacy-tag")).toHaveTextContent("Legacy brews (2)"))
    expect(parts("legacy-row").map((row) => row.getAttribute("data-mix-id"))).toEqual([
      "702",
      "703",
    ])
    expect(screen.getByRole("dialog", { name: "Legacy brews" })).toBeInTheDocument()

    // Name & pick up an unnamed legacy brew → naming layer with the slot invoker.
    const unnamedRow = parts("legacy-row")[0]
    expect(unnamedRow).toHaveTextContent("New discovery")
    await user.click(
      within(unnamedRow).getByRole("button", { name: "Name & pick up" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 702,
      mode: "pick",
      invoker: "mixer-1",
    })
  })

  it("closes the open popover on Escape first, ignores modal dialogs, then closes the close-up on Escape/back", async () => {
    const user = userEvent.setup()
    const { handlers } = await renderMixer()

    // 1. Escape inside the focused popover closes only the popover.
    await user.click(wellTag("a"))
    const dialog = screen.getByRole("dialog", { name: "Ingredient A picker" })
    expect(dialog).toHaveFocus()
    fireEvent.keyDown(dialog, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(handlers.onClose).not.toHaveBeenCalled()

    // 2. Escape with focus on the opening tag also closes only the popover.
    await user.click(wellTag("a"))
    expect(screen.getByRole("dialog", { name: "Ingredient A picker" })).toBeInTheDocument()
    fireEvent.keyDown(wellTag("a"), { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(handlers.onClose).not.toHaveBeenCalled()

    // 3. Escape typed inside a modal dialog never closes the popover/layer.
    await user.click(wellTag("a"))
    const modal = render(
      <div role="dialog" aria-modal="true">
        <button type="button">Upgrade confirm</button>
      </div>
    )
    fireEvent.keyDown(screen.getByRole("button", { name: "Upgrade confirm" }), {
      key: "Escape",
    })
    expect(screen.getByRole("dialog", { name: "Ingredient A picker" })).toBeInTheDocument()
    expect(handlers.onClose).not.toHaveBeenCalled()
    modal.unmount()

    // Close the popover via its X, then Escape closes the close-up layer.
    await user.click(screen.getByRole("button", { name: "Close Ingredient A picker" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    fireEvent.keyDown(document.body, { key: "Escape" })
    expect(handlers.onClose).toHaveBeenCalledTimes(1)

    // 4. The back chip closes the layer too.
    await user.click(screen.getByRole("button", { name: "Back to workshop" }))
    expect(handlers.onClose).toHaveBeenCalledTimes(2)
  })
})
