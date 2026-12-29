import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { RetryButton } from "@/components/game/RetryButton"

describe("RetryButton", () => {
  it("renders an outline retry button with an icon and calls onRetry", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const { container } = render(<RetryButton onRetry={onRetry} />)

    const button = screen.getByRole("button", { name: "Retry" })
    expect(button).toHaveAttribute("data-slot", "retry-button")
    expect(button).toHaveClass("border-cf-frame/20", "min-h-11", "rounded-xl")
    expect(button.querySelector('[data-icon="inline-start"]')).not.toBeNull()
    expect(container.querySelector('[data-slot="spinner"]')).toBeNull()

    await user.click(button)
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it("shows a spinner with the pending label and blocks clicks while pending", async () => {
    const user = userEvent.setup()
    const onRetry = vi.fn()
    const { container } = render(
      <RetryButton onRetry={onRetry} pending label="Try again" pendingLabel="Trying again…" />
    )

    const button = screen.getByRole("button", { name: "Trying again…" })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(container.querySelector('[data-slot="spinner"]')).not.toBeNull()
    await user.click(button)
    expect(onRetry).not.toHaveBeenCalled()
  })
})
