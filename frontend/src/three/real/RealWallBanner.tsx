/**
 * RealWallBanner — hanging cloth banner + carved "CHEM FACTORY" sign on the
 * back wall (anchors `WALL_BANNER.center` / `WALL_BANNER.sign`).
 *
 * - Cloth: real subdivided `PlaneGeometry` (2.2 × 1.9) with the
 *   `banner_cloth` twill texture (PBR, double-sided), a gentle per-vertex
 *   wave + pendulum sway around the top rod (frozen under `reducedMotion`).
 *   Gold hem bands frame the cloth; the centre stays clean because the DOM
 *   `BannerPlaque` overlays the player name / level / XP there.
 * - Rod: walnut cylinder with brass finials, wall brackets and hanger rings.
 * - Sign: 3D walnut board with an oak inset panel, brass trim and a
 *   high-resolution antialiased CanvasTexture wordmark (“CHEM FACTORY” in a
 *   gold serif display face — never a pixel font), tinted by the scene lights.
 *
 * No sprites, no baked player text.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { WALL_BANNER } from "../anchors"
import { useRealTexture } from "./realAssets"
import { BANNER_HIT_BOX } from "./realHitVolumes"
import { sharedRealMaterial } from "./realMaterials"

/** Gentle sway budget (radians + period); static under reduced motion. */
export const REAL_BANNER_SWAY = {
  amplitudeRad: 0.02,
  tiltAmplitudeRad: 0.012,
  periodSeconds: 4.6,
  /** Vertex wave amplitude towards the free bottom edge (world units). */
  waveAmplitude: 0.05,
} as const

/** Sign centre relative to the cloth centre (`WALL_BANNER.sign − center`). */
export const REAL_BANNER_SIGN_OFFSET: readonly [number, number, number] = [
  WALL_BANNER.sign.center[0] - WALL_BANNER.center[0],
  WALL_BANNER.sign.center[1] - WALL_BANNER.center[1],
  WALL_BANNER.sign.center[2] - WALL_BANNER.center[2],
]

/** Wordmark text baked onto the carved sign. */
export const BANNER_SIGN_TEXT = "CHEM FACTORY"

// ── Antialiased serif wordmark texture ───────────────────────────────────────

let cachedSignTexture: THREE.CanvasTexture | null | undefined

/** Builds (once) the gold serif “CHEM FACTORY” sign texture, or `null` in SSR. */
export function getBannerSignTexture(): THREE.CanvasTexture | null {
  if (cachedSignTexture !== undefined) return cachedSignTexture
  cachedSignTexture = null
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = 1024
  canvas.height = 256
  const ctx = canvas.getContext("2d")
  if (!ctx) return null

  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  const letterSpacing = ctx as CanvasRenderingContext2D & {
    letterSpacing?: string
  }
  if ("letterSpacing" in letterSpacing) letterSpacing.letterSpacing = "8px"

  const stack =
    '"Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, "Times New Roman", serif'
  let fontSize = 118
  const setFont = () => {
    ctx.font = `700 ${fontSize}px ${stack}`
  }
  setFont()
  const maxWidth = 880
  while (fontSize > 64 && ctx.measureText(BANNER_SIGN_TEXT).width > maxWidth) {
    fontSize -= 4
    setFont()
  }

  const cx = canvas.width / 2
  const cy = canvas.height / 2 + 4

  // Deep carved shadow.
  ctx.fillStyle = "rgba(24, 12, 4, 0.85)"
  ctx.fillText(BANNER_SIGN_TEXT, cx + 4, cy + 6)

  // Dark outline behind the gold leaf.
  ctx.lineJoin = "round"
  ctx.lineWidth = 14
  ctx.strokeStyle = "#3a1f0c"
  ctx.strokeText(BANNER_SIGN_TEXT, cx, cy)

  // Gold leaf gradient.
  const gold = ctx.createLinearGradient(0, cy - 62, 0, cy + 62)
  gold.addColorStop(0, "#fff3c4")
  gold.addColorStop(0.38, "#f6cf7c")
  gold.addColorStop(0.62, "#dfa445")
  gold.addColorStop(1, "#a86a1e")
  ctx.fillStyle = gold
  ctx.fillText(BANNER_SIGN_TEXT, cx, cy)

  // Soft highlight sweep on the upper third.
  const sheen = ctx.createLinearGradient(0, cy - 58, 0, cy - 6)
  sheen.addColorStop(0, "rgba(255, 252, 232, 0.55)")
  sheen.addColorStop(1, "rgba(255, 252, 232, 0)")
  ctx.fillStyle = sheen
  ctx.fillText(BANNER_SIGN_TEXT, cx, cy)

  // Ornamental rule + diamond under the wordmark.
  ctx.strokeStyle = "#e2b05c"
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.moveTo(cx - 300, cy + 78)
  ctx.lineTo(cx - 26, cy + 78)
  ctx.moveTo(cx + 26, cy + 78)
  ctx.lineTo(cx + 300, cy + 78)
  ctx.stroke()
  ctx.fillStyle = "#f2c873"
  ctx.beginPath()
  ctx.moveTo(cx, cy + 66)
  ctx.lineTo(cx + 14, cy + 78)
  ctx.lineTo(cx, cy + 90)
  ctx.lineTo(cx - 14, cy + 78)
  ctx.closePath()
  ctx.fill()

  const texture = new THREE.CanvasTexture(canvas)
  texture.name = "real:banner-sign"
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 4
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.needsUpdate = true
  cachedSignTexture = texture
  return texture
}

/** Test helper: drop the cached sign texture. */
export function resetBannerSignTexture(): void {
  cachedSignTexture?.dispose()
  cachedSignTexture = undefined
}

// ── Component ────────────────────────────────────────────────────────────────

export interface RealWallBannerProps {
  /** Cloth centre override (default `WALL_BANNER.center`); sign follows. */
  position?: readonly [number, number, number]
  /** Freezes sway + cloth wave. */
  reducedMotion?: boolean
  /** World-click handler (no-menu interaction layer): open banner close-up. */
  onSelect?: () => void
}

/** Real-3D wall banner + carved sign. Purely decorative (except onSelect). */
export function RealWallBanner({
  position,
  reducedMotion = false,
  onSelect,
}: RealWallBannerProps) {
  const clothTexture = useRealTexture("banner_cloth")
  const signTexture = useMemo(() => getBannerSignTexture(), [])

  // Cloth geometry with saved rest positions for the per-vertex wave.
  const cloth = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(WALL_BANNER.width, WALL_BANNER.height, 16, 12)
    geometry.name = "real-banner-cloth"
    const base = Float32Array.from(
      geometry.getAttribute("position").array as Float32Array
    )
    return { geometry, base }
  }, [])
  useEffect(() => () => cloth.geometry.dispose(), [cloth])

  const clothMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-banner-cloth",
        color: clothTexture ? "#9a98b8" : "#1f3a40",
        map: clothTexture ?? null,
        roughness: 0.94,
        metalness: 0,
        side: THREE.DoubleSide,
        envMapIntensity: 0.4,
      }),
    [clothTexture]
  )
  const hemMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-banner-hem",
        color: "#9a7a3e",
        metalness: 0.8,
        roughness: 0.42,
        emissive: "#3a250c",
        emissiveIntensity: 0.28,
      }),
    []
  )
  const panelMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-banner-panel",
        color: "#3a2a24",
        roughness: 0.6,
        metalness: 0.04,
      }),
    []
  )
  const signMaterial = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-banner-sign-text",
        map: signTexture ?? null,
        color: "#ffffff",
        roughness: 0.45,
        metalness: 0.3,
        transparent: true,
        alphaTest: 0.02,
        emissive: new THREE.Color("#ffb85c"),
        emissiveMap: signTexture ?? null,
        emissiveIntensity: 0.36,
        toneMapped: true,
      }),
    [signTexture]
  )
  const hitMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
        toneMapped: false,
      }),
    []
  )
  useEffect(() => () => hitMaterial.dispose(), [hitMaterial])
  useEffect(
    () => () => {
      clothMaterial.dispose()
      hemMaterial.dispose()
      panelMaterial.dispose()
      signMaterial.dispose()
    },
    [clothMaterial, hemMaterial, panelMaterial, signMaterial]
  )

  const swayRef = useRef<THREE.Group>(null)

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const positionAttr = cloth.geometry.getAttribute("position") as THREE.BufferAttribute
    const array = positionAttr.array as Float32Array
    const base = cloth.base

    // Pendulum sway around the top rod (frozen under reduced motion).
    const sway = swayRef.current
    if (sway) {
      if (reducedMotion) {
        sway.rotation.set(0, 0, 0)
      } else {
        const omega = (Math.PI * 2) / REAL_BANNER_SWAY.periodSeconds
        sway.rotation.z = Math.sin(t * omega) * REAL_BANNER_SWAY.amplitudeRad
        sway.rotation.x =
          Math.sin(t * omega * 0.63 + 0.9) * REAL_BANNER_SWAY.tiltAmplitudeRad
      }
    }

    if (reducedMotion) {
      let dirty = false
      for (let i = 0; i < array.length; i += 3) {
        if (array[i + 2] !== 0) {
          array[i + 2] = 0
          dirty = true
        }
      }
      if (dirty) positionAttr.needsUpdate = true
      return
    }

    const halfHeight = WALL_BANNER.height / 2
    const amp = REAL_BANNER_SWAY.waveAmplitude
    for (let i = 0; i < array.length; i += 3) {
      const x = base[i]
      const y = base[i + 1]
      // 0 at the pinned top edge → 1 at the free bottom edge.
      const hang = Math.min(1, Math.max(0, (halfHeight - y) / WALL_BANNER.height))
      const envelope = hang * hang * (3 - 2 * hang)
      array[i + 2] =
        amp *
        envelope *
        (Math.sin(t * 1.35 + hang * 3.6 + x * 1.4) +
          0.4 * Math.sin(t * 2.1 + x * 2.3 + hang * 1.5))
    }
    positionAttr.needsUpdate = true
  })

  const origin = position ?? WALL_BANNER.center
  const { width, height } = WALL_BANNER
  const halfHeight = height / 2
  const sign = WALL_BANNER.sign
  const walnut = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")

  return (
    <group
      name="wall-banner"
      position={[origin[0], origin[1], origin[2]]}
    >
      {/* Walnut rod, brass finials, wall brackets. */}
      <mesh
        position={[0, halfHeight + 0.035, 0.02]}
        rotation={[0, 0, Math.PI / 2]}
        material={walnut}
        castShadow
      >
        <cylinderGeometry args={[0.05, 0.05, width + 0.46, 20]} />
      </mesh>
      {[-1, 1].map((side) => (
        <group key={side}>
          <mesh
            position={[side * (width / 2 + 0.26), halfHeight + 0.035, 0.02]}
            material={brass}
            castShadow
          >
            <sphereGeometry args={[0.07, 20, 14]} />
          </mesh>
          <mesh
            position={[side * 0.86, halfHeight + 0.07, -0.045]}
            material={brass}
            castShadow
          >
            <boxGeometry args={[0.07, 0.07, 0.2]} />
          </mesh>
          <mesh position={[side * 0.86, halfHeight + 0.07, -0.135]} material={brass}>
            <boxGeometry args={[0.16, 0.16, 0.03]} />
          </mesh>
        </group>
      ))}
      {/* Hanger rings around the rod. */}
      {[-0.88, 0, 0.88].map((x) => (
        <mesh
          key={x}
          position={[x, halfHeight + 0.03, 0.02]}
          rotation={[0, Math.PI / 2, 0]}
          material={brass}
        >
          <torusGeometry args={[0.062, 0.014, 10, 22]} />
        </mesh>
      ))}

      {/* Sway group pivots at the top rod. */}
      <group ref={swayRef} position={[0, halfHeight, 0]} name="banner-cloth-sway">
        <group position={[0, -halfHeight, 0]}>
          <mesh geometry={cloth.geometry} material={clothMaterial} castShadow receiveShadow name="banner-cloth" />
          {/* Gold hem bands (follow the sway group, not the vertex wave). */}
          <mesh position={[0, halfHeight - 0.055, 0.012]} material={hemMaterial}>
            <boxGeometry args={[width - 0.04, 0.06, 0.018]} />
          </mesh>
          <mesh position={[0, -halfHeight + 0.05, 0.012]} material={hemMaterial}>
            <boxGeometry args={[width - 0.04, 0.07, 0.018]} />
          </mesh>
          {[-1, 1].map((side) => (
            <mesh
              key={side}
              position={[side * (width / 2 - 0.045), 0, 0.012]}
              material={hemMaterial}
            >
              <boxGeometry args={[0.05, height - 0.15, 0.018]} />
            </mesh>
          ))}
          {/* Bottom centre pennant diamond. */}
          <mesh
            position={[0, -halfHeight + 0.005, 0.02]}
            rotation={[0, 0, Math.PI / 4]}
            material={hemMaterial}
          >
            <boxGeometry args={[0.16, 0.16, 0.02]} />
          </mesh>
        </group>
      </group>

      {/* Carved CHEM FACTORY sign above the cloth. */}
      <group
        position={[
          REAL_BANNER_SIGN_OFFSET[0],
          REAL_BANNER_SIGN_OFFSET[1],
          REAL_BANNER_SIGN_OFFSET[2],
        ]}
        name="banner-sign"
      >
        <mesh material={walnut} castShadow receiveShadow>
          <boxGeometry args={[sign.width, sign.height, 0.08]} />
        </mesh>
        <mesh position={[0, 0, 0.045]} material={panelMaterial} receiveShadow>
          <boxGeometry args={[sign.width - 0.16, sign.height - 0.14, 0.03]} />
        </mesh>
        {/* Brass trim strips + corner caps. */}
        {[1, -1].map((side) => (
          <mesh key={side} position={[0, side * (sign.height / 2 - 0.035), 0.05]} material={brass}>
            <boxGeometry args={[sign.width - 0.06, 0.028, 0.03]} />
          </mesh>
        ))}
        {signTexture ? (
          <mesh position={[0, 0, 0.066]} material={signMaterial} name="banner-sign-text">
            <planeGeometry args={[sign.width - 0.2, (sign.width - 0.2) * (256 / 1024)]} />
          </mesh>
        ) : null}
        {/* Hanging rods up to wall hooks. */}
        {[-0.72, 0.72].map((x) => (
          <group key={x}>
            <mesh position={[x, sign.height / 2 + 0.16, -0.015]} material={brass}>
              <cylinderGeometry args={[0.015, 0.015, 0.34, 10]} />
            </mesh>
            <mesh position={[x, sign.height / 2 + 0.33, -0.05]} material={brass}>
              <sphereGeometry args={[0.04, 14, 10]} />
            </mesh>
          </group>
        ))}
      </group>

      {onSelect ? (
        <mesh
          position={[
            BANNER_HIT_BOX.center[0],
            BANNER_HIT_BOX.center[1],
            BANNER_HIT_BOX.center[2],
          ]}
          material={hitMaterial}
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
          }}
          name="banner-hotspot"
        >
          <boxGeometry
            args={[
              BANNER_HIT_BOX.half[0] * 2,
              BANNER_HIT_BOX.half[1] * 2,
              BANNER_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>
  )
}

export default RealWallBanner
