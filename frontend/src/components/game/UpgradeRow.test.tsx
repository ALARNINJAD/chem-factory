import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { UpgradeRow } from "@/components/game/UpgradeRow"

const BASE = {
  title: "Upgrade to Iron",
  description: "Future batches brew ×1.6 faster.",
  cost: 400,
  actionLabel: "Upgrade for 400",
}

describe("UpgradeRow", () => {
  it("shows cost, purse before→after and fires the action when affordable", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()
    const { container } = render(<UpgradeRow {...BASE} balance={750} onAction={onAction} />)

    expect(screen.getByRole("heading", { level: 3, name: "Upgrade to Iron" })).toBeInTheDocument()
    expect(screen.getByText("Future batches brew ×1.6 faster.")).toBeInTheDocument()
    expect(container.querySelector('[data-slot="upgrade-row"]')).toHaveAttribute("data-state", "ready")

    const cost = container.querySelector('[data-slot="upgrade-meta"] [data-slot="coin-amount"]')!
    expect(cost).toHaveTextContent("400")
    expect(cost).toHaveAttribute("data-affordable", "true")

    const purse = container.querySelector('[data-slot="upgrade-purse"]')!
    expect(purse).toHaveTextContent("In your chest:")
    expect(purse).toHaveTextContent("750")
    expect(purse).toHaveTextContent("350")
    expect(purse).toHaveTextContent("after purchase.")
    expect(container.querySelector('[data-slot="upgrade-reason"]')).toBeNull()

    const button = screen.getByRole("button", { name: "Upgrade for 400" })
    expect(button).toBeEnabled()
    expect(button).toHaveAccessibleDescription("Future batches brew ×1.6 faster.")
    await user.click(button)
    expect(onAction).toHaveBeenCalledTimes(1)
  })

  it("blocks unaffordable purchases with a visible shortfall reason and no purse preview", () => {
    const { container } = render(<UpgradeRow {...BASE} balance={250} onAction={vi.fn()} />)

    expect(container.querySelector('[data-slot="upgrade-row"]')).toHaveAttribute("data-state", "blocked")
    const button = screen.getByRole("button", { name: "Upgrade for 400" })
    expect(button).toBeDisabled()
    expect(container.querySelector('[data-slot="upgrade-reason"]')).toHaveTextContent(
      "Not enough coins in your chest — you need 150 more."
    )
    expect(container.querySelector('[data-slot="upgrade-purse"]')).toBeNull()
    expect(
      container.querySelector('[data-slot="upgrade-meta"] [data-slot="coin-amount"]')
    ).toHaveAttribute("data-affordable", "false")
    expect(button).toHaveAccessibleDescription(
      "Future batches brew ×1.6 faster. Not enough coins in your chest — you need 150 more."
    )
  })

  it("shows an explicit disabled reason (e.g. busy mixer) and keeps the action blocked", async () => {
    const user = userEvent.setup()
    const onAction = vi.fn()
    const { container } = render(
      <UpgradeRow
        {...BASE}
        balance={900}
        disabledReason="Finish or collect the current brew first."
        onAction={onAction}
      />
    )

    expect(container.querySelector('[data-slot="upgrade-row"]')).toHaveAttribute("data-state", "blocked")
    expect(screen.getByText("Finish or collect the current brew first.")).toBeInTheDocument()
    const button = screen.getByRole("button", { name: "Upgrade for 400" })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(onAction).not.toHaveBeenCalled()
  })

  it("shows the pending label and spinner while the purchase is in flight", () => {
    const { container } = render(
      <UpgradeRow {...BASE} balance={900} pending pendingLabel="Upgrading…" onAction={vi.fn()} />
    )

    expect(container.querySelector('[data-slot="upgrade-row"]')).toHaveAttribute("data-state", "pending")
    const button = screen.getByRole("button", { name: "Upgrading…" })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button.querySelector('[data-slot="spinner"]')).not.toBeNull()
  })

  it("replaces the button with a checked badge and hides cost when maxed", () => {
    const { container } = render(
      <UpgradeRow
        {...BASE}
        balance={900}
        maxed
        maxedLabel="Stall fully expanded · 20 spaces"
        onAction={vi.fn()}
      />
    )

    expect(container.querySelector('[data-slot="upgrade-row"]')).toHaveAttribute("data-state", "maxed")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="upgrade-maxed"]')).toHaveTextContent(
      "Stall fully expanded · 20 spaces"
    )
    expect(container.querySelector('[data-slot="coin-amount"]')).toBeNull()
    expect(container.querySelector('[data-slot="upgrade-purse"]')).toBeNull()
  })
})
