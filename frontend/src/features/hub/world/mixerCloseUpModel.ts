/**
 * Pure model for `WorldMixerCloseUp` — world points, copy and small rules.
 *
 * No React / DOM imports: every helper here is deterministic and unit-tested
 * in `mixerCloseUpModel.test.ts`.
 *
 * World points are built from `mixerStationAnchors(slot)` (the exact anchors
 * of the 3D props rendered by `RealMixerStation`) with small y lifts so the
 * DOM tags float just above the vessels / lever / rune tablet / result orb.
 * Separate `*-pop` points keep popovers beside the prop instead of on top of
 * its tag.
 */
import type { Mix, MixerSlot } from "@/api/types"
import {
  displayMixName,
  isUnnamedMix,
  mixMetaLine,
} from "@/features/hub/stations/mixer/ReadyResult"
import type {
  MixMaterial,
  WellKey,
} from "@/features/hub/stations/mixer/useMixDraft"
import {
  upgradeBlockedCopy,
  upgradeCopy,
} from "@/features/hub/stations/upgrades/upgradeSpecs"
import { formatCoins, formatNumber } from "@/lib/format"
import type { UpgradeOffer } from "@/lib/upgrades"
import type { MixJobPhase } from "@/queries/useMixClockSync"
import type { Vec3 } from "@/three/anchors"
import { mixerStationAnchors } from "@/three/real/realAnchors"
import { materialPrice } from "./labels"
import type { WorldPoints } from "./useWorldAnchors"

/* -------------------------------------------------------------------------- */
/* World points                                                               */
/* -------------------------------------------------------------------------- */

/** World point ids used by the mixer close-up's `WorldSpot`s. */
export const MIXER_POINTS = {
  station: "mixer:station",
  wellA: "mixer:well-a",
  wellB: "mixer:well-b",
  lever: "mixer:lever",
  upgrade: "mixer:upgrade",
  result: "mixer:result",
  legacy: "mixer:legacy",
  wellAPopover: "mixer:well-a-pop",
  wellBPopover: "mixer:well-b-pop",
  leverPopover: "mixer:lever-pop",
  resultPopover: "mixer:result-pop",
  legacyPopover: "mixer:legacy-pop",
} as const

export type MixerPointKey = keyof typeof MIXER_POINTS

/**
 * World-space y lifts (in scene units) applied to the raw prop anchors so
 * tags sit above the prop instead of covering it. The legacy-brews tag is
 * lifted well above the station centre (below the floating result orb).
 */
export const MIXER_TAG_LIFTS = {
  station: 0.42,
  well: 0.3,
  lever: 0.26,
  upgrade: 0.2,
  result: 0.28,
  legacy: 0.62,
} as const

function liftY(point: Vec3, dy: number): Vec3 {
  return [point[0], point[1] + dy, point[2]]
}

/**
 * Every world point the mixer close-up pins DOM to: lifted tag anchors plus
 * the raw prop anchors used as popover references.
 */
export function buildMixerPoints(slot: MixerSlot): WorldPoints {
  const a = mixerStationAnchors(slot)
  const legacy = liftY(a.anchor, MIXER_TAG_LIFTS.legacy)
  return {
    [MIXER_POINTS.station]: liftY(a.anchor, MIXER_TAG_LIFTS.station),
    [MIXER_POINTS.wellA]: liftY(a.wellA, MIXER_TAG_LIFTS.well),
    [MIXER_POINTS.wellB]: liftY(a.wellB, MIXER_TAG_LIFTS.well),
    [MIXER_POINTS.lever]: liftY(a.lever, MIXER_TAG_LIFTS.lever),
    [MIXER_POINTS.upgrade]: liftY(a.upgrade, MIXER_TAG_LIFTS.upgrade),
    [MIXER_POINTS.result]: liftY(a.result, MIXER_TAG_LIFTS.result),
    [MIXER_POINTS.legacy]: legacy,
    [MIXER_POINTS.wellAPopover]: a.wellA,
    [MIXER_POINTS.wellBPopover]: a.wellB,
    [MIXER_POINTS.leverPopover]: a.lever,
    [MIXER_POINTS.resultPopover]: a.result,
    [MIXER_POINTS.legacyPopover]: legacy,
  }
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

/** `×{amount}` with the amount clamped to a non-negative whole number. */
export function mixerAmountText(amount: number): string {
  const safe =
    typeof amount === "number" && Number.isFinite(amount)
      ? Math.max(0, Math.trunc(amount))
      : 0
  return `×${formatNumber(safe)}`
}

function wellLetter(well: WellKey): "A" | "B" {
  return well === "a" ? "A" : "B"
}

function otherWell(well: WellKey): WellKey {
  return well === "a" ? "b" : "a"
}

/* -------------------------------------------------------------------------- */
/* Locked / loading copy                                                      */
/* -------------------------------------------------------------------------- */

/** Primary locked-tag label: `Unlock mixer · 800 coins` (or `Unlock mixer`). */
export function mixerUnlockLabel(cost: number | null): string {
  return cost != null ? `Unlock mixer · ${formatCoins(cost)} coins` : "Unlock mixer"
}

/** Dimmed locked-tag label for a pedestal that cannot be bought yet. */
export function mixerLockedLabel(cost: number | null): string {
  return cost != null ? `Locked · ${formatCoins(cost)} coins` : "Locked cauldron"
}

export function mixerUnlockAriaLabel(slot: MixerSlot, cost: number | null): string {
  return cost != null
    ? `Unlock Mixer ${slot} for ${formatCoins(cost)} coins`
    : `Unlock Mixer ${slot}`
}

export function mixerLockedAriaLabel(slot: MixerSlot, cost: number | null): string {
  return cost != null
    ? `Cauldron ${slot} locked, ${formatCoins(cost)} coins`
    : `Cauldron ${slot} locked`
}

/* -------------------------------------------------------------------------- */
/* Well tags                                                                  */
/* -------------------------------------------------------------------------- */

/** Secondary caption of a filled well tag (`null` for an empty well). */
export function mixerWellCaption(
  material: Pick<MixMaterial, "amount" | "missing"> | null,
  sameIngredient: boolean
): string | null {
  if (material == null) return null
  if (material.missing === true) return "Not on your shelves"
  const amount = mixerAmountText(material.amount).slice(1)
  return sameIngredient ? `Owned ${amount} · ×2` : `Owned ${amount}`
}

/** Accessible name of a well tag ("Ingredient A: Glowmoss, 7 owned"). */
export function mixerWellAriaLabel(
  well: WellKey,
  material: Pick<MixMaterial, "name" | "amount" | "missing"> | null,
  sameIngredient: boolean
): string {
  const letter = wellLetter(well)
  if (material == null) return `Ingredient ${letter}: empty, pick an ingredient`
  const amount = mixerAmountText(material.amount).slice(1)
  const parts = [material.name, `${amount} owned`]
  if (material.missing === true) parts.push("not on your shelves")
  if (sameIngredient) parts.push(`same as Ingredient ${wellLetter(otherWell(well))}`)
  return `Ingredient ${letter}: ${parts.join(", ")}`
}

/** Visible label of a filled / empty well tag. */
export function mixerWellLabel(
  well: WellKey,
  material: Pick<MixMaterial, "name"> | null
): string {
  return material != null ? material.name : `＋ Ingredient ${wellLetter(well)}`
}

/* -------------------------------------------------------------------------- */
/* Lever tag                                                                  */
/* -------------------------------------------------------------------------- */

/** Lever tag caption: `×{amount}` when startable, else the blocking reason. */
export function mixerLeverCaption(input: {
  canStart: boolean
  amount: number
  disabledReason: string | null
}): string | null {
  if (input.canStart) return mixerAmountText(input.amount)
  return input.disabledReason
}

/** Accessible name of the start-lever tag. */
export function mixerLeverAriaLabel(input: {
  canStart: boolean
  amount: number
  disabledReason: string | null
}): string {
  if (input.canStart) return `Start brew, ${mixerAmountText(input.amount)}`
  return input.disabledReason != null
    ? `Start brew, ${input.disabledReason}`
    : "Start brew"
}

/** Helper line under the amount stepper (`null` until both wells are set). */
export function mixerMaxHint(input: {
  bothWellsSet: boolean
  maxMix: number
}): string | null {
  if (!input.bothWellsSet) return null
  if (input.maxMix >= 1) {
    return `Shelves cover up to ${formatNumber(input.maxMix)}.`
  }
  return "Your shelves don't cover a batch of 1 yet."
}

/** Stepper upper bound: the coverable batch once known, else the hard max. */
export function mixerStepperMax(maxMix: number, hardMax: number): number {
  return maxMix >= 1 ? Math.min(hardMax, Math.trunc(maxMix)) : hardMax
}

/* -------------------------------------------------------------------------- */
/* Upgrade rune tag                                                           */
/* -------------------------------------------------------------------------- */

export type MixerUpgradeTagState = "available" | "short" | "blocked" | "maxed"

export interface MixerUpgradeTagCopy {
  /** Primary tag label, e.g. `Tier Rocky · 200` or `Max tier`. */
  label: string
  /** Short secondary line (shortfall, blocked reason, tier name). */
  caption: string | null
  /** Full native tooltip / accessible explanation. */
  title: string
  ariaLabel: string
  state: MixerUpgradeTagState
  /** `true` = the tag cannot open the UpgradeDialog (busy / unavailable / maxed). */
  disabled: boolean
}

/**
 * Copy + state for the tier-upgrade rune tag.
 *
 * - available → enabled, opens the dialog.
 * - insufficient balance → still enabled: the UpgradeDialog explains the
 *   shortfall and offers "Open chest" (caption shows how many coins are
 *   missing).
 * - mixer busy / unavailable → disabled ghost tag with the reason.
 * - maxed → disabled dim "Max tier" tag.
 */
export function mixerUpgradeTagCopy(
  offer: UpgradeOffer | null | undefined
): MixerUpgradeTagCopy | null {
  if (offer == null) return null

  // Accessible name = visible label + caption so it always contains the
  // visible text (label-in-name).
  const withCaption = (label: string, caption: string | null): string =>
    caption != null && caption !== "" ? `${label}, ${caption}` : label

  if (offer.status === "maxed") {
    const copy = upgradeCopy(offer)
    const tierName = offer.tierName?.trim() ?? ""
    const caption = tierName !== "" ? tierName : null
    return {
      label: "Max tier",
      caption,
      title: copy.body || copy.title,
      ariaLabel: withCaption("Max tier", caption),
      state: "maxed",
      disabled: true,
    }
  }

  const nextName = offer.nextTierName?.trim() || "next tier"
  const cost = offer.cost
  const label =
    cost != null ? `Tier ${nextName} · ${formatCoins(cost)}` : `Tier ${nextName}`
  const costLabel = cost != null ? ` for ${formatCoins(cost)} coins` : ""
  const blockedCopy = upgradeBlockedCopy(offer)

  if (offer.blocked === "insufficient-balance") {
    const shortfall = Math.max(0, Math.trunc(offer.shortfall))
    const caption = `Short ${formatCoins(shortfall)} coins`
    return {
      label,
      caption,
      title:
        blockedCopy ??
        `Not enough coins in your chest — you need ${formatCoins(shortfall)} more.`,
      ariaLabel: withCaption(label, caption),
      state: "short",
      disabled: false,
    }
  }

  if (offer.status !== "available") {
    const reason = blockedCopy ?? "This upgrade isn't available right now."
    return {
      label,
      caption: reason,
      title: reason,
      ariaLabel: withCaption(label, reason),
      state: "blocked",
      disabled: true,
    }
  }

  return {
    label,
    caption: null,
    title: `Upgrade to ${nextName}${costLabel}`,
    ariaLabel: label,
    state: "available",
    disabled: false,
  }
}

/* -------------------------------------------------------------------------- */
/* Mixing / ready copy                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Brewing tag text: `Finishing…` while the server confirms, `Brewing {name} ·
 * mm:ss` for a named brew, `Brewing… mm:ss` otherwise.
 */
export function mixerBrewingLabel(
  phase: MixJobPhase,
  mix: Pick<Mix, "is_new" | "material_id" | "material_name"> | null,
  countdown: string
): string {
  if (phase === "finishing") return "Finishing…"
  if (phase === "ready") return "Ready"
  if (mix != null && !isUnnamedMix(mix)) {
    return `Brewing ${displayMixName(mix)} · ${countdown}`
  }
  return `Brewing… ${countdown}`
}

export type MixerResultTagState = "loading" | "named" | "unnamed"

export interface MixerResultTagCopy {
  state: MixerResultTagState
  label: string
  caption: string | null
  ariaLabel: string
}

/**
 * Result tag copy for the floating ready orb: named material (`LogoBadge` +
 * name + `Ready · ×2`), unnamed (`Mystery brew · Ready`) or a subtle `Ready`
 * placeholder while the mix row is still loading.
 */
export function mixerResultTagCopy(mix: Mix | null): MixerResultTagCopy {
  if (mix == null) {
    return { state: "loading", label: "Ready", caption: null, ariaLabel: "Ready" }
  }
  const amount = mixerAmountText(mix.amount)
  if (isUnnamedMix(mix)) {
    return {
      state: "unnamed",
      label: "Mystery brew · Ready",
      caption: null,
      ariaLabel: `Mystery brew ready, ${amount}`,
    }
  }
  const name = displayMixName(mix)
  return {
    state: "named",
    label: name,
    caption: `Ready · ${amount}`,
    ariaLabel: `Ready: ${name}, ${amount}`,
  }
}

/**
 * Meta line of a named ready brew inside the result popover:
 * `Liquid · Glowing Dust + Fizzy Tonic · ×2 · 25 coins each`.
 */
export function mixerResultMetaLine(mix: Mix): string {
  const parts: string[] = []
  const meta = mixMetaLine(mix)
  if (meta !== "") parts.push(meta)
  parts.push(mixerAmountText(mix.amount))
  const price = materialPrice(mix)
  if (price > 0) parts.push(`${formatCoins(price)} coins each`)
  return parts.join(" · ")
}

/* -------------------------------------------------------------------------- */
/* Ingredient picker                                                          */
/* -------------------------------------------------------------------------- */

/** Show the small text filter only when the shelves hold more than this. */
export const MIXER_PICKER_FILTER_MIN = 8

/** Case-insensitive name filter; keeps the hook's favorites-first order. */
export function filterMixerMaterials(
  materials: readonly MixMaterial[],
  query: string
): MixMaterial[] {
  const needle = query.trim().toLowerCase()
  if (needle === "") return [...materials]
  return materials.filter((material) =>
    material.name.toLowerCase().includes(needle)
  )
}

/**
 * Accessible name of a picker row: `Pick Glowmoss, 7 owned, in Ingredient A,
 * favorite` (+ `same as Ingredient B`, `none left`).
 */
export function mixerPickerRowLabel(
  material: Pick<MixMaterial, "id" | "name" | "amount" | "favorite">,
  draft: { readonly a: number | null; readonly b: number | null }
): string {
  const parts = [`Pick ${material.name}`, `${mixerAmountText(material.amount).slice(1)} owned`]
  if (draft.a === material.id) parts.push("in Ingredient A")
  if (draft.b === material.id) parts.push("in Ingredient B")
  if (material.favorite) parts.push("favorite")
  if (material.amount <= 0) parts.push("none left")
  return parts.join(", ")
}

/** `In A` / `In B` marker text for a row (null when the material is in neither well). */
export function mixerPickerMarker(
  materialId: number,
  draft: { readonly a: number | null; readonly b: number | null }
): string | null {
  const inA = draft.a === materialId
  const inB = draft.b === materialId
  if (inA && inB) return "In A + B"
  if (inA) return "In A"
  if (inB) return "In B"
  return null
}
