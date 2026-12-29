import * as React from "react"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { HelpSheet } from "./HelpSheet"
import type { HelpSheetProps } from "./HelpSheet"

function Harness({
  startOpen = true,
  ...props
}: Omit<HelpSheetProps, "open" | "onOpenChange"> & { startOpen?: boolean }) {
  const [open, setOpen] = React.useState(startOpen)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open help
      </button>
      <HelpSheet open={open} onOpenChange={setOpen} {...props} />
    </>
  )
}

describe("HelpSheet", () => {
  it("stays closed until opened, then shows the cozy how-to-play tour", async () => {
    const user = userEvent.setup()
    render(<Harness startOpen={false} />)
    expect(screen.queryByRole("dialog")).toBeNull()

    await user.click(screen.getByRole("button", { name: "Open help" }))
    const dialog = screen.getByRole("dialog", { name: "How to play" })
    expect(dialog).toHaveAccessibleDescription(
      /quick tour of your cozy alchemy workshop/i
    )
    expect(
      within(dialog).getByRole("heading", { name: "Mix and discover" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("heading", { name: "Sell, notices and coins" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("heading", { name: "Keyboard shortcuts" })
    ).toBeInTheDocument()

    // How to play: drag → mix → pick/name → sell → chest → upgrades → notices.
    expect(
      within(dialog).getByText(
        /Drag an ingredient from your shelves into a mixer/
      )
    ).toBeInTheDocument()
    expect(within(dialog).getByText("Start mix")).toBeInTheDocument()
    expect(
      within(dialog).getByText(/pick it up or name your discovery/i)
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/Drag a container onto the market stall/i)
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/When one of your listings sells out/i)
    ).toHaveTextContent(/Open Pickup notices and press Got it/)
    expect(within(dialog).getByText("Got it")).toBeInTheDocument()
    expect(
      within(dialog).getByText(/Open the chest to count your coins/i)
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/upgrade a mixer's tier for faster brews/i)
    ).toBeInTheDocument()
  })

  it("lists keyboard shortcuts and tailors the 2D fallback note to the mode", () => {
    const { rerender } = render(<Harness mode="3d" />)
    let dialog = screen.getByRole("dialog", { name: "How to play" })
    const keycaps = Array.from(dialog.querySelectorAll("kbd")).map(
      (keycap) => keycap.textContent
    )
    expect(keycaps).toEqual(["Tab", "Enter", "Space", "Esc", "Arrow keys"])
    expect(
      within(dialog).getByText(/Close the top panel, menu or dialog/i)
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole("heading", { name: "2D fallback" })
    ).toBeInTheDocument()
    expect(
      within(dialog).getByText(/choose 2D view/i)
    ).toBeInTheDocument()

    rerender(<Harness mode="2d" />)
    dialog = screen.getByRole("dialog", { name: "How to play" })
    expect(
      within(dialog).getByRole("heading", { name: "You’re in the 2D workbench" })
    ).toBeInTheDocument()
    expect(within(dialog).getByText(/choose Try 3D/i)).toBeInTheDocument()
  })

  it("closes via the Close button, Esc, and returns focus to the opener", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const close = screen.getByRole("button", { name: "Close" })
    expect(close).toHaveClass("min-h-11")
    expect(screen.getByRole("button", { name: "Close help" })).toHaveClass(
      "min-h-11",
      "min-w-11"
    )

    await user.click(close)
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())

    await user.click(screen.getByRole("button", { name: "Open help" }))
    expect(screen.getByRole("dialog", { name: "How to play" })).toBeInTheDocument()
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(screen.getByRole("button", { name: "Open help" })).toHaveFocus()
  })

  it("asks the owner to close when controlled", async () => {
    const user = userEvent.setup()
    const onOpenChange = vi.fn()
    render(<HelpSheet open onOpenChange={onOpenChange} />)
    await user.click(screen.getByRole("button", { name: "Close help" }))
    await user.click(screen.getByRole("button", { name: "Close" }))
    await user.keyboard("{Escape}")
    const requested = onOpenChange.mock.calls.map((call) => call[0])
    expect(requested).toEqual([false, false, false])
  })
})
