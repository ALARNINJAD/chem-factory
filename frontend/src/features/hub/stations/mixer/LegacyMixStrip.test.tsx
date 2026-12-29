import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { Mix } from "@/api/types"
import { resetClock } from "@/lib/clock"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeMix, makePickResponse, makeUnnamedMix } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import {
  LegacyMixStrip,
  legacyMixLabel,
  legacyStatusText,
} from "./LegacyMixStrip"
import type { LegacyMixStripProps } from "./LegacyMixStrip"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

const T0 = Date.parse("2026-01-15T12:00:00.000Z")
const iso = (ms: number) => new Date(ms).toISOString()

let http: InstalledFetchStub
let client: QueryClient

function deferred() {
  let resolve!: (value: StubReply) => void
  const promise = new Promise<StubReply>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

async function flush(advanceMs = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(advanceMs)
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 8; i++) await Promise.resolve()
      await vi.advanceTimersByTimeAsync(0)
    }
  })
}

function legacyBrewing(overrides: Partial<Mix> = {}): Mix {
  return makeMix({
    id: 801,
    mixer_id: null,
    material_name: "Old Brew",
    amount: 3,
    ready_at: iso(T0 + 4000),
    remaining_seconds: 4,
    duration_seconds: 20,
    ...overrides,
  })
}

function legacyReadyNamed(overrides: Partial<Mix> = {}): Mix {
  return makeMix({
    id: 802,
    mixer_id: null,
    material_name: "Kept Tonic",
    material_id: 202,
    amount: 2,
    ready_at: iso(T0 - 5000),
    remaining_seconds: 0,
    ...overrides,
  })
}

function legacyReadyUnnamed(overrides: Partial<Mix> = {}): Mix {
  return makeUnnamedMix({
    id: 803,
    mixer_id: null,
    amount: 4,
    ready_at: iso(T0 - 5000),
    remaining_seconds: 0,
    ...overrides,
  })
}

function renderStrip(props: LegacyMixStripProps = {}) {
  return render(
    <QueryClientProvider client={client}>
      <LegacyMixStrip {...props} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(T0)
  toastSpy.mockReset()
  resetClock()
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: 0, gcTime: Infinity },
    },
  })
  resetGameStore()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  http.restore()
  client.clear()
  resetGameStore()
  resetClock()
})

describe("LegacyMixStrip helpers", () => {
  it("labels unnamed rows as New discovery and formats status text", () => {
    expect(legacyMixLabel(legacyReadyUnnamed())).toBe("New discovery")
    expect(legacyMixLabel(legacyReadyNamed())).toBe("Kept Tonic")
    expect(legacyStatusText("mixing", "00:07")).toBe("Brewing 00:07")
    expect(legacyStatusText("finishing", "00:00")).toBe("Finishing…")
    expect(legacyStatusText("ready", "00:00")).toBe("Ready")
  })
})

describe("LegacyMixStrip", () => {
  it("renders null when there are no legacy mixes (prop override or cache)", () => {
    const withOverride = renderStrip({ mixes: [] })
    expect(withOverride.container).toBeEmptyDOMElement()
    withOverride.unmount()

    const withActive = renderStrip({
      mixes: [makeMix({ id: 501, mixer_id: 11, remaining_seconds: 10 })],
    })
    expect(withActive.container).toBeEmptyDOMElement()
    withActive.unmount()

    expect(renderStrip().container).toBeEmptyDOMElement()
  })

  it("lists legacy rows with own countdown, ready status and actions; ignores active-mix rows", async () => {
    const activeMix = makeMix({ id: 501, mixer_id: 11, remaining_seconds: 10 })
    renderStrip({
      mixes: [
        legacyBrewing(),
        legacyReadyNamed(),
        legacyReadyUnnamed(),
        activeMix,
      ],
    })

    const strip = screen.getByRole("region", { name: "Legacy brews" })
    expect(
      within(strip).getByRole("heading", { name: "Legacy brews" })
    ).toBeInTheDocument()
    const rows = within(strip).getAllByRole("listitem")
    expect(rows).toHaveLength(3)
    expect(within(strip).queryByText("Sunlit Tonic")).not.toBeInTheDocument()

    expect(within(strip).getByText("Old Brew")).toBeInTheDocument()
    expect(within(strip).getByText("×3")).toBeInTheDocument()
    expect(within(strip).getByText("Brewing 00:04")).toBeInTheDocument()
    expect(
      within(strip).queryByRole("button", { name: /Pick up Old Brew/ })
    ).not.toBeInTheDocument()

    expect(within(strip).getByText("Kept Tonic")).toBeInTheDocument()
    expect(within(strip).getByText("×2")).toBeInTheDocument()
    expect(
      within(strip).getByRole("button", { name: "Pick up Kept Tonic" })
    ).toBeEnabled()

    expect(within(strip).getByText("New discovery")).toBeInTheDocument()
    expect(within(strip).getByText("×4")).toBeInTheDocument()
    expect(
      within(strip).getByRole("button", {
        name: "Name & pick up: New discovery",
      })
    ).toBeInTheDocument()
    expect(within(strip).getAllByText("Ready")).toHaveLength(2)

    await flush(2000)
    expect(within(strip).getByText("Brewing 00:02")).toBeInTheDocument()
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(0)
  })

  it("checks a legacy brew once at its crossing and turns the row into Ready with Pick up", async () => {
    http.stub.on(
      "POST",
      "/mixer/check",
      reply.json(
        legacyReadyNamed({ id: 801, material_name: "Old Brew", amount: 3 })
      )
    )
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval")
    const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval")
    renderStrip({ mixes: [legacyBrewing()] })

    await flush(4000)
    const calls = http.stub.calls("POST", "/mixer/check")
    expect(calls).toHaveLength(1)
    expect(calls[0].json).toEqual({ id: 801 })
    expect(screen.getByText("Ready")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Pick up Old Brew" })
    ).toBeEnabled()
    expect(clearIntervalSpy).toHaveBeenCalledWith(
      setIntervalSpy.mock.results[0].value
    )

    await flush(4000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)
  })

  it("opens naming for unnamed ready rows and picks up named rows with pending + toast", async () => {
    const pending = deferred()
    http.stub.on("PATCH", "/mixer", () => pending.promise)
    const onPicked = vi.fn()
    const named = legacyReadyNamed()
    useGameStore
      .getState()
      .openLayer({ kind: "mixer", slot: 1, invoker: "mixer-2" })
    renderStrip({
      mixes: [
        legacyBrewing({ remaining_seconds: 0 }),
        named,
        legacyReadyUnnamed(),
      ],
      onPicked,
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Name & pick up: New discovery" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 803,
      mode: "pick",
      invoker: "mixer-2",
    })

    const pickButton = screen.getByRole("button", {
      name: "Pick up Kept Tonic",
    })
    fireEvent.click(pickButton)
    fireEvent.click(pickButton)
    await flush(0)
    // The aria-label stays stable ("Pick up Kept Tonic") while the visible label swaps.
    const pendingButton = screen.getByRole("button", {
      name: "Pick up Kept Tonic",
    })
    expect(pendingButton).toBeDisabled()
    expect(pendingButton).toHaveTextContent("Picking up…")
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1)
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 802 })

    await act(async () => {
      pending.resolve(reply.json(makePickResponse({ is_picked: true })))
    })
    await flush(0)
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 2 × Kept Tonic.",
      type: "success",
    })
    expect(onPicked).toHaveBeenCalledWith(named)
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1)
  })

  it("prefers onName and shows the full-shelf alert with recovery actions on 409 inventory full", async () => {
    http.stub.on("PATCH", "/mixer", reply.error(409, "inventory full"))
    const onName = vi.fn()
    const onOpenMarket = vi.fn()
    const onUnlockShelf = vi.fn()
    const unnamed = legacyReadyUnnamed()
    renderStrip({
      mixes: [legacyReadyNamed(), unnamed],
      onName,
      onPicked: vi.fn(),
      onOpenMarket,
      onUnlockShelf,
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Name & pick up: New discovery" })
    )
    expect(onName).toHaveBeenCalledWith(unnamed, "pick")
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })

    fireEvent.click(screen.getByRole("button", { name: "Pick up Kept Tonic" }))
    await flush(0)
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "Your shelves are full — sell something or unlock a shelf."
    )
    fireEvent.click(within(alert).getByRole("button", { name: "Open market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    fireEvent.click(within(alert).getByRole("button", { name: "Unlock shelf" }))
    expect(onUnlockShelf).toHaveBeenCalledTimes(1)
    // Default Open market opens the Sell tab when no callback is given.
    expect(
      screen.getByRole("button", { name: "Pick up Kept Tonic" })
    ).toBeEnabled()
  })

  it("stays Finishing… with Retry when the legacy check fails, then recovers", async () => {
    http.stub.on("POST", "/mixer/check", [
      reply.networkError(),
      reply.json(
        legacyReadyNamed({ id: 801, material_name: "Old Brew", amount: 3 })
      ),
    ])
    renderStrip({ mixes: [legacyBrewing()] })

    await flush(4000)
    expect(screen.getByText("Finishing…")).toBeInTheDocument()
    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("We couldn’t confirm this brew yet.")
    await flush(2000)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(1)

    fireEvent.click(within(alert).getByRole("button", { name: "Retry" }))
    await flush(0)
    expect(http.stub.calls("POST", "/mixer/check")).toHaveLength(2)
    expect(
      screen.getByRole("button", { name: "Pick up Old Brew" })
    ).toBeEnabled()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })

  it("reads legacy rows from the mixes cache when no mixes prop is passed", async () => {
    client.setQueryData(qk.mixes, {
      mixes: [
        legacyReadyNamed(),
        makeMix({ id: 501, mixer_id: 11, remaining_seconds: 10 }),
      ],
    })
    renderStrip()
    expect(screen.getByText("Kept Tonic")).toBeInTheDocument()
    expect(screen.getAllByRole("listitem")).toHaveLength(1)
    expect(screen.queryByText("Sunlit Tonic")).not.toBeInTheDocument()
  })
})
