/**
 * Lantern — warm lantern fixture for the cozy hub (design 04 §7.2; HVR §2).
 *
 * One fixture = a warm `PointLight` (`#FFC66B`, intensity 8–12, distance 8,
 * decay 2), an emissive lantern body, an additive glow sprite (procedural
 * 32×32 radial canvas texture, cached module-wide) and an optional brass wall
 * bracket arm that runs horizontally at `mount.y` to the lantern. Draw calls
 * per lantern: arm (optional) + body + glow = 2–3; the light is free.
 *
 * Flicker: a deterministic multi-sine candle wobble (≈ ±7 %) driven in
 * `useFrame` through refs only — no React state, no randomness. Under
 * `reducedMotion` (or `flicker={false}`) the intensity and glow are constant.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import type { Vec3 } from "../anchors"
import { getBoxGeometry } from "../materials/geometries"
import { LIGHT_COLORS, PALETTE } from "../materials/palette"

const GLOW_OPACITY = 0.5
const GLOW_TEX_SIZE = 32
const ARM_THICKNESS = 0.08

let cachedGlowTexture: THREE.CanvasTexture | null | undefined

/**
 * Procedural radial glow sprite texture (amber core → transparent edge),
 * created lazily once. Returns `null` when 2D canvas is unavailable
 * (jsdom / SSR) — callers then skip the glow sprite.
 */
export function getLanternGlowTexture(): THREE.CanvasTexture | null {
  if (cachedGlowTexture !== undefined) return cachedGlowTexture
  cachedGlowTexture = null
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = GLOW_TEX_SIZE
  canvas.height = GLOW_TEX_SIZE
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  const half = GLOW_TEX_SIZE / 2
  const gradient = ctx.createRadialGradient(half, half, 0, half, half, half)
  gradient.addColorStop(0, "rgba(255, 224, 138, 0.95)")
  gradient.addColorStop(0.3, "rgba(255, 198, 107, 0.42)")
  gradient.addColorStop(0.65, "rgba(224, 138, 44, 0.12)")
  gradient.addColorStop(1, "rgba(224, 138, 44, 0)")
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, GLOW_TEX_SIZE, GLOW_TEX_SIZE)

  const texture = new THREE.CanvasTexture(canvas)
  texture.name = "procedural:lanternGlow"
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.needsUpdate = true
  cachedGlowTexture = texture
  return texture
}

/** Test helper: drop the cached glow texture so a fresh canvas can be built. */
export function resetLanternGlowTexture(): void {
  cachedGlowTexture?.dispose()
  cachedGlowTexture = undefined
}

export interface LanternProps {
  /** World position of the lantern body centre (light, body and glow). */
  position: Vec3
  /** Wall bracket mount; an arm is drawn horizontally at `mount.y` to the lantern. */
  mount?: Vec3
  /** Point light intensity (default 10; design 04 §7.2 uses 8–12). */
  intensity?: number
  /** Light / glow colour (default `LIGHT_COLORS.lantern` #FFC66B). */
  color?: string
  /** Point light falloff distance (default 8). */
  distance?: number
  /** Reduced motion: constant light, no flicker. */
  reducedMotion?: boolean
  /** Subtle candle flicker when motion is allowed (default true). */
  flicker?: boolean
  /** Glow sprite size in world units (default 1.6). */
  glowSize?: number
  /** Body width/depth in world units (default 0.3). */
  size?: number
  /** Body height in world units (default 0.42). */
  height?: number
}

export function Lantern({
  position,
  mount,
  intensity = 10,
  color = LIGHT_COLORS.lantern,
  distance = 8,
  reducedMotion = false,
  flicker = true,
  glowSize = 1.6,
  size = 0.3,
  height = 0.42,
}: LanternProps) {
  const lightRef = useRef<THREE.PointLight>(null)
  const glowMaterialRef = useRef<THREE.SpriteMaterial>(null)

  const bodyMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: PALETTE.coinHighlight,
        toneMapped: false,
      }),
    []
  )
  const armMaterial = useMemo(
    () =>
      new THREE.MeshLambertMaterial({
        color: PALETTE.brassGold,
        emissive: PALETTE.deepWood,
        emissiveIntensity: 0.25,
      }),
    []
  )
  useEffect(
    () => () => {
      bodyMaterial.dispose()
      armMaterial.dispose()
    },
    [bodyMaterial, armMaterial]
  )

  const glowTexture = getLanternGlowTexture()

  // Arm geometry/placement: horizontal bar at mount.y pointing at the lantern.
  const arm = useMemo(() => {
    if (!mount) return null
    const dx = position[0] - mount[0]
    const dz = position[2] - mount[2]
    const length = Math.hypot(dx, dz)
    if (length < 1e-3) return null
    return {
      length,
      x: mount[0] + dx / 2,
      y: mount[1],
      z: mount[2] + dz / 2,
      rotationY: Math.atan2(-dz, dx),
    }
  }, [mount, position])

  useFrame((state) => {
    const light = lightRef.current
    if (!light) return
    const glow = glowMaterialRef.current
    if (reducedMotion || !flicker) {
      if (light.intensity !== intensity) light.intensity = intensity
      if (glow && glow.opacity !== GLOW_OPACITY) glow.opacity = GLOW_OPACITY
      return
    }
    const t = state.clock.elapsedTime
    const wobble =
      Math.sin(t * 6.1) * 0.6 +
      Math.sin(t * 2.3 + 1.7) * 0.3 +
      Math.sin(t * 13.7 + 0.4) * 0.1
    light.intensity = intensity * (1 + 0.07 * wobble)
    if (glow) glow.opacity = GLOW_OPACITY + 0.06 * wobble
  })

  return (
    <group name="lantern">
      <pointLight
        ref={lightRef}
        position={[position[0], position[1], position[2]]}
        color={color}
        intensity={intensity}
        distance={distance}
        decay={2}
      />
      {arm ? (
        <mesh
          position={[arm.x, arm.y, arm.z]}
          rotation={[0, arm.rotationY, 0]}
          geometry={getBoxGeometry(
            arm.length + ARM_THICKNESS,
            ARM_THICKNESS,
            ARM_THICKNESS
          )}
          material={armMaterial}
        />
      ) : null}
      <mesh
        position={[position[0], position[1], position[2]]}
        geometry={getBoxGeometry(size, height, size)}
        material={bodyMaterial}
      />
      {glowTexture ? (
        <sprite
          position={[position[0], position[1], position[2]]}
          scale={[glowSize, glowSize, 1]}
        >
          <spriteMaterial
            ref={glowMaterialRef}
            map={glowTexture}
            color={color}
            transparent
            opacity={GLOW_OPACITY}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      ) : null}
    </group>
  )
}

export default Lantern
