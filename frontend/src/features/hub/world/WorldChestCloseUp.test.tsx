import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import { makeProfile } from "@/test/factories"
import { CHEST_ACTIVE_LINE, CHEST_EMPTY_LINE, WorldChestCloseUp } from "./WorldChestCloseUp"
import { WorldCloseUps } from "./WorldCloseUps"

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

function balanceText(root: ParentNode): string {
  return (
    root.querySelector('[data-part="chest-balance"]')?.textContent?.replace(/\s+/g, " ").trim() ??
    ""
  )
}

describe("WorldChestCloseUp", () => {
  it("shows the full-precision balance in the chest popover with the active-chest copy", () => {
    const onClose = vi.fn()
    render(<WorldChestCloseUp balance={1250} onClose={onClose} />)

    const root = document.querySelector('[data-slot="world-chest-closeup"]')
    expect(root).not.toBeNull()
    const dialog = screen.getByRole("dialog", { name: "Chest: 1,250 coins" })
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).toHaveFocus()

    expect(balanceText(dialog)).toContain("1,250")
    expect(balanceText(dialog)).toContain("coins")
    expect(dialog).toHaveTextContent("in your chest")
    expect(dialog.querySelector('[data-part="chest-copy"]')).toHaveTextContent(
      CHEST_ACTIVE_LINE
    )
    expect(dialog.querySelector('[data-slot="coin-amount"]')).toHaveClass(
      "text-2xl",
      "text-cf-brass"
    )
    // Anchored at CHEST.anchor lifted above / in front of the chest.
    expect(document.querySelector('[data-world-spot="chest"]')).not.toBeNull()
    // No separate ChestPlaque card is rendered here.
    expect(document.querySelector('[data-slot="chest-plaque"]')).toBeNull()
  })

  it("shows the empty-chest line for zero, negative and non-finite balances", () => {
    for (const balance of [0, -5, Number.NaN]) {
      const { unmount } = render(
        <WorldChestCloseUp balance={balance} onClose={vi.fn()} />
      )
      const dialog = screen.getByRole("dialog", { name: "Chest: 0 coins" })
      expect(balanceText(dialog)).toContain("0")
      expect(dialog.querySelector('[data-part="chest-copy"]')).toHaveTextContent(
        CHEST_EMPTY_LINE
      )
      unmount()
    }
  })

  it("closes via the X button and the back chip", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(<WorldChestCloseUp balance={480} onClose={onClose} />)

    await user.click(screen.getByRole("button", { name: "Close chest" }))
    expect(onClose).toHaveBeenCalledTimes(1)

    const chip = screen.getByRole("button", { name: "Back to workshop" })
    expect(chip).toHaveTextContent("Chest closeup")
    await user.click(chip)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it("sits inside the WorldCloseUps root and closes on Escape", () => {
    const onClose = vi.fn()
    render(
      <WorldCloseUps
        layer={{ kind: "chest", invoker: "chest" }}
        profile={makeProfile({ balance: 480 })}
        inventory={null}
        discoveryEntries={[]}
        onClose={onClose}
        onOpenUpgrade={vi.fn()}
        onOpenChest={vi.fn()}
      />
    )
    expect(document.querySelector('[data-slot="world-closeups"]')).toHaveAttribute(
      "data-layer",
      "chest"
    )
    expect(screen.getByRole("dialog", { name: "Chest: 480 coins" })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
