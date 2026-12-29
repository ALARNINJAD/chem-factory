import * as React from "react"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { StarToggle } from "@/components/game/StarToggle"

function Harness({ initial = false }: { initial?: boolean }) {
  const [pressed, setPressed] = React.useState(initial)
  return <StarToggle pressed={pressed} onPressedChange={setPressed} />
}

describe("StarToggle", () => {
  it("toggles aria-pressed, accessible name and star fill", async () => {
    const user = userEvent.setup()
    render(<Harness />)

    const button = screen.getByRole("button", { name: "Add to favorites" })
    expect(button).toHaveAttribute("aria-pressed", "false")
    expect(button).toHaveAttribute("data-state", "off")
    expect(button).toHaveClass("size-11", "min-h-11")
    expect(button.querySelector('[data-icon="inline-start"]')).not.toBeNull()
    expect(button.querySelector("svg")).toHaveAttribute("fill", "none")

    await user.click(button)
    expect(button).toHaveAttribute("aria-pressed", "true")
    expect(button).toHaveAccessibleName("Remove from favorites")
    expect(button).toHaveAttribute("data-state", "on")
    expect(button.querySelector("svg")).toHaveAttribute("fill", "var(--cf-brass)")

    await user.click(button)
    expect(button).toHaveAttribute("aria-pressed", "false")
    expect(button).toHaveAccessibleName("Add to favorites")
    expect(button.querySelector("svg")).toHaveAttribute("fill", "none")
  })

  it("reports the requested next state through onPressedChange", async () => {
    const user = userEvent.setup()
    const onPressedChange = vi.fn()
    const { rerender } = render(<StarToggle pressed={false} onPressedChange={onPressedChange} />)

    await user.click(screen.getByRole("button", { name: "Add to favorites" }))
    expect(onPressedChange).toHaveBeenLastCalledWith(true)

    rerender(<StarToggle pressed onPressedChange={onPressedChange} />)
    await user.click(screen.getByRole("button", { name: "Remove from favorites" }))
    expect(onPressedChange).toHaveBeenLastCalledWith(false)
  })

  it("stays optimistically pressed while pending and blocks activation", async () => {
    const user = userEvent.setup()
    const onPressedChange = vi.fn()
    render(
      <StarToggle
        pressed
        onPressedChange={onPressedChange}
        pending
        aria-label="Favorite: Glowmoss"
      />
    )

    const button = screen.getByRole("button", { name: "Favorite: Glowmoss" })
    expect(button).toHaveAttribute("aria-pressed", "true")
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(button).toBeDisabled()
    expect(button.querySelector("svg")).toHaveAttribute("fill", "var(--cf-brass)")
    await user.click(button)
    expect(onPressedChange).not.toHaveBeenCalled()
  })
})
