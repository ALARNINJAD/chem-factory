import { describe, expect, it } from "vitest"

import type { MixMaterial } from "@/features/hub/stations/mixer/useMixDraft"
import { deriveUpgradeOffer } from "@/lib/upgrades"
import type { UpgradeSnapshot } from "@/lib/upgrades"
import { mixerStationAnchors } from "@/three/real/realAnchors"
import {
  makeActiveMix,
  makeInventoryExport,
  makeMarketExport,
  makeMix,
  makeMixerStateAtTier,
  makeMixersResponse,
  makeOwnedMixerState,
  makeProfile,
  makeUnnamedMix,
} from "@/test/factories"
import {
  buildMixerPoints,
  filterMixerMaterials,
  MIXER_POINTS,
  MIXER_TAG_LIFTS,
  mixerAmountText,
  mixerBrewingLabel,
  mixerLeverAriaLabel,
  mixerLeverCaption,
  mixerLockedAriaLabel,
  mixerLockedLabel,
  mixerMaxHint,
  mixerPickerMarker,
  mixerPickerRowLabel,
  mixerResultMetaLine,
  mixerResultTagCopy,
  mixerStepperMax,
  mixerUnlockAriaLabel,
  mixerUnlockLabel,
  mixerUpgradeTagCopy,
  mixerWellAriaLabel,
  mixerWellCaption,
  mixerWellLabel,
} from "./mixerCloseUpModel"

function snapshot(overrides: Partial<UpgradeSnapshot> = {}): UpgradeSnapshot {
  return {
    profile: makeProfile({ balance: 500 }),
    inventory: makeInventoryExport(),
    market: makeMarketExport(),
    mixers: makeMixersResponse(),
    ...overrides,
  }
}

describe("buildMixerPoints", () => {
  it("lifts every tag anchor above its prop and keeps popovers on the raw anchors", () => {
    for (const slot of [1, 2, 3, 4] as const) {
      const raw = mixerStationAnchors(slot)
      const points = buildMixerPoints(slot)

      expect(Object.keys(points).sort()).toEqual(Object.values(MIXER_POINTS).sort())
      for (const point of Object.values(points)) {
        expect(point).toHaveLength(3)
        expect(point.every((value) => Number.isFinite(value))).toBe(true)
      }

      expect(points[MIXER_POINTS.station]).toEqual([
        raw.anchor[0],
        raw.anchor[1] + MIXER_TAG_LIFTS.station,
        raw.anchor[2],
      ])
      expect(points[MIXER_POINTS.wellA]).toEqual([
        raw.wellA[0],
        raw.wellA[1] + MIXER_TAG_LIFTS.well,
        raw.wellA[2],
      ])
      expect(points[MIXER_POINTS.wellB]).toEqual([
        raw.wellB[0],
        raw.wellB[1] + MIXER_TAG_LIFTS.well,
        raw.wellB[2],
      ])
      expect(points[MIXER_POINTS.lever]).toEqual([
        raw.lever[0],
        raw.lever[1] + MIXER_TAG_LIFTS.lever,
        raw.lever[2],
      ])
      expect(points[MIXER_POINTS.upgrade]).toEqual([
        raw.upgrade[0],
        raw.upgrade[1] + MIXER_TAG_LIFTS.upgrade,
        raw.upgrade[2],
      ])
      expect(points[MIXER_POINTS.result]).toEqual([
        raw.result[0],
        raw.result[1] + MIXER_TAG_LIFTS.result,
        raw.result[2],
      ])
      expect(points[MIXER_POINTS.legacy]).toEqual([
        raw.anchor[0],
        raw.anchor[1] + MIXER_TAG_LIFTS.legacy,
        raw.anchor[2],
      ])

      // Popovers reference the unlifted props.
      expect(points[MIXER_POINTS.wellAPopover]).toEqual(raw.wellA)
      expect(points[MIXER_POINTS.wellBPopover]).toEqual(raw.wellB)
      expect(points[MIXER_POINTS.leverPopover]).toEqual(raw.lever)
      expect(points[MIXER_POINTS.resultPopover]).toEqual(raw.result)
      expect(points[MIXER_POINTS.legacyPopover]).toEqual(points[MIXER_POINTS.legacy])

      // No two points of a station collapse onto each other (the legacy tag
      // doubles as its popover anchor).
      const keys = Object.keys(points).filter(
        (key) => key !== MIXER_POINTS.legacyPopover
      )
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          expect(points[keys[i]]).not.toEqual(points[keys[j]])
        }
      }
    }
  })
})

describe("locked copy", () => {
  it("formats unlock and locked labels and accessible names", () => {
    expect(mixerUnlockLabel(800)).toBe("Unlock mixer · 800 coins")
    expect(mixerUnlockLabel(3200)).toBe("Unlock mixer · 3,200 coins")
    expect(mixerUnlockLabel(null)).toBe("Unlock mixer")
    expect(mixerLockedLabel(1600)).toBe("Locked · 1,600 coins")
    expect(mixerLockedLabel(null)).toBe("Locked cauldron")
    expect(mixerUnlockAriaLabel(2, 800)).toBe("Unlock Mixer 2 for 800 coins")
    expect(mixerUnlockAriaLabel(3, null)).toBe("Unlock Mixer 3")
    expect(mixerLockedAriaLabel(3, 1600)).toBe("Cauldron 3 locked, 1,600 coins")
    expect(mixerLockedAriaLabel(4, null)).toBe("Cauldron 4 locked")
  })
})

describe("well + lever copy", () => {
  const glowmoss: MixMaterial = {
    id: 101,
    name: "Glowmoss",
    amount: 7,
    type: "solid",
    logo: null,
    favorite: false,
  }

  it("builds well labels, captions and accessible names", () => {
    expect(mixerWellLabel("a", null)).toBe("＋ Ingredient A")
    expect(mixerWellLabel("b", glowmoss)).toBe("Glowmoss")
    expect(mixerWellCaption(null, false)).toBeNull()
    expect(mixerWellCaption(glowmoss, false)).toBe("Owned 7")
    expect(mixerWellCaption(glowmoss, true)).toBe("Owned 7 · ×2")
    expect(mixerWellCaption({ amount: 0, missing: true }, false)).toBe(
      "Not on your shelves"
    )
    expect(mixerWellAriaLabel("a", null, false)).toBe(
      "Ingredient A: empty, pick an ingredient"
    )
    expect(mixerWellAriaLabel("a", glowmoss, true)).toBe(
      "Ingredient A: Glowmoss, 7 owned, same as Ingredient B"
    )
    expect(mixerWellAriaLabel("b", glowmoss, false)).toBe(
      "Ingredient B: Glowmoss, 7 owned"
    )
  })

  it("derives the lever caption and accessible name from startability", () => {
    expect(
      mixerLeverCaption({ canStart: true, amount: 3, disabledReason: null })
    ).toBe("×3")
    expect(
      mixerLeverCaption({
        canStart: false,
        amount: 3,
        disabledReason: "Add your first ingredient.",
      })
    ).toBe("Add your first ingredient.")
    expect(
      mixerLeverAriaLabel({ canStart: true, amount: 2, disabledReason: null })
    ).toBe("Start brew, ×2")
    expect(
      mixerLeverAriaLabel({
        canStart: false,
        amount: 1,
        disabledReason: "Add a second ingredient.",
      })
    ).toBe("Start brew, Add a second ingredient.")
    expect(
      mixerLeverAriaLabel({ canStart: false, amount: 1, disabledReason: null })
    ).toBe("Start brew")
  })

  it("computes the max hint and stepper upper bound", () => {
    expect(mixerMaxHint({ bothWellsSet: false, maxMix: 0 })).toBeNull()
    expect(mixerMaxHint({ bothWellsSet: true, maxMix: 3 })).toBe(
      "Shelves cover up to 3."
    )
    expect(mixerMaxHint({ bothWellsSet: true, maxMix: 0 })).toBe(
      "Your shelves don't cover a batch of 1 yet."
    )
    expect(mixerStepperMax(3, 10)).toBe(3)
    expect(mixerStepperMax(0, 10)).toBe(10)
    expect(mixerStepperMax(25, 10)).toBe(10)
    expect(mixerAmountText(2)).toBe("×2")
    expect(mixerAmountText(Number.NaN)).toBe("×0")
    expect(mixerAmountText(-4)).toBe("×0")
  })
})

describe("mixerUpgradeTagCopy", () => {
  it("returns null without an offer", () => {
    expect(mixerUpgradeTagCopy(null)).toBeNull()
    expect(mixerUpgradeTagCopy(undefined)).toBeNull()
  })

  it("describes an available tier upgrade", () => {
    const offer = deriveUpgradeOffer(snapshot(), { kind: "mixerTier", mixerId: 1 })
    expect(mixerUpgradeTagCopy(offer)).toEqual({
      label: "Tier Rocky · 200",
      caption: null,
      title: "Upgrade to Rocky for 200 coins",
      ariaLabel: "Tier Rocky · 200",
      state: "available",
      disabled: false,
    })
  })

  it("keeps an unaffordable tier upgrade clickable and shows the shortfall", () => {
    const offer = deriveUpgradeOffer(
      snapshot({ profile: makeProfile({ balance: 50 }) }),
      { kind: "mixerTier", mixerId: 1 }
    )
    expect(offer?.blocked).toBe("insufficient-balance")
    expect(mixerUpgradeTagCopy(offer)).toEqual({
      label: "Tier Rocky · 200",
      caption: "Short 150 coins",
      title: "Not enough coins in your chest — you need 150 more.",
      ariaLabel: "Tier Rocky · 200, Short 150 coins",
      state: "short",
      disabled: false,
    })
  })

  it("disables the tag with the reason while the cauldron is busy", () => {
    const mixers = makeMixersResponse({
      mixers: [
        makeOwnedMixerState(1, {
          active_mix: makeActiveMix({ status: "mixing" }),
        }),
        makeMixersResponse().mixers[1],
        makeMixersResponse().mixers[2],
        makeMixersResponse().mixers[3],
      ],
    })
    const offer = deriveUpgradeOffer(snapshot({ mixers }), {
      kind: "mixerTier",
      mixerId: 1,
    })
    expect(offer?.blocked).toBe("mixer-busy")
    expect(mixerUpgradeTagCopy(offer)).toEqual({
      label: "Tier Rocky · 200",
      caption: "Finish or collect the current brew first.",
      title: "Finish or collect the current brew first.",
      ariaLabel:
        "Tier Rocky · 200, Finish or collect the current brew first.",
      state: "blocked",
      disabled: true,
    })
  })

  it("shows a dim 'Max tier' tag at the top tier", () => {
    const mixers = makeMixersResponse({
      mixers: [
        makeMixerStateAtTier(1, 7),
        makeMixersResponse().mixers[1],
        makeMixersResponse().mixers[2],
        makeMixersResponse().mixers[3],
      ],
    })
    const offer = deriveUpgradeOffer(snapshot({ mixers }), {
      kind: "mixerTier",
      mixerId: 1,
    })
    expect(offer?.status).toBe("maxed")
    expect(mixerUpgradeTagCopy(offer)).toEqual({
      label: "Max tier",
      caption: "Rainbow Magician",
      title: "Rainbow Magician is already the top tier.",
      ariaLabel: "Max tier, Rainbow Magician",
      state: "maxed",
      disabled: true,
    })
  })
})

describe("brewing + ready copy", () => {
  it("labels the brewing / finishing progress pill", () => {
    const named = makeMix({ material_name: "Sunlit Tonic" })
    expect(mixerBrewingLabel("mixing", named, "00:12")).toBe(
      "Brewing Sunlit Tonic · 00:12"
    )
    expect(mixerBrewingLabel("mixing", makeUnnamedMix(), "00:12")).toBe(
      "Brewing… 00:12"
    )
    expect(mixerBrewingLabel("mixing", null, "00:07")).toBe("Brewing… 00:07")
    expect(mixerBrewingLabel("finishing", named, "00:00")).toBe("Finishing…")
    expect(mixerBrewingLabel("ready", named, "00:00")).toBe("Ready")
  })

  it("labels the ready result tag for loading, unnamed and named brews", () => {
    expect(mixerResultTagCopy(null)).toEqual({
      state: "loading",
      label: "Ready",
      caption: null,
      ariaLabel: "Ready",
    })
    expect(mixerResultTagCopy(makeUnnamedMix({ amount: 2 }))).toEqual({
      state: "unnamed",
      label: "Mystery brew · Ready",
      caption: null,
      ariaLabel: "Mystery brew ready, ×2",
    })
    expect(
      mixerResultTagCopy(makeMix({ material_name: "Sunlit Tonic", amount: 2 }))
    ).toEqual({
      state: "named",
      label: "Sunlit Tonic",
      caption: "Ready · ×2",
      ariaLabel: "Ready: Sunlit Tonic, ×2",
    })
  })

  it("builds the named result meta line with type, ingredients, amount and price", () => {
    expect(
      mixerResultMetaLine(
        makeMix({
          material_type: "liquid",
          first_ingredient_name: "Glowing Dust",
          second_ingredient_name: "Fizzy Tonic",
          amount: 2,
          material_price: 25,
        })
      )
    ).toBe("Liquid · Glowing Dust + Fizzy Tonic · ×2 · 25 coins each")
    expect(
      mixerResultMetaLine(makeMix({ material_price: 0, amount: 3 }))
    ).toBe("Liquid · Glowing Dust + Fizzy Tonic · ×3")
  })
})

describe("ingredient picker helpers", () => {
  const materials: MixMaterial[] = [
    { id: 103, name: "Amber Sand", amount: 2, type: "solid", logo: null, favorite: true },
    { id: 102, name: "Dewroot", amount: 5, type: "solid", logo: null, favorite: false },
    { id: 101, name: "Glowmoss", amount: 0, type: "solid", logo: null, favorite: false },
  ]

  it("filters by name case-insensitively while preserving order", () => {
    expect(filterMixerMaterials(materials, "")).toEqual(materials)
    expect(filterMixerMaterials(materials, "  ")).toEqual(materials)
    expect(filterMixerMaterials(materials, "DEW").map((m) => m.id)).toEqual([102])
    expect(filterMixerMaterials(materials, "moss").map((m) => m.id)).toEqual([101])
    expect(filterMixerMaterials(materials, "zzz")).toEqual([])
    expect(filterMixerMaterials(materials, "")).not.toBe(materials)
  })

  it("builds row accessible names and In A / In B markers", () => {
    expect(mixerPickerRowLabel(materials[0], { a: 103, b: null })).toBe(
      "Pick Amber Sand, 2 owned, in Ingredient A, favorite"
    )
    expect(mixerPickerRowLabel(materials[1], { a: 103, b: 102 })).toBe(
      "Pick Dewroot, 5 owned, in Ingredient B"
    )
    expect(mixerPickerRowLabel(materials[2], { a: null, b: null })).toBe(
      "Pick Glowmoss, 0 owned, none left"
    )
    expect(mixerPickerMarker(103, { a: 103, b: null })).toBe("In A")
    expect(mixerPickerMarker(102, { a: null, b: 102 })).toBe("In B")
    expect(mixerPickerMarker(101, { a: 101, b: 101 })).toBe("In A + B")
    expect(mixerPickerMarker(999, { a: 101, b: 102 })).toBeNull()
  })
})
