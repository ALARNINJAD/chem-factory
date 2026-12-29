import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { renderToString } from "react-dom/server"
import { describe, expect, it, vi } from "vitest"

import {
  CHEST_CLOSE_LABEL,
  CHEST_EMPTY_COPY,
  ChestPlaque,
  chestBalanceValue,
  chestOpenAnnouncement,
  isChestEmpty,
} from "./ChestPlaque"

function balanceLine(plaque: HTMLElement): string {
  return (
    plaque
      .querySelector('[data-slot="chest-plaque-balance"]')
      ?.textContent?.replace(/\s+/g, " ")
      .trim() ?? ""
  )
}

describe("ChestPlaque — at rest (C22)", () => {
  it("renders nothing while the chest is closed: no balance, no number, no controls, no live region", () => {
    const { container, rerender } = render(
      <ChestPlaque balance={1250} open={false} />
    )

    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText(/coin/i)).toBeNull()
    expect(screen.queryByText(/1,250/)).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.queryByRole("status")).toBeNull()
    expect(screen.queryByRole("group", { name: "Chest" })).toBeNull()

    // SSR (no effects) is equally silent at rest.
    expect(renderToString(<ChestPlaque balance={1250} open={false} />)).toBe("")

    // Opening shows the number; closing removes it from the DOM again.
    rerender(<ChestPlaque balance={1250} open />)
    expect(screen.getByText("1,250")).toBeInTheDocument()
    rerender(<ChestPlaque balance={1250} open={false} />)
    expect(container).toBeEmptyDOMElement()
    expect(screen.queryByText(/1,250/)).toBeNull()
  })
})

describe("ChestPlaque — open state", () => {
  it("shows CHEST · balance coins (full precision, Brass Gold ≥24px) and a 44px Close chest button", async () => {
    const onClose = vi.fn()
    const user = userEvent.setup()
    render(<ChestPlaque balance={1250} open onClose={onClose} />)

    const plaque = screen.getByRole("group", { name: "Chest" })
    expect(plaque).toHaveAttribute("data-slot", "chest-plaque")
    expect(plaque).toHaveAttribute("data-tone", "wood")
    expect(plaque).toHaveAttribute("data-empty", "false")
    // Deep-wood surface + soft walnut rim (PixelPanel wood).
    expect(
      plaque.querySelector('[data-slot="pixel-panel-surface"]')
    ).toHaveClass("bg-cf-deepwood", "text-cf-parchment")
    expect(plaque.querySelector('[data-slot="pixel-panel-frame"]')).toHaveClass(
      "bg-cf-walnut/70",
      "p-0.5"
    )
    expect(
      plaque.querySelector('[data-slot="pixel-panel-shadow"]')
    ).toHaveClass("bg-cf-shadow")

    // CoinAmount renders the number and its “coins” label as sibling spans
    // (visually spaced by gap classes), so the raw text may omit that space.
    expect(balanceLine(plaque)).toMatch(/^CHEST · 1,250 ?coins$/)

    const amount = plaque.querySelector('[data-slot="coin-amount"]')
    expect(amount).toHaveAttribute("data-tone", "dark")
    expect(amount).toHaveClass(
      "text-cf-brass",
      "text-2xl",
      "font-pixel",
      "font-bold"
    )
    expect(plaque.querySelector('[data-slot="coin-glyph"]')).not.toBeNull()

    // No compact formatting anywhere.
    expect(plaque.textContent).not.toMatch(/1\.3K|1\.25K|1\.2K/i)
    expect(screen.queryByText(CHEST_EMPTY_COPY)).toBeNull()

    const close = screen.getByRole("button", { name: CHEST_CLOSE_LABEL })
    expect(close).toHaveTextContent("Close chest")
    expect(close).toHaveClass("min-h-11", "min-w-11")
    await user.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it.each([
    [250, "250"],
    [1250, "1,250"],
    [1234567, "1,234,567"],
    [999999999, "999,999,999"],
  ])("formats %i as %s with grouping and full precision", (balance, text) => {
    render(<ChestPlaque balance={balance} open />)
    const plaque = screen.getByRole("group", { name: "Chest" })
    const line = balanceLine(plaque)
    expect(line.startsWith(`CHEST · ${text}`)).toBe(true)
    expect(line).toMatch(/ ?coins$/)
    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it("zero balance still shows CHEST · 0 coins plus 'The chest is empty.'", () => {
    render(<ChestPlaque balance={0} open />)
    const plaque = screen.getByRole("group", { name: "Chest" })

    expect(plaque).toHaveAttribute("data-empty", "true")
    expect(balanceLine(plaque)).toMatch(/^CHEST · 0 ?coins$/)
    expect(screen.getByText(CHEST_EMPTY_COPY)).toBeInTheDocument()
    expect(CHEST_EMPTY_COPY).toBe("The chest is empty.")
    expect(screen.getByRole("status")).toHaveTextContent("Chest open. 0 coins.")
    expect(
      screen.getByRole("button", { name: "Close chest" })
    ).toBeInTheDocument()
  })

  it("treats negative and non-finite balances as an empty chest (0 coins)", () => {
    const { rerender } = render(<ChestPlaque balance={-40} open />)
    expect(screen.getByText(CHEST_EMPTY_COPY)).toBeInTheDocument()
    expect(screen.getByText("0")).toBeInTheDocument()

    // A sub-0.5 balance also displays as 0 coins (never "0.4 coins").
    rerender(<ChestPlaque balance={0.4} open />)
    expect(screen.getByText(CHEST_EMPTY_COPY)).toBeInTheDocument()
    expect(screen.getByText("0")).toBeInTheDocument()
    expect(
      screen.getByRole("group", { name: "Chest" }).textContent
    ).not.toContain("0.4")

    rerender(<ChestPlaque balance={Number.NaN} open />)
    expect(screen.getByText(CHEST_EMPTY_COPY)).toBeInTheDocument()

    rerender(<ChestPlaque balance={Number.POSITIVE_INFINITY} open />)
    expect(screen.getByText(CHEST_EMPTY_COPY)).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Chest open. 0 coins.")
  })

  it("applies className and style to the plaque root", () => {
    render(
      <ChestPlaque
        balance={250}
        open
        className="bottom-4 left-4"
        style={{ marginTop: 12 }}
      />
    )
    const plaque = screen.getByRole("group", { name: "Chest" })
    expect(plaque).toHaveClass("bottom-4", "left-4")
    expect(plaque).toHaveStyle({ marginTop: "12px" })
  })
})

describe("ChestPlaque — polite opening announcement", () => {
  it("announces 'Chest open. {n} coins.' once per open and keeps the plaque live without re-announcing", () => {
    const { rerender } = render(<ChestPlaque balance={250} open />)
    const status = screen.getByRole("status")

    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toHaveAttribute("aria-atomic", "true")
    expect(status).toHaveTextContent("Chest open. 250 coins.")

    // Re-render while open with the same balance: nothing new to announce.
    rerender(<ChestPlaque balance={250} open />)
    expect(status).toHaveTextContent("Chest open. 250 coins.")

    // Profile refresh while open: the visible plaque follows profile.balance
    // immediately, while the opening announcement is not repeated.
    rerender(<ChestPlaque balance={975} open />)
    expect(screen.getByText("975")).toBeInTheDocument()
    expect(screen.getByRole("group", { name: "Chest" }).textContent).toContain(
      "CHEST"
    )
    expect(status).toHaveTextContent("Chest open. 250 coins.")

    // Close removes the live region; reopening announces the new balance once.
    rerender(<ChestPlaque balance={1400} open={false} />)
    expect(screen.queryByRole("status")).toBeNull()
    rerender(<ChestPlaque balance={1400} open />)
    expect(screen.getByRole("status")).toHaveTextContent(
      "Chest open. 1,400 coins."
    )
  })

  it("announce={false} keeps the live region silent for hosts that use the global live region", () => {
    render(<ChestPlaque balance={250} open announce={false} />)
    const status = screen.getByRole("status")
    expect(status).toHaveAttribute("aria-live", "polite")
    expect(status).toBeEmptyDOMElement()
    // The visible balance is still present and readable.
    expect(screen.getByText("250")).toBeInTheDocument()
  })
})

describe("ChestPlaque — SSR", () => {
  it("renders the plaque content on the server without running effects", () => {
    const html = renderToString(<ChestPlaque balance={1250} open />)
    expect(html).toContain("chest-plaque")
    expect(html).toContain("CHEST")
    expect(html).toContain("1,250")
    expect(html).toContain("coins")
    expect(html).toContain("Close chest")
    // The live region is filled after mount only.
    expect(html).not.toContain("Chest open.")
  })
})

describe("ChestPlaque — pure helpers", () => {
  it("chestBalanceValue normalises invalid balances and keeps full precision", () => {
    expect(chestBalanceValue(1250)).toBe(1250)
    expect(chestBalanceValue(0)).toBe(0)
    expect(chestBalanceValue(-5)).toBe(0)
    expect(chestBalanceValue(Number.NaN)).toBe(0)
    expect(chestBalanceValue(Number.POSITIVE_INFINITY)).toBe(0)
  })

  it("isChestEmpty matches what the plaque displays (rounds to 0 coins)", () => {
    expect(isChestEmpty(0)).toBe(true)
    expect(isChestEmpty(0.4)).toBe(true)
    expect(isChestEmpty(-10)).toBe(true)
    expect(isChestEmpty(Number.NaN)).toBe(true)
    expect(isChestEmpty(0.5)).toBe(false)
    expect(isChestEmpty(1)).toBe(false)
    expect(isChestEmpty(250)).toBe(false)
  })

  it("chestOpenAnnouncement matches the UX copy for zero, one and grouped amounts", () => {
    expect(chestOpenAnnouncement(250)).toBe("Chest open. 250 coins.")
    expect(chestOpenAnnouncement(0)).toBe("Chest open. 0 coins.")
    expect(chestOpenAnnouncement(1)).toBe("Chest open. 1 coin.")
    expect(chestOpenAnnouncement(1_234_567)).toBe(
      "Chest open. 1,234,567 coins."
    )
    expect(chestOpenAnnouncement(-40)).toBe("Chest open. 0 coins.")
    expect(chestOpenAnnouncement(Number.NaN)).toBe("Chest open. 0 coins.")
  })
})
