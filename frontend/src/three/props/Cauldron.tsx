/**
 * Owned mixer cauldron (design 04 §7.2/§7.3/§7.5, HVR §4/§10, AM §5, C24).
 *
 * Tier look:
 * - when the tier's 128×128 sprite is loaded (`tier-01-woody` …
 *   `tier-08-rainbow-magician`), it is drawn on a nearest-filtered,
 *   alpha-tested plane aligned with the pedestal top face;
 * - otherwise (MinIO down / P1 tier not shipped) a low-poly procedural
 *   cauldron is built from shared cylinders: body in the tier tint, rim,
 *   brew disc in the state colour and one silhouette cue per tier (`staves`,
 *   `boulder`, `rivets`, `ring-handles`, `chevron`, `gem-winged`, `crystal`,
 *   `wizard-hat`) so tiers stay distinguishable in greyscale.
 *
 * States (`cauldronTokens`):
 * - `idle`: tier look at 90 % brightness, faint amber ember star, no bubbles;
 * - `mixing`: Potion Blue brew/glow + rising brew PointLight, bubble pool;
 * - `finishing` (§7.5): glow settles, bubbles stop, no gold pulse;
 * - `ready`: Brass Gold glow pulse (1.6 s ≥ 1.2 s), result floats above rim.
 *
 * Selection: floor ring around the pedestal — dim at rest, brighter + slow
 * pulse (1.6 s) when `selected`. Rainbow-magician rim/glow cycles `PALETTE_8`
 * at 1.6 Hz (≤ 2 Hz). Every animation is cosmetic, lives in `useFrame` refs
 * only (no state updates) and freezes to a static frame under reduced motion.
 */
import {
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { CAULDRON, MIXER_FX, MIXER_RING_Y } from "../hearthLayout"
import {
  getBoxGeometry,
  getCylinderGeometry,
  getPlaneGeometry,
} from "../materials/geometries"
import { LIGHT_COLORS, PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import {
  resolveTierLook,
  type TierLook,
  type TierCueId,
} from "../materials/tierLooks"
import { Bubbles, DEFAULT_BUBBLE_COUNT } from "./Bubbles"
import {
  PixelBlocks,
  stationBasicMaterial,
  stationLambertMaterial,
  type PixelBlock,
} from "./Pedestal"

/** Visual state of an owned cauldron (design 04 §7.5). */
export type CauldronState = "idle" | "mixing" | "finishing" | "ready"

/** Rainbow-magician rim/glow cycle rate (HVR §4: ≤ 2 Hz). */
export const RAINBOW_CYCLE_HZ = 1.6

/**
 * Floor ring around the pedestal (radius band in world units). The outer
 * radius equals `MIXER_DROP_RADIUS` (0.84) so the drop ring and the active
 * ring share one footprint around the 0.64 u pedestal base.
 */
export const CAULDRON_RING = { inner: 0.72, outer: 0.84 } as const

const READY_PULSE_PERIOD = 1.6 // s, ≥ 1.2 s (HVR §4)
const MIXING_PULSE_PERIOD = 0.9
const SELECTED_RING_PERIOD = 1.6
const RESULT_BOB_PERIOD = 1.8
const MIXING_LIGHT = 6
const FINISHING_LIGHT = 1.5
const READY_LIGHT = 5

/** Pure `{ colour, idle brightness, glow, light, animation }` for a state. */
export interface CauldronTokens {
  /** Additive sparkle-glow colour at the mouth. */
  readonly glowColor: string
  readonly glowOpacity: number
  /** Base scale of the 1×1 glow plane (pulses around it when animated). */
  readonly glowScale: number
  /** Procedural brew-disc colour. */
  readonly brewColor: string
  /** Point-light colour (`#38B6FF` mixing, gold ready, tier otherwise). */
  readonly lightColor: string
  /** True when the cauldron may bob / pulse / flash the light. */
  readonly animated: boolean
  /** True only while the bubble pool runs. */
  readonly bubbling: boolean
}

/** Resolves the state look tokens for a tier (pure, unit-tested). */
export function cauldronTokens(
  state: CauldronState,
  look: TierLook
): CauldronTokens {
  switch (state) {
    case "mixing":
      return {
        glowColor: LIGHT_COLORS.cauldronMixing,
        glowOpacity: 0.62,
        glowScale: 0.42,
        brewColor: LIGHT_COLORS.cauldronMixing,
        lightColor: LIGHT_COLORS.cauldronMixing,
        animated: true,
        bubbling: true,
      }
    case "finishing":
      return {
        glowColor: LIGHT_COLORS.cauldronMixing,
        glowOpacity: 0.4,
        glowScale: 0.3,
        brewColor: LIGHT_COLORS.cauldronMixing,
        lightColor: LIGHT_COLORS.cauldronMixing,
        animated: false,
        bubbling: false,
      }
    case "ready":
      return {
        glowColor: LIGHT_COLORS.cauldronReady,
        glowOpacity: 0.72,
        glowScale: 0.55,
        brewColor: look.liquid,
        lightColor: LIGHT_COLORS.cauldronReady,
        animated: true,
        bubbling: false,
      }
    case "idle":
    default:
      return {
        glowColor: PALETTE.amber,
        glowOpacity: 0.55,
        glowScale: 0.18,
        brewColor: scaleHexColor(look.liquid, 0.9),
        lightColor: look.glow,
        animated: false,
        bubbling: false,
      }
  }
}

/** Multiplies a `#rrggbb` colour by `factor` (clamped); non-hex passes through. */
export function scaleHexColor(hex: string, factor: number): string {
  const match = /^#([0-9a-fA-F]{6})$/.exec(hex)
  if (!match) return hex
  const value = Number.parseInt(match[1], 16)
  const channel = (shift: number) => {
    const n = Math.round(((value >> shift) & 0xff) * factor)
    return Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0")
  }
  return `#${channel(16)}${channel(8)}${channel(0)}`
}

// ── Module-level shared geometry (tiny, created once) ────────────────────────

let ringGeometry: THREE.RingGeometry | null = null
function getCauldronRingGeometry(): THREE.RingGeometry {
  if (!ringGeometry) {
    ringGeometry = new THREE.RingGeometry(
      CAULDRON_RING.inner,
      CAULDRON_RING.outer,
      24
    )
    ringGeometry.name = "cauldron-ring"
  }
  return ringGeometry
}

// ── Procedural cauldron silhouette & tier cues (HVR §4) ──────────────────────

/**
 * Procedural fallback silhouette: two stacked bowls bulge to 0.50 u radius at
 * the waist (y = 1.02) over a 0.28 u foot, then narrow to a 0.42 u shoulder
 * under the 0.54 u flared rim — reads as a round cauldron (not a cup) and
 * spans exactly `CAULDRON.baseY` (0.62) → `CAULDRON.mouthY` (1.46).
 */
export const CAULDRON_BELLY = {
  bottomY: CAULDRON.baseY,
  waistY: CAULDRON.baseY + 0.4,
  shoulderY: CAULDRON.baseY + 0.7,
  baseRadius: 0.28,
  waistRadius: 0.5,
  shoulderRadius: 0.42,
  rimTopRadius: 0.54,
  rimBottomRadius: 0.46,
  rimHeight: 0.14,
  brewRadius: 0.45,
} as const

/** Outer radius of the procedural belly at height `y` (world units). */
export function cauldronBellyRadius(y: number): number {
  const b = CAULDRON_BELLY
  if (y <= b.bottomY) return b.baseRadius
  if (y <= b.waistY) {
    const t = (y - b.bottomY) / (b.waistY - b.bottomY)
    return b.baseRadius + t * (b.waistRadius - b.baseRadius)
  }
  if (y <= b.shoulderY) {
    const t = (y - b.waistY) / (b.shoulderY - b.waistY)
    return b.waistRadius - t * (b.waistRadius - b.shoulderRadius)
  }
  return b.shoulderRadius
}

function cueBlocks(cueId: TierCueId): PixelBlock[] {
  // Front surface z of the belly at (x, y), lifted slightly proud of the hull.
  const z = (x: number, y: number, lift = 0.025) => {
    const r = cauldronBellyRadius(y)
    return Math.sqrt(Math.max(0.01, r * r - x * x)) + lift
  }
  switch (cueId) {
    case "staves": {
      // Three dark bark grooves running down the front of the woody tub.
      const blocks: PixelBlock[] = []
      for (const x of [-0.18, 0, 0.18]) {
        for (const y of [0.86, 1.12]) {
          blocks.push({ x, y, z: z(x, y), w: 0.05, h: 0.22, d: 0.03 })
        }
      }
      return blocks
    }
    case "rivets": {
      // Classic iron rivet row: 4 rivets across the upper belly.
      return [-0.27, -0.09, 0.09, 0.27].map((x) => ({
        x,
        y: 1.14,
        z: z(x, 1.14),
        w: 0.065,
        h: 0.065,
        d: 0.04,
      }))
    }
    case "chevron": {
      // Silver chevron band: a pixel «V» etched around the belly.
      const pattern = ["#...#", ".#.#.", "..#.."]
      const blocks: PixelBlock[] = []
      for (let r = 0; r < pattern.length; r++) {
        for (let c = 0; c < pattern[r].length; c++) {
          if (pattern[r][c] !== "#") continue
          const x = (c - 2) * 0.095
          const y = 1.0 - r * 0.07
          blocks.push({ x, y, z: z(x, y), w: 0.075, h: 0.06, d: 0.03 })
        }
      }
      return blocks
    }
    case "gem-winged":
      // Golden gem studs across the chest.
      return [-0.21, -0.07, 0.07, 0.21].map((x) => ({
        x,
        y: 1.16,
        z: z(x, 1.16),
        w: 0.06,
        h: 0.06,
        d: 0.04,
      }))
    case "wizard-hat":
      // Stars scattered around the rainbow magician's pot.
      return [
        { x: -0.42, y: 1.62, z: 0.18, w: 0.055, h: 0.055, d: 0.04 },
        { x: 0.46, y: 1.58, z: 0.16, w: 0.055, h: 0.055, d: 0.04 },
        { x: -0.3, y: 1.34, z: 0.46, w: 0.055, h: 0.055, d: 0.04 },
        { x: 0.32, y: 1.3, z: 0.44, w: 0.055, h: 0.055, d: 0.04 },
      ]
    default:
      return []
  }
}

function cueColor(cueId: TierCueId, look: TierLook): string {
  switch (cueId) {
    case "staves":
      return "#3A2214"
    case "rivets":
      return look.body[2] ?? look.tint
    case "gem-winged":
      return "#FF5A5F" // AM §5 golden gem accent
    case "wizard-hat":
      return PALETTE.coinHighlight
    default:
      return look.body[2] ?? look.tint
  }
}

function TierCue({
  look,
  rimRef,
  rimMaterial,
}: {
  look: TierLook
  rimRef: RefObject<THREE.Mesh | null>
  rimMaterial: THREE.Material | null
}) {
  const { cueId } = look
  const accent = look.body[2] ?? look.tint
  const trim = look.body[1] ?? look.tint
  const blocks = useMemo(
    () => (cueId === "boulder" || cueId === "crystal" ? [] : cueBlocks(cueId)),
    [cueId]
  )

  switch (cueId) {
    case "staves":
      // Woody: two rope bands, dark bark grooves, moss tuft on the rim.
      return (
        <group name="cue-staves">
          <mesh
            geometry={getCylinderGeometry(0.432, 0.432, 0.055, 12)}
            position={[0, 0.86, 0]}
            material={stationBasicMaterial("#D8BC92")}
          />
          <mesh
            geometry={getCylinderGeometry(0.495, 0.495, 0.055, 12)}
            position={[0, 1.08, 0]}
            material={stationBasicMaterial("#D8BC92")}
          />
          <PixelBlocks blocks={blocks} color={cueColor(cueId, look)} />
          <mesh
            geometry={getBoxGeometry(0.24, 0.07, 0.16)}
            position={[-0.34, CAULDRON.mouthY + 0.02, 0.28]}
            material={stationBasicMaterial(accent)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.06, 0.12)}
            position={[-0.22, CAULDRON.mouthY - 0.01, 0.36]}
            material={stationBasicMaterial(accent)}
          />
        </group>
      )
    case "boulder":
      // Rocky: chiselled boulder chunk + glowing rune inlay.
      return (
        <group name="cue-boulder">
          <mesh
            geometry={getBoxGeometry(0.3, 0.22, 0.18)}
            position={[0.2, 0.9, 0.42]}
            rotation={[0.2, 0.5, 0.35]}
            material={stationBasicMaterial(accent)}
          />
          <mesh
            geometry={getBoxGeometry(0.07, 0.18, 0.03)}
            position={[-0.12, 0.92, 0.445]}
            material={stationBasicMaterial(look.liquid)}
          />
        </group>
      )
    case "rivets":
      return <PixelBlocks blocks={blocks} color={cueColor(cueId, look)} />
    case "ring-handles":
      // Bronze: two ring handles + verdigris patina drip.
      return (
        <group name="cue-ring-handles">
          <mesh
            geometry={getCylinderGeometry(0.055, 0.055, 0.16, 8)}
            position={[-0.56, 1.35, 0]}
            rotation={[0, 0, Math.PI / 2]}
            material={stationBasicMaterial(trim)}
          />
          <mesh
            geometry={getCylinderGeometry(0.055, 0.055, 0.16, 8)}
            position={[0.56, 1.35, 0]}
            rotation={[0, 0, Math.PI / 2]}
            material={stationBasicMaterial(trim)}
          />
          <mesh
            geometry={getBoxGeometry(0.14, 0.14, 0.03)}
            position={[0.2, 1.25, 0.42]}
            material={stationBasicMaterial(accent)}
          />
        </group>
      )
    case "chevron":
      return <PixelBlocks blocks={blocks} color={cueColor(cueId, look)} />
    case "gem-winged":
      // Golden: winged handles + red gem studs.
      return (
        <group name="cue-gem-winged">
          <mesh
            geometry={getBoxGeometry(0.3, 0.12, 0.06)}
            position={[-0.5, 1.38, 0.14]}
            rotation={[0, 0, 0.55]}
            material={stationBasicMaterial(trim)}
          />
          <mesh
            geometry={getBoxGeometry(0.3, 0.12, 0.06)}
            position={[0.5, 1.38, 0.14]}
            rotation={[0, 0, -0.55]}
            material={stationBasicMaterial(trim)}
          />
          <PixelBlocks blocks={blocks} color={cueColor(cueId, look)} />
        </group>
      )
    case "crystal":
      // Diamond: the belly is a 6-sided prism (see ProceduralCauldron) + shards.
      return (
        <group name="cue-crystal">
          <mesh
            geometry={getBoxGeometry(0.1, 0.32, 0.08)}
            position={[-0.5, 1.12, 0.16]}
            rotation={[0, 0, 0.5]}
            material={stationBasicMaterial(accent)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.32, 0.08)}
            position={[0.5, 1.12, 0.16]}
            rotation={[0, 0, -0.5]}
            material={stationBasicMaterial(accent)}
          />
        </group>
      )
    case "wizard-hat":
      // Rainbow magician: brim + cone hat, stars, cycling rainbow rim strip.
      return (
        <group name="cue-wizard-hat">
          <mesh
            geometry={getCylinderGeometry(0.38, 0.42, 0.05, 8)}
            position={[0.04, 1.5, 0]}
            material={stationBasicMaterial(look.tint)}
          />
          <mesh
            geometry={getCylinderGeometry(0.02, 0.3, 0.52, 8)}
            position={[0.1, 1.77, 0]}
            rotation={[0, 0, -0.28]}
            material={stationBasicMaterial(look.tint)}
          />
          <mesh
            ref={rimRef}
            geometry={getCylinderGeometry(0.505, 0.472, 0.055, 12, 1, true)}
            position={[0, 1.35, 0]}
            material={rimMaterial ?? stationBasicMaterial(accent)}
          />
          <PixelBlocks blocks={blocks} color={cueColor(cueId, look)} />
        </group>
      )
    default:
      return null
  }
}

function ProceduralCauldron({
  look,
  brewColor,
  rimRef,
  rimMaterial,
}: {
  look: TierLook
  brewColor: string
  rimRef: RefObject<THREE.Mesh | null>
  rimMaterial: THREE.Material | null
}) {
  const faceted = look.cueId === "crystal"
  const bodyColor = faceted ? (look.body[1] ?? look.tint) : look.tint
  const trimColor = faceted ? look.tint : (look.body[1] ?? look.tint)
  const bodyMaterial = stationLambertMaterial(bodyColor, {
    emissive: bodyColor,
    emissiveIntensity: 0.32,
  })
  const trimMaterial = stationLambertMaterial(trimColor, {
    emissive: trimColor,
    emissiveIntensity: 0.3,
  })
  const b = CAULDRON_BELLY
  const bellySegments = faceted ? 6 : 12
  return (
    <group name="cauldron-procedural">
      {/* Lower bowl: foot 0.28 u → waist 0.50 u at y = 1.02. */}
      <mesh
        geometry={getCylinderGeometry(
          b.waistRadius,
          b.baseRadius,
          b.waistY - b.bottomY,
          bellySegments
        )}
        position={[0, (b.bottomY + b.waistY) / 2, 0]}
        material={bodyMaterial}
      />
      {/* Upper bowl: waist 0.50 u → shoulder 0.42 u at y = 1.32. */}
      <mesh
        geometry={getCylinderGeometry(
          b.shoulderRadius,
          b.waistRadius,
          b.shoulderY - b.waistY,
          bellySegments
        )}
        position={[0, (b.waistY + b.shoulderY) / 2, 0]}
        material={bodyMaterial}
      />
      {/* Flared rim 0.46 → 0.54 u, top at CAULDRON.mouthY (1.46). */}
      <mesh
        geometry={getCylinderGeometry(
          b.rimTopRadius,
          b.rimBottomRadius,
          b.rimHeight,
          12
        )}
        position={[0, CAULDRON.mouthY - b.rimHeight / 2, 0]}
        material={trimMaterial}
      />
      {/* Brew surface just below the rim lip. */}
      <mesh
        geometry={getCylinderGeometry(b.brewRadius, b.brewRadius, 0.025, 12)}
        position={[0, CAULDRON.mouthY - 0.0125, 0]}
        material={stationBasicMaterial(brewColor)}
      />
      <TierCue look={look} rimRef={rimRef} rimMaterial={rimMaterial} />
    </group>
  )
}

// ── Cauldron component ───────────────────────────────────────────────────────

export interface CauldronProps {
  /** Backend `tier` 0..7 (untrusted numbers fall back to woody). */
  tier: number | null | undefined
  /** Backend `tier_key` (wins over `tier` when known). */
  tierKey: string | null | undefined
  /** Visual state (§7.5). `finishing` is optional: brew settles, no bubbles. */
  state: CauldronState
  /** Brighter pulsing floor ring (parent tracks the selected mixer). */
  selected?: boolean
  /** Freezes every loop to a static frame (HVR §12). */
  reducedMotion?: boolean
  /** Root position override (default `[0, 0, 0]`). */
  position?: [number, number, number]
  /** Uniform scale (default 1). */
  scale?: number
  /** Bubble pool size while mixing, clamped 1..14 (default 8). */
  bubbleCount?: number
  /** Deterministic bubble layout seed. */
  bubbleSeed?: number
  /** Ready-result visual (Container/orb) shown floating above the rim. */
  children?: ReactNode
}

export function Cauldron({
  tier,
  tierKey,
  state,
  selected = false,
  reducedMotion = false,
  position = [0, 0, 0],
  scale = 1,
  bubbleCount = DEFAULT_BUBBLE_COUNT,
  bubbleSeed = 1,
  children,
}: CauldronProps) {
  const look = useMemo(() => resolveTierLook(tier, tierKey), [tier, tierKey])
  const tokens = useMemo(() => cauldronTokens(state, look), [state, look])
  const sprite = useSprite(look.assetId)
  const sparkle = useSprite("sparkle")
  const spriteTexture = sprite.texture
  const glowTexture = sparkle.texture

  const bodyRef = useRef<THREE.Group>(null)
  const glowRef = useRef<THREE.Mesh>(null)
  const ringRef = useRef<THREE.Mesh>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const resultRef = useRef<THREE.Group>(null)
  const rimRef = useRef<THREE.Mesh>(null)

  // Per-instance cycling materials (rainbow-magician only); disposed on change.
  const cycle = look.ringCycle
  const rainbowRim = useMemo(() => {
    if (!cycle) return null
    const mat = new THREE.MeshBasicMaterial({
      color: cycle[0],
      toneMapped: false,
    })
    mat.name = "station-rainbow-rim"
    return mat
  }, [cycle])
  const rainbowGlow = useMemo(() => {
    if (!cycle) return null
    const mat = new THREE.MeshBasicMaterial({
      color: cycle[0],
      map: glowTexture ?? null,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    mat.name = "station-rainbow-glow"
    return mat
  }, [cycle, glowTexture])
  useEffect(() => () => rainbowRim?.dispose(), [rainbowRim])
  useEffect(() => () => rainbowGlow?.dispose(), [rainbowGlow])

  // Materials (all cached/shared except the two rainbow instances above).
  const spriteMaterial = spriteTexture
    ? stationBasicMaterial("#ffffff", {
        map: spriteTexture,
        transparent: true,
        alphaTest: 0.5,
      })
    : null
  const glowMaterial =
    rainbowGlow ??
    stationBasicMaterial(tokens.glowColor, {
      map: glowTexture,
      transparent: true,
      opacity: tokens.glowOpacity,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  const ringColor = look.ring ?? cycle?.[0] ?? PALETTE.brassGold
  const ringMaterial = stationBasicMaterial(ringColor, {
    transparent: true,
    opacity: selected ? 0.95 : 0.35,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  })
  const ringGeometryForCauldron = getCauldronRingGeometry()

  useFrame(({ clock }) => {
    const t = clock.elapsedTime
    const animate = !reducedMotion

    // Body bob: gentle while mixing, slow while ready; none when idle/frozen.
    const body = bodyRef.current
    if (body) {
      body.position.y =
        animate && (state === "mixing" || state === "ready")
          ? Math.sin(
              (t * Math.PI * 2) /
                (state === "mixing" ? 1.1 : READY_PULSE_PERIOD)
            ) * 0.02
          : 0
    }

    // Glow star: ready pulse period 1.6 s (≥ 1.2 s), mixing 0.9 s.
    const glow = glowRef.current
    if (glow) {
      let s = tokens.glowScale
      if (animate && (state === "ready" || state === "mixing")) {
        const period =
          state === "ready" ? READY_PULSE_PERIOD : MIXING_PULSE_PERIOD
        const amount = state === "ready" ? 0.12 : 0.08
        s += (Math.sin((t * Math.PI * 2) / period) * 0.5 + 0.5) * amount
      }
      glow.scale.set(s, s, 1)
    }

    // Brew PointLight: blue while mixing, gold while ready, off when idle.
    const light = lightRef.current
    if (light) {
      const flicker = animate
        ? Math.sin((t * Math.PI * 2) / READY_PULSE_PERIOD) * 0.35
        : 0
      light.intensity =
        state === "mixing"
          ? MIXING_LIGHT + flicker
          : state === "finishing"
            ? FINISHING_LIGHT
            : state === "ready"
              ? READY_LIGHT + flicker
              : 0
    }

    // Floor ring: dim at rest, brighter + slow pulse when selected.
    const ring = ringRef.current
    if (ring) {
      const pulse =
        selected && animate
          ? (Math.sin((t * Math.PI * 2) / SELECTED_RING_PERIOD) * 0.5 + 0.5) *
            0.05
          : 0
      const s = (selected ? 1.03 : 0.98) + pulse
      ring.scale.set(s, s, 1)
    }

    // Rainbow-magician cycle (PALETTE_8, 1.6 Hz ≤ 2 Hz; static first swatch
    // under reduced motion). The rim strip cycles whenever motion is allowed;
    // the brew glow only cycles while actively mixing/ready (calm when idle
    // or finishing).
    if (cycle) {
      const index = animate
        ? Math.floor(t * RAINBOW_CYCLE_HZ) % cycle.length
        : 0
      if (rainbowRim) rainbowRim.color.set(cycle[index])
      if (rainbowGlow) {
        const glowCycles = animate && (state === "mixing" || state === "ready")
        rainbowGlow.color.set(glowCycles ? cycle[index] : tokens.glowColor)
      }
    }

    // Ready result: gentle float above the rim.
    const result = resultRef.current
    if (result) {
      result.position.y =
        MIXER_FX.resultFloatY +
        (animate && state === "ready"
          ? Math.sin((t * Math.PI * 2) / RESULT_BOB_PERIOD) * 0.05
          : 0)
    }
  })

  return (
    <group position={position} scale={scale}>
      {/* Floor ring around the pedestal (selection / active cue). */}
      <mesh
        ref={ringRef}
        geometry={ringGeometryForCauldron}
        position={[0, MIXER_RING_Y, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        material={ringMaterial}
        renderOrder={1}
        frustumCulled={false}
      />

      {/* Tier visual: sprite plane when the file is loaded, else procedural. */}
      <group ref={bodyRef}>
        {spriteTexture && spriteMaterial ? (
          <mesh
            geometry={getPlaneGeometry(1, 1)}
            position={[0, CAULDRON.spriteCenterY, 0]}
            scale={[CAULDRON.spriteSize, CAULDRON.spriteSize, 1]}
            material={spriteMaterial}
          />
        ) : (
          <ProceduralCauldron
            look={look}
            brewColor={tokens.brewColor}
            rimRef={rimRef}
            rimMaterial={rainbowRim}
          />
        )}
      </group>

      {/* Glow star at the brew mouth (ember / blue brew glow / gold ready). */}
      <mesh
        ref={glowRef}
        geometry={getPlaneGeometry(1, 1)}
        position={[0, CAULDRON.mouthY + 0.05, 0.14]}
        scale={[tokens.glowScale, tokens.glowScale, 1]}
        material={glowMaterial}
        renderOrder={3}
        frustumCulled={false}
      />

      {/* Brew light (design §7.2: #38B6FF mixing, gold ready, tier otherwise). */}
      <pointLight
        ref={lightRef}
        position={[0, CAULDRON.mouthY + 0.3, 0.2]}
        color={tokens.lightColor}
        intensity={0}
        distance={4.5}
        decay={2}
      />

      {/* Bubble pool: visible only while mixing && !reducedMotion. */}
      <Bubbles
        active={state === "mixing"}
        color={look.liquid}
        position={[0, MIXER_FX.bubbleSpawnY, 0]}
        count={bubbleCount}
        reducedMotion={reducedMotion}
        seed={bubbleSeed}
      />

      {/* Ready result floats above the rim. */}
      {children ? (
        <group ref={resultRef} position={[0, MIXER_FX.resultFloatY, 0]}>
          {children}
        </group>
      ) : null}
    </group>
  )
}
