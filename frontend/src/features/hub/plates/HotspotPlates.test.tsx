import { act, fireEvent, render, screen } from "@testing-library/react"
import { createRef } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import type { InventoryExport } from "@/api/types"
import type { Layer } from "@/stores/game.store"
import { HOTSPOT_IDS, type HotspotId } from "@/three/anchors"
import { resetHubCameraFrame } from "@/three/useProjectedAnchors"
import {
  HotspotPlates,
  type HotspotPlatesProps,
  type HotspotPlatesReveal,
} from "./HotspotPlates"

const NONE: Layer = { kind: "none" }

function renderPlates(overrides: Partial<HotspotPlatesProps> = {}) {
  const onAction = vi.fn()
  const onGroupKeyDown = vi.fn()
  const onGroupFocus = vi.fn()
  const groupRef = createRef<HTMLDivElement>()
  const base: HotspotPlatesProps = {
    layer: NONE,
    profile: null,
    inventory: null,
    mixers: null,
    mixes: null,
    market: null,
    notices: 0,
    discoveryCount: 0,
    finishingIds: [],
    enabled: true,
    inert: false,
    onAction,
    onGroupKeyDown,
    onGroupFocus,
    groupRef,
    ...overrides,
  }
  const view = render(<HotspotPlates {...base} />)
  return {
    ...view,
    base,
    groupRef,
    onAction,
    onGroupKeyDown,
    onGroupFocus,
    rerenderWith(next: Partial<HotspotPlatesProps>) {
      view.rerender(<HotspotPlates {...base} {...next} />)
    },
  }
}

const group = () => document.getElementById("workshop-stations")!

const hotspot = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-hotspot-id="${id}"]`)!

const revealOf = (id: string) =>
  hotspot(id).closest<HTMLElement>('[data-slot="hotspot-reveal"]')!

const revealWrappers = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[data-slot="hotspot-reveal"]')
  )

/** Anchor ids of the plates currently revealed, in DOM order. */
const revealedIds = () =>
  revealWrappers()
    .filter((wrapper) => wrapper.dataset.revealed === "true")
    .map(
      (wrapper) =>
        wrapper.closest<HTMLElement>("[data-hotspot-anchor]")!.dataset
          .hotspotAnchor
    )

const plateIds = () =>
  Array.from(group().querySelectorAll("[data-hotspot-id]")).map((el) =>
    el.getAttribute("data-hotspot-id")
  )

const DEFAULT_IDS = [
  "banner",
  "shelf-1",
  "shelf-2",
  "mixer-1",
  "mixer-2",
  "mixer-3",
  "mixer-4",
  "chest",
  "market",
  "discoveries",
]

const SHELF_1_NAME = "Shelf 1, 0 of 10 slots used. Open shelves."
const SHELF_2_NAME = "Shelf 2, locked. 300 coins to unlock."
const BANNER_NAME = /^Workshop banner — profile unavailable/

afterEach(() => {
  resetHubCameraFrame()
  vi.restoreAllMocks()
})

describe("HotspotPlates — legacy mode (no reveal prop)", () => {
  it("keeps every plate always visible and interactive", () => {
    renderPlates()

    expect(plateIds()).toEqual(DEFAULT_IDS)
    expect(plateIds()).toHaveLength(10)
    expect(group()).not.toHaveAttribute("data-reveal-mode")

    const wrappers = revealWrappers()
    expect(wrappers).toHaveLength(10)
    for (const wrapper of wrappers) {
      expect(wrapper.dataset.revealed).toBe("true")
      expect(wrapper.className).toContain("opacity-100")
      expect(wrapper.className).not.toContain("opacity-0")
    }
    for (const id of DEFAULT_IDS) {
      const button = hotspot(id)
      expect(button.className, id).toContain("pointer-events-auto")
      expect(button.className, id).not.toContain("pointer-events-none")
    }

    // Accessible names and state attributes are untouched.
    expect(
      screen.getByRole("button", { name: SHELF_1_NAME })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: SHELF_2_NAME })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: BANNER_NAME })
    ).toBeInTheDocument()
    expect(hotspot("shelf-2")).toHaveAttribute("data-state", "locked")
    expect(hotspot("shelf-1")).toHaveAttribute("data-kind", "shelf")
  })

  it("stays visible but dimmed/inert while a layer is open", () => {
    renderPlates({ inert: true })

    expect(group()).toHaveAttribute("inert")
    expect(revealedIds()).toEqual(DEFAULT_IDS)
    const shelf = hotspot("shelf-1")
    expect(shelf.className).toContain("cursor-default")
    expect(shelf.className).toContain("opacity-70")
  })
})

describe("HotspotPlates — reveal mode", () => {
  const revealAt = (
    hoveredId: HotspotId | null,
    onPlateHover: (id: HotspotId | null) => void = vi.fn()
  ): HotspotPlatesReveal => ({ hoveredId, onPlateHover })

  it("hides every plate at rest (no floating labels) while keeping them accessible", () => {
    renderPlates({ reveal: revealAt(null) })

    expect(group()).toHaveAttribute("data-reveal-mode", "true")
    // Every plate is still mounted (roving Tab stop / pendingFocus lookups).
    expect(plateIds()).toEqual(DEFAULT_IDS)

    const wrappers = revealWrappers()
    expect(wrappers).toHaveLength(10)
    for (const wrapper of wrappers) {
      expect(wrapper.dataset.revealed).toBe("false")
      expect(wrapper.className).toContain("opacity-0")
      expect(wrapper.className).toContain("pointer-events-none")
      expect(wrapper.className).toContain("scale-95")
      expect(wrapper.className).toContain("translate-y-1")
      expect(wrapper.className).not.toContain("opacity-100")
      // Hidden visually only — never aria-hidden (focusable + screen readers).
      expect(wrapper).not.toHaveAttribute("aria-hidden")
    }
    for (const id of DEFAULT_IDS) {
      const button = hotspot(id)
      expect(button.className, id).toContain("pointer-events-none")
      expect(button.className, id).not.toContain("pointer-events-auto")
    }

    // Accessible names remain queryable while hidden.
    expect(
      screen.getByRole("button", { name: SHELF_1_NAME })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: SHELF_2_NAME })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: BANNER_NAME })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^Chest\./ })).toBeInTheDocument()
    expect(hotspot("shelf-2")).toHaveAttribute("data-state", "locked")
    expect(hotspot("shelf-1")).toHaveAttribute("data-kind", "shelf")
  })

  it("reveals only the hovered hotspot", () => {
    const onPlateHover = vi.fn<(id: HotspotId | null) => void>()
    const { rerenderWith } = renderPlates({
      reveal: revealAt("shelf-2", onPlateHover),
    })

    expect(revealedIds()).toEqual(["shelf-2"])
    expect(revealOf("shelf-2").className).toContain("opacity-100")
    expect(revealOf("shelf-2").className).not.toContain("opacity-0")
    const revealedButton = hotspot("shelf-2")
    expect(revealedButton.className).toContain("pointer-events-auto")
    expect(revealedButton.className).not.toContain("pointer-events-none")
    expect(hotspot("shelf-1").className).toContain("pointer-events-none")

    // The banner (BannerPlaque) reveals the same way.
    rerenderWith({ reveal: revealAt("banner", onPlateHover) })
    expect(revealedIds()).toEqual(["banner"])
    expect(hotspot("banner").className).toContain("pointer-events-auto")
    expect(hotspot("banner").className).not.toContain("pointer-events-none")
    expect(hotspot("shelf-2").className).toContain("pointer-events-none")

    // A hovered id outside the visible set reveals nothing.
    rerenderWith({ reveal: revealAt("shelf-4", onPlateHover) })
    expect(revealedIds()).toEqual([])

    // Back to rest → everything hidden again.
    rerenderWith({ reveal: revealAt(null, onPlateHover) })
    expect(revealedIds()).toEqual([])
  })

  it("reports plate self-hover so a revealed plate stays visible while hovered", () => {
    const onPlateHover = vi.fn<(id: HotspotId | null) => void>()
    const { rerenderWith } = renderPlates({
      reveal: revealAt("shelf-1", onPlateHover),
    })

    // Mouse enters the revealed plate (pointerover with an outside relatedTarget
    // is what React turns into onPointerEnter).
    fireEvent.pointerOver(hotspot("shelf-1"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    expect(onPlateHover).toHaveBeenLastCalledWith("shelf-1")

    // Touch is not a hover.
    onPlateHover.mockClear()
    fireEvent.pointerOver(hotspot("shelf-1"), {
      pointerType: "touch",
      relatedTarget: document.body,
    })
    fireEvent.pointerOut(hotspot("shelf-1"), {
      pointerType: "touch",
      relatedTarget: document.body,
    })
    expect(onPlateHover).not.toHaveBeenCalled()

    // Mouse leaves the plate → clears the plate hover.
    fireEvent.pointerOut(hotspot("shelf-1"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    expect(onPlateHover).toHaveBeenLastCalledWith(null)

    // A hidden plate cannot be entered (no sticky hover from stray events).
    onPlateHover.mockClear()
    fireEvent.pointerOver(hotspot("shelf-2"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    fireEvent.pointerOut(hotspot("shelf-2"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    expect(onPlateHover).not.toHaveBeenCalled()

    // Banner plate: enter reports "banner", leave reports null.
    rerenderWith({ reveal: revealAt("banner", onPlateHover) })
    onPlateHover.mockClear()
    fireEvent.pointerOver(hotspot("banner"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    expect(onPlateHover).toHaveBeenLastCalledWith("banner")
    fireEvent.pointerOut(hotspot("banner"), {
      pointerType: "mouse",
      relatedTarget: document.body,
    })
    expect(onPlateHover).toHaveBeenLastCalledWith(null)
  })

  it("reveals the keyboard-focused plate (Tab / arrow keys) and hides it on blur", () => {
    const { onGroupFocus, onGroupKeyDown, rerenderWith } = renderPlates({
      reveal: revealAt(null),
    })
    expect(revealedIds()).toEqual([])

    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(document.activeElement).toBe(hotspot("shelf-2"))
    expect(revealedIds()).toEqual(["shelf-2"])
    expect(onGroupFocus).toHaveBeenCalled()
    expect(revealOf("shelf-2").className).toContain("opacity-100")
    expect(hotspot("shelf-2").className).toContain("pointer-events-auto")

    // Roving arrow keys still reach the group's key handler (useHotkeys moves
    // focus to the next plate, which then fires focus → reveals that plate).
    fireEvent.keyDown(hotspot("shelf-2"), { key: "ArrowRight" })
    expect(onGroupKeyDown).toHaveBeenCalledTimes(1)

    act(() => {
      hotspot("mixer-1").focus()
    })
    expect(revealedIds()).toEqual(["mixer-1"])

    // The banner (BannerPlaque button) reveals on focus too.
    act(() => {
      hotspot("banner").focus()
    })
    expect(revealedIds()).toEqual(["banner"])

    // Blur out of the group hides everything again.
    act(() => {
      hotspot("banner").blur()
    })
    expect(revealedIds()).toEqual([])

    // Focus + hover can reveal two plates at once (DOM order).
    rerenderWith({ reveal: revealAt("shelf-1") })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-1", "shelf-2"])
  })

  it("does not reveal a plate on programmatic focus after a pointer interaction", () => {
    // Regression (QA D1): closing a close-up/dialog with the pointer restores
    // focus to the invoking plate — the plate must stay hidden.
    const { onGroupFocus } = renderPlates({ reveal: revealAt(null) })

    fireEvent.pointerDown(document.body)
    act(() => {
      hotspot("mixer-1").focus()
    })
    expect(document.activeElement).toBe(hotspot("mixer-1"))
    expect(revealedIds()).toEqual([])
    expect(revealOf("mixer-1").dataset.revealed).toBe("false")
    // Roving active-id tracking still hears the focus event.
    expect(onGroupFocus).toHaveBeenCalled()

    // Touch / mouse variants of the same pointer interaction behave alike.
    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])
    fireEvent.mouseDown(document.body)
    act(() => {
      hotspot("mixer-1").focus()
    })
    expect(revealedIds()).toEqual([])

    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])
    fireEvent.touchStart(document.body)
    act(() => {
      hotspot("mixer-1").focus()
    })
    expect(revealedIds()).toEqual([])
  })

  it("reveals on focus again once keyboard input resumes", () => {
    renderPlates({ reveal: revealAt(null) })

    fireEvent.pointerDown(document.body)
    fireEvent.keyDown(document.body, { key: "ArrowRight" })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])
  })

  it("hides a keyboard-revealed plate on pointer interaction (keeps it for the press on the plate)", () => {
    const { onAction } = renderPlates({ reveal: revealAt(null) })

    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])

    // Pressing the revealed plate itself keeps it visible so its click lands,
    // then the click activation hides it (pointer modality).
    fireEvent.pointerDown(hotspot("shelf-2"))
    expect(revealedIds()).toEqual(["shelf-2"])
    fireEvent.click(hotspot("shelf-2"))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(revealedIds()).toEqual([])

    // Keyboard focus reveals again; a pointerdown elsewhere hides it.
    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => {
      hotspot("mixer-1").focus()
    })
    expect(revealedIds()).toEqual(["mixer-1"])
    fireEvent.pointerDown(document.body)
    expect(revealedIds()).toEqual([])
    expect(revealOf("mixer-1").dataset.revealed).toBe("false")

    // Keyboard focus still reveals after the pointer interaction.
    fireEvent.keyDown(document.body, { key: "Tab" })
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])
  })

  it("hides every plate when inert (layer/dialog open), regardless of hover or focus", () => {
    const { onAction, rerenderWith } = renderPlates({
      reveal: revealAt("shelf-2"),
      inert: true,
    })
    expect(group()).toHaveAttribute("inert")
    expect(revealedIds()).toEqual([])
    expect(revealWrappers().every((w) => w.dataset.revealed === "false")).toBe(
      true
    )
    expect(hotspot("shelf-2").className).toContain("pointer-events-none")
    // Inert plates never activate (even if a click slips through).
    fireEvent.click(hotspot("shelf-2"))
    expect(onAction).not.toHaveBeenCalled()

    // Focus is forgotten when the group becomes inert: nothing pops back up
    // after the close-up layer closes (the caller re-focuses the invoker).
    rerenderWith({ inert: false, reveal: revealAt("shelf-2") })
    expect(revealedIds()).toEqual(["shelf-2"])
    act(() => {
      hotspot("shelf-2").focus()
    })
    expect(revealedIds()).toEqual(["shelf-2"])

    rerenderWith({ inert: true, reveal: revealAt(null) })
    expect(revealedIds()).toEqual([])
    rerenderWith({ inert: false, reveal: revealAt(null) })
    expect(revealedIds()).toEqual([])
  })

  it("keeps activation working for a revealed plate", () => {
    const { onAction, rerenderWith } = renderPlates({
      reveal: revealAt("shelf-1"),
    })

    fireEvent.click(hotspot("shelf-1"))
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onAction).toHaveBeenCalledWith(
      {
        type: "openLayer",
        layer: { kind: "inventory", section: 1, invoker: "shelf-1" },
      },
      expect.objectContaining({ id: "shelf-1", kind: "shelf" })
    )

    rerenderWith({ reveal: revealAt("banner") })
    onAction.mockClear()
    fireEvent.click(hotspot("banner"))
    expect(onAction).toHaveBeenCalledWith(
      { type: "openLayer", layer: { kind: "player", invoker: "banner" } },
      expect.objectContaining({ id: "banner" })
    )
  })

  it("renders nothing while disabled (3D off)", () => {
    const { container } = renderPlates({
      enabled: false,
      reveal: revealAt("shelf-1"),
    })
    expect(container.firstChild).toBeNull()
    expect(document.getElementById("workshop-stations")).toBeNull()
  })

  it("renders all 12 hotspots (§8.4 order incl. shelf-3/shelf-4) hidden at rest", () => {
    // Shelf 3 is owned (3 shelves) → Shelf 4 hotspot becomes purchasable.
    const inventory: InventoryExport = {
      slots: [],
      slots_total: 30,
      slots_used: 0,
      shelves_owned: 3,
      next_shelf_cost: 1200,
      slot_upgrade_cost: 150,
      balance: 5000,
      inventory_list: null,
    }
    const { rerenderWith } = renderPlates({
      inventory,
      reveal: revealAt(null),
    })

    expect(plateIds()).toEqual([...HOTSPOT_IDS])
    expect(plateIds()).toHaveLength(12)
    expect(revealedIds()).toEqual([])

    // Hovering a late hotspot reveals only it.
    rerenderWith({ inventory, reveal: revealAt("shelf-4") })
    expect(revealedIds()).toEqual(["shelf-4"])
  })
})
