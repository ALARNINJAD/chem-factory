import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, waitFor } from "@testing-library/react"
import * as THREE from "three"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type {
  InventoryExport,
  MarketExport,
  MixerState,
  MixesResponse,
} from "@/api/types"
import { toast as toastManager } from "@/components/ui/toast"
import { qk } from "@/queries/keys"
import { HUB_POSE } from "@/three/cameraPoses"
import { ghostPosition } from "@/three/interaction/dragGeometry"
import {
  anEmptySlotItem,
  makeActiveMix,
  makeInventoryExport,
  makeLockedMixerState,
  makeMarketExport,
  makeMix,
  makeMixersResponse,
  makeOwnedMixerState,
  makePickResponse,
  makeSlotItem,
  makeUnnamedMix,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { resetGameStore, useGameStore, type Layer } from "@/stores/game.store"
import { DROP_ZONE_ANCHORS, type Vec3 } from "@/three/anchors"
import { mixerResultAnchor } from "@/three/hearthLayout"
import { slotWorldPosition } from "@/three/interaction/dragGeometry"
import {
  publishHubCameraFrame,
  projectAnchorToScreen,
  resetHubCameraFrame,
} from "@/three/useProjectedAnchors"
import { resetAnnounceForTests, subscribeAnnounce } from "../a11y/announce"
import { DragLayer, type DragLayerProps } from "./DragLayer"

const WIDTH = 1344
const HEIGHT = 768
const NONE_LAYER: Layer = { kind: "none" }

let http: InstalledFetchStub
let client: QueryClient
let camera: THREE.PerspectiveCamera
let heard: string[]
let unsubscribe: () => void
let addToast: ReturnType<typeof vi.spyOn>

function hubCamera(): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(32, WIDTH / HEIGHT, 0.1, 60)
  cam.position.set(HUB_POSE.pos[0], HUB_POSE.pos[1], HUB_POSE.pos[2])
  cam.lookAt(HUB_POSE.target[0], HUB_POSE.target[1], HUB_POSE.target[2])
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld()
  return cam
}

function publishCamera(): void {
  camera = hubCamera()
  publishHubCameraFrame(camera, WIDTH, HEIGHT, true)
}

function screenOf(world: Vec3): { x: number; y: number } {
  const point = projectAnchorToScreen(world, camera, WIDTH, HEIGHT)
  return { x: point.x, y: point.y }
}

function zonePoint(id: keyof typeof DROP_ZONE_ANCHORS): {
  x: number
  y: number
} {
  return screenOf(DROP_ZONE_ANCHORS[id])
}

function baseInventory(): InventoryExport {
  const slots = [
    makeSlotItem({
      slot_index: 1,
      material_id: 101,
      material_name: "Glowmoss",
      amount: 4,
      material_type: "solid",
      material_logo: null,
    }),
    makeSlotItem({
      slot_index: 2,
      material_id: 102,
      material_name: "Dewroot",
      amount: 2,
      material_type: "solid",
      material_logo: null,
    }),
    ...Array.from({ length: 8 }, (_, i) =>
      anEmptySlotItem({ slot_index: i + 3 })
    ),
  ]
  return makeInventoryExport({ slots, slots_total: 10, next_shelf_cost: 300 })
}

function baseMixers(
  overrides: Partial<Record<1 | 2 | 3 | 4, Partial<MixerState>>> = {}
) {
  const mixers: MixerState[] = [
    makeOwnedMixerState(1, overrides[1]),
    makeOwnedMixerState(2, overrides[2]),
    makeLockedMixerState(3, overrides[3]),
    makeLockedMixerState(4, overrides[4]),
  ]
  return makeMixersResponse({ mixers })
}

const MARKET: MarketExport = makeMarketExport()

function baseProps(overrides: Partial<DragLayerProps> = {}): DragLayerProps {
  return {
    layer: NONE_LAYER,
    reducedMotion: false,
    inventory: baseInventory(),
    market: MARKET,
    mixers: baseMixers(),
    mixes: { mixes: [] },
    ...overrides,
  }
}

function renderLayer(overrides: Partial<DragLayerProps> = {}) {
  const initial = baseProps(overrides)
  const ui = (props: DragLayerProps) => (
    <QueryClientProvider client={client}>
      <DragLayer {...props} />
    </QueryClientProvider>
  )
  const view = render(ui(initial))
  return {
    ...view,
    rerenderWith(next: Partial<DragLayerProps>) {
      Object.assign(initial, next)
      view.rerender(ui({ ...initial }))
    },
  }
}

type PointerKind = "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel"

function firePointer(
  target: Element | Window,
  type: PointerKind,
  init: { x: number; y: number; pointerType?: string; pointerId?: number }
): void {
  fireEvent[type](target, {
    pointerId: init.pointerId ?? 1,
    pointerType: init.pointerType ?? "mouse",
    button: 0,
    buttons: type === "pointerUp" || type === "pointerCancel" ? 0 : 1,
    clientX: init.x,
    clientY: init.y,
    bubbles: true,
    cancelable: true,
  })
}

const chip = (id: string) =>
  document.querySelector<HTMLButtonElement>(`[data-drag-chip="${id}"]`)!
const zone = (id: string) =>
  document.querySelector<HTMLElement>(`[data-zone-id="${id}"]`)!
const zones = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-slot="drop-zone"]'))
const ghost = () =>
  document.querySelector<HTMLElement>('[data-slot="drag-ghost"]')
const dragLayer = () =>
  document.querySelector<HTMLElement>('[data-slot="drag-layer"]')

/** Parses the translate3d x/y written by the DragLayer (jsdom rounds units). */
function translateOf(el: HTMLElement): { x: number; y: number } {
  const match = /translate3d\((-?[\d.]+)px,\s*(-?[\d.]+)px/.exec(
    el.style.transform
  )
  expect(match).not.toBeNull()
  return { x: Number(match![1]), y: Number(match![2]) }
}

/** Presses a chip at its projected position and drags to `to` (one move). */
function dragChip(
  chipId: string,
  world: Vec3,
  to: { x: number; y: number },
  pointerType: "mouse" | "touch" = "mouse"
): void {
  const el = chip(chipId)
  const from = screenOf(world)
  firePointer(el, "pointerDown", { ...from, pointerType })
  firePointer(el, "pointerMove", { ...to, pointerType })
}

beforeEach(() => {
  http = installFetchStub()
  resetGameStore()
  resetHubCameraFrame()
  publishCamera()
  resetAnnounceForTests()
  heard = []
  unsubscribe = subscribeAnnounce((message) => heard.push(message))
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: 0 } },
  })
  addToast = vi
    .spyOn(toastManager, "add")
    .mockImplementation(
      () => "drag-toast" as unknown as ReturnType<typeof toastManager.add>
    )
})

afterEach(() => {
  unsubscribe()
  resetAnnounceForTests()
  resetHubCameraFrame()
  http.restore()
  client.clear()
  resetGameStore()
  vi.restoreAllMocks()
})

describe("DragLayer — chips and visibility", () => {
  it("renders 44 px grab chips with accessible names and positions them over the 3D objects", () => {
    renderLayer()
    expect(dragLayer()).toHaveAttribute("data-state", "idle")
    const slot1 = chip("slot-1")
    expect(slot1).toHaveAccessibleName("Drag Glowmoss from slot 1")
    expect(slot1).toHaveAttribute("data-drag-kind", "slot")
    expect(slot1).toHaveAttribute("data-slot-index", "1")
    expect(slot1).toHaveAttribute("tabindex", "-1")
    expect(slot1.className).toContain("size-11")
    expect(slot1.className).toContain("touch-none")
    expect(chip("slot-2")).toHaveAccessibleName("Drag Dewroot from slot 2")
    expect(document.querySelector('[data-drag-chip="slot-3"]')).toBeNull()

    const expected = screenOf(slotWorldPosition(1)!)
    expect(slot1.style.visibility).toBe("visible")
    const placed = translateOf(slot1)
    expect(placed.x).toBeCloseTo(expected.x - 22, 2)
    expect(placed.y).toBeCloseTo(expected.y - 22, 2)
    // No drop zones or ghost at rest.
    expect(zones()).toHaveLength(0)
    expect(ghost()).toBeNull()
  })

  it("returns null outside the 3D hub pose (layer open, paused, 2D mode)", () => {
    const view = renderLayer({
      layer: { kind: "inventory", section: 1, invoker: "shelf-1" },
    })
    expect(dragLayer()).toBeNull()
    view.rerenderWith({ layer: NONE_LAYER })
    expect(dragLayer()).not.toBeNull()
    view.rerenderWith({ paused: true })
    expect(dragLayer()).toBeNull()
    view.rerenderWith({ paused: false })
    expect(dragLayer()).not.toBeNull()
    act(() => {
      useGameStore.getState().setMode("2d")
    })
    expect(dragLayer()).toBeNull()
    act(() => {
      useGameStore.getState().setMode("3d")
    })
    expect(dragLayer()).not.toBeNull()
  })

  it("keeps chips usable for taps even before the camera bridge publishes a frame", () => {
    resetHubCameraFrame()
    renderLayer()
    const slot1 = chip("slot-1")
    expect(slot1).toHaveAccessibleName("Drag Glowmoss from slot 1")
    firePointer(slot1, "pointerDown", { x: 100, y: 100 })
    firePointer(slot1, "pointerUp", { x: 100, y: 100 })
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
  })
})

describe("DragLayer — drag lifecycle, ghost and zones", () => {
  it("arms on pointerdown, activates past 7 px and shows zones + ghost (no React state per move)", () => {
    renderLayer()
    const slot1 = chip("slot-1")
    const start = screenOf(slotWorldPosition(1)!)
    const neutral = { x: WIDTH * 0.5, y: 24 }

    firePointer(slot1, "pointerDown", start)
    expect(dragLayer()).toHaveAttribute("data-state", "armed")
    expect(useGameStore.getState().drag).toMatchObject({
      source: { kind: "slot", slotIndex: 1, materialId: 101 },
      active: false,
    })
    expect(zones()).toHaveLength(0)
    expect(ghost()).toBeNull()

    // 5 px travel is still inside the 7 px threshold (armed, no zones/ghost).
    firePointer(slot1, "pointerMove", { x: start.x + 5, y: start.y })
    expect(dragLayer()).toHaveAttribute("data-state", "armed")
    expect(zones()).toHaveLength(0)
    expect(ghost()).toBeNull()

    firePointer(slot1, "pointerMove", neutral)
    expect(dragLayer()).toHaveAttribute("data-state", "active")
    expect(useGameStore.getState().drag?.active).toBe(true)
    expect(useGameStore.getState().drag?.overZone).toBeNull()

    // Ghost follows the pointer with name + qty.
    const g = ghost()!
    expect(g).toHaveAttribute("data-kind", "slot")
    expect(g.textContent).toContain("Glowmoss")
    expect(g.textContent).toContain("×4")
    const ghostAt = translateOf(g)
    expect(ghostAt.x).toBeCloseTo(neutral.x + 16, 3)
    expect(ghostAt.y).toBeCloseTo(neutral.y + 16, 3)
    // Chips hide while dragging.
    expect(chip("slot-1")).toHaveAttribute("aria-hidden", "true")
    expect(chip("slot-1").className).toContain("opacity-0")

    // All six zones are projected at their anchors.
    expect(zones()).toHaveLength(6)
    for (const id of Object.keys(
      DROP_ZONE_ANCHORS
    ) as (keyof typeof DROP_ZONE_ANCHORS)[]) {
      const expected = zonePoint(id)
      const zoneAt = translateOf(zone(id))
      expect(zoneAt.x).toBeCloseTo(expected.x, 2)
      expect(zoneAt.y).toBeCloseTo(expected.y, 2)
    }
    // Slot → owned idle mixers + stall valid (potion blue labels); invalid stays quiet.
    expect(zone("mixer-1")).toHaveAttribute("data-tone", "valid")
    expect(zone("mixer-2")).toHaveAttribute("data-tone", "valid")
    expect(zone("stall")).toHaveAttribute("data-tone", "valid")
    expect(zone("mixer-1").textContent).toContain("ADD TO MIXER 1")
    expect(zone("stall").textContent).toContain("SELL AT STALL")
    expect(zone("shelves")).toHaveAttribute("data-tone", "quiet")
    expect(zone("mixer-3")).toHaveAttribute("data-tone", "quiet")
    expect(zone("mixer-3").textContent).toBe("")

    // Live-region announcement once at drag start with valid targets.
    expect(heard).toEqual([
      "Moving Glowmoss ×4. Valid targets: Market stall, Mixer 1, Mixer 2.",
    ])

    // Hover a valid zone → brightens, store.overZone tracks the nearest zone.
    firePointer(slot1, "pointerMove", zonePoint("mixer-1"))
    expect(useGameStore.getState().drag?.overZone).toBe("mixer-1")
    expect(zone("mixer-1")).toHaveAttribute("data-hovered", "true")
    expect(zone("mixer-1")).toHaveAttribute("data-tone", "valid")

    // Hover an invalid (wrong target) zone → red + reason label, never blue.
    firePointer(slot1, "pointerMove", zonePoint("shelves"))
    expect(useGameStore.getState().drag?.overZone).toBe("shelves")
    expect(zone("shelves")).toHaveAttribute("data-tone", "invalid")
    expect(zone("shelves")).toHaveAttribute("data-hovered", "true")
    expect(zone("shelves").textContent).toContain("That doesn’t go there.")
    expect(
      zone("shelves").querySelector('[data-slot="drop-zone-label"]')
    ).toBeNull()
  })

  it("exposes the FE-3a invalid reason for a busy/locked/ready mixer on hover", () => {
    renderLayer({
      mixers: baseMixers({
        1: { active_mix: makeActiveMix({ mix_id: 501, status: "mixing" }) },
      }),
      mixes: { mixes: [makeMix({ id: 501, mixer_id: 1 })] },
    })
    dragChip("slot-1", slotWorldPosition(1)!, { x: WIDTH * 0.5, y: 24 })
    const slot1 = chip("slot-1")
    firePointer(slot1, "pointerMove", zonePoint("mixer-1"))
    expect(zone("mixer-1")).toHaveAttribute("data-tone", "invalid")
    expect(zone("mixer-1").textContent).toContain("That cauldron is busy.")
    // Valid targets now exclude the busy mixer.
    expect(heard[0]).toBe(
      "Moving Glowmoss ×4. Valid targets: Market stall, Mixer 2."
    )
  })
})

describe("DragLayer — dropping", () => {
  it("slot → idle mixer: fills well A, opens the Mixer layer with the draft and announces", async () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    expect(zone("mixer-1")).toHaveAttribute("data-hovered", "true")

    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts[1]).toEqual({
      a: 101,
      b: null,
      amount: 1,
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "shelf-1",
    })
    expect(heard).toContain(
      "Glowmoss added to Mixer 1 as Ingredient A. Add a second ingredient."
    )
    expect(addToast).not.toHaveBeenCalled()
    // Drag chrome is torn down after the drop (the ghost finishes its squash first).
    expect(document.querySelector('[data-zone-id="mixer-1"]')).toBeNull()
    expect(zones()).toHaveLength(0)
    expect(dragLayer()).toHaveAttribute("data-state", "idle")
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 1500 })
  })

  it("slot → second owned mixer fills that mixer's draft", () => {
    renderLayer()
    dragChip("slot-2", slotWorldPosition(2)!, zonePoint("mixer-2"))
    firePointer(chip("slot-2"), "pointerUp", zonePoint("mixer-2"))
    expect(useGameStore.getState().drafts[2]).toEqual({
      a: 102,
      b: null,
      amount: 1,
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 2,
      invoker: "shelf-1",
    })
    expect(heard).toContain(
      "Dewroot added to Mixer 2 as Ingredient A. Add a second ingredient."
    )
  })

  it("slot → stall opens Market Sell prefilled for the material", () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("stall"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("stall"))
    expect(useGameStore.getState().layer).toEqual({
      kind: "market",
      tab: "sell",
      materialId: 101,
      invoker: "shelf-1",
    })
    expect(useGameStore.getState().drag).toBeNull()
    expect(addToast).not.toHaveBeenCalled()
  })

  it("invalid drop (busy mixer) toasts the reason, wobbles briefly and never mutates state", async () => {
    renderLayer({
      mixers: baseMixers({
        1: { active_mix: makeActiveMix({ mix_id: 501, status: "mixing" }) },
      }),
      mixes: { mixes: [makeMix({ id: 501, mixer_id: 1 })] },
    })
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))

    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts).toEqual({})
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(addToast).toHaveBeenCalledTimes(1)
    expect(addToast).toHaveBeenCalledWith({
      title: "That cauldron is busy.",
      type: "warning",
    })
    // Reason is surfaced by the toast's own live region, never duplicated.
    expect(heard.filter((message) => message.includes("busy"))).toEqual([])
    // Rejected zone stays briefly in red with the reason, then clears.
    const rejected = zone("mixer-1")
    expect(rejected).toHaveAttribute("data-rejected", "true")
    expect(rejected).toHaveAttribute("data-tone", "invalid")
    expect(rejected.textContent).toContain("That cauldron is busy.")
    expect(ghost()).toBeNull()
    await waitFor(() => expect(zones()).toHaveLength(0), { timeout: 1500 })
    // Only the drag-start announcement was spoken.
    expect(heard.filter((message) => !message.startsWith("Moving"))).toEqual([])
  })

  it("dropping outside every zone cancels silently (no toast, no layer)", async () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, { x: WIDTH * 0.5, y: 24 })
    firePointer(chip("slot-1"), "pointerUp", { x: WIDTH * 0.5, y: 24 })
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(useGameStore.getState().drafts).toEqual({})
    expect(addToast).not.toHaveBeenCalled()
    expect(zones()).toHaveLength(0)
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 1500 })
  })

  it("uses the 96 px touch radius (vs 88 px mouse) for coarse pointers", () => {
    // A point 92 px above the mixer-1 anchor: inside touch radius, outside mouse.
    const anchor = zonePoint("mixer-1")
    const near = { x: anchor.x, y: anchor.y - 92 }

    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, near, "mouse")
    expect(useGameStore.getState().drag?.overZone).toBeNull()
    firePointer(chip("slot-1"), "pointerUp", { ...near, pointerType: "mouse" })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(addToast).not.toHaveBeenCalled()

    useGameStore.getState().backToHub()
    dragChip("slot-1", slotWorldPosition(1)!, near, "touch")
    expect(useGameStore.getState().drag?.overZone).toBe("mixer-1")
    firePointer(chip("slot-1"), "pointerUp", { ...near, pointerType: "touch" })
    expect(useGameStore.getState().drafts[1]).toEqual({
      a: 101,
      b: null,
      amount: 1,
    })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "shelf-1",
    })
  })
})

describe("DragLayer — ready results", () => {
  const readyMixers = () =>
    baseMixers({
      1: { active_mix: makeActiveMix({ mix_id: 501, status: "ready" }) },
      2: { active_mix: makeActiveMix({ mix_id: 502, status: "ready" }) },
    })
  const readyMixes = (): MixesResponse => ({
    mixes: [
      makeMix({
        id: 501,
        mixer_id: 1,
        material_id: 201,
        material_name: "Sunlit Tonic",
        amount: 2,
      }),
      makeUnnamedMix({ id: 502, mixer_id: 2, amount: 3 }),
    ],
  })

  it("named result → shelves sends PATCH /mixer {id} and toasts the pickup", async () => {
    http.stub.on("PATCH", "/mixer", () =>
      reply.json(makePickResponse({ is_picked: true }))
    )
    client.setQueryData(qk.mixes, readyMixes())
    renderLayer({ mixers: readyMixers(), mixes: readyMixes() })
    const resultChip = chip("result-1-501")
    expect(resultChip).toHaveAccessibleName(
      "Drag ready Sunlit Tonic from Mixer 1"
    )
    expect(chip("result-2-502")).toHaveAccessibleName(
      "Drag ready unnamed brew from Mixer 2"
    )

    const start = screenOf(mixerResultAnchor(1))
    firePointer(resultChip, "pointerDown", start)
    firePointer(resultChip, "pointerMove", zonePoint("shelves"))
    expect(zone("shelves")).toHaveAttribute("data-tone", "valid")
    expect(zone("shelves").textContent).toContain("STORE ON SHELVES")
    expect(zone("stall")).toHaveAttribute("data-tone", "quiet")
    expect(ghost()!.textContent).toContain("Sunlit Tonic")
    expect(ghost()!.textContent).toContain("×2")

    await act(async () => {
      firePointer(resultChip, "pointerUp", zonePoint("shelves"))
    })
    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith({
        title: "Picked up 2 × Sunlit Tonic.",
        type: "success",
      })
    )
    expect(http.requests).toHaveLength(1)
    expect(http.requests[0]).toMatchObject({
      method: "PATCH",
      path: "/mixer",
      json: { id: 501 },
    })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(useGameStore.getState().drag).toBeNull()
  })

  it("unnamed result → shelves opens the Naming dialog in pick mode (no PATCH)", async () => {
    renderLayer({ mixers: readyMixers(), mixes: readyMixes() })
    const resultChip = chip("result-2-502")
    firePointer(resultChip, "pointerDown", screenOf(mixerResultAnchor(2)))
    firePointer(resultChip, "pointerMove", zonePoint("shelves"))
    const g = ghost()!
    expect(g).toHaveAttribute("data-unnamed", "true")
    expect(g.textContent).toContain("A new material!")
    expect(g.textContent).toContain("×3")
    expect(zone("shelves")).toHaveAttribute("data-tone", "valid")

    firePointer(resultChip, "pointerUp", zonePoint("shelves"))
    await waitFor(() =>
      expect(useGameStore.getState().layer).toEqual({
        kind: "name",
        mixId: 502,
        mode: "pick",
        invoker: "mixer-2",
      })
    )
    expect(http.requests).toHaveLength(0)
  })

  it("result → stall is rejected with the wrong-target copy", () => {
    renderLayer({ mixers: readyMixers(), mixes: readyMixes() })
    const resultChip = chip("result-1-501")
    firePointer(resultChip, "pointerDown", screenOf(mixerResultAnchor(1)))
    firePointer(resultChip, "pointerMove", zonePoint("stall"))
    expect(zone("stall")).toHaveAttribute("data-tone", "invalid")
    expect(zone("stall").textContent).toContain("That doesn’t go there.")
    firePointer(resultChip, "pointerUp", zonePoint("stall"))
    expect(addToast).toHaveBeenCalledWith({
      title: "That doesn’t go there.",
      type: "warning",
    })
    expect(http.requests).toHaveLength(0)
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
  })
})

describe("DragLayer — click fallback and cancellation", () => {
  it("a tap below the threshold opens Inventory (slot) instead of dropping", () => {
    renderLayer()
    const slot1 = chip("slot-1")
    const start = screenOf(slotWorldPosition(1)!)
    firePointer(slot1, "pointerDown", start)
    firePointer(slot1, "pointerMove", { x: start.x + 6, y: start.y })
    firePointer(slot1, "pointerUp", { x: start.x + 6, y: start.y })
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts).toEqual({})
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
    expect(addToast).not.toHaveBeenCalled()
  })

  it("a tap on a named ready result opens its Mixer card; an unnamed one opens Naming", () => {
    const view = renderLayer({
      mixers: baseMixers({
        1: { active_mix: makeActiveMix({ mix_id: 501, status: "ready" }) },
        2: { active_mix: makeActiveMix({ mix_id: 502, status: "ready" }) },
      }),
      mixes: {
        mixes: [
          makeMix({ id: 501, mixer_id: 1 }),
          makeUnnamedMix({ id: 502, mixer_id: 2 }),
        ],
      },
    })
    firePointer(chip("result-1-501"), "pointerDown", { x: 200, y: 200 })
    firePointer(chip("result-1-501"), "pointerUp", { x: 200, y: 200 })
    expect(useGameStore.getState().layer).toEqual({
      kind: "mixer",
      slot: 1,
      invoker: "mixer-1",
    })

    useGameStore.getState().backToHub()
    view.rerenderWith({ layer: NONE_LAYER })
    firePointer(chip("result-2-502"), "pointerDown", { x: 300, y: 200 })
    firePointer(chip("result-2-502"), "pointerUp", { x: 300, y: 200 })
    expect(useGameStore.getState().layer).toEqual({
      kind: "name",
      mixId: 502,
      mode: "pick",
      invoker: "mixer-2",
    })
  })

  it("keyboard/AT activation (detail 0 click) uses the same fallback; pointer clicks are ignored", () => {
    renderLayer()
    fireEvent.click(chip("slot-1"), { detail: 1 })
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    fireEvent.click(chip("slot-1"), { detail: 0 })
    expect(useGameStore.getState().layer).toEqual({
      kind: "inventory",
      section: 1,
      invoker: "shelf-1",
    })
  })

  it("Escape cancels an active drag without dropping, toasting or mutating", async () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    expect(useGameStore.getState().drag?.active).toBe(true)
    expect(ghost()).not.toBeNull()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(useGameStore.getState().drag).toBeNull()
    expect(zones()).toHaveLength(0)
    expect(useGameStore.getState().drafts).toEqual({})
    expect(useGameStore.getState().layer).toEqual({ kind: "none" })
    expect(addToast).not.toHaveBeenCalled()
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 1500 })
  })

  it("pointercancel and window blur cancel an active drag", () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerCancel", zonePoint("mixer-1"))
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts).toEqual({})

    dragChip("slot-2", slotWorldPosition(2)!, zonePoint("mixer-1"))
    expect(useGameStore.getState().drag?.active).toBe(true)
    fireEvent.blur(window)
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts).toEqual({})
  })

  it("cancels the drag when the layer is hidden (overlay opens mid-drag)", () => {
    const view = renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    expect(useGameStore.getState().drag?.active).toBe(true)
    view.rerenderWith({
      layer: { kind: "market", tab: "buy", invoker: "market" },
    })
    expect(dragLayer()).toBeNull()
    expect(useGameStore.getState().drag).toBeNull()
    expect(useGameStore.getState().drafts).toEqual({})
  })

  it("reduced motion keeps drag + drop working without the rejected-zone hold", () => {
    renderLayer({
      reducedMotion: true,
      mixers: baseMixers({
        1: { active_mix: makeActiveMix({ mix_id: 501, status: "mixing" }) },
      }),
      mixes: { mixes: [makeMix({ id: 501, mixer_id: 1 })] },
    })
    // Valid targets still show (the pulse is CSS `motion-safe:` only).
    dragChip("slot-1", slotWorldPosition(1)!, { x: WIDTH * 0.5, y: 24 })
    const validRing = zone("mixer-2").querySelector<HTMLElement>(
      '[data-slot="drop-zone-ring"]'
    )!
    expect(validRing.className).toContain("motion-safe:animate-pulse")
    firePointer(chip("slot-1"), "pointerMove", zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))
    expect(addToast).toHaveBeenCalledWith({
      title: "That cauldron is busy.",
      type: "warning",
    })
    // No rejected-zone hold under reduced motion: zones clear immediately.
    expect(zones()).toHaveLength(0)
  })
})

describe("DragLayer — drop and cancel feedback", () => {
  it("flashes the drop ring at the hovered zone for DROP_FLASH_MS", async () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))

    const flash = document.querySelector('[data-slot="drop-flash"]')
    expect(flash).not.toBeNull()
    expect(flash).toHaveAttribute("aria-hidden", "true")
    expect(zones()).toHaveLength(0)
    await waitFor(
      () =>
        expect(
          document.querySelector('[data-slot="drop-flash"]')
        ).toBeNull(),
      { timeout: 1500 }
    )
  })

  it("squashes the ghost onto the target on a valid drop, then removes it", async () => {
    renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))

    const exitGhost = ghost()
    expect(exitGhost).not.toBeNull()
    expect(exitGhost!.style.transform).toContain("scaleY(0.96)")
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 1500 })
  })

  it("returns the ghost to its source over GHOST_RETURN_MS when cancelled", async () => {
    renderLayer()
    const from = screenOf(slotWorldPosition(1)!)
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    fireEvent.keyDown(window, { key: "Escape" })

    const exitGhost = ghost()
    expect(exitGhost).not.toBeNull()
    expect(exitGhost).toHaveClass("transition-transform")
    const expected = ghostPosition(from.x, from.y, false, {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    await waitFor(() => {
      const moved = translateOf(exitGhost!)
      expect(moved.x).toBeCloseTo(expected.left, 0)
      expect(moved.y).toBeCloseTo(expected.top, 0)
    })
    await waitFor(() => expect(ghost()).toBeNull(), { timeout: 1500 })
  })

  it("cleans up an in-flight ghost return on unmount", async () => {
    const view = renderLayer()
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    fireEvent.keyDown(window, { key: "Escape" })
    expect(ghost()).not.toBeNull()
    expect(() => view.unmount()).not.toThrow()
    expect(ghost()).toBeNull()
  })

  it("reduced motion drops with no flash and no lingering ghost", () => {
    renderLayer({ reducedMotion: true })
    dragChip("slot-1", slotWorldPosition(1)!, zonePoint("mixer-1"))
    firePointer(chip("slot-1"), "pointerUp", zonePoint("mixer-1"))
    expect(document.querySelector('[data-slot="drop-flash"]')).toBeNull()
    expect(ghost()).toBeNull()
  })
})
