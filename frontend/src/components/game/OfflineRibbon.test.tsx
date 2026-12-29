import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { OfflineRibbon } from "@/components/game/OfflineRibbon"

describe("OfflineRibbon", () => {
  it("renders nothing while online", () => {
    const { container } = render(<OfflineRibbon offline={false} onRetry={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it("announces the offline notice in a polite status region and retries", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    render(<OfflineRibbon offline onRetry={onRetry} />)

    const status = screen.getByRole("status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveTextContent("The workshop is offline. We’ll reconnect when we can.")
    expect(status.querySelector('[data-icon="inline-start"]')).not.toBeNull()

    const button = screen.getByRole("button", { name: "Try again" })
    await user.click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("shows the retry action pending while retrying", () => {
    render(<OfflineRibbon offline onRetry={vi.fn()} retrying />)

    const button = screen.getByRole("button", { name: "Trying again…" })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("status")).toHaveTextContent("The workshop is offline.")
  })

  it("omits the retry action without onRetry and accepts a message override", () => {
    render(<OfflineRibbon offline message="Reconnecting to the workshop…" />)

    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting to the workshop…")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })
})
