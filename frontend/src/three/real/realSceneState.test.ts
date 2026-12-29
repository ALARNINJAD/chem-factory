import { describe, expect, it } from "vitest"

import type { Layer } from "@/stores/game.store"
import * as legacy from "../HubScene"
import {
  DEFAULT_NEXT_SHELF_COST,
  DEFAULT_SHELF_TOTAL,
  HUB_MIXER_SLOTS,
  hubPoseForLayer,
  isMixerFinishing,
  isNamedMix,
  mixerResultInfo,
  mixerStateForSlot,
  readyMixForSlot,
  selectedMixerSlotForLayer,
} from "./realSceneState"
import { READY_RESULT_SIZE } from "./RealMixerStation"
import {
  makeMix,
  makeMixerState,
  makeMixersResponse,
  makeUnnamedMix,
} from "@/test/factories"

const LAYERS: Layer[] = [
  { kind: "none" },
  { kind: "mixer", slot: 1, invoker: "mixer-1" },
  { kind: "mixer", slot: 4, invoker: "mixer-4" },
  { kind: "mixer", slot: 99 as never, invoker: "mixer-1" },
  { kind: "inventory", section: 0, invoker: "shelf-1" },
  { kind: "inventory", section: 1, invoker: "shelf-1" },
  { kind: "inventory", section: 2, invoker: "shelf-2" },
  { kind: "inventory", section: 3, invoker: "shelf-3" },
  { kind: "inventory", section: 4, invoker: "shelf-4" },
  { kind: "inventory", section: 7, invoker: "shelf-4" },
  { kind: "market", tab: "buy", invoker: "market" },
  { kind: "discoveries", invoker: "discoveries" },
  { kind: "chest", invoker: "chest" },
  { kind: "player", invoker: "banner" },
  { kind: "notices", invoker: "notices" },
  { kind: "name", mixId: 1, mode: "nameOnly", invoker: "mixer-2" },
  { kind: "name", mixId: 2, mode: "pick", invoker: "mixer-9" as never },
  { kind: "name", mixId: 3, mode: "pick", invoker: "shelf-2" },
  { kind: "name", mixId: 4, mode: "pick", invoker: "not-a-hotspot" as never },
]

describe("realSceneState — parity with legacy HubScene helpers", () => {
  it("keeps the constants identical", () => {
    expect(HUB_MIXER_SLOTS).toEqual(legacy.HUB_MIXER_SLOTS)
    expect(DEFAULT_SHELF_TOTAL).toBe(legacy.DEFAULT_SHELF_TOTAL)
    expect(DEFAULT_NEXT_SHELF_COST).toBe(legacy.DEFAULT_NEXT_SHELF_COST)
    expect(READY_RESULT_SIZE).toBe(legacy.READY_RESULT_SIZE)
  })

  it("maps every layer to the same camera pose id as hubPoseForLayer", () => {
    for (const layer of LAYERS) {
      expect(hubPoseForLayer(layer)).toBe(legacy.hubPoseForLayer(layer))
      expect(selectedMixerSlotForLayer(layer)).toBe(legacy.selectedMixerSlotForLayer(layer))
    }
  })

  it("maps inventory sections to the 4 shelf poses (legacy ≥ 5 → shelf-4)", () => {
    const sectionPose = (section: number) =>
      hubPoseForLayer({ kind: "inventory", section, invoker: "shelf-1" })
    expect(sectionPose(0)).toBe("shelf-1")
    expect(sectionPose(1)).toBe("shelf-1")
    expect(sectionPose(2)).toBe("shelf-2")
    expect(sectionPose(2.9)).toBe("shelf-2")
    expect(sectionPose(3)).toBe("shelf-3")
    expect(sectionPose(4)).toBe("shelf-4")
    expect(sectionPose(5)).toBe("shelf-4")
    expect(sectionPose(7)).toBe("shelf-4")
    expect(sectionPose(Number.NaN)).toBe("shelf-1")
  })

  it("selects mixers / ready mixes / finishing exactly like the legacy helpers", () => {
    const mixing = makeMixerState({
      slot: 1,
      owned: true,
      active_mix: {
        mix_id: 901,
        status: "mixing",
        ready_at: "2026-01-01T00:00:30.000Z",
        remaining_seconds: 30,
      },
    })
    const ready = makeMixerState({
      slot: 2,
      owned: true,
      active_mix: {
        mix_id: 501,
        status: "ready",
        ready_at: "2026-01-01T00:00:00.000Z",
        remaining_seconds: 0,
      },
    })
    const mixers = makeMixersResponse({ mixers: [mixing, ready, makeMixerState({ slot: 3, owned: false, active_mix: null }), makeMixerState({ slot: 4 })] })
    const named = makeMix({ id: 501, is_new: false, material_id: 201, material_name: "Sunlit Tonic" })
    const unnamed = makeUnnamedMix({ id: 502 })
    const mixes = { mixes: [named, unnamed] }

    for (const slot of HUB_MIXER_SLOTS) {
      expect(mixerStateForSlot(mixers, slot)).toBe(legacy.mixerStateForSlot(mixers, slot))
      expect(readyMixForSlot(mixers, mixes, slot)).toBe(legacy.readyMixForSlot(mixers, mixes, slot))
      expect(isMixerFinishing(mixerStateForSlot(mixers, slot), Date.parse("2026-01-01T00:00:40.000Z"))).toBe(
        legacy.isMixerFinishing(legacy.mixerStateForSlot(mixers, slot), Date.parse("2026-01-01T00:00:40.000Z"))
      )
    }
    expect(mixerStateForSlot({ mixers: [mixing] }, 2)).toBeNull()
    expect(mixerStateForSlot(null, 1)).toBeNull()
    expect(readyMixForSlot(mixers, mixes, 2)).toBe(named)
    expect(readyMixForSlot(mixers, mixes, 1)).toBeNull()

    expect(isNamedMix(named)).toBe(true)
    expect(isNamedMix(unnamed)).toBe(false)
    expect(isNamedMix(null)).toBe(false)
    expect(isNamedMix(makeMix({ material_id: 0 }))).toBe(false)
    expect(isNamedMix(makeMix({ material_name: "  " }))).toBe(false)
    expect(mixerResultInfo(named)).toEqual(legacy.mixerResultInfo(named))
    expect(mixerResultInfo(null)).toBeNull()
  })

  it("never treats an unparseable ready_at as finishing", () => {
    const bad = makeMixerState({
      slot: 1,
      owned: true,
      active_mix: { mix_id: 1, status: "mixing", ready_at: "not-a-date", remaining_seconds: 5 },
    })
    expect(isMixerFinishing(bad, Date.now())).toBe(false)
  })
})
