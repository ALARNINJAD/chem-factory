import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { MixDraftFooter } from "./MixDraftFooter"
import type { MixDraftFooterProps } from "./MixDraftFooter"

function baseProps(overrides: Partial<MixDraftFooterProps> = {}): MixDraftFooterProps {
  return {
    hasA: true,
    hasB: true,
    amount: 1,
    maxMix: 3,
    usageLine: "Uses 1 × Glowmoss and 1 × Dewroot",
    canStart: true,
    disabledReason: null,
    onAmountChange: vi.fn(),
    onMax: vi.fn(),
    onStart: vi.fn(),
    onClear: vi.fn(),
    ...overrides,
  }
}

describe("MixDraftFooter", () => {
  it("shows Amount, usage and enabled Start/Max once both wells are filled", async () => {
    const user = userEvent.setup()
    const props = baseProps()
    render(<MixDraftFooter {...props} />)

    expect(screen.getByText("Uses 1 × Glowmoss and 1 × Dewroot")).toBeInTheDocument()
    expect(screen.getByRole("group", { name: "Amount" })).toBeInTheDocument()
    expect(screen.getByRole("textbox", { name: "Amount" })).toHaveValue("1")

    const start = screen.getByRole("button", { name: "Start mix" })
    expect(start).toBeEnabled()
    await user.click(start)
    expect(props.onStart).toHaveBeenCalledTimes(1)

    const max = screen.getByRole("button", { name: "Max" })
    expect(max).toBeEnabled()
    await user.click(max)
    expect(props.onMax).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole("button", { name: "Increase amount" }))
    expect(props.onAmountChange).toHaveBeenCalledWith(2)
  })

  it("keeps Start disabled with the visible reason and disables Max without B", () => {
    const { rerender } = render(
      <MixDraftFooter
        {...baseProps({
          hasB: false,
          usageLine: null,
          canStart: false,
          disabledReason: "Add a second ingredient.",
        })}
      />
    )
    const start = screen.getByRole("button", { name: "Start mix" })
    expect(start).toBeDisabled()
    expect(start).toHaveAccessibleDescription("Add a second ingredient.")
    expect(screen.getByText("Add a second ingredient.")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Max" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Clear" })).toBeEnabled()

    rerender(
      <MixDraftFooter
        {...baseProps({
          canStart: false,
          disabledReason: "You only have 3 of Dewroot.",
        })}
      />
    )
    expect(screen.getByRole("button", { name: "Start mix" })).toBeDisabled()
    expect(screen.getByText("You only have 3 of Dewroot.")).toBeInTheDocument()
  })

  it("hides the Amount row and disables Clear until Ingredient A is set", () => {
    render(
      <MixDraftFooter
        {...baseProps({
          hasA: false,
          hasB: false,
          amount: 1,
          maxMix: 0,
          usageLine: null,
          canStart: false,
          disabledReason: "Add your first ingredient.",
        })}
      />
    )
    expect(screen.queryByRole("group", { name: "Amount" })).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Start mix" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled()
    expect(screen.getByText("Add your first ingredient.")).toBeInTheDocument()
  })

  it("locks every control and shows the pending label while submitting", () => {
    render(<MixDraftFooter {...baseProps({ pending: true, pendingLabel: "Mixing…" })} />)
    const start = screen.getByRole("button", { name: /Mixing…/ })
    expect(start).toBeDisabled()
    expect(start).toHaveAttribute("aria-busy", "true")
    expect(screen.getByRole("button", { name: "Decrease amount" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Increase amount" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Max" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Clear" })).toBeDisabled()
  })

  it("announces a server error inline with role=alert", () => {
    render(
      <MixDraftFooter
        {...baseProps({
          error: {
            title: "You don't have enough of that ingredient for this mix.",
            detail: "Your shelves changed — lower the amount and try again.",
          },
        })}
      />
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "You don't have enough of that ingredient for this mix."
    )
    expect(
      screen.getByText("Your shelves changed — lower the amount and try again.")
    ).toBeInTheDocument()
  })
})
