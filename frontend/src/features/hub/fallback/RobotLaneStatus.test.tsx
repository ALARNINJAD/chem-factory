import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { qk } from "@/queries/keys"
import { resetGameStore, useGameStore } from "@/stores/game.store"
import { makeRobotEvent, makeRobotEventList } from "@/test/factories"
import { RobotLaneStatus } from "./RobotLaneStatus"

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

describe("RobotLaneStatus (standalone events)", () => {
  it("stays hidden when loading, empty or only acknowledged events exist", () => {
    const { container, rerender } = render(
      <RobotLaneStatus events={[]} loading />
    )
    expect(container).toBeEmptyDOMElement()

    rerender(<RobotLaneStatus events={[]} />)
    expect(container).toBeEmptyDOMElement()

    rerender(
      <RobotLaneStatus
        events={[makeRobotEvent({ acknowledged_at: "2026-01-15T12:05:00Z" })]}
      />
    )
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText(/Robot pickup pending/)).toBeNull()
  })

  it("shows a polite live strip with the pending count and an Open notices button", async () => {
    const user = userEvent.setup()
    const onOpenNotices = vi.fn()
    const events = [
      ...makeRobotEventList(2),
      makeRobotEvent({ id: 900, acknowledged_at: "2026-01-15T12:05:00Z" }),
    ]
    const { container } = render(
      <RobotLaneStatus events={events} onOpenNotices={onOpenNotices} />
    )
    const strip = container.querySelector('[data-slot="robot-lane-status"]')
    expect(strip).not.toBeNull()
    expect(strip).toHaveAttribute("data-count", "2")

    const status = screen.getByText("Robot pickup pending · 2")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveAttribute("aria-atomic", "true")
    expect(strip).toHaveTextContent("2 crates are waiting at the stall.")

    const open = screen.getByRole("button", {
      name: /Open notices \(2 pickup notices\)/,
    })
    expect(open).toHaveClass("min-h-11", "min-w-11")
    await user.click(open)
    expect(onOpenNotices).toHaveBeenCalledTimes(1)
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
  })

  it("uses the singular copy for one crate and opens the notices layer by default", async () => {
    const user = userEvent.setup()
    render(<RobotLaneStatus events={makeRobotEventList(1)} />)
    expect(screen.getByText("Robot pickup pending · 1")).toBeInTheDocument()
    expect(
      screen.getByText("1 crate is waiting at the stall.")
    ).toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: /Open notices/ }))
    const state = useGameStore.getState()
    expect(state.layer).toEqual({ kind: "notices", invoker: "notices" })
    expect(state.robot.noticesOpen).toBe(true)
  })
})

describe("RobotLaneStatus (live query)", () => {
  it("reads unacknowledged events from the robot-events cache and hides without data", () => {
    client.setQueryData(qk.robotEvents, { events: makeRobotEventList(3) })
    render(
      <QueryClientProvider client={client}>
        <RobotLaneStatus />
      </QueryClientProvider>
    )
    expect(screen.getByText("Robot pickup pending · 3")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: /Open notices \(3 pickup notices\)/ })
    ).toBeInTheDocument()
  })

  it("stays hidden while the live query has no data", () => {
    const { container } = render(
      <QueryClientProvider client={client}>
        <RobotLaneStatus />
      </QueryClientProvider>
    )
    expect(container).toBeEmptyDOMElement()
  })
})
