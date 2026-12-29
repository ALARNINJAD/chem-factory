import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import {
  makeAckRobotEventResponse,
  makeRobotEvent,
  makeRobotEventList,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { NoticePanel, noticeCoins, noticeCopy } from "./NoticePanel"
import type { NoticePanelProps } from "./NoticePanel"

let http: InstalledFetchStub
let client: QueryClient

function renderPanel(props: NoticePanelProps = {}) {
  return render(
    <QueryClientProvider client={client}>
      <NoticePanel {...props} />
    </QueryClientProvider>
  )
}

/** Lets the mutation callbacks and cache notifications settle. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

beforeEach(() => {
  http = installFetchStub()
  resetGameStore()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
})

afterEach(() => {
  http.restore()
  client.clear()
  resetGameStore()
  vi.restoreAllMocks()
})

describe("NoticePanel", () => {
  it("lists unacked notices FIFO by id with logo art and amount × price coins copy", () => {
    const events = [
      makeRobotEvent({
        id: 703,
        material_name: "Moon Dew",
        amount: 2,
        price: 1000,
        material_type: "gas",
      }),
      makeRobotEvent({
        id: 701,
        material_name: "Fizzy Tonic",
        amount: 3,
        price: 25,
        material_type: "liquid",
      }),
      makeRobotEvent({
        id: 700,
        material_name: "Old Crate",
        acknowledged_at: "2026-01-01T11:00:00.000Z",
      }),
      makeRobotEvent({
        id: 702,
        material_name: "Glowmoss",
        amount: 4,
        price: 50,
        material_type: "solid",
      }),
    ]
    renderPanel({ events })

    expect(
      screen.getByRole("heading", { level: 2, name: "Pickup notices" })
    ).toBeInTheDocument()
    const list = screen.getByRole("list", {
      name: "Pickup notices awaiting pickup",
    })
    const items = within(list).getAllByRole("listitem")
    expect(items.map((item) => item.getAttribute("data-event-id"))).toEqual([
      "701",
      "702",
      "703",
    ])
    expect(
      within(items[0]).getByText(
        "Sold out! Your Fizzy Tonic crate is on its way. +75 coins are in your chest."
      )
    ).toBeInTheDocument()
    expect(
      within(items[1]).getByText(
        "Sold out! Your Glowmoss crate is on its way. +200 coins are in your chest."
      )
    ).toBeInTheDocument()
    expect(
      within(items[2]).getByText(
        "Sold out! Your Moon Dew crate is on its way. +2,000 coins are in your chest."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText(/Old Crate/)).toBeNull()

    expect(items[0].querySelector('[data-slot="container-preview"]')).toHaveAttribute(
      "data-container",
      "liquid"
    )
    expect(items[1].querySelector('[data-slot="container-preview"]')).toHaveAttribute(
      "data-container",
      "solid"
    )
    expect(items[2].querySelector('[data-slot="container-preview"]')).toHaveAttribute(
      "data-container",
      "gas"
    )
    expect(items[0].querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(within(items[0]).getByText(/3 × 25 coins each/)).toBeInTheDocument()
    expect(within(items[2]).getByText(/2 × 1,000 coins each/)).toBeInTheDocument()
    expect(within(items[0]).getByRole("button", { name: "Got it" })).toHaveClass(
      "min-h-11"
    )
    expect(noticeCoins(events[1])).toBe(75)
    expect(
      noticeCopy({ material_name: "Glowmoss", amount: 4, price: 50 })
    ).toBe(
      "Sold out! Your Glowmoss crate is on its way. +200 coins are in your chest."
    )
  })

  it("acknowledges once, shows Dismissing…, removes the notice, updates the robot store and focuses the next Got it", async () => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    http.stub.on("PATCH", "/robot-events/:id/ack", async () => {
      await gate
      return { json: makeAckRobotEventResponse({ id: 701 }) }
    })
    const onDismissed = vi.fn()
    renderPanel({ events: makeRobotEventList(2), onDismissed })

    const buttons = screen.getAllByRole("button", { name: "Got it" })
    expect(buttons).toHaveLength(2)
    await user.click(buttons[0])

    const dismissing = screen.getByRole("button", { name: "Dismissing…" })
    expect(dismissing).toBeDisabled()
    expect(dismissing).toHaveAttribute("aria-busy", "true")
    expect(buttons[1]).toBeDisabled()
    // Second click while pending must not send a second PATCH.
    await user.click(dismissing)
    expect(http.stub.calls("PATCH", "/robot-events/701/ack")).toHaveLength(1)

    act(() => release())
    await settle()
    await settle()

    expect(http.stub.calls("PATCH", "/robot-events/701/ack")).toHaveLength(1)
    expect(screen.queryByText(/Brew 1/)).toBeNull()
    expect(screen.getByText(/Brew 2/)).toBeInTheDocument()
    expect(onDismissed).toHaveBeenCalledTimes(1)
    expect(onDismissed).toHaveBeenCalledWith(701)
    expect(useGameStore.getState().robot.playedIds).toContain(701)
    expect(screen.getByRole("button", { name: "Got it" })).toHaveFocus()
  })

  it("treats a 404 ack as acknowledged, shows the empty state and focuses its Close button", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "PATCH",
      "/robot-events/702/ack",
      reply.error(404, "robot event not found")
    )
    const onClose = vi.fn()
    renderPanel({
      events: [makeRobotEvent({ id: 702, material_name: "Moon Dew" })],
      onClose,
    })

    await user.click(screen.getByRole("button", { name: "Got it" }))
    await settle()
    await settle()

    expect(
      screen.queryByRole("list", { name: "Pickup notices awaiting pickup" })
    ).toBeNull()
    expect(screen.getByText("No pickups right now.")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    const close = screen.getByRole("button", { name: "Close" })
    expect(close).toHaveFocus()
    await user.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("keeps the notice on failure, shows human copy without raw server text, and retries", async () => {
    const user = userEvent.setup()
    http.stub.once(
      "PATCH",
      "/robot-events/701/ack",
      reply.error(500, "unexpected error", "raw db failure 500")
    )
    http.stub.on("PATCH", "/robot-events/701/ack", {
      json: makeAckRobotEventResponse({ id: 701 }),
    })
    const onDismissed = vi.fn()
    renderPanel({ events: makeRobotEventList(2), onDismissed })

    await user.click(screen.getAllByRole("button", { name: "Got it" })[0])
    await settle()
    await settle()

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent(
      "The robot couldn't dismiss that notice. Try again."
    )
    expect(alert.textContent).not.toMatch(/unexpected error|raw db|500/)
    expect(screen.getByText(/Brew 1/)).toBeInTheDocument()
    expect(onDismissed).not.toHaveBeenCalled()
    expect(useGameStore.getState().robot.playedIds).not.toContain(701)

    const retry = screen.getAllByRole("button", { name: "Got it" })[0]
    expect(retry).toBeEnabled()
    await user.click(retry)
    await settle()
    await settle()

    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByText(/Brew 1/)).toBeNull()
    expect(screen.getByText(/Brew 2/)).toBeInTheDocument()
    expect(onDismissed).toHaveBeenCalledWith(701)
    expect(http.stub.calls("PATCH", "/robot-events/701/ack")).toHaveLength(2)
  })

  it("disables Got it as Collecting… while the robot walks or canDismiss locks the notice", async () => {
    const user = userEvent.setup()
    const events = makeRobotEventList(2)
    useGameStore.getState().robotPlayStart(701)

    // No canDismiss: any robot walk in progress locks every notice.
    const first = renderPanel({ events })
    const locked = screen.getAllByRole("button", { name: "Collecting…" })
    expect(locked).toHaveLength(2)
    locked.forEach((button) => expect(button).toBeDisabled())
    await user.click(locked[0])
    expect(http.stub.calls("PATCH")).toHaveLength(0)
    first.unmount()

    // canDismiss may unlock a queued notice while the head event walks; the
    // walking event itself stays locked.
    const second = renderPanel({ events, canDismiss: (id) => id === 702 })
    expect(screen.getByRole("button", { name: "Collecting…" })).toBeDisabled()
    const allowed = screen.getByRole("button", { name: "Got it" })
    expect(allowed).toBeEnabled()
    second.unmount()

    // The event currently walking stays locked even when canDismiss allows it.
    useGameStore.getState().robotPlayEnd(701)
    useGameStore.getState().robotPlayStart(702)
    renderPanel({ events, canDismiss: () => true })
    expect(screen.getByRole("button", { name: "Collecting…" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Got it" })).toBeEnabled()
  })

  it("shows the empty state with Close, and Close closes the notices layer by default", async () => {
    const user = userEvent.setup()
    const view = renderPanel({ events: [] })
    expect(screen.getByText("No pickups right now.")).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("list")).toBeNull()

    useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
    await user.click(screen.getByRole("button", { name: "Close" }))
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(useGameStore.getState().pendingFocus).toBe("notices")
    view.unmount()

    const onClose = vi.fn()
    renderPanel({ events: [], onClose })
    await user.click(screen.getByRole("button", { name: "Close notices" }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("reads live robot events when no events prop is given, with a loading line until data arrives", async () => {
    const { rerender } = renderPanel()
    expect(screen.getByText("Checking for pickups…")).toBeInTheDocument()
    expect(screen.queryByText("No pickups right now.")).toBeNull()

    act(() => {
      client.setQueryData(qk.robotEvents, { events: makeRobotEventList(1) })
    })
    rerender(
      <QueryClientProvider client={client}>
        <NoticePanel />
      </QueryClientProvider>
    )
    expect(
      await screen.findByText(
        "Sold out! Your Brew 1 crate is on its way. +75 coins are in your chest."
      )
    ).toBeInTheDocument()
    expect(screen.queryByText("Checking for pickups…")).toBeNull()
  })
})
