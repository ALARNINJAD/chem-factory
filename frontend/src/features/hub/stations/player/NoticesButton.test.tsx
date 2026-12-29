import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeRobotEvent, makeRobotEventList } from "@/test/factories"
import { NoticesButton, pendingRobotEvents } from "./NoticesButton"

let client: QueryClient

beforeEach(() => {
  resetGameStore()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
})

afterEach(() => {
  client.clear()
  resetGameStore()
  vi.restoreAllMocks()
})

describe("NoticesButton", () => {
  it("renders nothing when there are no unacknowledged events", () => {
    const { container, rerender } = render(<NoticesButton events={[]} />)
    expect(container).toBeEmptyDOMElement()

    rerender(
      <NoticesButton
        events={[makeRobotEvent({ acknowledged_at: "2026-01-01T12:05:00.000Z" })]}
      />
    )
    expect(container).toBeEmptyDOMElement()
    expect(pendingRobotEvents(null)).toEqual([])
  })

  it("counts only unacknowledged events, shows the badge, and labels the button", async () => {
    const user = userEvent.setup()
    const onOpen = vi.fn()
    const events = [
      ...makeRobotEventList(2),
      makeRobotEvent({ id: 800, acknowledged_at: "2026-01-01T12:05:00.000Z" }),
    ]
    const { rerender } = render(<NoticesButton events={events} onOpen={onOpen} />)
    const button = screen.getByRole("button", {
      name: "Pickup notices, 2 unread.",
    })
    expect(button).toHaveTextContent("Pickup notices · 2")
    expect(button).toHaveClass("min-h-11", "min-w-11")
    expect(button).toHaveAttribute("data-count", "2")
    expect(button.querySelector('[data-slot="notices-button-badge"]')).toHaveTextContent(
      "· 2"
    )
    await user.click(button)
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })

    rerender(
      <NoticesButton events={[makeRobotEvent({ id: 901 })]} onOpen={onOpen} />
    )
    const single = screen.getByRole("button", {
      name: "Pickup notices, 1 unread.",
    })
    expect(single).toHaveTextContent("Pickup notices · 1")
    expect(single).toHaveAttribute("data-count", "1")
  })

  it("opens the notices layer through the game store by default", async () => {
    const user = userEvent.setup()
    render(<NoticesButton events={makeRobotEventList(1)} />)
    await user.click(
      screen.getByRole("button", { name: "Pickup notices, 1 unread." })
    )
    const state = useGameStore.getState()
    expect(state.layer).toEqual({ kind: "notices", invoker: "notices" })
    expect(state.robot.noticesOpen).toBe(true)
    expect(state.pendingFocus).toBeNull()
  })

  it("reads live robot events from the query cache when no events prop is given", () => {
    client.setQueryData(qk.robotEvents, { events: makeRobotEventList(3) })
    render(
      <QueryClientProvider client={client}>
        <NoticesButton />
      </QueryClientProvider>
    )
    expect(
      screen.getByRole("button", { name: "Pickup notices, 3 unread." })
    ).toHaveTextContent("Pickup notices · 3")
  })

  it("stays hidden while the live query has no data", () => {
    const { container } = render(
      <QueryClientProvider client={client}>
        <NoticesButton />
      </QueryClientProvider>
    )
    expect(container).toBeEmptyDOMElement()
  })
})
