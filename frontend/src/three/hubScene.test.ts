import { describe, expect, it, vi } from "vitest"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"

/**
 * R3F hooks are stubbed so the scene can be server-rendered for smoke tests
 * (jsdom has no WebGL / R3F store). `useFrame` captures the callback so the
 * Robot timing model can be driven with a fake clock; `useThree` returns a
 * minimal camera/gl/size slice for `CameraRig`.
 */
const r3f = vi.hoisted(() => ({
  frames: [] as Array<(state: unknown, delta: number) => void>,
}))

vi.mock("@react-three/fiber", () => ({
  useFrame: (callback: (state: unknown, delta: number) => void) => {
    r3f.frames.push(callback)
    return null
  },
  useThree: (
    selector: (state: {
      camera: Record<string, never>
      gl: { domElement: null }
      size: { width: number; height: number }
    }) => unknown
  ) =>
    selector({
      camera: {},
      gl: { domElement: null },
      size: { width: 800, height: 600 },
    }),
}))

import type {
  InventoryExport,
  MarketExport,
  MarketListing,
  Mix,
  MixerState,
  MixersResponse,
  MixesResponse,
  SlotItem,
} from "@/api/types"
import type { Layer, StationId } from "@/stores/game.store"
import {
  HubScene,
  hubPoseForLayer,
  isMixerFinishing,
  isNamedMix,
  mixerResultInfo,
  mixerStateForSlot,
  readyMixForSlot,
  selectedMixerSlotForLayer,
} from "./HubScene"
import { ROBOT_TRACK_POINTS, sampleRobotPath } from "./anchors"
import {
  BOARD_EMPTY_NOTES,
  BOARD_NOTE_SIZE,
  BOARD_NOTE_TILTS,
  BOARD_SINGLE_ROW_Y,
  DiscoveryBoard,
  boardNoteLayout,
} from "./props/DiscoveryBoard"
import {
  Chest,
  CHEST_COIN_ORIGIN,
  CHEST_TRAY_SIZE,
  chestCoinCount,
} from "./props/Chest"
import { MarketStall, stallCueState } from "./props/MarketStall"
import {
  ROBOT_SHEET,
  Robot,
  robotCelebrateFrame,
  robotFrameFor,
  robotIdleFrame,
  robotPlaceFrame,
} from "./props/Robot"
import {
  ROBOT_TRACK_DOT_COUNT,
  RobotTrack,
  trackDots,
} from "./props/RobotTrack"
import type { DiscoveryEntry } from "@/lib/discoveries"

// ── Fixtures ─────────────────────────────────────────────────────────────────

const READY_AT = "2026-01-15T12:00:30Z"

function slot(over: Partial<SlotItem> = {}): SlotItem {
  return {
    slot_index: 1,
    capacity: 10,
    material_id: 1,
    material_name: "Water",
    material_type: "",
    material_logo: null,
    favorite: false,
    sold_count: 0,
    material_price: 0,
    amount: 3,
    date_time: "",
    is_legacy_overfull: false,
    ...over,
  }
}

function inventoryExport(over: Partial<InventoryExport> = {}): InventoryExport {
  return {
    slots: [
      slot(),
      slot({ slot_index: 2, material_id: 2, material_name: "Warm Air" }),
    ],
    slots_total: 10,
    slots_used: 2,
    shelves_owned: 1,
    next_shelf_cost: 300,
    slot_upgrade_cost: 150,
    balance: 250,
    inventory_list: null,
    ...over,
  }
}

function listing(over: Partial<MarketListing> = {}): MarketListing {
  return {
    id: 101,
    user_id: 9,
    material_id: 42,
    username: "seller",
    material_name: "Glowmoss",
    material_type: "liquid",
    material_logo: null,
    favorite: false,
    sold_count: 0,
    material_price: 25,
    amount: 3,
    price: 25,
    date_time: "2026-01-15T12:00:00Z",
    ...over,
  }
}

function marketExport(over: Partial<MarketExport> = {}): MarketExport {
  return {
    market_slots_used: 2,
    market_slots_total: 10,
    market_expansion_cost: 500,
    market_list: [
      listing(),
      listing({ id: 102, material_id: 43 }),
      listing({ id: 103, material_id: 44 }),
    ],
    ...over,
  }
}

function mixer(over: Partial<MixerState> = {}): MixerState {
  return {
    slot: 1,
    owned: true,
    mixer_id: 11,
    tier: 0,
    tier_key: "woody",
    tier_name: "Woody",
    speed_factor: 1,
    next_tier: { key: "rocky", name: "Rocky" },
    upgrade_cost: 200,
    purchase_cost: null,
    active_mix: null,
    ...over,
  }
}

function lockedMixer(slotNumber: 2 | 3 | 4, cost: number): MixerState {
  return mixer({
    slot: slotNumber,
    owned: false,
    mixer_id: null,
    tier: null,
    tier_key: null,
    tier_name: null,
    speed_factor: null,
    next_tier: null,
    upgrade_cost: null,
    purchase_cost: cost,
    active_mix: null,
  })
}

function mix(over: Partial<Mix> = {}): Mix {
  return {
    id: 5,
    user_id: 7,
    first_ingredient_id: 1,
    second_ingredient_id: 2,
    username: "alchemist",
    material_name: "Glowmoss",
    first_ingredient_name: "Water",
    second_ingredient_name: "Dirt",
    amount: 2,
    date_time: "2026-01-15T12:00:00Z",
    remaining_seconds: 0,
    is_new: false,
    mixer_id: 11,
    duration_seconds: 30,
    ready_at: READY_AT,
    material_id: 42,
    material_type: "liquid",
    material_logo: null,
    favorite: true,
    sold_count: 3,
    material_price: 25,
    ...over,
  }
}

function discoveryEntry(index: number): DiscoveryEntry {
  return {
    materialId: index + 1,
    name: `Material ${index}`,
    type: "liquid",
    logo: null,
    favorite: index === 0,
    soldCount: 0,
    seenAt: 1000 + index,
    lastSeenAt: 1000 + index,
    order: index + 1,
  }
}

// ── Robot sheet mapping (HVR §7 / C25) ───────────────────────────────────────

describe("robotFrameFor — HVR §7 sheet mapping", () => {
  it("walks empty on row 1 at 10 fps, mirrored towards the stall", () => {
    for (const t of [0, 0.1, 0.29, 0.5, 0.69]) {
      const sample = sampleRobotPath(t)
      expect(sample.phase).toBe("walk-empty")
      expect(sample.facing).toBe("left")
      expect(robotFrameFor(sample, t)).toEqual({
        row: 1,
        col: Math.floor(t * 10) % 8,
        flipX: true,
      })
    }
    expect(robotFrameFor(sampleRobotPath(0), 0)).toEqual({
      row: 1,
      col: 0,
      flipX: true,
    })
    expect(robotFrameFor(sampleRobotPath(0.5), 0.5)).toEqual({
      row: 1,
      col: 5,
      flipX: true,
    })
  })

  it("plays the pickup one-shot on row 0, columns 4–7, 0.07 s per frame", () => {
    const frames = [0.7, 0.77, 0.84, 0.91, 0.97].map((t) =>
      robotFrameFor(sampleRobotPath(t), t)
    )
    expect(frames.map((f) => f.row)).toEqual([0, 0, 0, 0, 0])
    expect(frames.map((f) => f.col)).toEqual([4, 5, 6, 7, 7])
    expect(frames.every((f) => f.flipX)).toBe(true)
    // Crate overhead flips on once the lift passes halfway (0.84 s).
    expect(sampleRobotPath(0.8).carrying).toBe(false)
    expect(sampleRobotPath(0.9).carrying).toBe(true)
  })

  it("carries the crate on row 2 at 8 fps, faces right after the lane turn, keeps row 2 while fading", () => {
    const carryStart = sampleRobotPath(0.98)
    expect(carryStart.phase).toBe("carry")
    expect(carryStart.carrying).toBe(true)
    expect(robotFrameFor(carryStart, 0.98)).toEqual({
      row: 2,
      col: 0,
      flipX: true,
    })
    expect(robotFrameFor(sampleRobotPath(1.3), 1.3)).toEqual({
      row: 2,
      col: 2,
      flipX: true,
    })

    const turned = sampleRobotPath(1.9)
    expect(turned.phase).toBe("carry")
    expect(turned.facing).toBe("right")
    expect(robotFrameFor(turned, 1.9)).toEqual({
      row: 2,
      col: 7, // floor((1.9 − 0.98) · 8) = 7
      flipX: false,
    })

    const exiting = sampleRobotPath(2.6)
    expect(exiting.phase).toBe("exit")
    expect(exiting.facing).toBe("right")
    expect(exiting.opacity).toBeCloseTo((2.8 - 2.6) / 0.3, 5)
    expect(robotFrameFor(exiting, 2.6)).toEqual({
      row: 2,
      col: 4, // floor((2.6 − 0.98) · 8) mod 8 = 12 mod 8
      flipX: false,
    })
  })

  it("clamps junk elapsed and exposes idle / place / celebrate helpers (rows 0 and 3)", () => {
    const start = sampleRobotPath(0)
    expect(robotFrameFor(start, Number.NaN)).toEqual({
      row: 1,
      col: 0,
      flipX: true,
    })
    expect(robotFrameFor(start, -5)).toEqual({ row: 1, col: 0, flipX: true })

    expect(robotIdleFrame(0)).toEqual({ row: 0, col: 0 })
    expect(robotIdleFrame(1.9)).toEqual({ row: 0, col: 1 })
    expect(robotIdleFrame(4.2)).toEqual({ row: 0, col: 0 })
    expect(robotIdleFrame(Number.NaN)).toEqual({ row: 0, col: 0 })

    expect(robotPlaceFrame(0)).toEqual({ row: 3, col: 0 })
    expect(robotPlaceFrame(2)).toEqual({ row: 3, col: 2 })
    expect(robotPlaceFrame(9)).toEqual({ row: 3, col: 3 })
    expect(robotCelebrateFrame(0)).toEqual({ row: 3, col: 4 })
    expect(robotCelebrateFrame(1)).toEqual({ row: 3, col: 5 })
    expect(robotCelebrateFrame(9)).toEqual({ row: 3, col: 7 })

    expect(ROBOT_SHEET.cols).toBe(8)
    expect(ROBOT_SHEET.rows).toBe(4)
  })
})

// ── Layer → camera pose mapping ──────────────────────────────────────────────

describe("hubPoseForLayer — layer → camera pose", () => {
  it("maps every layer kind to its §7.1 pose", () => {
    const cases: readonly [Layer, string][] = [
      [{ kind: "none" }, "hub"],
      [{ kind: "mixer", slot: 2, invoker: "mixer-2" }, "mixer-2"],
      [{ kind: "mixer", slot: 4, invoker: "mixer-4" }, "mixer-4"],
      [{ kind: "inventory", section: 1, invoker: "shelf-1" }, "shelf-1"],
      [{ kind: "inventory", section: 2, invoker: "shelf-2" }, "shelf-2"],
      [{ kind: "inventory", section: 3, invoker: "shelf-3" }, "shelf-3"],
      [{ kind: "inventory", section: 4, invoker: "shelf-4" }, "shelf-4"],
      [{ kind: "market", tab: "buy", invoker: "market" }, "market"],
      [
        {
          kind: "market",
          tab: "sell",
          materialId: 4,
          invoker: "stall" as StationId,
        },
        "market",
      ],
      [{ kind: "discoveries", invoker: "discoveries" }, "discoveries"],
      [{ kind: "chest", invoker: "chest" }, "chest"],
      [{ kind: "player", invoker: "banner" }, "banner"],
      [{ kind: "notices", invoker: "notices" }, "notices"],
    ]
    for (const [layer, pose] of cases) {
      expect(hubPoseForLayer(layer)).toBe(pose)
    }
  })

  it("clamps inventory sections outside 1..4 (legacy sections keep the farthest shelf pose)", () => {
    expect(
      hubPoseForLayer({ kind: "inventory", section: 0, invoker: "shelf-1" })
    ).toBe("shelf-1")
    expect(
      hubPoseForLayer({ kind: "inventory", section: 4, invoker: "shelf-4" })
    ).toBe("shelf-4")
    expect(
      hubPoseForLayer({ kind: "inventory", section: 9, invoker: "shelf-4" })
    ).toBe("shelf-4")
    expect(
      hubPoseForLayer({
        kind: "inventory",
        section: Number.NaN,
        invoker: "shelf-1",
      })
    ).toBe("shelf-1")
  })

  it("keeps the invoking station pose while naming / upgrading and falls back to hub for junk", () => {
    expect(
      hubPoseForLayer({
        kind: "name",
        mixId: 5,
        mode: "pick",
        invoker: "mixer-3",
      })
    ).toBe("mixer-3")
    expect(
      hubPoseForLayer({
        kind: "name",
        mixId: 5,
        mode: "nameOnly",
        invoker: "shelf-2",
      })
    ).toBe("shelf-2")
    expect(
      hubPoseForLayer({
        kind: "name",
        mixId: 5,
        mode: "pick",
        invoker: "market",
      })
    ).toBe("market")
    expect(
      hubPoseForLayer({
        kind: "name",
        mixId: 5,
        mode: "pick",
        invoker: "bogus" as StationId,
      })
    ).toBe("hub")
  })

  it("selects the mixer slot only for mixer layers and mixer-invoked naming", () => {
    expect(
      selectedMixerSlotForLayer({ kind: "mixer", slot: 3, invoker: "mixer-3" })
    ).toBe(3)
    expect(
      selectedMixerSlotForLayer({
        kind: "name",
        mixId: 5,
        mode: "pick",
        invoker: "mixer-2",
      })
    ).toBe(2)
    expect(
      selectedMixerSlotForLayer({
        kind: "name",
        mixId: 5,
        mode: "nameOnly",
        invoker: "shelf-1",
      })
    ).toBeNull()
    expect(
      selectedMixerSlotForLayer({
        kind: "market",
        tab: "buy",
        invoker: "market",
      })
    ).toBeNull()
    expect(selectedMixerSlotForLayer({ kind: "none" })).toBeNull()
  })
})

// ── Discovery board note layout ──────────────────────────────────────────────

describe("boardNoteLayout", () => {
  it("returns no placements for zero, negative, NaN or capped-to-zero counts", () => {
    expect(boardNoteLayout(0)).toEqual([])
    expect(boardNoteLayout(-3)).toEqual([])
    expect(boardNoteLayout(Number.NaN)).toEqual([])
    expect(boardNoteLayout(4, 0)).toEqual([])
  })

  it("centres 1–4 notes in one row", () => {
    expect(boardNoteLayout(1)).toEqual([
      { index: 0, x: 0, y: BOARD_SINGLE_ROW_Y, rotation: BOARD_NOTE_TILTS[0] },
    ])
    const four = boardNoteLayout(4)
    expect(four.map((p) => p.x)).toEqual([-0.69, -0.23, 0.23, 0.69])
    expect(four.every((p) => p.y === BOARD_SINGLE_ROW_Y)).toBe(true)
    expect(boardNoteLayout(3).map((p) => p.x)).toEqual([-0.46, 0, 0.46])
    expect(boardNoteLayout(2).map((p) => p.x)).toEqual([-0.23, 0.23])
  })

  it("fills two centred rows for 5–7 notes (3+2, 3+3, 4+3) and clamps to max 7", () => {
    const five = boardNoteLayout(5)
    expect(five).toHaveLength(5)
    expect(five.slice(0, 3).map((p) => p.y)).toEqual([0.3, 0.3, 0.3])
    expect(five.slice(3).map((p) => p.y)).toEqual([-0.3, -0.3])

    const seven = boardNoteLayout(7)
    expect(seven).toHaveLength(7)
    expect(seven.slice(0, 4).map((p) => p.x)).toEqual([
      -0.69, -0.23, 0.23, 0.69,
    ])
    expect(seven.slice(4).map((p) => p.x)).toEqual([-0.46, 0, 0.46])
    expect(seven.slice(4).map((p) => p.y)).toEqual([-0.3, -0.3, -0.3])
    expect(seven.map((p) => p.index)).toEqual([0, 1, 2, 3, 4, 5, 6])

    expect(boardNoteLayout(12)).toHaveLength(7)
    expect(boardNoteLayout(9, 5)).toHaveLength(5)
    expect(boardNoteLayout(5, 3)).toHaveLength(3)
  })

  it("never overlaps notes and keeps tilts small and finite", () => {
    for (let count = 1; count <= 7; count++) {
      const layout = boardNoteLayout(count)
      expect(layout).toHaveLength(count)
      for (const placement of layout) {
        expect(Number.isFinite(placement.x)).toBe(true)
        expect(Number.isFinite(placement.y)).toBe(true)
        expect(Math.abs(placement.rotation)).toBeLessThanOrEqual(0.06)
      }
      for (let a = 0; a < layout.length; a++) {
        for (let b = a + 1; b < layout.length; b++) {
          const dx = Math.abs(layout[a].x - layout[b].x)
          const dy = Math.abs(layout[a].y - layout[b].y)
          expect(
            dx >= BOARD_NOTE_SIZE.width || dy >= BOARD_NOTE_SIZE.height
          ).toBe(true)
        }
      }
    }
  })
})

// ── Market stall cues ────────────────────────────────────────────────────────

describe("stallCueState", () => {
  it("defaults to 10 spaces, no plank and no crates without a market payload", () => {
    expect(stallCueState(undefined)).toEqual({
      spacesTotal: 10,
      expanded: false,
      showPlank: false,
      listings: [],
    })
    expect(stallCueState(null).showPlank).toBe(false)
  })

  it("shows the extension plank at 10 spaces with a numeric cost and caps listing crates at 2", () => {
    const cues = stallCueState(marketExport())
    expect(cues.spacesTotal).toBe(10)
    expect(cues.expanded).toBe(false)
    expect(cues.showPlank).toBe(true)
    expect(cues.listings.map((row) => row.id)).toEqual([101, 102])
    expect(
      stallCueState(marketExport(), 1).listings.map((row) => row.id)
    ).toEqual([101])
  })

  it("switches to expanded crates at 20 spaces and never shows a plank without a cost", () => {
    const expanded = stallCueState(
      marketExport({ market_slots_total: 20, market_expansion_cost: null })
    )
    expect(expanded.expanded).toBe(true)
    expect(expanded.showPlank).toBe(false)
    expect(
      stallCueState(marketExport({ market_expansion_cost: null })).showPlank
    ).toBe(false)
    // Stale cost with 20 spaces: still expanded, no plank.
    expect(
      stallCueState(
        marketExport({ market_slots_total: 20, market_expansion_cost: 500 })
      ).showPlank
    ).toBe(false)
    expect(stallCueState(marketExport({ market_list: null })).listings).toEqual(
      []
    )
  })
})

// ── Chest anchors & coin helper ──────────────────────────────────────────────

describe("Chest anchors and coin helper", () => {
  it("exports the coin origin and tray size for the lazy island (FE-3e)", () => {
    expect(CHEST_COIN_ORIGIN).toEqual([3.4, 0.72, 2.6])
    expect(CHEST_TRAY_SIZE).toEqual({ width: 1.5, height: 0.6, depth: 1.2 })
  })

  it("computes clamp(round(balance / 25), 0, 28)", () => {
    expect(chestCoinCount(0)).toBe(0)
    expect(chestCoinCount(12)).toBe(0)
    expect(chestCoinCount(13)).toBe(1)
    expect(chestCoinCount(250)).toBe(10)
    expect(chestCoinCount(100_000)).toBe(28)
    expect(chestCoinCount(-50)).toBe(0)
    expect(chestCoinCount(Number.NaN)).toBe(0)
    expect(chestCoinCount(Number.POSITIVE_INFINITY)).toBe(0)
  })
})

// ── Robot track dots ─────────────────────────────────────────────────────────

describe("trackDots", () => {
  it("places evenly spaced dots from hatch to exit with one dot per corner", () => {
    const dots = trackDots()
    expect(dots).toHaveLength(ROBOT_TRACK_DOT_COUNT)
    expect(ROBOT_TRACK_DOT_COUNT).toBe(37)
    expect(dots[0]).toEqual({
      x: ROBOT_TRACK_POINTS[0][0],
      z: ROBOT_TRACK_POINTS[0][2],
    })
    const last = dots[dots.length - 1]
    expect(last.x).toBeCloseTo(7.5, 9)
    expect(last.z).toBeCloseTo(2.6, 9)

    // Pickup vertex (4.0, −0.9) is shared by two legs → drawn exactly once.
    const atPickup = dots.filter(
      (dot) => Math.hypot(dot.x - 4.0, dot.z + 0.9) < 1e-9
    )
    expect(atPickup).toHaveLength(1)

    // Each segment is divided into round(length / spacing) equal steps, so the
    // actual pitch never exceeds spacing by more than a few percent.
    let maxGap = 0
    for (let i = 1; i < dots.length; i++) {
      maxGap = Math.max(
        maxGap,
        Math.hypot(dots[i].x - dots[i - 1].x, dots[i].z - dots[i - 1].z)
      )
    }
    expect(maxGap).toBeLessThanOrEqual(0.25)
    expect(maxGap).toBeGreaterThan(0.2)
  })

  it("skips zero-length segments and tolerates junk spacing", () => {
    expect(
      trackDots(
        [
          [0, 0, 0],
          [0, 0, 0],
          [1, 0, 0],
        ],
        0.5
      )
    ).toEqual([
      { x: 0, z: 0 },
      { x: 0.5, z: 0 },
      { x: 1, z: 0 },
    ])
    expect(
      trackDots(
        [
          [0, 0, 0],
          [0.24, 0, 0],
        ],
        Number.NaN
      )
    ).toHaveLength(2)
    expect(
      trackDots(
        [
          [0, 0, 0],
          [0.12, 0, 0],
        ],
        0.5
      )
    ).toHaveLength(2)
    expect(trackDots([])).toEqual([])
  })
})

// ── Mixer helpers ────────────────────────────────────────────────────────────

describe("mixer helpers", () => {
  const readyNamed = mixer({
    slot: 1,
    active_mix: {
      mix_id: 5,
      status: "ready",
      ready_at: READY_AT,
      remaining_seconds: 0,
    },
  })
  const readyUnnamed = mixer({
    slot: 2,
    active_mix: {
      mix_id: 6,
      status: "ready",
      ready_at: READY_AT,
      remaining_seconds: 0,
    },
  })
  const mixing = mixer({
    slot: 4,
    active_mix: {
      mix_id: 7,
      status: "mixing",
      ready_at: READY_AT,
      remaining_seconds: 30,
    },
  })
  const locked = lockedMixer(3, 1600)
  const mixers: MixersResponse = {
    mixers: [readyNamed, readyUnnamed, locked, mixing],
  }
  const unnamed = mix({
    id: 6,
    is_new: true,
    material_id: 0,
    material_name: "",
    material_type: "",
    material_logo: null,
    favorite: false,
  })
  const mixes: MixesResponse = { mixes: [mix(), unnamed, mix({ id: 7 })] }

  it("finds the mixer state per slot and tolerates missing data", () => {
    expect(mixerStateForSlot(mixers, 1)).toBe(readyNamed)
    expect(mixerStateForSlot(mixers, 3)).toBe(locked)
    expect(mixerStateForSlot(mixers, 4)).toBe(mixing)
    expect(mixerStateForSlot({ mixers: [readyNamed] }, 2)).toBeNull()
    expect(mixerStateForSlot(null, 1)).toBeNull()
    expect(mixerStateForSlot(undefined, 1)).toBeNull()
  })

  it("resolves ready mixes only while active_mix.status === 'ready'", () => {
    expect(readyMixForSlot(mixers, mixes, 1)?.id).toBe(5)
    expect(readyMixForSlot(mixers, mixes, 2)?.id).toBe(6)
    expect(readyMixForSlot(mixers, mixes, 3)).toBeNull()
    expect(readyMixForSlot(mixers, mixes, 4)).toBeNull()
    expect(readyMixForSlot(mixers, null, 1)).toBeNull()
    expect(
      readyMixForSlot({ mixers: [readyNamed] }, { mixes: [mix({ id: 99 })] }, 1)
    ).toBeNull()
  })

  it("classifies named results and builds the MixerStation result info", () => {
    expect(isNamedMix(mix())).toBe(true)
    expect(isNamedMix(unnamed)).toBe(false)
    expect(isNamedMix(null)).toBe(false)
    expect(isNamedMix(undefined)).toBe(false)
    expect(isNamedMix(mix({ material_name: "   " }))).toBe(false)
    expect(isNamedMix(mix({ material_id: 0 }))).toBe(false)
    expect(mixerResultInfo(mix())).toEqual({
      materialName: "Glowmoss",
      type: "liquid",
      logo: null,
      materialId: 42,
    })
    expect(mixerResultInfo(unnamed)).toEqual({
      materialName: "",
      type: "",
      logo: null,
      materialId: 0,
    })
    expect(mixerResultInfo(null)).toBeNull()
  })

  it("derives finishing from the server clock only while mixing with a valid ready_at", () => {
    const base = Date.parse(READY_AT)
    const at = (offsetMs: number) => base + offsetMs
    expect(isMixerFinishing(mixing, at(-1))).toBe(false)
    expect(isMixerFinishing(mixing, at(0))).toBe(true)
    expect(isMixerFinishing(mixing, at(5000))).toBe(true)
    expect(isMixerFinishing(readyNamed, at(5000))).toBe(false)
    expect(isMixerFinishing(locked, at(5000))).toBe(false)
    expect(isMixerFinishing(null, at(0))).toBe(false)
    expect(
      isMixerFinishing(
        mixer({
          active_mix: {
            mix_id: 7,
            status: "mixing",
            ready_at: "not-a-date",
            remaining_seconds: 1,
          },
        }),
        at(0)
      )
    ).toBe(false)
  })
})

// ── SSR smoke (MinIO-off procedural path) ────────────────────────────────────

describe("hub props SSR smoke (procedural fallbacks, no WebGL)", () => {
  it("renders the market stall cues: plank at 10 spaces, stacked crates at 20, listing crates with logos", () => {
    const ten = renderToStaticMarkup(
      createElement(MarketStall, { market: marketExport() })
    )
    expect(ten).toContain("market-stall")
    expect(ten).toContain("market-stall-fallback")
    expect(ten).toContain("stall-extension-plank")
    expect(ten).toContain("stall-crate-101")
    expect(ten).toContain("stall-crate-102")
    expect(ten).not.toContain("stall-crate-103")
    expect(ten.match(/logo-decal/g)?.length).toBe(2)

    const twenty = renderToStaticMarkup(
      createElement(MarketStall, {
        market: marketExport({
          market_slots_total: 20,
          market_expansion_cost: null,
        }),
      })
    )
    expect(twenty).not.toContain("stall-extension-plank")
    // Two stacked stock crates replace the plank.
    expect(twenty.match(/name="stall-crate"/g)?.length).toBe(2)

    const bare = renderToStaticMarkup(createElement(MarketStall, {}))
    expect(bare).not.toContain("stall-extension-plank")
    expect(bare).not.toContain("logo-decal")
  })

  it("renders the discovery board with decorative blanks when empty and ≤ 7 logo notes otherwise", () => {
    const empty = renderToStaticMarkup(
      createElement(DiscoveryBoard, { entries: [] })
    )
    expect(empty).toContain("discovery-board")
    expect(empty).toContain("board-frame-fallback")
    expect(empty.match(/board-note-\d/g)?.length).toBe(BOARD_EMPTY_NOTES)
    expect(empty).not.toContain("logo-decal")

    const entries = Array.from({ length: 9 }, (_, index) =>
      discoveryEntry(index)
    )
    const full = renderToStaticMarkup(
      createElement(DiscoveryBoard, { entries })
    )
    expect(full.match(/board-note-\d/g)?.length).toBe(7)
    expect(full.match(/logo-decal/g)?.length).toBe(7)

    const capped = renderToStaticMarkup(
      createElement(DiscoveryBoard, { entries, maxNotes: 3 })
    )
    expect(capped.match(/board-note-\d/g)?.length).toBe(3)
    expect(capped.match(/logo-decal/g)?.length).toBe(3)
  })

  it("renders the robot track and the hidden robot in its procedural fallback", () => {
    const track = renderToStaticMarkup(createElement(RobotTrack))
    expect(track).toContain("robot-track")

    // No sheet texture in SSR → procedural fallback robot + overhead crate.
    const robot = renderToStaticMarkup(createElement(Robot, { playing: false }))
    expect(robot).toContain('name="robot"')
    expect(robot).toContain("robot-fallback")
    expect(robot).toContain("robot-crate")
    expect(robot).not.toContain("robot-sprite")
  })

  it("mounts coin-island children at the chest mouth", () => {
    const html = renderToStaticMarkup(
      createElement(
        Chest,
        { open: true, reducedMotion: true, coins: 250 },
        createElement("group", { name: "coin-island" })
      )
    )
    expect(html).toContain("chest-coin-origin")
    expect(html).toContain("coin-island")
    expect(html).toContain("chest-lid")
    expect(html).toContain("chest")
  })

  it("assembles the full hub scene from fixture data (ready named, ready unnamed, locked, mixing)", () => {
    const mixers: MixersResponse = {
      mixers: [
        mixer({
          slot: 1,
          active_mix: {
            mix_id: 5,
            status: "ready",
            ready_at: READY_AT,
            remaining_seconds: 0,
          },
        }),
        mixer({
          slot: 2,
          tier: 2,
          tier_key: "iron",
          tier_name: "Iron",
          active_mix: {
            mix_id: 6,
            status: "ready",
            ready_at: READY_AT,
            remaining_seconds: 0,
          },
        }),
        lockedMixer(3, 1600),
        mixer({
          slot: 4,
          active_mix: {
            mix_id: 7,
            status: "mixing",
            ready_at: READY_AT,
            remaining_seconds: 30,
          },
        }),
      ],
    }
    const mixes: MixesResponse = {
      mixes: [
        mix(),
        mix({
          id: 6,
          is_new: true,
          material_id: 0,
          material_name: "",
          material_type: "",
          material_logo: null,
          favorite: false,
        }),
        mix({ id: 7 }),
      ],
    }

    const html = renderToStaticMarkup(
      createElement(HubScene, {
        layer: { kind: "none" },
        reducedMotion: false,
        inventory: inventoryExport(),
        market: marketExport(),
        mixers,
        mixes,
        discoveryEntries: [discoveryEntry(0), discoveryEntry(1)],
        chestCoins: 250,
        onRobotEnd: () => undefined,
        children: createElement("group", { name: "drop-zones" }),
      })
    )

    for (const marker of [
      "hub-scene",
      "room",
      "decor",
      "shelf-bank",
      "shelf-bay-1",
      "shelf-bay-2",
      "shelf-bay-3",
      "shelf-bay-4",
      "mixer-station-1",
      "mixer-station-2",
      "mixer-station-3",
      "mixer-station-4",
      "market-stall",
      "stall-extension-plank",
      "stall-crate-101",
      "discovery-board",
      "board-note-0",
      "wall-banner",
      "banner-cloth",
      "banner-sign-fallback",
      "chest",
      "robot-track",
      "robot",
      "drop-zones",
    ]) {
      expect(html).toContain(marker)
    }

    // Ready named result renders a real Container above the rim; the unnamed
    // ready slot keeps the mystery orb placeholder (READY · NAME ME).
    expect(html).toContain("container-liquid")
    expect(html).toContain("mixer-result-placeholder")

    // Discovery notes: 2 pinned notes with decals (not the 3 empty blanks).
    expect(html.match(/board-note-\d/g)?.length).toBe(2)
    const boardStart = html.indexOf('name="discovery-board"')
    const boardEnd = html.indexOf('name="wall-banner"')
    expect(boardStart).toBeGreaterThan(-1)
    expect(boardEnd).toBeGreaterThan(boardStart)
    const boardHtml = html.slice(boardStart, boardEnd)
    expect(boardHtml.match(/logo-decal/g)?.length).toBe(2)
    // Banner cloth has no text overlays; the sign falls back to a blank board.
    const bannerHtml = html.slice(boardEnd, html.indexOf('name="chest"'))
    expect(bannerHtml).toContain("banner-cloth")
    expect(bannerHtml).toContain("banner-sign-fallback")
  })

  it("renders the chest layer pose with the chest mounted and a hidden reduced-motion robot", () => {
    const html = renderToStaticMarkup(
      createElement(HubScene, {
        layer: { kind: "chest", invoker: "chest" },
        reducedMotion: true,
        discoveryEntries: [],
        robotPlaying: true,
        robotKey: 1,
      })
    )
    expect(html).toContain("hub-scene")
    expect(html).toContain('name="chest"')
    expect(html).toContain('name="robot"')
    // With `chestChildren` the island mounts at the chest mouth origin.
    const withIsland = renderToStaticMarkup(
      createElement(HubScene, {
        layer: { kind: "chest", invoker: "chest" },
        reducedMotion: false,
        discoveryEntries: [],
        chestChildren: createElement("group", { name: "coin-island" }),
      })
    )
    expect(withIsland).toContain("chest-coin-origin")
    expect(withIsland).toContain("coin-island")
  })
})

// ── Robot timing (useFrame captured and driven with a fake clock) ────────────

describe("Robot playback timing (fake R3F clock)", () => {
  const stateAt = (elapsedTime: number) => ({ clock: { elapsedTime } }) as never

  function mountRobot(props: Record<string, unknown>) {
    r3f.frames.length = 0
    renderToStaticMarkup(createElement(Robot, props))
    expect(r3f.frames.length).toBe(1)
    return r3f.frames[0]
  }

  it("stays silent while idle (playing = false)", () => {
    const onPlayEnd = vi.fn()
    const frame = mountRobot({ playing: false, onPlayEnd })
    frame(stateAt(0), 0.016)
    frame(stateAt(5), 0.016)
    expect(onPlayEnd).not.toHaveBeenCalled()
  })

  it("latches the start on the first playing frame and fires onPlayEnd exactly once at 2.8 s", () => {
    const onPlayEnd = vi.fn()
    const frame = mountRobot({ playing: true, onPlayEnd })
    frame(stateAt(10), 0.016) // start latched at clock 10
    frame(stateAt(12), 0.016)
    frame(stateAt(12.79), 0.016)
    expect(onPlayEnd).not.toHaveBeenCalled()
    frame(stateAt(12.8), 0.016) // elapsed 2.8 s → walk complete
    expect(onPlayEnd).toHaveBeenCalledTimes(1)
    frame(stateAt(13.5), 0.016)
    frame(stateAt(40), 0.016)
    expect(onPlayEnd).toHaveBeenCalledTimes(1)
  })

  it("treats startedAt as an R3F clock timestamp and speed as a multiplier", () => {
    const normal = vi.fn()
    const frameNormal = mountRobot({
      playing: true,
      startedAt: 10,
      onPlayEnd: normal,
    })
    frameNormal(stateAt(10.5), 0.016)
    expect(normal).not.toHaveBeenCalled()
    frameNormal(stateAt(12.9), 0.016) // elapsed 2.9 s
    expect(normal).toHaveBeenCalledTimes(1)

    const fast = vi.fn()
    const frameFast = mountRobot({
      playing: true,
      startedAt: 10,
      speed: 2,
      onPlayEnd: fast,
    })
    frameFast(stateAt(10), 0.016)
    frameFast(stateAt(11.39), 0.016) // 1.39 s × 2 = 2.78 s < 2.8 s
    expect(fast).not.toHaveBeenCalled()
    frameFast(stateAt(11.4), 0.016) // 1.4 s × 2 = 2.8 s
    expect(fast).toHaveBeenCalledTimes(1)
  })

  it("ends immediately and once under reduced motion (no travel)", () => {
    const onPlayEnd = vi.fn()
    const frame = mountRobot({
      playing: true,
      reducedMotion: true,
      onPlayEnd,
    })
    frame(stateAt(0), 0.016)
    frame(stateAt(0.5), 0.016)
    frame(stateAt(3), 0.016)
    expect(onPlayEnd).toHaveBeenCalledTimes(1)
  })

  it("ignores the walk while hidden (visible = false) or paused before start", () => {
    const hidden = vi.fn()
    const frameHidden = mountRobot({
      playing: true,
      reducedMotion: true,
      visible: false,
      onPlayEnd: hidden,
    })
    frameHidden(stateAt(0), 0.016)
    frameHidden(stateAt(10), 0.016)
    expect(hidden).not.toHaveBeenCalled()

    // A clock that runs backwards (restart) clamps elapsed to 0 and never ends early.
    const onPlayEnd = vi.fn()
    const frame = mountRobot({ playing: true, startedAt: 20, onPlayEnd })
    frame(stateAt(5), 0.016)
    frame(stateAt(20), 0.016)
    expect(onPlayEnd).not.toHaveBeenCalled()
  })

  it("falls back to speed 1 for junk speed values", () => {
    const nanSpeed = vi.fn()
    const frameNan = mountRobot({
      playing: true,
      startedAt: 0,
      speed: Number.NaN,
      onPlayEnd: nanSpeed,
    })
    frameNan(stateAt(2.79), 0.016)
    expect(nanSpeed).not.toHaveBeenCalled()
    frameNan(stateAt(2.8), 0.016)
    expect(nanSpeed).toHaveBeenCalledTimes(1)
  })
})
