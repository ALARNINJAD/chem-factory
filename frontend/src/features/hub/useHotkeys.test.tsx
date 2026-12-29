import { useRef, useState } from "react"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { resetGameStore, useGameStore } from "@/stores/game.store"
import type { HotspotId } from "@/three/anchors"
import {
  findPendingFocusTarget,
  hotspotButtons,
  isRovingKey,
  isTypingTarget,
  nextHotspotIndex,
  shouldCloseLayerOnEscape,
  useHotkeys,
} from "./useHotkeys"

const IDS: HotspotId[] = ["banner", "shelf-1", "mixer-1", "chest"]

function Harness({
  ids = IDS,
  dialogOpen = false,
}: {
  ids?: HotspotId[]
  dialogOpen?: boolean
}) {
  const groupRef = useRef<HTMLDivElement>(null)
  const [activeId, setActiveId] = useState<HotspotId | null>(ids[0] ?? null)
  const hotkeys = useHotkeys({
    activeId,
    onActiveIdChange: setActiveId,
    groupRef,
    hotspotIds: ids,
    dialogOpen,
  })
  return (
    <div>
      <button
        type="button"
        data-slot="notices-button"
        onClick={() =>
          useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
        }
      >
        Notices
      </button>
      <div
        ref={groupRef}
        id="workshop-stations"
        role="group"
        aria-label="Workshop stations"
        tabIndex={-1}
        onKeyDown={hotkeys.onGroupKeyDown}
        onFocus={hotkeys.onGroupFocus}
      >
        {ids.map((id) => (
          <button
            key={id}
            type="button"
            data-hotspot-id={id}
            onClick={() =>
              useGameStore.getState().openLayer({ kind: "discoveries", invoker: id })
            }
          >
            {id}
          </button>
        ))}
        <input aria-label="inline input" />
      </div>
      <output data-testid="active">{activeId ?? "none"}</output>
    </div>
  )
}

const hotspot = (id: HotspotId) =>
  document.querySelector<HTMLButtonElement>(`[data-hotspot-id="${id}"]`)!

beforeEach(() => {
  resetGameStore()
})

afterEach(() => {
  resetGameStore()
})

describe("useHotkeys — pure helpers", () => {
  it("nextHotspotIndex wraps arrows and jumps with Home/End", () => {
    expect(nextHotspotIndex(0, 4, "ArrowRight")).toBe(1)
    expect(nextHotspotIndex(0, 4, "ArrowDown")).toBe(1)
    expect(nextHotspotIndex(3, 4, "ArrowRight")).toBe(0)
    expect(nextHotspotIndex(0, 4, "ArrowLeft")).toBe(3)
    expect(nextHotspotIndex(2, 4, "ArrowUp")).toBe(1)
    expect(nextHotspotIndex(1, 4, "Home")).toBe(0)
    expect(nextHotspotIndex(0, 4, "End")).toBe(3)
    expect(nextHotspotIndex(0, 0, "ArrowRight")).toBe(-1)
    expect(nextHotspotIndex(99, 4, "Home")).toBe(0)
    expect(nextHotspotIndex(Number.NaN, 4, "ArrowRight")).toBe(1)
  })

  it("isRovingKey accepts only arrow/Home/End keys", () => {
    expect(isRovingKey("ArrowRight")).toBe(true)
    expect(isRovingKey("End")).toBe(true)
    expect(isRovingKey("Enter")).toBe(false)
    expect(isRovingKey("Tab")).toBe(false)
    expect(isRovingKey("a")).toBe(false)
  })

  it("isTypingTarget detects inputs, textareas, selects and contenteditable", () => {
    const input = document.createElement("input")
    const textarea = document.createElement("textarea")
    const select = document.createElement("select")
    const button = document.createElement("button")
    const editable = document.createElement("div")
    editable.setAttribute("contenteditable", "true")
    expect(isTypingTarget(input)).toBe(true)
    expect(isTypingTarget(textarea)).toBe(true)
    expect(isTypingTarget(select)).toBe(true)
    expect(isTypingTarget(editable)).toBe(true)
    expect(isTypingTarget(button)).toBe(false)
    expect(isTypingTarget(null)).toBe(false)
  })

  it("shouldCloseLayerOnEscape defers to dialogs/menus and ignores other keys", () => {
    expect(
      shouldCloseLayerOnEscape({ key: "Escape", layerKind: "mixer", dialogOpen: false })
    ).toBe(true)
    expect(
      shouldCloseLayerOnEscape({ key: "Escape", layerKind: "none", dialogOpen: false })
    ).toBe(false)
    expect(
      shouldCloseLayerOnEscape({ key: "Escape", layerKind: "mixer", dialogOpen: true })
    ).toBe(false)
    expect(
      shouldCloseLayerOnEscape({
        key: "Escape",
        layerKind: "mixer",
        dialogOpen: false,
        menuOpen: true,
      })
    ).toBe(false)
    expect(
      shouldCloseLayerOnEscape({
        key: "Escape",
        layerKind: "mixer",
        dialogOpen: false,
        defaultPrevented: true,
      })
    ).toBe(false)
    expect(
      shouldCloseLayerOnEscape({ key: "Enter", layerKind: "mixer", dialogOpen: false })
    ).toBe(false)
  })

  it("hotspotButtons filters to known hotspot ids in DOM order and findPendingFocusTarget falls back safely", () => {
    render(<Harness />)
    const group = document.getElementById("workshop-stations")!
    expect(hotspotButtons(group).map((b) => b.dataset.hotspotId)).toEqual([
      "banner",
      "shelf-1",
      "mixer-1",
      "chest",
    ])
    expect(hotspotButtons(group, ["chest", "banner"]).map((b) => b.dataset.hotspotId)).toEqual([
      "banner",
      "chest",
    ])
    expect(findPendingFocusTarget(group, "notices")).toBe(
      document.querySelector('[data-slot="notices-button"]')
    )
    expect(findPendingFocusTarget(group, "chest")).toBe(hotspot("chest"))
    expect(findPendingFocusTarget(group, "shelf-2")).toBe(hotspot("banner"))
  })
})

describe("useHotkeys — roving hotspot group", () => {
  it("keeps exactly one hotspot in the Tab order and moves with arrows/Home/End", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(hotspot("banner").tabIndex).toBe(0)
    expect(hotspot("shelf-1").tabIndex).toBe(-1)
    expect(hotspot("mixer-1").tabIndex).toBe(-1)
    expect(hotspot("chest").tabIndex).toBe(-1)

    hotspot("banner").focus()
    await user.keyboard("{ArrowRight}")
    expect(document.activeElement).toBe(hotspot("shelf-1"))
    expect(screen.getByTestId("active").textContent).toBe("shelf-1")

    await user.keyboard("{ArrowDown}")
    expect(document.activeElement).toBe(hotspot("mixer-1"))
    await user.keyboard("{ArrowLeft}")
    expect(document.activeElement).toBe(hotspot("shelf-1"))
    await user.keyboard("{End}")
    expect(document.activeElement).toBe(hotspot("chest"))
    await user.keyboard("{ArrowRight}")
    expect(document.activeElement).toBe(hotspot("banner"))
    await user.keyboard("{ArrowLeft}")
    expect(document.activeElement).toBe(hotspot("chest"))
    await user.keyboard("{Home}")
    expect(document.activeElement).toBe(hotspot("banner"))
  })

  it("never hijacks arrow keys while typing in an input", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const input = screen.getByLabelText("inline input")
    input.focus()
    await user.keyboard("{ArrowRight}")
    expect(document.activeElement).toBe(input)
    expect(screen.getByTestId("active").textContent).toBe("banner")
    fireEvent.keyDown(input, { key: "End" })
    expect(document.activeElement).toBe(input)
  })

  it("Enter activates the focused hotspot plate (opens its layer)", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    hotspot("banner").focus()
    await user.keyboard("{ArrowRight}")
    await user.keyboard("{Enter}")
    expect(useGameStore.getState().layer).toEqual({
      kind: "discoveries",
      invoker: "shelf-1",
    })
  })
})

describe("useHotkeys — Escape layering and focus restore", () => {
  it("Esc closes the open layer and returns focus to its invoker plate", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    hotspot("banner").focus()
    await user.keyboard("{ArrowRight}{ArrowRight}")
    expect(document.activeElement).toBe(hotspot("mixer-1"))
    await user.click(hotspot("mixer-1"))
    expect(useGameStore.getState().layer.kind).toBe("discoveries")

    // Focus moved into the layer (simulated: blur the plate).
    hotspot("chest").focus()
    act(() => {
      document.body.focus()
    })
    fireEvent.keyDown(document, { key: "Escape" })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    await waitFor(() => expect(document.activeElement).toBe(hotspot("mixer-1")))
    expect(useGameStore.getState().pendingFocus).toBeNull()
    expect(hotspot("mixer-1").tabIndex).toBe(0)
    expect(screen.getByTestId("active").textContent).toBe("mixer-1")
  })

  it("does not close while a dialog or the player menu owns Escape", async () => {
    const user = userEvent.setup()
    const view = render(<Harness dialogOpen />)
    act(() => {
      useGameStore.getState().openLayer({ kind: "discoveries", invoker: "banner" })
    })
    fireEvent.keyDown(document, { key: "Escape" })
    expect(useGameStore.getState().layer.kind).toBe("discoveries")

    view.rerender(<Harness dialogOpen={false} />)
    const menu = document.createElement("div")
    menu.setAttribute("data-slot", "player-menu")
    document.body.appendChild(menu)
    fireEvent.keyDown(document, { key: "Escape" })
    expect(useGameStore.getState().layer.kind).toBe("discoveries")
    menu.remove()

    await user.keyboard("{Escape}")
    expect(useGameStore.getState().layer.kind).toBe("none")
  })

  it("restores focus to the Notices button when a notices layer closes", async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const notices = screen.getByRole("button", { name: "Notices" })
    await user.click(notices)
    expect(useGameStore.getState().layer.kind).toBe("notices")
    act(() => {
      useGameStore.getState().closeLayer()
    })
    await waitFor(() => expect(document.activeElement).toBe(notices))
    expect(useGameStore.getState().pendingFocus).toBeNull()
    // The roving hotspot stop stays on the first station.
    expect(screen.getByTestId("active").textContent).toBe("banner")
  })
})
