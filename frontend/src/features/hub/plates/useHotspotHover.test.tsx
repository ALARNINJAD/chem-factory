import { act, fireEvent, renderHook } from "@testing-library/react"
import type { RefObject } from "react"
import * as THREE from "three"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import {
  ANCHORS,
  visibleHotspotIds,
  type HotspotId,
  type Vec3,
} from "@/three/anchors"
import { HUB_POSE } from "@/three/cameraPoses"
import {
  projectAnchorToScreen,
  publishHubCameraFrame,
  resetHubCameraFrame,
} from "@/three/useProjectedAnchors"
import { useHotspotHover, type UseHotspotHoverOptions } from "./useHotspotHover"

const WIDTH = 1280
const HEIGHT = 720
const RECT = { left: 40, top: 24 } as const

function hubCamera(width = WIDTH, height = HEIGHT): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 60)
  camera.position.set(HUB_POSE.pos[0], HUB_POSE.pos[1], HUB_POSE.pos[2])
  camera.lookAt(HUB_POSE.target[0], HUB_POSE.target[1], HUB_POSE.target[2])
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
  return camera
}

function makeContainer(
  rect: { left: number; top: number } = { left: 0, top: 0 }
) {
  const container = document.createElement("div")
  document.body.appendChild(container)
  container.getBoundingClientRect = () =>
    ({
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      width: WIDTH,
      height: HEIGHT,
      right: rect.left + WIDTH,
      bottom: rect.top + HEIGHT,
      toJSON: () => ({}),
    }) as DOMRect
  return container
}

/** Client coordinates (canvas-relative projection + container rect offset). */
function clientPoint(
  world: Vec3,
  camera: THREE.Camera,
  rect: { left: number; top: number } = { left: 0, top: 0 }
): { x: number; y: number } {
  const p = projectAnchorToScreen(world, camera, WIDTH, HEIGHT)
  return { x: p.x + rect.left, y: p.y + rect.top }
}

const EMPTY = { x: WIDTH - 14, y: HEIGHT - 14 }

function movePointer(
  target: Element,
  point: { x: number; y: number },
  pointerType = "mouse"
): void {
  fireEvent.pointerMove(target, {
    pointerId: 1,
    pointerType,
    clientX: point.x,
    clientY: point.y,
    bubbles: true,
  })
}

function setup(
  options: {
    ids?: readonly HotspotId[]
    enabled?: boolean
    rect?: { left: number; top: number }
  } = {}
) {
  const camera = hubCamera()
  publishHubCameraFrame(camera, WIDTH, HEIGHT, false)
  const container = makeContainer(options.rect)
  const containerRef: RefObject<HTMLElement | null> = { current: container }
  const initialProps: UseHotspotHoverOptions = {
    ids: options.ids ?? visibleHotspotIds(false, false),
    enabled: options.enabled ?? true,
    containerRef,
  }
  const view = renderHook(
    (props: UseHotspotHoverOptions) => useHotspotHover(props),
    { initialProps }
  )
  return { camera, container, containerRef, initialProps, view }
}

let containers: HTMLElement[] = []

beforeEach(() => {
  resetHubCameraFrame()
  containers = []
})

afterEach(() => {
  for (const container of containers) container.remove()
  containers = []
  resetHubCameraFrame()
  vi.restoreAllMocks()
})

/** `setup` that remembers the container for cleanup. */
function setupTracked(
  options: Parameters<typeof setup>[0] = {}
): ReturnType<typeof setup> {
  const result = setup(options)
  containers.push(result.container)
  return result
}

describe("useHotspotHover", () => {
  it("starts idle and reveals the hotspot under the pointer", () => {
    const { camera, container, view } = setupTracked()
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, clientPoint(ANCHORS["shelf-1"], camera)))
    expect(view.result.current.hoveredId).toBe("shelf-1")

    act(() => movePointer(container, clientPoint(ANCHORS["mixer-2"], camera)))
    expect(view.result.current.hoveredId).toBe("mixer-2")

    // Moving over empty stage hides the label again.
    act(() => movePointer(container, EMPTY))
    expect(view.result.current.hoveredId).toBeNull()
  })

  it("converts client coordinates using the container bounding rect", () => {
    const { camera, container, view } = setupTracked({ rect: RECT })
    const shelf2 = clientPoint(ANCHORS["shelf-2"], camera, RECT)

    // Without the rect offset the pointer would land on empty stage.
    act(() =>
      movePointer(container, {
        x: shelf2.x - RECT.left,
        y: shelf2.y - RECT.top,
      })
    )
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, shelf2))
    expect(view.result.current.hoveredId).toBe("shelf-2")
  })

  it("does not re-render while the hovered id stays the same", () => {
    const camera = hubCamera()
    publishHubCameraFrame(camera, WIDTH, HEIGHT, false)
    const container = makeContainer()
    containers.push(container)
    const containerRef: RefObject<HTMLElement | null> = { current: container }
    let renders = 0
    const view = renderHook(() => {
      renders += 1
      return useHotspotHover({
        ids: visibleHotspotIds(false, false),
        enabled: true,
        containerRef,
      })
    })
    expect(renders).toBe(1)

    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)
    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    const afterHit = renders

    // Small moves that stay inside shelf-1 (and different ids) do not re-render.
    act(() => movePointer(container, { x: shelf1.x + 4, y: shelf1.y + 6 }))
    act(() => movePointer(container, { x: shelf1.x - 6, y: shelf1.y - 4 }))
    expect(renders).toBe(afterHit)

    // Leaving to empty stage flips once.
    act(() => movePointer(container, EMPTY))
    expect(view.result.current.hoveredId).toBeNull()
    expect(renders).toBe(afterHit + 1)
  })

  it("clears on pointerleave, pointercancel, window blur and hidden document", () => {
    const { camera, container, view } = setupTracked()
    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)

    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    act(() => {
      fireEvent.pointerLeave(container, { pointerType: "mouse" })
    })
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, shelf1))
    act(() => {
      fireEvent.pointerCancel(container, { pointerType: "mouse" })
    })
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, shelf1))
    act(() => {
      window.dispatchEvent(new Event("blur"))
    })
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true)
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(view.result.current.hoveredId).toBeNull()
    hidden.mockRestore()

    // A visibilitychange while still visible keeps the hover.
    act(() => movePointer(container, shelf1))
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(view.result.current.hoveredId).toBe("shelf-1")
  })

  it("treats touch pointers as no hover", () => {
    const { camera, container, view } = setupTracked()
    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)

    act(() => movePointer(container, shelf1, "touch"))
    expect(view.result.current.hoveredId).toBeNull()

    // Mouse hover first, then a touch move clears it.
    act(() => movePointer(container, shelf1, "mouse"))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    act(() =>
      movePointer(container, clientPoint(ANCHORS["shelf-2"], camera), "touch")
    )
    expect(view.result.current.hoveredId).toBeNull()

    // Pen hover behaves like a mouse.
    act(() => movePointer(container, shelf1, "pen"))
    expect(view.result.current.hoveredId).toBe("shelf-1")
  })

  it("stays idle without a live camera frame", () => {
    const { camera, container, view } = setupTracked()
    resetHubCameraFrame()
    act(() => movePointer(container, clientPoint(ANCHORS["shelf-1"], camera)))
    expect(view.result.current.hoveredId).toBeNull()
  })

  it("clears and ignores input while disabled, and never resurrects a stale hover", () => {
    const { camera, container, initialProps, view } = setupTracked()
    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)
    const shelf2 = clientPoint(ANCHORS["shelf-2"], camera)

    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")

    view.rerender({ ...initialProps, enabled: false })
    expect(view.result.current.hoveredId).toBeNull()

    // Listeners are detached: moving over another hotspot does nothing.
    act(() => movePointer(container, shelf2))
    expect(view.result.current.hoveredId).toBeNull()

    // Plate hover is ignored while disabled.
    act(() => view.result.current.setPlateHovered("shelf-2"))
    expect(view.result.current.hoveredId).toBeNull()

    // Re-enabling starts clean: the old shelf-1 hover does not come back.
    view.rerender({ ...initialProps, enabled: true })
    expect(view.result.current.hoveredId).toBeNull()

    act(() => movePointer(container, shelf2))
    expect(view.result.current.hoveredId).toBe("shelf-2")
  })

  it("keeps the plate visible while the plate itself is hovered (plate overrides pointer)", () => {
    const { camera, container, view } = setupTracked()
    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)
    const shelf2 = clientPoint(ANCHORS["shelf-2"], camera)

    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")

    // Cursor enters the revealed plate (which is centred on the anchor).
    act(() => view.result.current.setPlateHovered("shelf-1"))
    expect(view.result.current.hoveredId).toBe("shelf-1")

    // Cursor moves onto a part of the plate outside the object's ellipse:
    // pointer hit is null, but the plate keeps its own label revealed.
    act(() => movePointer(container, EMPTY))
    expect(view.result.current.hoveredId).toBe("shelf-1")

    // Pointer hits a different object while a plate reports hover → plate wins,
    // but here the cursor is on the shelf-1 plate so nothing flickers.
    act(() => movePointer(container, shelf2))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    act(() => view.result.current.setPlateHovered(null))
    expect(view.result.current.hoveredId).toBe("shelf-2")

    // Leaving the plate without another hit hides everything.
    act(() => movePointer(container, EMPTY))
    expect(view.result.current.hoveredId).toBeNull()

    // Re-entering the plate id keeps it visible; falling back to the pointer
    // hit when the plate hover clears while the cursor is back over the object.
    act(() => movePointer(container, shelf1))
    act(() => view.result.current.setPlateHovered("shelf-1"))
    act(() => view.result.current.setPlateHovered(null))
    expect(view.result.current.hoveredId).toBe("shelf-1")
  })

  it("forgets hovered ids that leave the hotspot set and waits for the next move", () => {
    const all = visibleHotspotIds(true, false)
    const withoutShelf3 = visibleHotspotIds(false, false)
    const { camera, container, initialProps, view } = setupTracked({ ids: all })
    const shelf3 = clientPoint(ANCHORS["shelf-3"], camera)
    const shelf1 = clientPoint(ANCHORS["shelf-1"], camera)

    act(() => movePointer(container, shelf3))
    expect(view.result.current.hoveredId).toBe("shelf-3")

    // shelf-3 disappears from the hotspot set → hover is forgotten.
    view.rerender({ ...initialProps, ids: withoutShelf3 })
    expect(view.result.current.hoveredId).toBeNull()

    // Even if shelf-3 comes back, it stays hidden until the pointer moves.
    view.rerender({ ...initialProps, ids: all })
    expect(view.result.current.hoveredId).toBeNull()
    act(() => movePointer(container, shelf3))
    expect(view.result.current.hoveredId).toBe("shelf-3")

    // A hovered id that is still present survives the id change.
    act(() => movePointer(container, shelf1))
    expect(view.result.current.hoveredId).toBe("shelf-1")
    view.rerender({ ...initialProps, ids: withoutShelf3 })
    expect(view.result.current.hoveredId).toBe("shelf-1")

    // Plate hover on an id that later vanishes is dropped as well: the live
    // pointer hover takes over, and the stale plate hover never resurrects.
    view.rerender({ ...initialProps, ids: all })
    act(() => view.result.current.setPlateHovered("shelf-3"))
    expect(view.result.current.hoveredId).toBe("shelf-3")
    view.rerender({ ...initialProps, ids: withoutShelf3 })
    expect(view.result.current.hoveredId).toBe("shelf-1")
    view.rerender({ ...initialProps, ids: all })
    expect(view.result.current.hoveredId).toBe("shelf-1")
  })

  it("clear() forgets pointer and plate hover immediately", () => {
    const { camera, container, view } = setupTracked()
    act(() => movePointer(container, clientPoint(ANCHORS["chest"], camera)))
    act(() => view.result.current.setPlateHovered("chest"))
    expect(view.result.current.hoveredId).toBe("chest")

    act(() => view.result.current.clear())
    expect(view.result.current.hoveredId).toBeNull()
  })

  it("keeps stable callback identities and removes listeners on unmount", () => {
    const { container, initialProps, view } = setupTracked()
    const first = view.result.current
    view.rerender({ ...initialProps })
    expect(view.result.current.setPlateHovered).toBe(first.setPlateHovered)
    expect(view.result.current.clear).toBe(first.clear)

    const removeSpy = vi.spyOn(container, "removeEventListener")
    view.unmount()
    const removed = removeSpy.mock.calls.map(([type]) => type)
    expect(removed).toEqual(
      expect.arrayContaining(["pointermove", "pointerleave", "pointercancel"])
    )
  })
})
