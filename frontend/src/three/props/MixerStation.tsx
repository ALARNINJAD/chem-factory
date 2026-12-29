/**
 * Mixer station for slot 1..4 (design 04 §7.2/§7.5, HVR §4, FE-2e).
 *
 * Composes the visual for one mixer slot from server state only:
 * - locked (`!owned`, or no payload yet for slots 2–4) → `Pedestal` with the
 *   locked look, padlock tag and price plaque (`price` from
 *   `mixer.purchase_cost`, fallback 800/1600/3200 when the payload is absent);
 * - owned → `Cauldron` with the resolved tier look and state mapped from
 *   `active_mix.status` (`mixing` / `ready` / `idle`; optional `finishing`
 *   from the local mix clock) + `Bubbles` while mixing;
 * - ready → `resultSlot` (e.g. FE-2d `<Container/>`) floats above the rim,
 *   else a small glowing orb placeholder (type accent when the result is
 *   named, mystery orb when unnamed/unresolved).
 *
 * Pure helpers `mixerVisualState`, `isNamedResult`, `resultAccentColor` and
 * `DEFAULT_MIXER_PRICES` are exported for tests, HubScene and the DOM plates.
 * The station has no pointer handlers, no game logic and no state: clicks
 * belong to HubScene hot-pixels / DOM hotspot plates projected from
 * `hearthLayout` anchors.
 */
import { useMemo, type ReactNode } from "react"
import * as THREE from "three"

import type {
  ActiveMix,
  MaterialType,
  MixerSlot,
  MixerState,
} from "@/api/types"
import type { TierKey } from "@/assets/manifest"
import { MIXER_FX, MIXER_STATIONS, type Vec3 } from "../hearthLayout"
import { getPlaneGeometry } from "../materials/geometries"
import { PALETTE, TYPE_ACCENTS, UNKNOWN_ACCENT } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import {
  DEFAULT_TIER_LOOK,
  resolveTierLook,
  type TierLook,
} from "../materials/tierLooks"
import { Cauldron } from "./Cauldron"
import { Pedestal, stationBasicMaterial } from "./Pedestal"

// ── Pure state mapping (unit-tested) ─────────────────────────────────────────

/**
 * Fallback purchase prices used only when no server payload exists for a
 * locked slot (e.g. before the first `/api/mixers` response). Whenever the
 * server sends `purchase_cost`, that value always wins (HVR §9: server-driven).
 */
export const DEFAULT_MIXER_PRICES: Readonly<Record<MixerSlot, number | null>> =
  {
    1: null, // slot 1 is the starter mixer — never purchasable
    2: 800,
    3: 1600,
    4: 3200,
  }

/** Default bubble pool size for a mixing cauldron (design §7.5: ≤ 8). */
export const MIXER_BUBBLE_COUNT = 8

interface MixerVisualBase {
  readonly slot: MixerSlot
  /** Backend tier index (resolved look; 0 = woody for locked/unknown). */
  readonly tier: number
  /** Resolved tier art tokens (`woody` when unknown). */
  readonly look: TierLook
}

/** Locked / purchasable slot (never renders a cauldron). */
export interface LockedMixerVisual extends MixerVisualBase {
  readonly state: "locked"
  readonly locked: true
  readonly owned: false
  /** Purchase price (coins): server `purchase_cost`, else the fallback. */
  readonly price: number | null
  readonly tierKey: null
  readonly activeMix: null
  readonly readyUnnamed: false
}

/** Owned slot: idle, mixing, finishing or ready. */
export interface OwnedMixerVisual extends MixerVisualBase {
  readonly state: "idle" | "mixing" | "finishing" | "ready"
  readonly locked: false
  readonly owned: true
  readonly price: null
  /** Resolved backend tier key (never `null`; unknown keys resolve to woody). */
  readonly tierKey: TierKey
  readonly activeMix: ActiveMix | null
  /** Ready but the result is unnamed/unresolved → mystery vessel. */
  readonly readyUnnamed: boolean
}

/** Resolved, render-ready description of one mixer slot (discriminated by `locked`). */
export type MixerVisual = LockedMixerVisual | OwnedMixerVisual

/** Every visual state a mixer slot can be in (design §7.5). */
export type MixerVisualState = MixerVisual["state"]

/** Ready-result details a resolved mix can supply (all optional). */
export interface MixerResultInfo {
  materialName?: string | null
  /** `solid` | `gas` | `liquid` (backend `material_type`). */
  type?: MaterialType | "" | string | null
  /** 10×10 server logo grid (reserved for the Container decal). */
  logo?: string[][] | null
  materialId?: number | null
}

/** Options of {@link mixerVisualState}. */
export interface MixerVisualOptions {
  /** §7.5 finishing: server still `mixing` but local clock ≥ `ready_at`. */
  finishing?: boolean
  /** Resolved ready result — decides READY vs READY · NAME ME. */
  result?: MixerResultInfo | null
}

/**
 * A ready result is "known" only when both a positive `materialId` and a
 * non-empty `materialName` are available (backend zeroes both for unnamed
 * mixes). Anything else renders the mystery vessel + `READY · NAME ME`.
 */
export function isNamedResult(
  result: MixerResultInfo | null | undefined
): boolean {
  if (!result) return false
  const hasId =
    typeof result.materialId === "number" &&
    Number.isFinite(result.materialId) &&
    result.materialId > 0
  const hasName =
    typeof result.materialName === "string" && result.materialName.trim() !== ""
  return hasId && hasName
}

/** Accent colour for the placeholder result orb from `material_type`. */
export function resultAccentColor(type?: string | null): string {
  if (type === "solid" || type === "gas" || type === "liquid") {
    return TYPE_ACCENTS[type]
  }
  return UNKNOWN_ACCENT
}

function validPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null
}

/**
 * Maps server mixer state to the visual state of a slot (design §7.5):
 * - `mixer` absent → starter layout: slot 1 owned Woody idle, 2–4 locked
 *   with fallback prices;
 * - `!owned` → `locked` with `price = purchase_cost ?? fallback`;
 * - owned + no `active_mix` → `idle`;
 * - owned + `status: "ready"` → `ready` (`readyUnnamed` when no named result);
 * - owned + `status: "mixing"` → `finishing` when `options.finishing`, else
 *   `mixing`.
 */
export function mixerVisualState(
  mixer?: MixerState | null,
  slot: MixerSlot = 1,
  options: MixerVisualOptions = {}
): MixerVisual {
  const owned = mixer ? mixer.owned : slot === 1
  if (!owned) {
    const price =
      validPrice(mixer?.purchase_cost) ?? DEFAULT_MIXER_PRICES[slot] ?? null
    return {
      slot,
      state: "locked",
      locked: true,
      owned: false,
      price,
      tier: DEFAULT_TIER_LOOK.tier,
      tierKey: null,
      look: DEFAULT_TIER_LOOK,
      activeMix: null,
      readyUnnamed: false,
    }
  }

  const look = mixer
    ? resolveTierLook(mixer.tier, mixer.tier_key)
    : DEFAULT_TIER_LOOK
  const activeMix = mixer?.active_mix ?? null
  const state: MixerVisualState = !activeMix
    ? "idle"
    : activeMix.status === "ready"
      ? "ready"
      : options.finishing
        ? "finishing"
        : "mixing"
  const readyUnnamed = state === "ready" && !isNamedResult(options.result)
  return {
    slot,
    state,
    locked: false,
    owned: true,
    price: null,
    tier: look.tier,
    tierKey: look.key,
    look,
    activeMix,
    readyUnnamed,
  }
}

// ── Result placeholder (until a Container is supplied) ───────────────────────

let resultOrbGeometry: THREE.IcosahedronGeometry | null = null
function getResultOrbGeometry(): THREE.IcosahedronGeometry {
  if (!resultOrbGeometry) {
    resultOrbGeometry = new THREE.IcosahedronGeometry(MIXER_FX.resultRadius, 0)
    resultOrbGeometry.name = "mixer-result-orb"
  }
  return resultOrbGeometry
}

function ResultOrb({ named, accent }: { named: boolean; accent: string }) {
  const sparkle = useSprite("sparkle")
  const haloMaterial = stationBasicMaterial(
    named ? PALETTE.coinHighlight : PALETTE.glassBlue,
    {
      map: sparkle.texture,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }
  )
  return (
    <group name="mixer-result-placeholder">
      <mesh
        geometry={getResultOrbGeometry()}
        material={stationBasicMaterial(accent)}
      />
      <mesh
        geometry={getPlaneGeometry(1, 1)}
        position={[0, 0.02, -0.1]}
        scale={[0.56, 0.56, 1]}
        material={haloMaterial}
        renderOrder={2}
        frustumCulled={false}
      />
    </group>
  )
}

// ── MixerStation ─────────────────────────────────────────────────────────────

export interface MixerStationProps {
  /** Mixer slot 1..4. */
  slot: MixerSlot
  /** Server mixer entry for this slot (`null`/absent → starter fallback). */
  mixer?: MixerState | null
  /** Freezes every cosmetic loop (HVR §12). */
  reducedMotion?: boolean
  /** Selected mixer (Mixer card open): brighter pulsing floor ring. */
  selected?: boolean
  /** Ready-result details (decides known orb accent vs mystery orb). */
  result?: MixerResultInfo | null
  /** World position override (default `MIXER_STATIONS[slot].position`). */
  position?: [number, number, number]
  /** §7.5 finishing: brew settles, bubbles stop (from the local mix clock). */
  finishing?: boolean
  /**
   * Custom ready-result visual rendered at `mixerResultAnchor(slot)` (e.g.
   * FE-2d `<Container/>` + logo decal). Falls back to a glowing orb.
   */
  resultSlot?: ReactNode
  /** Alias of `resultSlot` (children composition). */
  children?: ReactNode
  /** Bubble pool size while mixing (clamped 1..14, default 8). */
  bubbleCount?: number
}

function toTuple(v: Vec3): [number, number, number] {
  return [v[0], v[1], v[2]]
}

/**
 * Renders one mixer station (locked pedestal or owned cauldron). Pure
 * presentational composition — see the module header.
 */
export function MixerStation({
  slot,
  mixer,
  reducedMotion = false,
  selected = false,
  result = null,
  position,
  finishing = false,
  resultSlot,
  children,
  bubbleCount = MIXER_BUBBLE_COUNT,
}: MixerStationProps) {
  const visual = useMemo(
    () => mixerVisualState(mixer, slot, { finishing, result }),
    [mixer, slot, finishing, result]
  )
  const root = position ?? toTuple(MIXER_STATIONS[slot].position)
  const customResult = resultSlot ?? children ?? null

  if (visual.locked) {
    return (
      <group position={root} name={`mixer-station-${slot}`}>
        <Pedestal slot={slot} locked price={visual.price} showLock />
      </group>
    )
  }

  const readyResult =
    visual.state === "ready"
      ? (customResult ?? (
          <ResultOrb
            named={!visual.readyUnnamed}
            accent={resultAccentColor(result?.type)}
          />
        ))
      : null

  return (
    <group position={root} name={`mixer-station-${slot}`}>
      {/* Owned slots keep the stone pedestal under the cauldron (§7.2). */}
      <Pedestal slot={slot} showLock={false} />
      <Cauldron
        tier={visual.tier}
        tierKey={visual.tierKey}
        state={visual.state}
        selected={selected}
        reducedMotion={reducedMotion}
        bubbleCount={bubbleCount}
        bubbleSeed={10 + slot}
      >
        {readyResult}
      </Cauldron>
    </group>
  )
}
