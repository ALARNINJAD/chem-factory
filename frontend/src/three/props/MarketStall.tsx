/**
 * MarketStall — cozy striped-awning stall at `MARKET_STALL.ground` (design 04
 * §7.2, §9, C4; HVR §9; UX §3.1; AM §2.4).
 *
 * - Body: `marketStall` sprite (192×160 → 2.8 × 2.33 u plane facing +Z) when
 *   loaded; otherwise a procedural assembly (wood counter with drawers and
 *   brass knobs, two posts, sloped `awningStripes` canopy with amber hem, coin
 *   stacks and a counter crate) built from shared geometry + palette materials.
 * - Data cues (`stallCueState`, pure + unit-tested), all server-driven:
 *   - 10 stall spaces with a non-null `market_expansion_cost` → a small
 *     extension plank with a brass `+` glyph at `MARKET_STALL.extensionPlank`
 *     (no digits are baked — the DOM plate carries `+10 · {cost}`);
 *   - 20 spaces (expanded) → the plank is replaced by stacked stock crates;
 *   - up to two listing crates in front of the counter carry the listing's
 *     10×10 `LogoDecal` on the crate logo window (AM §2.4 `(14, 16, 20, 20)`).
 * - `selected` (Market layer open) adds a static additive amber wash; nothing
 *   here animates, so the stall is identical under reduced motion. No text,
 *   no pointer handlers, no physics; nothing shared is disposed.
 */
import { useMemo } from "react"
import * as THREE from "three"

import type { NormalizedMarketExport } from "@/api/endpoints"
import type { MarketExport, MarketListing } from "@/api/types"
import { MARKET_STALL, type Vec3 } from "../anchors"
import { LogoDecal } from "../logos/LogoDecal"
import {
  getBoxGeometry,
  getCylinderGeometry,
  getPlaneGeometry,
} from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { getLanternGlowTexture } from "./Lantern"
import { stationBasicMaterial, stationLambertMaterial } from "./Pedestal"

// ── Layout constants ─────────────────────────────────────────────────────────

/** 192×160 `marketStall` sprite on a 2.8 u wide plane (aspect preserved). */
export const STALL_SPRITE = {
  width: MARKET_STALL.width,
  height: MARKET_STALL.width * (160 / 192),
  centerY: (MARKET_STALL.width * (160 / 192)) / 2,
  z: 0.02,
} as const

/** Stock crate edge (world units; 48×48 `crate` sprite at the same aspect). */
export const STALL_CRATE_SIZE = 0.5
/** `crate.png` pixel size and its 20×20 logo window (AM §2.4). */
export const CRATE_SPRITE_PX = 48
export const CRATE_LOGO_RECT = { x: 14, y: 16, width: 20, height: 20 } as const

/** Max listing crates shown in front of the counter (draw-call budget). */
export const STALL_MAX_LISTING_CRATES = 2
/**
 * Listing crate floor positions, stall-local (world = ground + local:
 * ≈ (2.85, 0.25, −1.65) and (3.05, 0.25, −1.4)). They sit at the stall's
 * front-left corner, clear of the stall drop-zone ring (x ≥ 3.36) and of the
 * robot lane (pickup at x ≥ 4.0).
 */
export const STALL_LISTING_CRATES: readonly Vec3[] = [
  [-1.35, STALL_CRATE_SIZE / 2, 0.75],
  [-1.15, STALL_CRATE_SIZE / 2, 1.0],
]
/** Expanded-stall (20 spaces) stock crates, stall-local. */
export const STALL_EXPANDED_CRATES: readonly Vec3[] = [
  [1.55, STALL_CRATE_SIZE / 2, 0.55],
  [1.55, STALL_CRATE_SIZE / 2 + STALL_CRATE_SIZE * 0.96, 0.55],
]
/** Default stall capacity when no market payload is available (C4). */
export const STALL_BASE_SPACES = 10

// ── Pure data cue mapping (unit-tested) ──────────────────────────────────────

/** Visual cues derived from the market export (all server-driven). */
export interface StallCueState {
  readonly spacesTotal: number
  /** `market_slots_total > 10` → expanded stall (crates instead of plank). */
  readonly expanded: boolean
  /** Plank visible only while not expanded and a numeric expansion cost exists. */
  readonly showPlank: boolean
  /** Listing crates to draw (first `maxListingCrates` rows). */
  readonly listings: readonly MarketListing[]
}

/**
 * Maps a market export to the stall's visual cues:
 * - missing payload → 10 spaces, no plank (cost unknown — never invent one),
 *   no crates;
 * - 10 spaces + numeric cost → extension plank;
 * - `market_slots_total > 10` → expanded (stacked crates, no plank, even if a
 *   stale cost is present); `market_expansion_cost: null` never shows a plank.
 */
export function stallCueState(
  market: MarketExport | NormalizedMarketExport | null | undefined,
  maxListingCrates: number = STALL_MAX_LISTING_CRATES
): StallCueState {
  const spacesTotal =
    market &&
    Number.isFinite(market.market_slots_total) &&
    market.market_slots_total > 0
      ? market.market_slots_total
      : STALL_BASE_SPACES
  const expanded = spacesTotal > STALL_BASE_SPACES
  const cost = market?.market_expansion_cost
  const showPlank =
    !expanded && typeof cost === "number" && Number.isFinite(cost) && cost >= 0
  const limit = Number.isFinite(maxListingCrates)
    ? Math.max(0, Math.floor(maxListingCrates))
    : STALL_MAX_LISTING_CRATES
  const listings = (market?.market_list ?? []).slice(0, limit)
  return { spacesTotal, expanded, showPlank, listings }
}

// ── Sub-components ───────────────────────────────────────────────────────────

function StallCrate({
  position,
  listing = null,
}: {
  position: Vec3
  listing?: MarketListing | null
}) {
  const crate = useSprite("crate")
  const size = STALL_CRATE_SIZE
  const logoScale = (CRATE_LOGO_RECT.width / CRATE_SPRITE_PX) * size
  const logoY =
    (0.5 - (CRATE_LOGO_RECT.y + CRATE_LOGO_RECT.height / 2) / CRATE_SPRITE_PX) *
    size
  const logoZ = crate.texture ? 0.008 : size * 0.4 + 0.008

  return (
    <group
      position={[position[0], position[1], position[2]]}
      name={listing ? `stall-crate-${listing.id}` : "stall-crate"}
    >
      {crate.texture ? (
        <mesh
          geometry={getPlaneGeometry(size, size)}
          material={stationBasicMaterial("#ffffff", {
            map: crate.texture,
            transparent: true,
            alphaTest: 0.5,
          })}
          name="stall-crate-sprite"
        />
      ) : (
        <group name="stall-crate-fallback">
          <mesh
            geometry={getBoxGeometry(size, size * 0.84, size * 0.8)}
            position={[0, -size * 0.06, 0]}
            material={stationLambertMaterial("#8C5A2E")}
          />
          <mesh
            geometry={getBoxGeometry(size * 1.04, size * 0.14, size * 0.86)}
            position={[0, size * 0.3, 0]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
        </group>
      )}
      {listing ? (
        <LogoDecal
          logo={listing.material_logo}
          materialId={listing.material_id}
          type={listing.material_type}
          position={[0, logoY, logoZ]}
          scale={logoScale}
          renderOrder={3}
        />
      ) : null}
    </group>
  )
}

function ExtensionPlank({ position }: { position: Vec3 }) {
  return (
    <group
      position={[position[0], position[1], position[2]]}
      name="stall-extension-plank"
    >
      <mesh
        geometry={getBoxGeometry(0.8, 0.36, 0.07)}
        material={stationLambertMaterial(PALETTE.oakBrown)}
      />
      <mesh
        geometry={getPlaneGeometry(0.68, 0.24)}
        position={[0, 0, 0.04]}
        material={stationLambertMaterial(PALETTE.deepWood)}
      />
      {/* Brass "+" glyph (expansion cue; digits live on the DOM plate). */}
      <mesh
        geometry={getPlaneGeometry(0.16, 0.045)}
        position={[-0.16, 0, 0.046]}
        material={stationBasicMaterial(PALETTE.brassGold)}
      />
      <mesh
        geometry={getPlaneGeometry(0.045, 0.16)}
        position={[-0.16, 0, 0.046]}
        material={stationBasicMaterial(PALETTE.brassGold)}
      />
      {/* Post down to the floor (plank centre y = 0.85). */}
      <mesh
        geometry={getBoxGeometry(0.06, 0.84, 0.06)}
        position={[-0.3, -0.42, -0.03]}
        material={stationLambertMaterial(PALETTE.deepWood)}
      />
    </group>
  )
}

function FallbackStall() {
  const awning = useSprite("awningStripes")
  const wood = useSprite("shelfWood")

  const woodBody: THREE.Material = wood.texture
    ? stationLambertMaterial("#ffffff", {
        map: wood.texture,
        emissive: PALETTE.deepWood,
        emissiveIntensity: 0.25,
      })
    : stationLambertMaterial(PALETTE.oakBrown)
  const awningMaterial: THREE.Material = awning.texture
    ? stationLambertMaterial("#ffffff", {
        map: awning.texture,
        emissive: PALETTE.amber,
        emissiveIntensity: 0.22,
      })
    : stationLambertMaterial(PALETTE.amber)
  const dark = stationLambertMaterial(PALETTE.deepWood)
  const oak = stationLambertMaterial(PALETTE.oakBrown)
  const amber = stationLambertMaterial(PALETTE.amber)
  const brass = stationLambertMaterial(PALETTE.brassGold, {
    emissive: PALETTE.amber,
    emissiveIntensity: 0.3,
  })
  const coinTop = stationBasicMaterial(PALETTE.coinHighlight)

  return (
    <group name="market-stall-fallback">
      {/* Counter body, top and drawers with brass knobs. */}
      <mesh
        geometry={getBoxGeometry(
          MARKET_STALL.width,
          MARKET_STALL.counterHeight,
          0.9
        )}
        position={[0, MARKET_STALL.counterHeight / 2, 0.1]}
        material={woodBody}
      />
      <mesh
        geometry={getBoxGeometry(MARKET_STALL.width + 0.16, 0.1, 1.0)}
        position={[0, MARKET_STALL.counterHeight + 0.05, 0.1]}
        material={dark}
      />
      {[-0.68, 0.68].map((x) => (
        <group key={`drawer-${x}`}>
          <mesh
            geometry={getBoxGeometry(0.72, 0.42, 0.04)}
            position={[x, 0.62, 0.56]}
            material={oak}
          />
          <mesh
            geometry={getCylinderGeometry(0.045, 0.045, 0.05, 8)}
            position={[x, 0.62, 0.6]}
            rotation={[Math.PI / 2, 0, 0]}
            material={brass}
          />
        </group>
      ))}

      {/* Posts + sloped striped awning (front edge lower) with amber hem. */}
      {[-1.28, 1.28].map((x) => (
        <mesh
          key={`post-${x}`}
          geometry={getBoxGeometry(0.14, MARKET_STALL.awningHeight, 0.14)}
          position={[x, MARKET_STALL.awningHeight / 2, -0.35]}
          material={dark}
        />
      ))}
      <mesh
        geometry={getBoxGeometry(3.0, 0.08, 1.5)}
        position={[0, 2.78, -0.02]}
        rotation={[0.28, 0, 0]}
        material={awningMaterial}
      />
      <mesh
        geometry={getBoxGeometry(3.0, 0.14, 0.05)}
        position={[0, 2.5, 0.72]}
        material={amber}
      />
      <mesh
        geometry={getBoxGeometry(3.0, 0.04, 0.06)}
        position={[0, 2.585, 0.71]}
        material={brass}
      />

      {/* Counter dressing: crate + coin stacks (brass bodies, bright tops). */}
      <mesh
        geometry={getBoxGeometry(0.42, 0.42, 0.42)}
        position={[-0.8, 1.46, 0.15]}
        material={oak}
      />
      <mesh
        geometry={getBoxGeometry(0.46, 0.08, 0.46)}
        position={[-0.8, 1.67, 0.15]}
        material={dark}
      />
      {[
        [0.78, 1.275, 0.3],
        [0.98, 1.275, 0.24],
        [0.98, 1.325, 0.24],
      ].map(([x, y, z], index) => (
        <mesh
          key={`coins-${index}`}
          geometry={getCylinderGeometry(0.095, 0.095, 0.05, 8)}
          position={[x, y, z]}
          material={index === 2 ? coinTop : brass}
        />
      ))}
    </group>
  )
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link MarketStall}. */
export interface MarketStallProps {
  /** Market export (drives the expansion plank / stacked crates / listing crates). */
  market?: MarketExport | NormalizedMarketExport | null
  /** World ground position override (default `MARKET_STALL.ground`). */
  position?: Vec3
  /**
   * Accepted for API symmetry with the other hub props: every stall visual is
   * static, so it is identical under reduced motion.
   */
  reducedMotion?: boolean
  /** Market layer open: static additive amber wash over the stall. */
  selected?: boolean
}

/**
 * Market stall: sprite or procedural striped-awning stand + data-driven plank,
 * stock crates and listing crates with logo decals. No text, no interaction.
 */
export function MarketStall({
  market,
  position,
  selected = false,
}: MarketStallProps) {
  const stallSprite = useSprite("marketStall")
  const cues = useMemo(() => stallCueState(market), [market])
  const glowTexture = selected ? getLanternGlowTexture() : null
  const origin = position ?? MARKET_STALL.ground
  const plankLocal: Vec3 = [
    MARKET_STALL.extensionPlank[0] - MARKET_STALL.ground[0],
    MARKET_STALL.extensionPlank[1],
    MARKET_STALL.extensionPlank[2] - MARKET_STALL.ground[2],
  ]

  return (
    <group name="market-stall" position={[origin[0], origin[1], origin[2]]}>
      {stallSprite.texture ? (
        <mesh
          geometry={getPlaneGeometry(STALL_SPRITE.width, STALL_SPRITE.height)}
          position={[0, STALL_SPRITE.centerY, STALL_SPRITE.z]}
          material={stationBasicMaterial("#ffffff", {
            map: stallSprite.texture,
            transparent: true,
            alphaTest: 0.5,
          })}
          name="market-stall-sprite"
        />
      ) : (
        <FallbackStall />
      )}

      {cues.listings.map((listing, index) => (
        <StallCrate
          key={`listing-${listing.id}`}
          position={STALL_LISTING_CRATES[index]}
          listing={listing}
        />
      ))}

      {cues.showPlank ? <ExtensionPlank position={plankLocal} /> : null}

      {cues.expanded
        ? STALL_EXPANDED_CRATES.map((crate, index) => (
            <StallCrate key={`expanded-${index}`} position={crate} />
          ))
        : null}

      {selected && glowTexture ? (
        <mesh
          geometry={getPlaneGeometry(2.6, 1.9)}
          position={[0, 1.75, 0.9]}
          material={stationBasicMaterial(PALETTE.amber, {
            map: glowTexture,
            transparent: true,
            opacity: 0.3,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
          })}
          renderOrder={4}
          name="market-selected-glow"
        />
      ) : null}
    </group>
  )
}
