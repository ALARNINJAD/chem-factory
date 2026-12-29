/**
 * Pure scene-state helpers for `RealHubScene` (same contract as the legacy
 * `HubScene` exports, so GameCanvas / overlays / tests can switch scenes
 * without changing behaviour).
 *
 * Layer → camera pose (`hubPoseForLayer`): none → hub · mixer slot → mixer-n ·
 * inventory section 1/2/3/4+ → shelf-1/shelf-2/shelf-3/shelf-4 (legacy
 * sections ≥ 5 also use the shelf-4 close-up) · market → market ·
 * discoveries → discoveries · chest → chest · player → banner (= hub frame) ·
 * notices → notices · name → the invoker station pose. Unknown values fall
 * back to hub.
 */
import type {
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixesResponse,
} from "@/api/types"
import { remainingMs, serverNow } from "@/lib/clock"
import type { Layer } from "@/stores/game.store"
import { getMixerSlot, isHotspotId } from "../anchors"
import type { CameraPoseId } from "../cameraPoses"
import { isMixerSlot } from "../hearthLayout"

// ── Constants ────────────────────────────────────────────────────────────────

/** The four mixer slots in unlock order. */
export const HUB_MIXER_SLOTS = [
  1, 2, 3, 4,
] as const satisfies readonly MixerSlot[]

/** Starter shelf layout when no inventory payload has arrived yet. */
export const DEFAULT_SHELF_TOTAL = 10
export const DEFAULT_NEXT_SHELF_COST = 300

// ── Layer → camera pose ──────────────────────────────────────────────────────

/** Camera pose id for the active layer (design 04 §7.1–7.2). */
export function hubPoseForLayer(layer: Layer): CameraPoseId {
  switch (layer.kind) {
    case "none":
      return "hub"
    case "mixer":
      return getMixerSlot(layer.slot).hotspotId
    case "inventory": {
      const section = Number.isFinite(layer.section)
        ? Math.floor(layer.section)
        : 1
      if (section <= 1) return "shelf-1"
      if (section === 2) return "shelf-2"
      if (section === 3) return "shelf-3"
      return "shelf-4"
    }
    case "market":
      return "market"
    case "discoveries":
      return "discoveries"
    case "chest":
      return "chest"
    case "player":
      return "banner"
    case "notices":
      return "notices"
    case "name":
      return isHotspotId(layer.invoker) ? layer.invoker : "hub"
    default:
      return "hub"
  }
}

/**
 * Mixer slot highlighted as selected for a layer: the open Mixer card slot,
 * or the mixer that invoked a Naming dialog (`invoker: 'mixer-n'`). `null`
 * for every other layer.
 */
export function selectedMixerSlotForLayer(layer: Layer): MixerSlot | null {
  if (layer.kind === "mixer") return isMixerSlot(layer.slot) ? layer.slot : null
  if (layer.kind === "name" && layer.invoker.startsWith("mixer-")) {
    const slot = Number(layer.invoker.slice("mixer-".length))
    return slot === 1 || slot === 2 || slot === 3 || slot === 4 ? slot : null
  }
  return null
}

// ── Mixer data selectors ─────────────────────────────────────────────────────

/** Server mixer entry for a slot (by `slot` field, positional fallback, else null). */
export function mixerStateForSlot(
  mixers: MixersResponse | null | undefined,
  slot: MixerSlot
): MixerState | null {
  const list = mixers?.mixers ?? []
  return list.find((entry) => entry.slot === slot) ?? list[slot - 1] ?? null
}

/**
 * Resolved `Mix` row behind a mixer's ready `active_mix` (matched by
 * `active_mix.mix_id`), or `null` while idle / mixing / not yet resolved.
 */
export function readyMixForSlot(
  mixers: MixersResponse | null | undefined,
  mixes: MixesResponse | null | undefined,
  slot: MixerSlot
): Mix | null {
  const active = mixerStateForSlot(mixers, slot)?.active_mix
  if (!active || active.status !== "ready") return null
  return (mixes?.mixes ?? []).find((mix) => mix.id === active.mix_id) ?? null
}

/**
 * A ready result is "named" (renders a real vessel + logo label) only when
 * the mix is not new, has a positive `material_id` and a non-empty name;
 * unnamed / unresolved results keep the mystery orb (`READY · NAME ME`).
 */
export function isNamedMix(mix: Mix | null | undefined): mix is Mix {
  if (!mix) return false
  return (
    mix.is_new !== true &&
    typeof mix.material_id === "number" &&
    Number.isFinite(mix.material_id) &&
    mix.material_id > 0 &&
    typeof mix.material_name === "string" &&
    mix.material_name.trim() !== ""
  )
}

/** Result info passed to `RealMixerStation` for a resolved mix (null when unresolved). */
export interface MixerResultInfo {
  materialName?: string | null
  type?: string | null
  logo?: string[][] | null
  materialId?: number | null
}

/** `RealMixerStation` `result` prop for a resolved ready mix (null when unresolved). */
export function mixerResultInfo(
  mix: Mix | null | undefined
): MixerResultInfo | null {
  if (!mix) return null
  return {
    materialName: mix.material_name,
    type: mix.material_type,
    logo: mix.material_logo,
    materialId: mix.material_id,
  }
}

/**
 * §7.5 finishing: server still reports `mixing` but the local server clock has
 * reached `ready_at` (bubbles stop, glow settles). Unparseable `ready_at` is
 * never treated as finishing.
 */
export function isMixerFinishing(
  mixer: MixerState | null | undefined,
  nowMs: number = serverNow()
): boolean {
  const active = mixer?.active_mix
  if (!active || active.status !== "mixing") return false
  if (!Number.isFinite(Date.parse(active.ready_at))) return false
  return remainingMs(active.ready_at, nowMs) <= 0
}
