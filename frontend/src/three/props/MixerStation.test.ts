import { describe, expect, it } from "vitest"

import type { MixerSlot } from "@/api/types"
import { TIER_KEYS } from "@/assets/manifest"
import { PALETTE, TYPE_ACCENTS, UNKNOWN_ACCENT } from "../materials/palette"
import {
  makeActiveMix,
  makeLockedMixerState,
  makeMixerState,
  makeMixerStateAtTier,
  makeOwnedMixerState,
} from "@/test/factories"
import {
  DEFAULT_MIXER_PRICES,
  MIXER_BUBBLE_COUNT,
  isNamedResult,
  mixerVisualState,
  resultAccentColor,
} from "./MixerStation"

const SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

describe("mixerVisualState — locked slots", () => {
  it("maps a server locked slot to `locked` with purchase_cost from the server", () => {
    for (const slot of [2, 3, 4] as const) {
      const visual = mixerVisualState(makeLockedMixerState(slot), slot)
      expect(visual.state).toBe("locked")
      expect(visual.locked).toBe(true)
      expect(visual.owned).toBe(false)
      expect(visual.tierKey).toBeNull()
      expect(visual.price).toBe(DEFAULT_MIXER_PRICES[slot])
      expect(visual.look.key).toBe("woody")
      expect(visual.readyUnnamed).toBe(false)
      expect(visual.activeMix).toBeNull()
    }
  })

  it("always prefers the server purchase_cost over the fallback", () => {
    const visual = mixerVisualState(
      makeLockedMixerState(3, { purchase_cost: 1234 }),
      3
    )
    expect(visual.state).toBe("locked")
    expect(visual.price).toBe(1234)

    const free = mixerVisualState(
      makeLockedMixerState(4, { purchase_cost: 0 }),
      4
    )
    expect(free.price).toBe(0)
  })

  it("falls back to 800 / 1600 / 3200 when a locked payload lacks purchase_cost", () => {
    const cases: [MixerSlot, number | null][] = [
      [1, null],
      [2, 800],
      [3, 1600],
      [4, 3200],
    ]
    for (const [slot, price] of cases) {
      const visual = mixerVisualState(
        makeLockedMixerState(slot, { purchase_cost: null }),
        slot
      )
      expect(visual.state).toBe("locked")
      expect(visual.price).toBe(price)
    }
    // Non-finite / negative server values are ignored as well.
    expect(
      mixerVisualState(makeLockedMixerState(2, { purchase_cost: NaN }), 2).price
    ).toBe(800)
    expect(
      mixerVisualState(makeLockedMixerState(2, { purchase_cost: -5 }), 2).price
    ).toBe(800)
  })

  it("treats an owned:false payload for slot 1 as locked like any other slot", () => {
    const visual = mixerVisualState(
      makeLockedMixerState(1, { purchase_cost: 50 }),
      1
    )
    expect(visual.state).toBe("locked")
    expect(visual.price).toBe(50)
  })
})

describe("mixerVisualState — missing payload (starter fallback)", () => {
  it("renders slot 1 as owned Woody idle and slots 2–4 as locked with default prices", () => {
    const starter = mixerVisualState(null, 1)
    expect(starter.state).toBe("idle")
    expect(starter.owned).toBe(true)
    expect(starter.price).toBeNull()
    expect(starter.tierKey).toBe("woody")
    expect(starter.tier).toBe(0)
    expect(starter.look.assetId).toBe("tierWoody")

    expect(mixerVisualState(undefined, 1).state).toBe("idle")

    for (const slot of [2, 3, 4] as const) {
      const visual = mixerVisualState(null, slot)
      expect(visual.state).toBe("locked")
      expect(visual.locked).toBe(true)
      expect(visual.price).toBe(DEFAULT_MIXER_PRICES[slot])
    }
    expect(DEFAULT_MIXER_PRICES).toEqual({ 1: null, 2: 800, 3: 1600, 4: 3200 })
  })
})

describe("mixerVisualState — owned slots", () => {
  it("maps an owned mixer without an active mix to `idle`", () => {
    const visual = mixerVisualState(makeMixerState(), 1)
    expect(visual.state).toBe("idle")
    expect(visual.locked).toBe(false)
    expect(visual.owned).toBe(true)
    expect(visual.price).toBeNull()
    expect(visual.tierKey).toBe("woody")
    expect(visual.activeMix).toBeNull()
    expect(visual.readyUnnamed).toBe(false)
  })

  it("maps active_mix.status `mixing` to `mixing`, or `finishing` with the local clock flag", () => {
    const mixer = makeMixerState({
      active_mix: makeActiveMix({ status: "mixing", remaining_seconds: 12 }),
    })
    const mixing = mixerVisualState(mixer, 1)
    expect(mixing.state).toBe("mixing")
    expect(mixing.activeMix?.status).toBe("mixing")

    const finishing = mixerVisualState(mixer, 1, { finishing: true })
    expect(finishing.state).toBe("finishing")
    expect(finishing.readyUnnamed).toBe(false)
  })

  it("maps active_mix.status `ready` to `ready` (finishing never overrides ready)", () => {
    const mixer = makeMixerState({
      active_mix: makeActiveMix({ status: "ready", remaining_seconds: 0 }),
    })
    expect(mixerVisualState(mixer, 1).state).toBe("ready")
    expect(mixerVisualState(mixer, 1, { finishing: true }).state).toBe("ready")
  })

  it("flags ready results as unnamed until a named result resolves", () => {
    const mixer = makeMixerState({
      active_mix: makeActiveMix({ status: "ready", remaining_seconds: 0 }),
    })
    // No resolved result yet (mixes query may lag) → mystery vessel.
    expect(mixerVisualState(mixer, 1).readyUnnamed).toBe(true)
    expect(mixerVisualState(mixer, 1, { result: null }).readyUnnamed).toBe(true)
    // Unnamed mix (backend zeroes id and name).
    expect(
      mixerVisualState(mixer, 1, {
        result: { materialId: 0, materialName: "", type: "" },
      }).readyUnnamed
    ).toBe(true)
    // Named result.
    const named = mixerVisualState(mixer, 1, {
      result: { materialId: 12, materialName: "Glowmoss", type: "liquid" },
    })
    expect(named.state).toBe("ready")
    expect(named.readyUnnamed).toBe(false)
  })

  it("never flags non-ready states as unnamed", () => {
    const namedMix = makeActiveMix({ status: "mixing", remaining_seconds: 9 })
    expect(
      mixerVisualState(makeMixerState({ active_mix: namedMix }), 1, {
        result: { materialId: 0, materialName: "" },
      }).readyUnnamed
    ).toBe(false)
    expect(mixerVisualState(makeOwnedMixerState(2), 2).readyUnnamed).toBe(false)
  })

  it("resolves all 8 tiers from backend tier data and falls back to woody for unknown keys", () => {
    TIER_KEYS.forEach((key, tier) => {
      const visual = mixerVisualState(makeMixerStateAtTier(1, tier), 1)
      expect(visual.owned).toBe(true)
      expect(visual.tier).toBe(tier)
      expect(visual.tierKey).toBe(key)
      expect(visual.look.key).toBe(key)
    })

    const unknownKey = mixerVisualState(
      makeOwnedMixerState(2, { tier: 3, tier_key: "plasma_9000" }),
      2
    )
    expect(unknownKey.tierKey).toBe("woody")
    expect(unknownKey.tier).toBe(0)
    expect(unknownKey.look.assetId).toBe("tierWoody")
  })

  it("covers every slot and state combination with finite output", () => {
    for (const slot of SLOTS) {
      const states = [
        mixerVisualState(makeLockedMixerState(slot), slot),
        mixerVisualState(makeOwnedMixerState(slot), slot),
        mixerVisualState(
          makeOwnedMixerState(slot, {
            active_mix: makeActiveMix({
              status: "mixing",
              remaining_seconds: 5,
            }),
          }),
          slot
        ),
        mixerVisualState(
          makeOwnedMixerState(slot, {
            active_mix: makeActiveMix({
              status: "ready",
              remaining_seconds: 0,
            }),
          }),
          slot
        ),
      ]
      for (const visual of states) {
        expect(visual.slot).toBe(slot)
        expect(Number.isFinite(visual.tier)).toBe(true)
        expect(visual.look).toBeTruthy()
      }
    }
  })
})

describe("result helpers", () => {
  it("isNamedResult requires both a positive materialId and a non-empty name", () => {
    expect(isNamedResult(null)).toBe(false)
    expect(isNamedResult(undefined)).toBe(false)
    expect(isNamedResult({})).toBe(false)
    expect(isNamedResult({ materialId: 0, materialName: "Glowmoss" })).toBe(
      false
    )
    expect(isNamedResult({ materialId: 12, materialName: "" })).toBe(false)
    expect(isNamedResult({ materialId: 12, materialName: "   " })).toBe(false)
    expect(isNamedResult({ materialId: 12, materialName: null })).toBe(false)
    expect(isNamedResult({ materialId: null, materialName: "Glowmoss" })).toBe(
      false
    )
    expect(isNamedResult({ materialId: NaN, materialName: "Glowmoss" })).toBe(
      false
    )
    expect(isNamedResult({ materialId: 12, materialName: "Glowmoss" })).toBe(
      true
    )
  })

  it("maps material types to the shared container accents", () => {
    expect(resultAccentColor("solid")).toBe(TYPE_ACCENTS.solid)
    expect(resultAccentColor("gas")).toBe(TYPE_ACCENTS.gas)
    expect(resultAccentColor("liquid")).toBe(TYPE_ACCENTS.liquid)
    expect(resultAccentColor("")).toBe(UNKNOWN_ACCENT)
    expect(resultAccentColor(null)).toBe(UNKNOWN_ACCENT)
    expect(resultAccentColor("plasma")).toBe(UNKNOWN_ACCENT)
    expect(UNKNOWN_ACCENT).toBe(PALETTE.parchment)
  })

  it("pins the default bubble pool size to 8 (design §7.5: ≤ 8)", () => {
    expect(MIXER_BUBBLE_COUNT).toBe(8)
  })
})
