import { act, fireEvent, render, renderHook, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { describe, expect, it, vi } from "vitest"

import type { ScreenPoint } from "@/three/useProjectedAnchors"
import type { ProjectedPointsHandle } from "@/three/useProjectedPoints"
import { WorldBackChip } from "./WorldBackChip"
import { WorldPopover } from "./WorldPopover"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"
import {
  isInsideModalPopup,
  shouldCloseWorldOnEscape,
  useWorldEscape,
} from "./useWorldEscape"

/** Controllable projection handle for WorldSpot tests. */
function makeHandle(initial: Record<string, ScreenPoint>): {
  handle: ProjectedPointsHandle
  update: (next: Record<string, ScreenPoint>) => void
} {
  let positions: Record<string, ScreenPoint> = { ...initial }
  const listeners = new Set<(p: Record<string, ScreenPoint>) => void>()
  const handle: ProjectedPointsHandle = {
    get positions() {
      return positions
    },
    get(id) {
      return positions[id] ?? null
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    refresh() {
      for (const listener of [...listeners]) listener(positions)
      return positions
    },
  }
  return {
    handle,
    update(next) {
      positions = { ...positions, ...next }
      for (const listener of [...listeners]) listener(positions)
    },
  }
}

const VISIBLE: ScreenPoint = { x: 512, y: 384, visible: true, onScreen: true }

describe("WorldTag", () => {
  it("can opt out of the rise entrance so another animation owns the element", () => {
    render(<WorldTag label="New note" rise={false} className="animate-cf-flash" />)
    const tag = screen.getByRole("button", { name: "New note" })
    expect(tag).not.toHaveClass("animate-cf-rise")
    expect(tag).toHaveClass("animate-cf-flash")
  })

  it("renders a real button with tone/size data and label, caption, badge and icon", () => {
    render(
      <WorldTag
        icon={<span data-testid="icon">i</span>}
        label="Glowing Dust"
        caption="×4"
        badge={<span data-testid="badge">★</span>}
        tone="primary"
        size="sm"
        title="Glowing Dust"
        aria-label="Slot 1, Glowing Dust"
      />
    )
    const tag = screen.getByRole("button", { name: "Slot 1, Glowing Dust" })
    expect(tag).toHaveAttribute("type", "button")
    expect(tag).toHaveAttribute("data-slot", "world-tag")
    expect(tag).toHaveClass("animate-cf-rise")
    expect(tag).toHaveAttribute("data-tone", "primary")
    expect(tag).toHaveAttribute("data-size", "sm")
    expect(tag).toHaveAttribute("title", "Glowing Dust")
    expect(tag).toHaveTextContent("Glowing Dust")
    expect(tag).toHaveTextContent("×4")
    expect(screen.getByTestId("badge")).toBeInTheDocument()
    // Decorative icon wrapper is hidden from assistive tech.
    expect(screen.getByTestId("icon").closest("[aria-hidden='true']")).not.toBeNull()
    // Focus-visible brass ring + dark glass base classes.
    expect(tag.className).toContain("focus-visible:outline-cf-brass")
    expect(tag.className).toContain("backdrop-blur-md")
    expect(tag.className).toContain("min-h-10")
    // aria-pressed is only emitted for selectable tags.
    expect(tag).not.toHaveAttribute("aria-pressed")
  })

  it("emits aria-pressed when pressed and handles clicks / disabled", async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    const { rerender } = render(
      <WorldTag label="Selected" tone="selected" pressed onClick={onClick} />
    )
    const tag = screen.getByRole("button", { name: "Selected" })
    expect(tag).toHaveAttribute("aria-pressed", "true")
    expect(tag).toHaveAttribute("data-tone", "selected")
    expect(tag.className).toContain("min-h-11")
    await user.click(tag)
    expect(onClick).toHaveBeenCalledTimes(1)

    rerender(
      <WorldTag label="Selected" tone="selected" pressed disabled onClick={onClick} />
    )
    const disabled = screen.getByRole("button", { name: "Selected" })
    expect(disabled).toBeDisabled()
    await user.click(disabled)
    expect(onClick).toHaveBeenCalledTimes(1)

    rerender(<WorldTag label="Idle" onClick={onClick} />)
    // Without `pressed` the attribute is omitted entirely.
    expect(screen.getByRole("button", { name: "Idle" })).not.toHaveAttribute(
      "aria-pressed"
    )
  })
})

describe("WorldPopover", () => {
  it("renders a non-modal labelled dialog with header, body, footer and close button", async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <WorldPopover
        title="Slot 3"
        icon={<span data-testid="pop-icon">i</span>}
        side="left"
        onClose={onClose}
        footer={<button type="button">Sell at market</button>}
      >
        <p>Body copy</p>
      </WorldPopover>
    )
    const dialog = screen.getByRole("dialog", { name: "Slot 3" })
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).toHaveAttribute("data-side", "left")
    expect(dialog).toHaveAttribute("tabindex", "-1")
    expect(dialog).not.toHaveAttribute("aria-modal")
    expect(dialog.className).toContain("min-w-[min(220px,calc(100vw-24px))]")
    expect(dialog.className).toContain("w-[min(300px,calc(100vw-24px))]")
    expect(dialog.querySelector('[data-part="stem"]')).not.toBeNull()
    expect(screen.getByText("Body copy")).toBeInTheDocument()
    expect(screen.getByTestId("pop-icon")).toBeInTheDocument()

    // Focuses itself on open; clicking inside never closes it.
    expect(dialog).toHaveFocus()
    await user.click(screen.getByText("Body copy"))
    expect(onClose).not.toHaveBeenCalled()

    const close = screen.getByRole("button", { name: "Close Slot 3" })
    expect(close).toHaveClass("min-h-11", "min-w-11")
    await user.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(screen.getByRole("button", { name: "Sell at market" })).toBeInTheDocument()
  })

  it("uses an explicit label / closeLabel and re-focuses when focusKey changes", () => {
    const { rerender } = render(
      <WorldPopover
        title="Chest"
        label="Chest: 480 coins"
        closeLabel="Close chest"
        focusKey="a"
      >
        <p>Body</p>
      </WorldPopover>
    )
    const dialog = screen.getByRole("dialog", { name: "Chest: 480 coins" })
    expect(dialog).toHaveFocus()
    expect(screen.queryByRole("button")).toBeNull()

    dialog.blur()
    expect(dialog).not.toHaveFocus()
    // Same key → no refocus.
    rerender(
      <WorldPopover
        title="Chest"
        label="Chest: 480 coins"
        closeLabel="Close chest"
        focusKey="a"
      >
        <p>Body</p>
      </WorldPopover>
    )
    expect(dialog).not.toHaveFocus()
    // New key → refocus.
    rerender(
      <WorldPopover title="Chest" label="Chest: 480 coins" focusKey="b" onClose={() => {}}>
        <p>Body</p>
      </WorldPopover>
    )
    expect(screen.getByRole("dialog")).toHaveFocus()
    expect(screen.getByRole("button", { name: "Close Chest: 480 coins" })).toBeInTheDocument()

  })

  it("does not move focus when focusKey is null", () => {
    render(
      <WorldPopover title="Chest" focusKey={null}>
        <p>Body</p>
      </WorldPopover>
    )
    expect(screen.getByRole("dialog")).not.toHaveFocus()
  })
})

describe("WorldBackChip", () => {
  it("is a 44px back chip with station label, Esc hint and accessible name", async () => {
    const user = userEvent.setup()
    const onBack = vi.fn()
    render(
      <WorldBackChip
        backLabel="Back to workshop"
        label="Shelf 1 closeup"
        onBack={onBack}
      />
    )
    const chip = screen.getByRole("button", { name: "Back to workshop" })
    expect(chip).toHaveAttribute("data-slot", "world-back-chip")
    expect(chip).toHaveClass("min-h-11", "rounded-full", "fixed")
    expect(chip).toHaveTextContent("Back to workshop")
    expect(chip).toHaveTextContent("Shelf 1 closeup")
    expect(chip.querySelector("kbd")).toHaveTextContent("Esc")
    expect(chip.querySelector("kbd")?.className).toContain("hidden")
    expect(chip.querySelector("kbd")?.className).toContain("sm:inline-flex")
    await user.click(chip)
    expect(onBack).toHaveBeenCalledTimes(1)
  })
})

describe("WorldSpot", () => {
  it("pins content to the projected point with placement, offset and visibility", () => {
    const { handle, update } = makeHandle({ a: VISIBLE })
    const { container } = render(
      <WorldSpot
        anchors={handle}
        anchorId="a"
        placement="center-bottom"
        offset={[4, -6]}
        estimate={{ width: 100, height: 40 }}
      >
        <span>tag</span>
      </WorldSpot>
    )
    const spot = container.querySelector<HTMLElement>('[data-world-spot="a"]')!
    // anchor (512+4, 384−6) = (516, 378); center-bottom → (516−50, 378−40) = (466, 338).
    expect(spot.style.visibility).toBe("visible")
    expect(spot.style.transform).toBe("translate3d(466px, 338px, 0px)")
    expect(spot.className).toContain("pointer-events-none")
    expect(spot.className).toContain("absolute")
    expect(spot.className).toContain("top-0")
    expect(spot.className).toContain("left-0")
    expect(spot.querySelector(".pointer-events-auto")).not.toBeNull()

    // Point leaves the screen → hidden + pointer-events none.
    act(() => {
      update({ a: { x: 512, y: 384, visible: true, onScreen: false } })
    })
    expect(spot.style.visibility).toBe("hidden")
    expect(spot.style.pointerEvents).toBe("none")

    // Behind the camera → hidden too.
    act(() => {
      update({ a: { x: 512, y: 384, visible: false, onScreen: false } })
    })
    expect(spot.style.visibility).toBe("hidden")

    // Back on screen → visible again with the fresh transform.
    act(() => {
      update({ a: { x: 100, y: 200, visible: true, onScreen: true } })
    })
    expect(spot.style.visibility).toBe("visible")
    expect(spot.style.transform).toBe("translate3d(54px, 154px, 0px)")
  })

  it("clamps the content box inside the viewport near the edges (mobile safety)", () => {
    const { handle } = makeHandle({
      corner: { x: 1020, y: 760, visible: true, onScreen: true },
    })
    render(
      <WorldSpot
        anchors={handle}
        anchorId="corner"
        placement="right"
        estimate={{ width: 200, height: 100 }}
      >
        <span>popover</span>
      </WorldSpot>
    )
    const spot = document.querySelector<HTMLElement>('[data-world-spot="corner"]')!
    // jsdom window is 1024×768: x ≤ 1024−200−12 = 812, y ≤ 768−100−12 = 656
    // (desired y = 760 − 50 = 710 → clamped to 656; desired x 1020 → 812).
    expect(spot.style.transform).toBe("translate3d(812px, 656px, 0px)")

    // Clamping can be turned off explicitly.
    const second = makeHandle({
      corner: { x: 1020, y: 760, visible: true, onScreen: true },
    })
    const { container } = render(
      <WorldSpot
        anchors={second.handle}
        anchorId="corner"
        placement="right"
        clamp={false}
        estimate={{ width: 200, height: 100 }}
      >
        <span>popover</span>
      </WorldSpot>
    )
    const unclamped = container.querySelector<HTMLElement>(
      '[data-world-spot="corner"]'
    )!
    expect(unclamped.style.transform).toBe("translate3d(1020px, 710px, 0px)")
  })

  it("hides until the point exists and re-positions when the handle refreshes", () => {
    const { handle, update } = makeHandle({})
    render(
      <WorldSpot anchors={handle} anchorId="late" estimate={{ width: 40, height: 40 }}>
        <span>late</span>
      </WorldSpot>
    )
    const spot = document.querySelector<HTMLElement>('[data-world-spot="late"]')!
    expect(spot.style.visibility).toBe("hidden")
    act(() => {
      update({ late: { x: 200, y: 100, visible: true, onScreen: true } })
    })
    expect(spot.style.visibility).toBe("visible")
    // center placement: (200−20, 100−20)
    expect(spot.style.transform).toBe("translate3d(180px, 80px, 0px)")
  })
})

describe("useWorldEscape", () => {
  it("decides escape purely (key, defaultPrevented, modal/menu targets)", () => {
    const plain = document.createElement("button")
    document.body.appendChild(plain)
    const modal = document.createElement("div")
    modal.setAttribute("role", "dialog")
    modal.setAttribute("aria-modal", "true")
    const modalButton = document.createElement("button")
    modal.appendChild(modalButton)
    document.body.appendChild(modal)
    const menu = document.createElement("div")
    menu.setAttribute("role", "menu")
    const menuItem = document.createElement("div")
    menu.appendChild(menuItem)
    document.body.appendChild(menu)

    expect(
      shouldCloseWorldOnEscape({ key: "Escape", target: plain })
    ).toBe(true)
    expect(shouldCloseWorldOnEscape({ key: "Enter", target: plain })).toBe(false)
    expect(
      shouldCloseWorldOnEscape({
        key: "Escape",
        target: plain,
        defaultPrevented: true,
      })
    ).toBe(false)
    expect(
      shouldCloseWorldOnEscape({ key: "Escape", target: modalButton })
    ).toBe(false)
    expect(isInsideModalPopup(modalButton)).toBe(true)
    expect(isInsideModalPopup(menuItem)).toBe(true)
    expect(isInsideModalPopup(plain)).toBe(false)
    expect(isInsideModalPopup(null)).toBe(false)
    expect(isInsideModalPopup(window)).toBe(false)
    plain.remove()
    modal.remove()
    menu.remove()
  })

  it("calls onClose on window Escape, ignores modal targets and respects enabled", () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender, unmount } = renderHook(
      ({ onClose, enabled }: { onClose: () => void; enabled: boolean }) =>
        useWorldEscape(onClose, enabled),
      { initialProps: { onClose: first, enabled: true } }
    )

    fireEvent.keyDown(window, { key: "Escape" })
    expect(first).toHaveBeenCalledTimes(1)

    // Latest callback is used without re-subscribing.
    rerender({ onClose: second, enabled: true })
    fireEvent.keyDown(window, { key: "a" })
    expect(second).not.toHaveBeenCalled()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(second).toHaveBeenCalledTimes(1)

    // A prevented Escape (dialog handled it) is ignored.
    const prevented = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    })
    prevented.preventDefault()
    act(() => {
      window.dispatchEvent(prevented)
    })
    expect(second).toHaveBeenCalledTimes(1)

    // Escape inside a Base UI-style modal dialog is ignored.
    render(
      <div role="dialog" aria-modal="true">
        <button type="button">inside modal</button>
      </div>
    )
    fireEvent.keyDown(screen.getByRole("button", { name: "inside modal" }), {
      key: "Escape",
    })
    expect(second).toHaveBeenCalledTimes(1)

    // Disabled → no listener.
    rerender({ onClose: second, enabled: false })
    fireEvent.keyDown(window, { key: "Escape" })
    expect(second).toHaveBeenCalledTimes(1)

    rerender({ onClose: second, enabled: true })
    unmount()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(second).toHaveBeenCalledTimes(1)
  })
})

/** Tiny local smoke check that the primitives compose inside a stateful host. */
function SpotHost() {
  const [open, setOpen] = useState(false)
  const { handle } = makeHandle({ a: VISIBLE })
  return (
    <WorldSpot anchors={handle} anchorId="a" placement="center-bottom" estimate={{ width: 80, height: 32 }}>
      <WorldTag label="Open" pressed={open} onClick={() => setOpen((v) => !v)} />
    </WorldSpot>
  )
}

describe("composed spot + tag", () => {
  it("toggles aria-pressed through React state without moving the spot", async () => {
    const user = userEvent.setup()
    const { container } = render(<SpotHost />)
    const spot = container.querySelector<HTMLElement>('[data-world-spot="a"]')!
    const before = spot.style.transform
    const tag = screen.getByRole("button", { name: "Open" })
    expect(tag).toHaveAttribute("aria-pressed", "false")
    await user.click(tag)
    expect(tag).toHaveAttribute("aria-pressed", "true")
    expect(spot.style.transform).toBe(before)
  })
})
