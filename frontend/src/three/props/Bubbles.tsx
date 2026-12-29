/**
 * Cauldron bubble pool (design 04 §7.2/§7.5, HVR §4, AM §2.8).
 *
 * A single `THREE.Points` object draws the whole pool (one draw call, ≤ 14
 * bubbles, default 8 per design 04 §7.2/§7.5) using the `bubble` sprite as a
 * tinted point texture with its procedural 8×8 circle fallback. Positions are
 * seeded (mulberry32) and stepped at 6 fps while `active && !reducedMotion`;
 * there is no physics, no React state per frame and the pool is hidden
 * (frozen) whenever the cauldron is not mixing or motion is reduced.
 */
import { useEffect, useLayoutEffect, useMemo } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { MIXER_FX } from "../hearthLayout"
import { mulberry32 } from "../materials/textures"
import { useSprite } from "../materials/spriteLoader"

/** Stepped bubble frame rate (HVR §4 / design §7.2: 6 fps). */
export const BUBBLES_FPS = 6

/** Default pool size for a mixing cauldron (design 04 §7.5: ≤ 8). */
export const DEFAULT_BUBBLE_COUNT = 8

/** Hard cap of the pool (HVR §4: ≤ 14 bubbles; brief: ≤ 16 pooled). */
export const MAX_BUBBLES = 14

/**
 * `PointsMaterial.size` for a ~0.13 world-unit bubble under the hub camera
 * (`fov 32`). With size attenuation `gl_PointSize = size / tan(fov / 2)` per
 * world unit, so 0.45 ≈ 0.13 u.
 */
export const BUBBLE_POINT_SIZE = 0.45

/** Clamp a requested pool size into `1..MAX_BUBBLES` (default 8). */
export function clampBubbleCount(count: number | null | undefined): number {
  if (count === null || count === undefined || !Number.isFinite(count)) {
    return DEFAULT_BUBBLE_COUNT
  }
  return Math.min(MAX_BUBBLES, Math.max(1, Math.trunc(count)))
}

/** Deterministic per-bubble parameters. */
export interface BubbleSeed {
  /** Start offset within the rise cycle, 0..1. */
  readonly phase: number
  /** Unit-disc spawn offset (x, z) before spread scaling. */
  readonly x: number
  readonly z: number
  /** Rise-speed multiplier (0.75..1.25). */
  readonly rate: number
  /** Horizontal wobble phase (radians). */
  readonly wobblePhase: number
  /** Horizontal wobble amplitude in world units. */
  readonly wobbleAmp: number
}

/** World-space bubble offset from the mouth centre at time `t` (seconds). */
export interface BubblePoint {
  readonly x: number
  readonly y: number
  readonly z: number
}

const TAU = Math.PI * 2

/**
 * Builds `count` deterministic bubble seeds for `seed` (same seed →
 * byte-identical layout). Phases are evenly staggered so the pool never
 * spawns in one clump.
 */
export function createBubbleSeeds(
  count: number,
  seed = 1
): readonly BubbleSeed[] {
  const n = clampBubbleCount(count)
  const rand = mulberry32((Math.trunc(seed) ^ 0x9e3779b9) >>> 0)
  const seeds: BubbleSeed[] = []
  for (let i = 0; i < n; i++) {
    const angle = rand() * TAU
    // sqrt for a uniform disc, z squashed into the isometric mouth ellipse.
    const radius = Math.sqrt(rand())
    seeds.push({
      phase: ((i + rand()) / n) % 1,
      x: Math.cos(angle) * radius,
      z: Math.sin(angle) * radius * 0.55,
      rate: 0.75 + rand() * 0.5,
      wobblePhase: rand() * TAU,
      wobbleAmp: 0.025 + rand() * 0.03,
    })
  }
  return seeds
}

/**
 * Pure bubble position at time `t`: rises from the brew surface (0) to
 * `rise` over one cycle while drifting outward and wobbling horizontally.
 */
export function bubblePointAt(
  seed: BubbleSeed,
  t: number,
  rise: number = MIXER_FX.bubbleRise,
  spread: number = MIXER_FX.bubbleSpread
): BubblePoint {
  const cycle = t * seed.rate
  const u = (((cycle + seed.phase) % 1) + 1) % 1
  const grow = 0.55 + 0.45 * u
  const wobble = Math.sin(t * 4 + seed.wobblePhase) * seed.wobbleAmp * u
  return {
    x: seed.x * spread * grow + wobble,
    y: u * rise,
    z: seed.z * spread * grow,
  }
}

/** Writes every seed's position at time `t` into a flat xyz buffer. */
export function writeBubblePositions(
  out: Float32Array,
  seeds: readonly BubbleSeed[],
  t: number,
  rise: number = MIXER_FX.bubbleRise,
  spread: number = MIXER_FX.bubbleSpread
): void {
  const n = Math.min(seeds.length, Math.floor(out.length / 3))
  for (let i = 0; i < n; i++) {
    const p = bubblePointAt(seeds[i], t, rise, spread)
    out[i * 3] = p.x
    out[i * 3 + 1] = p.y
    out[i * 3 + 2] = p.z
  }
}

/** Props of {@link Bubbles}. */
export interface BubblesProps {
  /** True only while the cauldron is mixing; otherwise the pool is hidden. */
  active: boolean
  /** Bubble tint (tier liquid colour, e.g. `#38B6FF`). */
  color: string
  /** Spawn centre in parent-local space (default `[0, mouthY, 0]`). */
  position?: [number, number, number]
  /** Pool size, clamped to 1..14 (default 8). */
  count?: number
  /** Freezes the pool (hidden static frame) when true. */
  reducedMotion?: boolean
  /** Deterministic layout seed. */
  seed?: number
  /** Rise height in world units. */
  rise?: number
  /** Spawn spread radius in world units. */
  spread?: number
}

/**
 * Cosmetic bubble pool. Renders nothing visible unless `active` and motion is
 * allowed; animation lives entirely in `useFrame` (refs + buffer attribute).
 */
export function Bubbles({
  active,
  color,
  position = [0, MIXER_FX.bubbleSpawnY, 0],
  count,
  reducedMotion = false,
  seed = 1,
  rise = MIXER_FX.bubbleRise,
  spread = MIXER_FX.bubbleSpread,
}: BubblesProps) {
  const running = active && !reducedMotion
  const poolSize = clampBubbleCount(count)
  const bubble = useSprite("bubble")
  const bubbleTexture = bubble.texture

  const seeds = useMemo(
    () => createBubbleSeeds(poolSize, seed),
    [poolSize, seed]
  )

  const geometry = useMemo(() => {
    const buffer = new Float32Array(poolSize * 3)
    writeBubblePositions(buffer, seeds, 0, rise, spread)
    const attr = new THREE.BufferAttribute(buffer, 3)
    attr.setUsage(THREE.DynamicDrawUsage)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute("position", attr)
    geo.name = "station-bubbles"
    return geo
  }, [poolSize, seeds, rise, spread])

  const material = useMemo(() => {
    const mat = new THREE.PointsMaterial({
      color,
      map: bubbleTexture ?? null,
      size: BUBBLE_POINT_SIZE,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      alphaTest: 0.35,
      depthWrite: false,
      toneMapped: false,
    })
    mat.name = "station-bubbles"
    return mat
  }, [color, bubbleTexture])

  // Dispose the per-pool geometry/material when the pool is rebuilt/unmounted.
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])

  // Keep a valid deterministic pose on screen if `running` starts/ends.
  useLayoutEffect(() => {
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute
    writeBubblePositions(attr.array as Float32Array, seeds, 0, rise, spread)
    attr.needsUpdate = true
  }, [geometry, seeds, rise, spread])

  useFrame(({ clock }) => {
    if (!running) return
    // 6 fps stepped rise (pixel-art cadence); no state updates.
    const t = Math.floor(clock.elapsedTime * BUBBLES_FPS) / BUBBLES_FPS
    const attr = geometry.getAttribute("position") as THREE.BufferAttribute
    writeBubblePositions(attr.array as Float32Array, seeds, t, rise, spread)
    attr.needsUpdate = true
  })

  return (
    <points
      geometry={geometry}
      material={material}
      position={position}
      visible={running}
      frustumCulled={false}
    />
  )
}
