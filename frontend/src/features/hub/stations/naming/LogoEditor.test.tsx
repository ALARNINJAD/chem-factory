import * as React from "react"
import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import {
  ERASER_HEX,
  PALETTE_8,
  PALETTE_NAMES,
  defaultPattern,
  emptyLogoDraft,
  isValidLogoGrid,
  logoCellLabel,
  serializeLogoDraft,
} from "@/lib/logo"
import type { LogoDraft } from "@/lib/logo"
import { LogoEditor } from "./LogoEditor"

interface HarnessProps {
  initial?: LogoDraft
  type?: string
  disabled?: boolean
  onChange?: (draft: LogoDraft) => void
}

function Harness({ initial, type = "liquid", disabled = false, onChange }: HarnessProps) {
  const [value, setValue] = React.useState<LogoDraft>(() => initial ?? defaultPattern("test"))
  return (
    <LogoEditor
      value={value}
      type={type}
      materialId="mix-1"
      disabled={disabled}
      onChange={(next) => {
        setValue(next)
        onChange?.(next)
      }}
    />
  )
}

function getGrid(): HTMLElement {
  return screen.getByRole("grid", { name: "Logo, 10 rows by 10 columns" })
}

function getCells(grid: HTMLElement = getGrid()): HTMLElement[] {
  return within(grid).getAllByRole("gridcell")
}

function cellValues(): string[] {
  return getCells().map((cell) => cell.getAttribute("data-cell") ?? "")
}

function mockGridRect(grid: HTMLElement) {
  grid.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect
}

describe("LogoEditor rendering & accessibility", () => {
  it("renders a 10×10 composite grid with labelled cells, palette state and live preview", () => {
    const initial = defaultPattern("test")
    const { rerender } = render(<Harness initial={initial} type="liquid" />)
    const grid = getGrid()
    const cells = getCells(grid)

    expect(cells).toHaveLength(100)
    expect(grid).toHaveAttribute("tabindex", "0")
    expect(grid).toHaveAttribute("aria-rowcount", "10")
    expect(grid).toHaveAttribute("aria-colcount", "10")
    expect(grid).toHaveAttribute("aria-activedescendant", cells[0].id)
    expect(cells[0]).toHaveAttribute("aria-selected", "true")
    expect(cells[0]).toHaveAttribute(
      "aria-label",
      `Row 1, column 1: ${logoCellLabel(initial[0][0])}. Press Enter to paint.`
    )
    expect(cells.filter((cell) => cell.hasAttribute("tabindex"))).toHaveLength(0)
    expect(cells[0].querySelector('[data-part="cursor"]')).not.toBeNull()
    expect(grid).toHaveAccessibleDescription(/Use the arrow keys to move between cells/)

    const preview = screen.getByRole("img", { name: "Live preview of your discovery" })
    expect(preview.closest('[data-slot="container-preview"]')).toHaveAttribute("data-container", "liquid")

    expect(screen.getByRole("button", { name: "Brush" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Eraser" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Potion Blue" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Eraser colour" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
    expect(screen.getByRole("status")).toHaveTextContent("Brush · Potion Blue")
    expect(screen.getByRole("img", { name: "Current: Potion Blue" })).toBeInTheDocument()

    for (const hex of PALETTE_8) {
      expect(screen.getByRole("button", { name: PALETTE_NAMES[hex] })).toHaveAttribute("title", PALETTE_NAMES[hex])
    }

    rerender(<Harness initial={initial} type="gas" />)
    expect(
      screen.getByRole("img", { name: "Live preview of your discovery" }).closest('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "gas")
    rerender(<Harness initial={initial} type="solid" />)
    expect(
      screen.getByRole("img", { name: "Live preview of your discovery" }).closest('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "solid")
  })

  it("locks every control when disabled", async () => {
    const onChange = vi.fn()
    render(<Harness initial={emptyLogoDraft()} disabled onChange={onChange} />)
    const grid = getGrid()
    expect(grid).toHaveAttribute("tabindex", "-1")
    expect(screen.getByRole("button", { name: "Brush" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Fill" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Random" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Berry" })).toBeDisabled()

    fireEvent.keyDown(grid, { key: "Enter" })
    fireEvent.keyDown(grid, { key: "ArrowRight" })
    fireEvent.pointerDown(getCells(grid)[0], { pointerId: 1, button: 0, pointerType: "mouse" })
    fireEvent.pointerUp(grid, { pointerId: 1 })
    expect(onChange).not.toHaveBeenCalled()
    expect(cellValues()[0]).toBe("empty")
  })
})

describe("LogoEditor pointer painting", () => {
  it("paints a cell, reports a serializable draft and undoes the stroke", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={emptyLogoDraft()} onChange={onChange} />)
    const grid = getGrid()
    const cell = getCells(grid)[11] // row 1, col 1 (0-based)

    fireEvent.pointerDown(cell, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1 })
    fireEvent.pointerUp(grid, { pointerId: 1, pointerType: "mouse" })

    expect(cell).toHaveAttribute("data-cell", "#38b6ff")
    expect(cell).toHaveAttribute("aria-label", "Row 2, column 2: Potion Blue. Press Enter to paint.")
    expect(cell).toHaveAttribute("aria-selected", "true")
    expect(grid).toHaveAttribute("aria-activedescendant", cell.id)

    const draft = onChange.mock.calls.at(-1)?.[0] as LogoDraft
    const wire = serializeLogoDraft(draft)
    expect(isValidLogoGrid(wire)).toBe(true)
    expect(wire[1][1]).toBe("#38b6ff")
    expect(wire[0][0]).toBe(ERASER_HEX)
    expect(wire.flat().filter((hex) => hex === ERASER_HEX)).toHaveLength(99)

    const undo = screen.getByRole("button", { name: "Undo" })
    expect(undo).toBeEnabled()
    await user.click(undo)
    expect(cell).toHaveAttribute("data-cell", "empty")
    expect(screen.getByRole("status")).toHaveTextContent("Undone")
    expect(undo).toBeDisabled()
  })

  it("drag-paints across cells with one undo snapshot per stroke", async () => {
    const user = userEvent.setup()
    render(<Harness initial={emptyLogoDraft()} />)
    const grid = getGrid()
    mockGridRect(grid)
    const cells = getCells(grid)

    fireEvent.pointerDown(cells[0], { pointerId: 7, pointerType: "mouse", button: 0, buttons: 1, clientX: 5, clientY: 5 })
    fireEvent.pointerMove(grid, { pointerId: 7, pointerType: "mouse", buttons: 1, clientX: 25, clientY: 5 })
    fireEvent.pointerMove(grid, { pointerId: 7, pointerType: "mouse", buttons: 1, clientX: 45, clientY: 5 })
    fireEvent.pointerMove(grid, { pointerId: 7, pointerType: "mouse", buttons: 1, clientX: 45, clientY: 5 })
    fireEvent.pointerUp(grid, { pointerId: 7, pointerType: "mouse", clientX: 45, clientY: 5 })

    expect([cells[0], cells[2], cells[4]].map((cell) => cell.getAttribute("data-cell"))).toEqual([
      "#38b6ff",
      "#38b6ff",
      "#38b6ff",
    ])
    expect(cells[1]).toHaveAttribute("data-cell", "empty")
    expect(cells[10]).toHaveAttribute("data-cell", "empty")
    expect(grid).toHaveAttribute("aria-activedescendant", cells[4].id)

    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(cellValues().every((value) => value === "empty")).toBe(true)
    expect(screen.getByRole("button", { name: "Undo" })).toBeDisabled()
  })

  it("erases with the Eraser tool and swatch, and colors with a palette swatch", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial={emptyLogoDraft()} onChange={onChange} />)
    const grid = getGrid()
    const cells = getCells(grid)
    const paint = (cell: HTMLElement) => {
      fireEvent.pointerDown(cell, { pointerId: 1, pointerType: "mouse", button: 0 })
      fireEvent.pointerUp(grid, { pointerId: 1, pointerType: "mouse" })
    }

    await user.click(screen.getByRole("button", { name: "Berry" }))
    expect(screen.getByRole("button", { name: "Berry" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Potion Blue" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("img", { name: "Current: Berry" })).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent("Brush · Berry")
    paint(cells[0])
    expect(cells[0]).toHaveAttribute("data-cell", "#e05a7a")

    await user.click(screen.getByRole("button", { name: "Eraser" }))
    expect(screen.getByRole("button", { name: "Eraser" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Brush" })).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("img", { name: "Current: Eraser" })).toBeInTheDocument()
    expect(screen.getByRole("status")).toHaveTextContent(/^Eraser$/)
    paint(cells[0])
    expect(cells[0]).toHaveAttribute("data-cell", "empty")
    expect(cells[0]).toHaveAttribute("aria-label", "Row 1, column 1: empty. Press Enter to paint.")
    const wire = serializeLogoDraft(onChange.mock.calls.at(-1)?.[0] as LogoDraft)
    expect(wire[0][0]).toBe(ERASER_HEX)
    expect(isValidLogoGrid(wire)).toBe(true)

    await user.click(screen.getByRole("button", { name: "Plum" }))
    expect(screen.getByRole("button", { name: "Brush" })).toHaveAttribute("aria-pressed", "true")
    await user.click(screen.getByRole("button", { name: "Eraser colour" }))
    expect(screen.getByRole("button", { name: "Eraser colour" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Eraser" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Plum" })).toHaveAttribute("aria-pressed", "false")
  })
})

describe("LogoEditor actions & undo depth", () => {
  it("Fill, Clear and Random push snapshots that Undo restores", async () => {
    const user = userEvent.setup()
    const initial = emptyLogoDraft()
    render(<Harness initial={initial} />)
    const undo = screen.getByRole("button", { name: "Undo" })

    await user.click(screen.getByRole("button", { name: "Amber" }))
    await user.click(screen.getByRole("button", { name: "Fill" }))
    expect(cellValues().every((value) => value === "#e08a2c")).toBe(true)
    expect(screen.getByRole("status")).toHaveTextContent("Filled with Amber")

    await user.click(undo)
    expect(cellValues().every((value) => value === "empty")).toBe(true)

    await user.click(screen.getByRole("button", { name: "Fill" }))
    await user.click(screen.getByRole("button", { name: "Clear" }))
    expect(cellValues().every((value) => value === "empty")).toBe(true)
    expect(screen.getByRole("status")).toHaveTextContent("Cleared")
    await user.click(undo)
    expect(cellValues().every((value) => value === "#e08a2c")).toBe(true)

    await user.click(screen.getByRole("button", { name: "Random" }))
    expect(screen.getByRole("status")).toHaveTextContent("New random pattern")
    const randomValues = cellValues()
    for (let row = 0; row < 10; row++) {
      for (let col = 0; col < 5; col++) {
        expect(randomValues[row * 10 + col]).toBe(randomValues[row * 10 + 9 - col])
      }
    }
    expect(randomValues.some((value) => value !== "empty")).toBe(true)
    expect(randomValues.every((value) => value === "empty" || PALETTE_8.includes(value as never))).toBe(true)

    await user.click(undo)
    expect(cellValues().every((value) => value === "#e08a2c")).toBe(true)
    await user.click(undo)
    expect(cellValues().every((value) => value === "empty")).toBe(true)
    expect(undo).toBeDisabled()
  })

  it("undoes at least 10 separate paints, then stops at the 20-snapshot cap", async () => {
    const user = userEvent.setup()
    render(<Harness initial={emptyLogoDraft()} />)
    const grid = getGrid()
    const cells = getCells(grid)
    const undo = screen.getByRole("button", { name: "Undo" })

    const paintCell = (index: number) => {
      fireEvent.pointerDown(cells[index], { pointerId: 1, pointerType: "mouse", button: 0 })
      fireEvent.pointerUp(grid, { pointerId: 1, pointerType: "mouse" })
    }

    for (let i = 0; i < 12; i++) paintCell(i)
    expect(cellValues().slice(0, 12).every((value) => value === "#38b6ff")).toBe(true)
    for (let i = 0; i < 12; i++) await user.click(undo)
    expect(cellValues().every((value) => value === "empty")).toBe(true)
    expect(undo).toBeDisabled()

    for (let i = 0; i < 22; i++) paintCell(i)
    for (let i = 0; i < 22; i++) {
      if (!undo.hasAttribute("disabled")) await user.click(undo)
    }
    expect(cellValues().slice(0, 2)).toEqual(["#38b6ff", "#38b6ff"])
    expect(cellValues().slice(2, 22).every((value) => value === "empty")).toBe(true)
    expect(undo).toBeDisabled()
  })
})

describe("LogoEditor keyboard painting", () => {
  it("moves the cursor with arrows/Home/End and paints with Enter, Space, Backspace and Delete", async () => {
    const user = userEvent.setup()
    render(<Harness initial={emptyLogoDraft()} />)
    const grid = getGrid()
    const cells = getCells(grid)
    grid.focus()
    expect(grid).toHaveFocus()

    fireEvent.keyDown(grid, { key: "ArrowRight" })
    expect(cells[1]).toHaveAttribute("aria-selected", "true")
    expect(grid).toHaveAttribute("aria-activedescendant", cells[1].id)
    fireEvent.keyDown(grid, { key: "ArrowDown" })
    expect(cells[11]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "End" })
    expect(cells[19]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "ArrowRight" })
    expect(cells[19]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "Home" })
    expect(cells[10]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "ArrowLeft" })
    expect(cells[10]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "ArrowUp" })
    expect(cells[0]).toHaveAttribute("aria-selected", "true")
    fireEvent.keyDown(grid, { key: "ArrowUp" })
    expect(cells[0]).toHaveAttribute("aria-selected", "true")
    expect(cellValues().every((value) => value === "empty")).toBe(true)

    // Space paints at the cursor.
    fireEvent.keyDown(grid, { key: " " })
    expect(cells[0]).toHaveAttribute("data-cell", "#38b6ff")
    // Move and paint with Enter.
    fireEvent.keyDown(grid, { key: "ArrowRight" })
    fireEvent.keyDown(grid, { key: "Enter" })
    expect(cells[1]).toHaveAttribute("data-cell", "#38b6ff")
    // Switch colour with the keyboard on a swatch, then Enter paints it.
    await user.click(screen.getByRole("button", { name: "Teal" }))
    fireEvent.keyDown(grid, { key: "ArrowDown" })
    fireEvent.keyDown(grid, { key: "Enter" })
    expect(cells[11]).toHaveAttribute("data-cell", "#2fbfaf")
    // Backspace erases regardless of the active tool.
    fireEvent.keyDown(grid, { key: "Backspace" })
    expect(cells[11]).toHaveAttribute("data-cell", "empty")
    // Paint again, then Delete erases.
    fireEvent.keyDown(grid, { key: "Enter" })
    expect(cells[11]).toHaveAttribute("data-cell", "#2fbfaf")
    fireEvent.keyDown(grid, { key: "Delete" })
    expect(cells[11]).toHaveAttribute("data-cell", "empty")

    // Undo reverts the last erase (snapshot pushed by the erase itself).
    await user.click(screen.getByRole("button", { name: "Undo" }))
    expect(cells[11]).toHaveAttribute("data-cell", "#2fbfaf")
    expect(screen.getByRole("status")).toHaveTextContent("Undone")
  })
})
