import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_DRAFT,
  DEFAULT_MIX_AMOUNT,
  DRAG_THRESHOLD_PX,
  MIX_AMOUNT_MAX,
  MIX_AMOUNT_MIN,
  ROBOT_PLAYED_STORAGE_KEY,
  isBuyerCueId,
  resetGameStore,
  selectActiveMixerSlot,
  selectChestNonce,
  selectChestOpen,
  selectDrag,
  selectDraft,
  selectIsHub,
  selectLayer,
  selectLayerKind,
  selectLevelUp,
  selectMode,
  selectPendingFocus,
  selectRobot,
  selectRobotPlayingId,
  selectSelection,
  selectSoundOn,
  useGameStore,
  type BeginDragInput,
  type DragSource,
  type GameState,
  type Layer,
  type MixerSlot,
  type StationId,
} from "./game.store"

const get = () => useGameStore.getState()

const slotSource: DragSource = { kind: "slot", slotIndex: 3, materialId: 12 }
const resultSource: DragSource = {
  kind: "result",
  mixerId: 1,
  mixId: 9,
  materialId: null,
  isNew: true,
}

function dragInput(overrides: Partial<BeginDragInput> = {}): BeginDragInput {
  return {
    source: slotSource,
    pointerId: 1,
    startX: 100,
    startY: 100,
    x: 100,
    y: 100,
    ...overrides,
  }
}

function storedPlayedIds(): string | null {
  return sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY)
}

beforeEach(() => {
  resetGameStore()
  sessionStorage.clear()
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  resetGameStore()
  sessionStorage.clear()
  localStorage.clear()
})

describe("initial state", () => {
  it("starts at the hub with default UI flags and empty collections", () => {
    const state = get()

    expect(state.layer).toEqual({ kind: "none" })
    expect(state.mode).toBe("3d")
    expect(state.soundOn).toBe(true)
    expect(state.drafts).toEqual({})
    expect(state.selection).toBeNull()
    expect(state.drag).toBeNull()
    expect(state.robot).toEqual({
      playingId: null,
      playedIds: [],
      noticesOpen: false,
    })
    expect(state.buyerCue).toEqual({ pending: 0, issued: 0 })
    expect(state.chestNonce).toBe(0)
    expect(state.levelUp).toBeNull()
    expect(state.pendingFocus).toBeNull()
  })

  it("exposes constants pinned to the design", () => {
    expect(MIX_AMOUNT_MIN).toBe(1)
    expect(MIX_AMOUNT_MAX).toBe(10)
    expect(DEFAULT_MIX_AMOUNT).toBe(1)
    expect(DRAG_THRESHOLD_PX).toBe(7)
    expect(ROBOT_PLAYED_STORAGE_KEY).toBe("chem-factory.robot-played.v1")
    expect(DEFAULT_DRAFT).toEqual({ a: null, b: null, amount: 1 })
    expect(Object.isFrozen(DEFAULT_DRAFT)).toBe(true)
  })
})

describe("layer stack", () => {
  const layers: Array<[string, Layer, StationId | "notices"]> = [
    ["mixer", { kind: "mixer", slot: 2, invoker: "mixer-2" }, "mixer-2"],
    ["inventory", { kind: "inventory", section: 2, invoker: "shelf-2" }, "shelf-2"],
    [
      "market",
      { kind: "market", tab: "sell", materialId: 5, invoker: "market" },
      "market",
    ],
    ["discoveries", { kind: "discoveries", invoker: "discoveries" }, "discoveries"],
    ["chest", { kind: "chest", invoker: "chest" }, "chest"],
    ["player", { kind: "player", invoker: "banner" }, "banner"],
    ["notices", { kind: "notices", invoker: "notices" }, "notices"],
    [
      "name",
      { kind: "name", mixId: 14, mode: "pick", invoker: "mixer-3" },
      "mixer-3",
    ],
  ]

  it.each(layers)("openLayer stores the %s layer payload", (_label, layer) => {
    get().openLayer(layer)

    expect(get().layer).toEqual(layer)
    expect(selectIsHub(get())).toBe(false)
    expect(selectLayer(get())).toEqual(layer)
    expect(selectLayerKind(get())).toBe(layer.kind)
  })

  it("supports a market layer without a preselected material and nameOnly mode", () => {
    get().openLayer({ kind: "market", tab: "buy", invoker: "market" })
    expect(get().layer).toEqual({ kind: "market", tab: "buy", invoker: "market" })

    get().openLayer({
      kind: "name",
      mixId: 3,
      mode: "nameOnly",
      invoker: "mixer-1",
    })
    expect(get().layer).toMatchObject({ mode: "nameOnly", mixId: 3 })
  })

  it("openLayer stores the layer payload as given (no cloning or mutation)", () => {
    const layer: Layer = { kind: "mixer", slot: 1, invoker: "mixer-1" }

    get().openLayer(layer)

    expect(get().layer).toBe(layer)
  })

  it("treats openLayer({kind:'none'}) as returning to the hub", () => {
    get().openLayer({ kind: "chest", invoker: "chest" })

    get().openLayer({ kind: "none" })

    expect(get().layer).toEqual({ kind: "none" })
    expect(selectIsHub(get())).toBe(true)
  })

  it("switching layers replaces the previous one (only one active layer)", () => {
    get().openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    get().openLayer({ kind: "market", tab: "buy", invoker: "market" })

    expect(get().layer).toEqual({
      kind: "market",
      tab: "buy",
      invoker: "market",
    })
  })

  it("openLayer clears the tap-to-pick selection", () => {
    get().setSelection({ slotIndex: 4, materialId: 8 })

    get().openLayer({ kind: "chest", invoker: "chest" })

    expect(get().selection).toBeNull()
  })

  it("openLayer clears a stale pendingFocus", () => {
    get().openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    get().closeLayer()
    expect(get().pendingFocus).toBe("mixer-1")

    get().openLayer({ kind: "market", tab: "sell", invoker: "market" })

    expect(get().pendingFocus).toBeNull()
  })

  it("openLayer leaves an in-flight drag intact (intent runs before endDrag)", () => {
    get().beginDrag(dragInput())

    get().openLayer({ kind: "mixer", slot: 1, invoker: "shelf-1" })

    expect(get().drag?.source).toEqual(slotSource)
  })

  it.each(layers)(
    "closeLayer closes the %s layer and sets pendingFocus to its invoker",
    (_label, layer, invoker) => {
      get().openLayer(layer)

      get().closeLayer()

      expect(get().layer).toEqual({ kind: "none" })
      expect(get().pendingFocus).toBe(invoker)
      expect(selectIsHub(get())).toBe(true)
    }
  )

  it("closeLayer restores focus to the invoker of the layer that was actually closed", () => {
    get().openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    get().openLayer({ kind: "name", mixId: 4, mode: "pick", invoker: "mixer-4" })

    get().closeLayer()

    expect(get().pendingFocus).toBe("mixer-4")
  })

  it("closeLayer is a no-op at the hub (keeps pendingFocus)", () => {
    get().openLayer({ kind: "mixer", slot: 2, invoker: "mixer-2" })
    get().closeLayer()
    const before = get()

    get().closeLayer()

    expect(get()).toBe(before)
    expect(get().pendingFocus).toBe("mixer-2")
  })

  it("closeLayer clears a drag that was still armed", () => {
    get().beginDrag(dragInput())
    get().openLayer({ kind: "mixer", slot: 1, invoker: "shelf-1" })

    get().closeLayer()

    expect(get().drag).toBeNull()
  })

  it("clears pendingFocus on demand and is a no-op when already clear", () => {
    get().openLayer({ kind: "chest", invoker: "chest" })
    get().closeLayer()

    get().clearPendingFocus()
    expect(get().pendingFocus).toBeNull()
    expect(selectPendingFocus(get())).toBeNull()

    const before = get()
    get().clearPendingFocus()
    expect(get()).toBe(before)
  })

  it("keeps robot.noticesOpen in sync with the notices layer", () => {
    expect(get().robot.noticesOpen).toBe(false)

    get().openLayer({ kind: "notices", invoker: "notices" })
    expect(get().robot.noticesOpen).toBe(true)

    get().openLayer({ kind: "market", tab: "buy", invoker: "market" })
    expect(get().robot.noticesOpen).toBe(false)

    get().openLayer({ kind: "notices", invoker: "notices" })
    get().closeLayer()
    expect(get().robot.noticesOpen).toBe(false)
    expect(get().pendingFocus).toBe("notices")

    get().openLayer({ kind: "notices", invoker: "notices" })
    get().openLayer({ kind: "none" })
    expect(get().robot.noticesOpen).toBe(false)
  })

  it("never marks noticesOpen for non-notices layers", () => {
    for (const [, layer] of layers) {
      if (layer.kind === "notices") continue
      get().openLayer(layer)
      expect(get().robot.noticesOpen).toBe(false)
    }
  })

  it("bumps chestNonce once per chest open and never for other layers", () => {
    expect(get().chestNonce).toBe(0)

    get().openLayer({ kind: "market", tab: "buy", invoker: "market" })
    get().openLayer({ kind: "chest", invoker: "market" })
    expect(get().chestNonce).toBe(1)
    expect(selectChestOpen(get())).toBe(true)
    expect(selectChestNonce(get())).toBe(1)

    get().closeLayer()
    expect(selectChestOpen(get())).toBe(false)
    expect(get().chestNonce).toBe(1)

    get().openLayer({ kind: "chest", invoker: "chest" })
    expect(get().chestNonce).toBe(2)

    get().closeLayer()
    get().openLayer({ kind: "chest", invoker: "chest" })
    expect(get().chestNonce).toBe(3)
  })
})

describe("backToHub", () => {
  it("closes the active layer, restores invoker focus and clears selection and drag", () => {
    get().openLayer({ kind: "notices", invoker: "notices" })
    get().setSelection({ slotIndex: 1, materialId: 2 })
    get().beginDrag(dragInput())

    get().backToHub()

    expect(get().layer).toEqual({ kind: "none" })
    expect(get().pendingFocus).toBe("notices")
    expect(get().robot.noticesOpen).toBe(false)
    expect(get().selection).toBeNull()
    expect(get().drag).toBeNull()
  })

  it("clears selection and drag at the hub and keeps an existing pendingFocus", () => {
    get().openLayer({ kind: "chest", invoker: "chest" })
    get().closeLayer()
    get().setSelection({ slotIndex: 2, materialId: 3 })
    get().beginDrag(dragInput())

    get().backToHub()

    expect(get().layer).toEqual({ kind: "none" })
    expect(get().selection).toBeNull()
    expect(get().drag).toBeNull()
    expect(get().pendingFocus).toBe("chest")
  })

  it("is a no-op on a clean hub", () => {
    const before = get()

    get().backToHub()

    expect(get()).toBe(before)
  })
})

describe("mode and sound", () => {
  it("setMode switches between 3d and 2d and ignores the same or invalid value", () => {
    get().setMode("2d")
    expect(get().mode).toBe("2d")
    expect(selectMode(get())).toBe("2d")

    const before = get()
    get().setMode("2d")
    expect(get()).toBe(before)

    get().setMode("3d")
    expect(get().mode).toBe("3d")

    get().setMode("3D" as unknown as GameState["mode"])
    expect(get().mode).toBe("3d")
  })

  it("entering 2d cancels an in-flight drag and keeps layers and drafts", () => {
    get().setDraft(1, { a: 4 })
    get().openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    get().beginDrag(dragInput({ x: 140, y: 140 }))

    get().setMode("2d")

    expect(get().drag).toBeNull()
    expect(get().mode).toBe("2d")
    expect(get().layer).toEqual({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    expect(get().drafts[1]).toEqual({ a: 4, b: null, amount: 1 })
  })

  it("toggleSound flips the flag each call", () => {
    expect(selectSoundOn(get())).toBe(true)

    get().toggleSound()
    expect(get().soundOn).toBe(false)

    get().toggleSound()
    expect(get().soundOn).toBe(true)
  })
})

describe("mixer drafts", () => {
  it("creates a draft from DEFAULT_DRAFT merged with the patch", () => {
    get().setDraft(1, { a: 5 })

    expect(get().drafts[1]).toEqual({ a: 5, b: null, amount: 1 })
    expect(selectDraft(1)(get())).toEqual({ a: 5, b: null, amount: 1 })
    expect(Object.keys(get().drafts)).toEqual(["1"])
  })

  it("merges partial patches without clobbering other fields", () => {
    get().setDraft(1, { a: 5 })
    get().setDraft(1, { b: 7 })
    get().setDraft(1, { amount: 4 })

    expect(get().drafts[1]).toEqual({ a: 5, b: 7, amount: 4 })
  })

  it("keys drafts by mixer slot independently", () => {
    get().setDraft(1, { a: 5 })
    get().setDraft(3, { a: 6, b: 5, amount: 10 })

    expect(get().drafts[1]).toEqual({ a: 5, b: null, amount: 1 })
    expect(get().drafts[3]).toEqual({ a: 6, b: 5, amount: 10 })
    expect(get().drafts[2]).toBeUndefined()
  })

  it("allows the same ingredient in both wells (A === B consumes 2×)", () => {
    get().setDraft(2, { a: 5, b: 5, amount: 3 })

    expect(get().drafts[2]).toEqual({ a: 5, b: 5, amount: 3 })
  })

  it("clears a single well with null", () => {
    get().setDraft(1, { a: 5, b: 6 })

    get().setDraft(1, { a: null })

    expect(get().drafts[1]).toEqual({ a: null, b: 6, amount: 1 })
  })

  it.each([
    [0, 1],
    [-3, 1],
    [1, 1],
    [5, 5],
    [10, 10],
    [11, 10],
    [999, 10],
    [3.4, 3],
    [3.5, 4],
    [3.6, 4],
  ])("clamps amount %s into 1..10 as %s", (input, expected) => {
    get().setDraft(1, { a: 5 })

    get().setDraft(1, { amount: input })

    expect(get().drafts[1].amount).toBe(expected)
  })

  it("clamping to the default amount on an empty slot does not create a draft", () => {
    get().setDraft(1, { amount: 0 })

    expect(get().drafts).toEqual({})
    expect(selectDraft(1)(get()).amount).toBe(1)
  })

  it("ignores non-finite or non-numeric amounts without creating a draft", () => {
    get().setDraft(1, { amount: Number.NaN })
    get().setDraft(1, { amount: Number.POSITIVE_INFINITY })
    get().setDraft(1, { amount: Number.NEGATIVE_INFINITY })
    get().setDraft(1, { amount: "5" as unknown as number })

    expect(get().drafts).toEqual({})

    get().setDraft(1, { a: 5, amount: 6 })
    get().setDraft(1, { amount: Number.NaN })
    expect(get().drafts[1]).toEqual({ a: 5, b: null, amount: 6 })
  })

  it.each([
    ["zero", 0],
    ["negative", -4],
    ["fractional", 2.5],
    ["NaN", Number.NaN],
    ["string", "7"],
  ])("ignores an invalid ingredient id (%s)", (_label, bad) => {
    get().setDraft(1, { a: bad as number })

    expect(get().drafts).toEqual({})

    get().setDraft(1, { a: 5, b: 6 })
    get().setDraft(1, { a: bad as number, b: bad as number })
    expect(get().drafts[1]).toEqual({ a: 5, b: 6, amount: 1 })
  })

  it("ignores valid-but-unchanged patches (no extra state write, no empty entry)", () => {
    get().setDraft(1, {})
    get().setDraft(1, { a: null, b: null, amount: 1 })
    expect(get().drafts).toEqual({})

    get().setDraft(1, { a: 5 })
    const before = get()
    get().setDraft(1, { a: 5, amount: 1 })
    expect(get()).toBe(before)
  })

  it.each([0, 5, 2.5, -1, Number.NaN])(
    "ignores an invalid mixer slot (%s)",
    (slot) => {
      get().setDraft(slot as MixerSlot, { a: 5 })

      expect(get().drafts).toEqual({})
    }
  )

  it("never mutates DEFAULT_DRAFT and selects it for empty slots", () => {
    get().setDraft(1, { a: 5, b: 6, amount: 4 })
    get().setDraft(1, { a: null, b: null, amount: 1 })

    expect(DEFAULT_DRAFT).toEqual({ a: null, b: null, amount: 1 })
    expect(selectDraft(4)(get())).toBe(DEFAULT_DRAFT)
    expect(selectDraft(1)(get())).not.toBe(DEFAULT_DRAFT)
  })

  it("clearDraft removes only that slot's draft", () => {
    get().setDraft(1, { a: 5 })
    get().setDraft(2, { b: 9 })

    get().clearDraft(1)

    expect("1" in get().drafts).toBe(false)
    expect(get().drafts[1]).toBeUndefined()
    expect(get().drafts[2]).toEqual({ a: null, b: 9, amount: 1 })
    expect(selectDraft(1)(get())).toBe(DEFAULT_DRAFT)
  })

  it("clearDraft is a no-op for absent or invalid slots", () => {
    get().setDraft(1, { a: 5 })
    const before = get()

    get().clearDraft(2)
    get().clearDraft(9 as MixerSlot)

    expect(get()).toBe(before)
  })
})

describe("tap-to-pick selection", () => {
  it("sets, replaces and clears the selection", () => {
    get().setSelection({ slotIndex: 3, materialId: 12 })
    expect(get().selection).toEqual({ slotIndex: 3, materialId: 12 })
    expect(selectSelection(get())).toEqual({ slotIndex: 3, materialId: 12 })

    get().setSelection({ slotIndex: 7, materialId: 4 })
    expect(get().selection).toEqual({ slotIndex: 7, materialId: 4 })

    get().setSelection(null)
    expect(get().selection).toBeNull()
  })

  it("ignores invalid selections and repeated identical ones", () => {
    get().setSelection({ slotIndex: 0, materialId: 1 })
    get().setSelection({ slotIndex: 1, materialId: 0 })
    get().setSelection({ slotIndex: 1.5, materialId: 1 })
    get().setSelection({ slotIndex: Number.NaN, materialId: 1 })
    expect(get().selection).toBeNull()

    get().setSelection({ slotIndex: 1, materialId: 2 })
    const before = get()
    get().setSelection({ slotIndex: 1, materialId: 2 })
    expect(get()).toBe(before)

    get().setSelection(null)
    expect(get().selection).toBeNull()
    expect(before.selection).toEqual({ slotIndex: 1, materialId: 2 })

    const cleared = get()
    get().setSelection(null)
    expect(get()).toBe(cleared)
  })
})

describe("drag state", () => {
  it("beginDrag arms the drag with active=false and overZone=null", () => {
    get().beginDrag(dragInput({ pointerId: 4 }))

    expect(get().drag).toEqual({
      source: slotSource,
      pointerId: 4,
      startX: 100,
      startY: 100,
      x: 100,
      y: 100,
      active: false,
      overZone: null,
    })
    expect(selectDrag(get())).toEqual(get().drag)
  })

  it("accepts a result source (named or unnamed)", () => {
    get().beginDrag(dragInput({ source: resultSource }))
    expect(get().drag?.source).toEqual(resultSource)

    get().cancelDrag()
    get().beginDrag(
      dragInput({
        source: {
          kind: "result",
          mixerId: 2,
          mixId: 10,
          materialId: 31,
          isNew: false,
        },
      })
    )
    expect(get().drag?.source).toMatchObject({
      kind: "result",
      mixId: 10,
      materialId: 31,
    })
  })

  it("moveDrag updates the pointer and stays armed within the 7 px threshold", () => {
    get().beginDrag(dragInput())

    get().moveDrag(103, 104) // 5 px
    expect(get().drag).toMatchObject({ x: 103, y: 104, active: false })

    get().moveDrag(107, 100) // exactly 7 px is not past the threshold
    expect(get().drag).toMatchObject({ x: 107, y: 100, active: false })

    get().moveDrag(107.01, 100)
    expect(get().drag).toMatchObject({ x: 107.01, y: 100, active: true })
  })

  it("uses euclidean distance for the threshold", () => {
    get().beginDrag(dragInput())
    get().moveDrag(104, 105) // hypot ≈ 6.40 px
    expect(get().drag?.active).toBe(false)

    get().moveDrag(105, 105) // hypot ≈ 7.07 px
    expect(get().drag?.active).toBe(true)
  })

  it("become active immediately when beginDrag starts past the threshold", () => {
    get().beginDrag(dragInput({ x: 100, y: 100 + 8 }))
    expect(get().drag?.active).toBe(true)

    get().cancelDrag()
    get().beginDrag(dragInput({ x: 100, y: 107 }))
    expect(get().drag?.active).toBe(false)
  })

  it("stays active once the threshold has passed, even near the start", () => {
    get().beginDrag(dragInput())
    get().moveDrag(120, 100)
    expect(get().drag?.active).toBe(true)

    get().moveDrag(101, 100)

    expect(get().drag).toMatchObject({ x: 101, y: 100, active: true })
  })

  it("ignores non-finite coordinates and repeated identical moves", () => {
    get().beginDrag(dragInput())

    get().moveDrag(Number.NaN, 10)
    get().moveDrag(10, Number.POSITIVE_INFINITY)
    expect(get().drag?.x).toBe(100)

    get().moveDrag(110, 100)
    const before = get()
    get().moveDrag(110, 100)
    expect(get()).toBe(before)
  })

  it("moveDrag is a no-op without an active drag", () => {
    const before = get()

    get().moveDrag(50, 50)

    expect(get()).toBe(before)
  })

  it("setDragTarget sets, switches and clears the hovered zone", () => {
    get().beginDrag(dragInput())

    get().setDragTarget("mixer-1")
    expect(get().drag?.overZone).toBe("mixer-1")

    get().setDragTarget("stall")
    expect(get().drag?.overZone).toBe("stall")

    get().setDragTarget("mixer-1")
    const before = get()
    get().setDragTarget("mixer-1")
    expect(get()).toBe(before)

    get().setDragTarget(null)
    expect(get().drag?.overZone).toBeNull()
  })

  it("accepts every valid drop target and ignores unknown zones or no drag", () => {
    for (const zone of [
      "shelves",
      "stall",
      "mixer-1",
      "mixer-2",
      "mixer-3",
      "mixer-4",
    ] as const) {
      get().beginDrag(dragInput())
      get().setDragTarget(zone)
      expect(get().drag?.overZone).toBe(zone)
      get().cancelDrag()
    }

    get().beginDrag(dragInput())
    get().setDragTarget("chest" as unknown as "stall")
    expect(get().drag?.overZone).toBeNull()
    get().cancelDrag()

    const before = get()
    get().setDragTarget("mixer-2")
    expect(get()).toBe(before)
  })

  it("ignores a second beginDrag while a drag is already in flight", () => {
    get().beginDrag(dragInput({ pointerId: 1 }))
    get().moveDrag(130, 100)

    get().beginDrag(
      dragInput({ pointerId: 2, source: resultSource, startX: 10, startY: 10, x: 10, y: 10 })
    )

    expect(get().drag).toMatchObject({
      pointerId: 1,
      source: slotSource,
      x: 130,
      active: true,
    })
  })

  it("endDrag returns the snapshot (with overZone) and clears the drag", () => {
    get().beginDrag(dragInput())
    get().moveDrag(200, 150)
    get().setDragTarget("shelves")

    const ended = get().endDrag()

    expect(ended).toEqual({
      source: slotSource,
      pointerId: 1,
      startX: 100,
      startY: 100,
      x: 200,
      y: 150,
      active: true,
      overZone: "shelves",
    })
    expect(get().drag).toBeNull()
    expect(get().endDrag()).toBeNull()
  })

  it("endDrag returns an armed snapshot unchanged when the drag never activated", () => {
    get().beginDrag(dragInput())

    const ended = get().endDrag()

    expect(ended).toMatchObject({ active: false, overZone: null })
    expect(get().drag).toBeNull()
  })

  it("cancelDrag clears the drag and is a no-op when idle", () => {
    get().beginDrag(dragInput({ x: 130, y: 130 }))

    get().cancelDrag()

    expect(get().drag).toBeNull()

    const before = get()
    get().cancelDrag()
    expect(get()).toBe(before)
  })

  it("allows a new drag after endDrag/cancelDrag", () => {
    get().beginDrag(dragInput({ source: slotSource }))
    get().endDrag()

    get().beginDrag(dragInput({ source: resultSource, pointerId: 2 }))
    expect(get().drag?.source).toEqual(resultSource)

    get().cancelDrag()
    get().beginDrag(dragInput({ source: slotSource, pointerId: 3 }))
    expect(get().drag?.pointerId).toBe(3)
  })

  it("ignores invalid drag sources", () => {
    const badSources: unknown[] = [
      null,
      "slot",
      { kind: "chest", slotIndex: 1, materialId: 1 },
      { kind: "slot", slotIndex: 0, materialId: 1 },
      { kind: "slot", slotIndex: 1, materialId: -2 },
      { kind: "slot", slotIndex: 1.5, materialId: 1 },
      { kind: "slot", slotIndex: 1 },
      { kind: "result", mixerId: 1, mixId: 0, materialId: null, isNew: true },
      { kind: "result", mixerId: 1, mixId: 4, materialId: null, isNew: "yes" },
      { kind: "result", mixerId: 1, mixId: 4, materialId: 0, isNew: false },
    ]

    for (const source of badSources) {
      get().beginDrag(dragInput({ source: source as DragSource }))
      expect(get().drag).toBeNull()
    }
  })

  it("ignores invalid pointer ids and non-finite coordinates", () => {
    get().beginDrag(dragInput({ pointerId: 1.5 }))
    get().beginDrag(dragInput({ pointerId: Number.NaN }))
    get().beginDrag(dragInput({ startX: Number.NaN }))
    get().beginDrag(dragInput({ startY: Number.POSITIVE_INFINITY }))
    get().beginDrag(dragInput({ x: Number.NaN }))
    get().beginDrag(dragInput({ y: Number.NEGATIVE_INFINITY }))

    expect(get().drag).toBeNull()
  })
})

describe("robot queue", () => {
  it("robotPlayStart sets playingId without touching playedIds or storage", () => {
    get().robotPlayStart(7)

    expect(get().robot).toEqual({
      playingId: 7,
      playedIds: [],
      noticesOpen: false,
    })
    expect(selectRobotPlayingId(get())).toBe(7)
    expect(selectRobot(get())).toEqual(get().robot)
    expect(storedPlayedIds()).toBeNull()
  })

  it.each([0, -1, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "robotPlayStart ignores invalid id %s",
    (id) => {
      get().robotPlayStart(id)

      expect(get().robot.playingId).toBeNull()
    }
  )

  it("plays only one robot at a time (FIFO head must finish first)", () => {
    get().robotPlayStart(7)

    get().robotPlayStart(8)
    get().robotPlayStart(7)

    expect(get().robot.playingId).toBe(7)
    expect(get().robot.playedIds).toEqual([])
  })

  it("robotPlayEnd completes the walk, remembers the id and persists it", () => {
    get().robotPlayStart(7)

    get().robotPlayEnd(7)

    expect(get().robot.playingId).toBeNull()
    expect(get().robot.playedIds).toEqual([7])
    expect(storedPlayedIds()).toBe("[7]")
  })

  it("never replays an id that already played", () => {
    get().robotPlayStart(7)
    get().robotPlayEnd(7)

    get().robotPlayStart(7)

    expect(get().robot.playingId).toBeNull()
  })

  it("robotPlayEnd for a non-head id records it without stopping the current walk", () => {
    get().robotPlayStart(7)

    get().robotPlayEnd(8)

    expect(get().robot.playingId).toBe(7)
    expect(get().robot.playedIds).toEqual([8])
    expect(storedPlayedIds()).toBe("[8]")
  })

  it("robotPlayEnd dedupes repeated calls and is a no-op once recorded", () => {
    get().robotPlayStart(7)
    get().robotPlayEnd(7)
    const before = get()

    get().robotPlayEnd(7)

    expect(get()).toBe(before)
    expect(get().robot.playedIds).toEqual([7])
  })

  it("robotPlayEnd ignores zero and non-integer ids", () => {
    get().robotPlayStart(7)

    get().robotPlayEnd(0)
    get().robotPlayEnd(7.5)
    get().robotPlayEnd(Number.NaN)

    expect(get().robot).toMatchObject({ playingId: 7, playedIds: [] })
    expect(storedPlayedIds()).toBeNull()
  })

  it("robotRemove on the playing id stops it and remembers it (no replay)", () => {
    get().robotPlayStart(7)

    get().robotRemove(7)

    expect(get().robot.playingId).toBeNull()
    expect(get().robot.playedIds).toEqual([7])
    expect(storedPlayedIds()).toBe("[7]")

    get().robotPlayStart(7)
    expect(get().robot.playingId).toBeNull()
  })

  it("robotRemove records an unplayed id so a stale poll can never replay it", () => {
    get().robotPlayStart(4)

    get().robotRemove(9)

    expect(get().robot.playingId).toBe(4)
    expect(get().robot.playedIds).toEqual([9])
    expect(storedPlayedIds()).toBe("[9]")
  })

  it("robotRemove does not duplicate an already played id", () => {
    get().robotPlayStart(7)
    get().robotPlayEnd(7)
    const before = get()

    get().robotRemove(7)

    expect(get()).toBe(before)
    expect(get().robot.playedIds).toEqual([7])
  })

  it("robotRemove ignores invalid ids", () => {
    get().robotPlayStart(7)

    get().robotRemove(0)
    get().robotRemove(-3)
    get().robotRemove(2.5)

    expect(get().robot).toEqual({
      playingId: 7,
      playedIds: [],
      noticesOpen: false,
    })
  })

  it("robotResetIfUnknown drops played ids acknowledged elsewhere", () => {
    get().robotPlayStart(1)
    get().robotPlayEnd(1)
    get().robotPlayStart(7)
    get().robotPlayEnd(7)
    get().robotPlayStart(9)
    get().robotPlayEnd(9)
    get().robotPlayEnd(12)

    get().robotResetIfUnknown([7, 8, 12])

    expect(get().robot.playedIds).toEqual([7, 12])
    expect(storedPlayedIds()).toBe("[7,12]")
  })

  it("robotResetIfUnknown keeps everything when all played ids are known", () => {
    get().robotPlayStart(5)
    get().robotPlayEnd(5)
    get().robotPlayEnd(6)
    const before = get()

    get().robotResetIfUnknown([5, 6, 10])

    expect(get()).toBe(before)
  })

  it("robotResetIfUnknown([]) clears the remembered ids", () => {
    get().robotPlayStart(5)
    get().robotPlayEnd(5)

    get().robotResetIfUnknown([])

    expect(get().robot.playedIds).toEqual([])
    expect(storedPlayedIds()).toBe("[]")
  })

  it("robotResetIfUnknown ignores non-positive and non-integer ids in the list", () => {
    get().robotPlayEnd(5)
    get().robotPlayEnd(6)

    get().robotResetIfUnknown([0, -5, 5.5, 6])

    expect(get().robot.playedIds).toEqual([6])
  })

  it("survives sessionStorage write failures without throwing", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError")
    })

    get().robotPlayStart(7)
    expect(() => get().robotPlayEnd(7)).not.toThrow()

    expect(get().robot.playingId).toBeNull()
    expect(get().robot.playedIds).toEqual([7])
    expect(storedPlayedIds()).toBeNull()
    expect(() => get().robotResetIfUnknown([])).not.toThrow()
    expect(get().robot.playedIds).toEqual([])
  })

  it("survives sessionStorage read failures at store creation", async () => {
    vi.resetModules()
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError")
    })

    const fresh = await import("./game.store")

    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([])
  })

  it("survives a blocked sessionStorage getter", async () => {
    vi.resetModules()
    const spy = vi.spyOn(globalThis, "sessionStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError")
    })

    const fresh = await import("./game.store")
    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([])

    fresh.useGameStore.getState().robotPlayStart(3)
    expect(() => fresh.useGameStore.getState().robotPlayEnd(3)).not.toThrow()
    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([3])
    spy.mockRestore()
  })
})

describe("robot played ids hydration from sessionStorage", () => {
  afterEach(() => {
    vi.resetModules()
  })

  async function freshStore() {
    vi.resetModules()
    return import("./game.store")
  }

  it("restores valid ids, dedupes and drops malformed entries", async () => {
    sessionStorage.setItem(
      ROBOT_PLAYED_STORAGE_KEY,
      JSON.stringify([3, 1, 3, "x", -2, 1.5, 0, 4, null])
    )

    const fresh = await freshStore()

    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([3, 1, 4])
    expect(fresh.useGameStore.getState().robot.playingId).toBeNull()
    expect(fresh.useGameStore.getState().robot.noticesOpen).toBe(false)
  })

  it.each([
    ["corrupt JSON", "{not valid"],
    ["a JSON object", JSON.stringify({ ids: [1] })],
    ["a JSON string", JSON.stringify("7")],
    ["JSON null", "null"],
  ])("treats %s as an empty list", async (_label, raw) => {
    sessionStorage.setItem(ROBOT_PLAYED_STORAGE_KEY, raw)

    const fresh = await freshStore()

    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([])
  })

  it("restored ids are never replayed after a reload", async () => {
    sessionStorage.setItem(ROBOT_PLAYED_STORAGE_KEY, JSON.stringify([11]))

    const fresh = await freshStore()
    const state = fresh.useGameStore.getState()

    state.robotPlayStart(11)
    expect(fresh.useGameStore.getState().robot.playingId).toBeNull()

    state.robotPlayStart(12)
    expect(fresh.useGameStore.getState().robot.playingId).toBe(12)
  })

  it("resetGameStore removes the persisted list", async () => {
    sessionStorage.setItem(ROBOT_PLAYED_STORAGE_KEY, JSON.stringify([11]))
    const fresh = await freshStore()
    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([11])

    fresh.resetGameStore()

    expect(fresh.useGameStore.getState().robot.playedIds).toEqual([])
    expect(sessionStorage.getItem(ROBOT_PLAYED_STORAGE_KEY)).toBeNull()
  })
})

describe("buyer robot cues", () => {
  it("startBuyerRobotCue enqueues cues FIFO without touching the robot", () => {
    get().startBuyerRobotCue()
    get().startBuyerRobotCue()

    expect(get().buyerCue).toEqual({ pending: 2, issued: 0 })
    expect(get().robot.playingId).toBeNull()
  })

  it("claimBuyerRobotCue returns null when nothing is pending", () => {
    const before = get()

    expect(get().claimBuyerRobotCue()).toBeNull()
    expect(get()).toBe(before)
  })

  it("claimBuyerRobotCue claims one cue with a unique negative playing id", () => {
    get().startBuyerRobotCue()
    get().startBuyerRobotCue()

    const first = get().claimBuyerRobotCue()

    expect(first).toBe(-1)
    expect(isBuyerCueId(first as number)).toBe(true)
    expect(get().robot.playingId).toBe(-1)
    expect(get().buyerCue).toEqual({ pending: 1, issued: 1 })

    expect(get().claimBuyerRobotCue()).toBeNull()

    get().robotPlayEnd(-1)
    expect(get().robot.playingId).toBeNull()

    expect(get().claimBuyerRobotCue()).toBe(-2)
    expect(get().buyerCue).toEqual({ pending: 0, issued: 2 })
    expect(get().robot.playingId).toBe(-2)
  })

  it("a playing buyer cue never touches playedIds or sessionStorage", () => {
    get().startBuyerRobotCue()
    const id = get().claimBuyerRobotCue() as number

    get().robotPlayEnd(id)

    expect(get().robot.playingId).toBeNull()
    expect(get().robot.playedIds).toEqual([])
    expect(storedPlayedIds()).toBeNull()
  })

  it("seller events have priority: no buyer cue is claimed while a robot plays", () => {
    get().robotPlayStart(5)
    get().startBuyerRobotCue()

    expect(get().claimBuyerRobotCue()).toBeNull()
    expect(get().buyerCue).toEqual({ pending: 1, issued: 0 })
    expect(get().robot.playingId).toBe(5)
  })

  it("a seller event cannot start while a buyer cue is playing", () => {
    get().startBuyerRobotCue()
    const id = get().claimBuyerRobotCue() as number

    get().robotPlayStart(5)

    expect(get().robot.playingId).toBe(id)
  })

  it("server robot calls do not stop a playing buyer cue", () => {
    get().startBuyerRobotCue()
    const id = get().claimBuyerRobotCue() as number

    get().robotPlayEnd(5)
    get().robotRemove(6)

    expect(get().robot.playingId).toBe(id)
    expect(get().robot.playedIds).toEqual([5, 6])
  })

  it("robotPlayStart/robotRemove ignore negative buyer-cue ids", () => {
    get().robotPlayStart(-1)
    get().robotRemove(-1)

    expect(get().robot.playingId).toBeNull()
    expect(get().robot.playedIds).toEqual([])
  })

  it("buyer cues are not persisted and start empty in a fresh store", async () => {
    get().startBuyerRobotCue()
    const id = get().claimBuyerRobotCue()

    vi.resetModules()
    const fresh = await import("./game.store")

    expect(fresh.useGameStore.getState().buyerCue).toEqual({
      pending: 0,
      issued: 0,
    })
    expect(fresh.useGameStore.getState().robot.playingId).toBeNull()
    expect(id).toBe(-1)
  })

  it("clearBuyerRobotCues drops pending cues but keeps the counter and current walk", () => {
    get().startBuyerRobotCue()
    get().startBuyerRobotCue()
    get().claimBuyerRobotCue()

    get().clearBuyerRobotCues()

    expect(get().buyerCue).toEqual({ pending: 0, issued: 1 })
    expect(get().robot.playingId).toBe(-1)
    expect(get().claimBuyerRobotCue()).toBeNull()

    const before = get()
    get().clearBuyerRobotCues()
    expect(get()).toBe(before)
  })
})

describe("level-up badge", () => {
  it("setLevelUp records the level and timestamp; clearLevelUp resets it", () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.UTC(2026, 0, 1, 0, 0, 0))

    get().setLevelUp(4)
    expect(get().levelUp).toEqual({ level: 4, at: Date.UTC(2026, 0, 1) })
    expect(selectLevelUp(get())).toEqual(get().levelUp)

    vi.advanceTimersByTime(1500)
    get().setLevelUp(5)
    expect(get().levelUp).toEqual({
      level: 5,
      at: Date.UTC(2026, 0, 1) + 1500,
    })

    get().clearLevelUp()
    expect(get().levelUp).toBeNull()

    const before = get()
    get().clearLevelUp()
    expect(get()).toBe(before)
  })

  it.each([0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY])(
    "ignores invalid level %s",
    (level) => {
      get().setLevelUp(level)

      expect(get().levelUp).toBeNull()
    }
  )
})

describe("resetGameStore", () => {
  it("restores every field, clears persisted played ids and keeps actions", () => {
    get().setMode("2d")
    get().toggleSound()
    get().setDraft(1, { a: 5, b: 6, amount: 4 })
    get().setSelection({ slotIndex: 1, materialId: 2 })
    get().openLayer({ kind: "chest", invoker: "chest" })
    get().beginDrag(dragInput({ x: 150, y: 150 }))
    get().setDragTarget("mixer-2")
    get().robotPlayStart(7)
    get().robotPlayEnd(7)
    get().robotPlayStart(8)
    get().startBuyerRobotCue()
    get().setLevelUp(3)
    get().closeLayer()
    expect(storedPlayedIds()).toBe("[7]")

    resetGameStore()

    const state = get()
    expect(state.layer).toEqual({ kind: "none" })
    expect(state.mode).toBe("3d")
    expect(state.soundOn).toBe(true)
    expect(state.drafts).toEqual({})
    expect(state.selection).toBeNull()
    expect(state.drag).toBeNull()
    expect(state.robot).toEqual({
      playingId: null,
      playedIds: [],
      noticesOpen: false,
    })
    expect(state.buyerCue).toEqual({ pending: 0, issued: 0 })
    expect(state.chestNonce).toBe(0)
    expect(state.levelUp).toBeNull()
    expect(state.pendingFocus).toBeNull()
    expect(storedPlayedIds()).toBeNull()

    for (const action of [
      "openLayer",
      "closeLayer",
      "backToHub",
      "setMode",
      "toggleSound",
      "setDraft",
      "clearDraft",
      "setSelection",
      "beginDrag",
      "moveDrag",
      "setDragTarget",
      "cancelDrag",
      "endDrag",
      "robotPlayStart",
      "robotPlayEnd",
      "robotRemove",
      "robotResetIfUnknown",
      "startBuyerRobotCue",
      "claimBuyerRobotCue",
      "clearBuyerRobotCues",
      "setLevelUp",
      "clearLevelUp",
      "clearPendingFocus",
    ] as const) {
      expect(typeof state[action]).toBe("function")
    }
  })

  it("leaves the store fully usable afterwards", () => {
    get().openLayer({ kind: "chest", invoker: "chest" })
    resetGameStore()

    const state = get()
    state.openLayer({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    state.setDraft(1, { a: 2 })

    expect(get().layer).toEqual({ kind: "mixer", slot: 1, invoker: "mixer-1" })
    expect(get().drafts[1]).toEqual({ a: 2, b: null, amount: 1 })
  })

  it("creates fresh top-level containers (no shared references with old state)", () => {
    get().setDraft(1, { a: 5 })
    const oldDrafts = get().drafts
    get().robotPlayEnd(3)
    const oldRobot = get().robot

    resetGameStore()

    expect(get().drafts).not.toBe(oldDrafts)
    expect(get().robot).not.toBe(oldRobot)
    expect(get().selection).toBeNull()
  })
})

describe("selectors", () => {
  it("select layer info", () => {
    expect(selectLayer(get())).toEqual({ kind: "none" })
    expect(selectLayerKind(get())).toBe("none")
    expect(selectIsHub(get())).toBe(true)
    expect(selectActiveMixerSlot(get())).toBeNull()

    get().openLayer({ kind: "mixer", slot: 3, invoker: "mixer-3" })

    expect(selectLayer(get())).toEqual({
      kind: "mixer",
      slot: 3,
      invoker: "mixer-3",
    })
    expect(selectLayerKind(get())).toBe("mixer")
    expect(selectIsHub(get())).toBe(false)
    expect(selectActiveMixerSlot(get())).toBe(3)

    get().openLayer({ kind: "inventory", section: 1, invoker: "shelf-1" })

    expect(selectLayerKind(get())).toBe("inventory")
    expect(selectActiveMixerSlot(get())).toBeNull()
  })

  it("select primitives and references", () => {
    const state = get()

    expect(selectMode(state)).toBe("3d")
    expect(selectSoundOn(state)).toBe(true)
    expect(selectSelection(state)).toBeNull()
    expect(selectDrag(state)).toBeNull()
    expect(selectRobot(state)).toBe(state.robot)
    expect(selectRobotPlayingId(state)).toBeNull()
    expect(selectChestOpen(state)).toBe(false)
    expect(selectChestNonce(state)).toBe(0)
    expect(selectLevelUp(state)).toBeNull()
    expect(selectPendingFocus(state)).toBeNull()
    expect(selectDraft(2)(state)).toBe(DEFAULT_DRAFT)
  })
})
