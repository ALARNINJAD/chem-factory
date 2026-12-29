import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError, NetworkError } from "@/api/errors"
import type { Mix } from "@/api/types"
import { resetClock } from "@/lib/clock"
import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeMix, makePickResponse, makeUnnamedMix } from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub, StubReply } from "@/test/fetchStub"
import {
  displayMixName,
  isUnnamedMix,
  mapPickError,
  mixMetaLine,
  mixerStationId,
  ReadyResult,
  resolveNameInvoker,
} from "./ReadyResult"
import type { ReadyResultProps } from "./ReadyResult"

const toastSpy = vi.hoisted(() => vi.fn())
vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: toastSpy, dismiss: vi.fn() }),
}))

let http: InstalledFetchStub
let client: QueryClient

function deferred() {
  let resolve!: (value: StubReply) => void
  const promise = new Promise<StubReply>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function renderResult(props: Partial<ReadyResultProps> & { mix: Mix }) {
  return render(
    <QueryClientProvider client={client}>
      <ReadyResult {...props} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  toastSpy.mockReset()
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
  http.restore()
  client.clear()
  resetGameStore()
  resetClock()
})

describe("ReadyResult helpers", () => {
  it("maps unnamed mixes, names, meta lines and stations", () => {
    expect(isUnnamedMix(makeUnnamedMix())).toBe(true)
    expect(isUnnamedMix(makeMix({ is_new: false, material_id: 0 }))).toBe(true)
    expect(isUnnamedMix(makeMix({ is_new: false, material_name: "   " }))).toBe(
      true
    )
    expect(isUnnamedMix(makeMix())).toBe(false)
    expect(displayMixName(makeUnnamedMix())).toBe("your brew")
    expect(displayMixName(makeMix({ material_name: "  Dew Tonic " }))).toBe(
      "Dew Tonic"
    )
    expect(
      mixMetaLine(
        makeMix({
          material_type: "liquid",
          first_ingredient_name: "Glowing Dust",
          second_ingredient_name: "Fizzy Tonic",
        })
      )
    ).toBe("Liquid · Glowing Dust + Fizzy Tonic")
    expect(
      mixMetaLine(
        makeUnnamedMix({
          first_ingredient_name: "",
          second_ingredient_name: "",
        })
      )
    ).toBe("")
    expect(mixerStationId(1)).toBe("mixer-1")
    expect(mixerStationId(3)).toBe("mixer-3")
    expect(resolveNameInvoker()).toBe("mixer-1")
  })

  it("maps pick errors to §12.2 human copy and fallback kinds", () => {
    expect(mapPickError(new ApiError(409, "inventory full"))).toMatchObject({
      kind: "inventory-full",
      title: "Your shelves are full — sell something or unlock a shelf.",
      tone: "warning",
      refetch: false,
    })
    expect(mapPickError(new ApiError(404, "mix not found"))).toMatchObject({
      kind: "gone",
      title: "That brew isn’t on the stove anymore.",
      refetch: true,
    })
    expect(mapPickError(new ApiError(403, "forbidden"))).toMatchObject({
      kind: "forbidden",
      title: "That belongs to another alchemist’s workshop.",
    })
    expect(mapPickError(new ApiError(409, "mix already named"))).toMatchObject({
      kind: "already-named",
      title: "This brew already has a name.",
    })
    expect(mapPickError(new NetworkError("network"))).toMatchObject({
      kind: "offline",
      title: "The workshop is offline. We’ll reconnect when we can.",
      refetch: true,
    })
    expect(mapPickError(new ApiError(500, "unexpected error"))).toMatchObject({
      kind: "generic",
      title: "The workshop lamp flickered. Nothing was lost — try again.",
    })
    // Raw backend codes/statuses never leak into the copy.
    for (const error of [
      new ApiError(409, "inventory full"),
      new ApiError(404, "mix not found"),
      new ApiError(500, "unexpected error"),
      new NetworkError("timeout"),
    ]) {
      const info = mapPickError(error)
      expect(info.title).not.toMatch(/inventory full|404|409|500/i)
    }
  })
})

describe("ReadyResult — unnamed discovery", () => {
  it("shows the mystery card and opens the naming layer for pick or name-only", async () => {
    const user = userEvent.setup()
    const mix = makeUnnamedMix({ id: 501, mixer_id: 11, amount: 3 })
    useGameStore
      .getState()
      .openLayer({ kind: "mixer", slot: 2, invoker: "mixer-2" })
    renderResult({ mix })

    const card = screen.getByRole("region", { name: "A new material is ready" })
    expect(
      within(card).getByRole("heading", { name: "A new material!" })
    ).toBeInTheDocument()
    expect(within(card).getByText("Mystery brew ×3")).toBeInTheDocument()
    expect(
      within(card).getByText(
        "Naming doesn't free the mixer until you pick it up."
      )
    ).toBeInTheDocument()
    expect(
      within(card).getByRole("button", { name: "Name & pick up" })
    ).toBeInTheDocument()
    expect(
      within(card).getByRole("button", { name: "Name discovery" })
    ).toBeInTheDocument()

    await user.click(
      within(card).getByRole("button", { name: "Name & pick up" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 501,
      mode: "pick",
      invoker: "mixer-2",
    })

    // Back from naming to the mixer card: the mixer invoker is used again.
    useGameStore
      .getState()
      .openLayer({ kind: "mixer", slot: 2, invoker: "mixer-2" })
    await user.click(
      within(card).getByRole("button", { name: "Name discovery" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 501,
      mode: "nameOnly",
      invoker: "mixer-2",
    })
    expect(http.stub.calls()).toHaveLength(0)
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it("prefers the explicit invoker and the onName override", async () => {
    const user = userEvent.setup()
    const mix = makeUnnamedMix({ id: 502 })
    const onName = vi.fn()
    renderResult({ mix, invoker: "mixer-3", onName })
    await user.click(screen.getByRole("button", { name: "Name & pick up" }))
    expect(onName).toHaveBeenLastCalledWith(mix, "pick")
    await user.click(screen.getByRole("button", { name: "Name discovery" }))
    expect(onName).toHaveBeenLastCalledWith(mix, "nameOnly")
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })

    // Without onName the explicit invoker is used for the name layer.
    renderResult({ mix, invoker: "mixer-3" })
    const buttons = screen.getAllByRole("button", { name: "Name & pick up" })
    await user.click(buttons[buttons.length - 1])
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 502,
      mode: "pick",
      invoker: "mixer-3",
    })
  })
})

describe("ReadyResult — named mix pick up", () => {
  it("shows the result, picks up with a pending state, guards double submits, toasts and calls onPicked", async () => {
    const user = userEvent.setup()
    const pending = deferred()
    http.stub.on("PATCH", "/mixer", () => pending.promise)
    const mix = makeMix({
      id: 501,
      mixer_id: 11,
      amount: 2,
      material_name: "Sunlit Tonic",
    })
    const onPicked = vi.fn()
    renderResult({ mix, onPicked })

    const card = screen.getByRole("region", { name: "Ready: Sunlit Tonic" })
    expect(card).toHaveClass("animate-cf-pop")
    expect(
      within(card).getByRole("heading", { name: /Sunlit Tonic/ })
    ).toBeInTheDocument()
    expect(within(card).getByText("×2")).toBeInTheDocument()
    expect(
      within(card).getByText("Liquid · Glowing Dust + Fizzy Tonic")
    ).toBeInTheDocument()
    expect(within(card).getByText("Ready!")).toBeInTheDocument()

    const button = within(card).getByRole("button", {
      name: "Pick up Sunlit Tonic",
    })
    await user.click(button)
    await user.click(button)
    expect(
      await within(card).findByRole("button", { name: /Picking up…/ })
    ).toBeDisabled()
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1)
    expect(http.stub.calls("PATCH", "/mixer")[0].json).toEqual({ id: 501 })

    await act(async () => {
      pending.resolve(reply.json(makePickResponse({ is_picked: true })))
    })
    await waitFor(() => expect(toastSpy).toHaveBeenCalledTimes(1))
    expect(toastSpy).toHaveBeenCalledWith({
      title: "Picked up 2 × Sunlit Tonic.",
      type: "success",
    })
    expect(onPicked).toHaveBeenCalledWith(mix)
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(1)
    // No invented XP in the toast (C8).
    expect(JSON.stringify(toastSpy.mock.calls)).not.toMatch(/XP/i)
  })

  it("opens the naming layer when the server answers is_new && !is_picked", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "PATCH",
      "/mixer",
      reply.json(makePickResponse({ is_picked: false, is_new: true }))
    )
    const mix = makeMix({ id: 504, mixer_id: null, material_name: "Old Brew" })
    renderResult({ mix })
    await user.click(screen.getByRole("button", { name: "Pick up Old Brew" }))
    await waitFor(() =>
      expect(useGameStore.getState().layer).toEqual({
        kind: "name",
        mixId: 504,
        mode: "pick",
        invoker: "mixer-1",
      })
    )
    expect(toastSpy).not.toHaveBeenCalled()
  })

  it("shows the full-shelf alert on 409 inventory full with Open market / Unlock shelf actions", async () => {
    const user = userEvent.setup()
    http.stub.on("PATCH", "/mixer", reply.error(409, "inventory full"))
    const onOpenMarket = vi.fn()
    const onUnlockShelf = vi.fn()
    const mix = makeMix({ id: 501, mixer_id: 11 })
    const view = renderResult({ mix, onOpenMarket, onUnlockShelf })

    await user.click(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    )
    const alert = await screen.findByRole("alert")
    expect(alert).toHaveTextContent(
      "Your shelves are full — sell something or unlock a shelf."
    )
    expect(alert).toHaveTextContent(
      "Nothing was picked up — your brew stays ready in the cauldron."
    )
    await user.click(within(alert).getByRole("button", { name: "Open market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    await user.click(
      within(alert).getByRole("button", { name: "Unlock shelf" })
    )
    expect(onUnlockShelf).toHaveBeenCalledTimes(1)
    // Still ready and pickable again; nothing was toasted or consumed.
    expect(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    ).toBeEnabled()
    expect(toastSpy).not.toHaveBeenCalled()
    view.unmount()

    // Without onUnlockShelf (next_shelf_cost === null) the button is hidden and
    // the default "Open market" opens the Sell tab of the market layer.
    useGameStore
      .getState()
      .openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    renderResult({ mix })
    await user.click(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    )
    const alert2 = await screen.findByRole("alert")
    expect(
      within(alert2).queryByRole("button", { name: "Unlock shelf" })
    ).not.toBeInTheDocument()
    await user.click(
      within(alert2).getByRole("button", { name: "Open market" })
    )
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "sell",
      invoker: "mixer-1",
    })
  })

  it("maps other failures to human copy and refetches the pick-related queries", async () => {
    const user = userEvent.setup()
    http.stub.on("PATCH", "/mixer", [
      reply.error(500, "unexpected error"),
      reply.networkError(),
      reply.error(404, "mix not found"),
    ])
    const invalidateSpy = vi.spyOn(client, "invalidateQueries")
    const mix = makeMix({ id: 501, mixer_id: 11 })
    renderResult({ mix })

    await user.click(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The workshop lamp flickered. Nothing was lost — try again."
    )
    expect(invalidateSpy.mock.calls.map(([f]) => f?.queryKey)).toEqual([
      qk.mixes,
      qk.mixers,
      qk.inventory,
      qk.profile,
    ])

    await user.click(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The workshop is offline. We’ll reconnect when we can."
    )

    await user.click(
      screen.getByRole("button", { name: "Pick up Sunlit Tonic" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That brew isn’t on the stove anymore."
    )
    expect(http.stub.calls("PATCH", "/mixer")).toHaveLength(3)
    expect(toastSpy).not.toHaveBeenCalled()
  })
})

describe("resolveNameInvoker", () => {
  it("reads the invoker stored on an open name layer", () => {
    useGameStore.getState().openLayer({
      kind: "name",
      mixId: 501,
      mode: "pick",
      invoker: "mixer-3",
    })
    expect(resolveNameInvoker()).toBe("mixer-3")
  })
})
