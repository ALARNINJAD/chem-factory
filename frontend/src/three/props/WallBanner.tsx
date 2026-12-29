/**
 * WallBanner — hanging cloth, banner frame and the carved `CHEM FACTORY` sign
 * on the back wall (design 04 §7.2, §10.1, F9, C21; HVR §5; AM §2.5).
 *
 * - Cloth plane 2.2 × 1.9 at `WALL_BANNER.center` (pivot at the top rod so it
 *   sways like a hanging banner), `bannerCloth` weave texture (`useSprite`,
 *   procedural fallback) kept completely clean: **no baked name, numbers or
 *   XP bar** — the DOM `BannerPlaque` (FE-4k) owns every glyph.
 * - `bannerFrame` sprite (128×192) layered 0.012 u in front of the cloth;
 *   when the sprite is missing a procedural gold-trimmed hem + wooden rod with
 *   brass finials is drawn instead.
 * - `bannerSign` sprite (`CHEM FACTORY`, 128×40) at `WALL_BANNER.sign`;
 *   when missing, a blank carved oak board (no text) holds the spot — the DOM
 *   wordmark fallback belongs to the overlay layer.
 * - Sway: a gentle multi-axis pendulum driven in `useFrame` through one ref
 *   (≈ ±0.9° roll over 4.4 s, ±0.45° tilt); frozen at rest under
 *   `reducedMotion`. No React state, no pointer handlers, no text.
 */
import { useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import { WALL_BANNER, type Vec3 } from "../anchors"
import { getBoxGeometry, getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { stationBasicMaterial, stationLambertMaterial } from "./Pedestal"

/** Gentle sway budget (radians + period); static under reduced motion. */
export const BANNER_SWAY = {
  /** Roll around the wall normal (pendulum swing around the rod). */
  amplitudeRad: 0.016,
  /** Nod towards / away from the wall. */
  tiltAmplitudeRad: 0.008,
  /** Full sway period in seconds (slow, calm). */
  periodSeconds: 4.4,
} as const

/** Sign centre relative to the cloth centre (`WALL_BANNER.sign − WALL_BANNER.center`). */
export const BANNER_SIGN_OFFSET: Vec3 = Object.freeze([
  WALL_BANNER.sign.center[0] - WALL_BANNER.center[0],
  WALL_BANNER.sign.center[1] - WALL_BANNER.center[1],
  WALL_BANNER.sign.center[2] - WALL_BANNER.center[2],
])

/** z lift of the frame sprite over the cloth plane (world units). */
export const BANNER_FRAME_Z = 0.012

/** Props of {@link WallBanner}. */
export interface WallBannerProps {
  /** Cloth centre override (default `WALL_BANNER.center`); sign follows. */
  position?: Vec3
  /** Freezes the sway (HVR §5/§12). Default false. */
  reducedMotion?: boolean
}

/**
 * 3D wall banner: cloth + frame + hanging sign. Purely decorative — the DOM
 * `BannerPlaque` overlays the cloth text area and is the interactive control.
 */
export function WallBanner({
  position,
  reducedMotion = false,
}: WallBannerProps) {
  const clothSprite = useSprite("bannerCloth")
  const frameSprite = useSprite("bannerFrame")
  const signSprite = useSprite("bannerSign")
  const swayRef = useRef<THREE.Group>(null)

  useFrame((state) => {
    const sway = swayRef.current
    if (!sway) return
    if (reducedMotion) {
      if (sway.rotation.z !== 0 || sway.rotation.x !== 0) {
        sway.rotation.set(0, 0, 0)
      }
      return
    }
    const t = state.clock.elapsedTime
    const omega = (Math.PI * 2) / BANNER_SWAY.periodSeconds
    sway.rotation.z = Math.sin(t * omega) * BANNER_SWAY.amplitudeRad
    sway.rotation.x =
      Math.sin(t * omega * 0.62 + 0.9) * BANNER_SWAY.tiltAmplitudeRad
  })

  const origin = position ?? WALL_BANNER.center
  const { width, height } = WALL_BANNER
  const halfHeight = height / 2
  const sign = WALL_BANNER.sign

  const clothTexture = clothSprite.texture
  const clothMaterial = clothTexture
    ? stationBasicMaterial("#ffffff", { map: clothTexture })
    : stationBasicMaterial(PALETTE.parchment)

  return (
    <group name="wall-banner" position={[origin[0], origin[1], origin[2]]}>
      {/* Wooden rod + brass finials: static, the cloth pivots beneath it. */}
      {!frameSprite.texture ? (
        <group name="banner-rod">
          <mesh
            geometry={getBoxGeometry(width + 0.26, 0.09, 0.1)}
            position={[0, halfHeight + 0.02, 0.01]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.14, 0.14)}
            position={[-(width / 2 + 0.14), halfHeight + 0.02, 0.01]}
            material={stationLambertMaterial(PALETTE.brassGold)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, 0.14, 0.14)}
            position={[width / 2 + 0.14, halfHeight + 0.02, 0.01]}
            material={stationLambertMaterial(PALETTE.brassGold)}
          />
        </group>
      ) : null}

      {/* Sway group pivots at the top edge of the cloth. */}
      <group
        ref={swayRef}
        position={[0, halfHeight, 0]}
        name="banner-cloth-sway"
      >
        <group position={[0, -halfHeight, 0]}>
          <mesh
            geometry={getPlaneGeometry(width, height)}
            material={clothMaterial}
            name="banner-cloth"
          />

          {frameSprite.texture ? (
            <mesh
              geometry={getPlaneGeometry(width, height)}
              material={stationBasicMaterial("#ffffff", {
                map: frameSprite.texture,
                transparent: true,
                alphaTest: 0.5,
              })}
              position={[0, 0, BANNER_FRAME_Z]}
              renderOrder={2}
              name="banner-frame-sprite"
            />
          ) : (
            <group
              position={[0, 0, BANNER_FRAME_Z]}
              name="banner-frame-fallback"
            >
              {/* Gold hem bands + side trim, no glyphs (DOM plaque on top). */}
              <mesh
                geometry={getPlaneGeometry(width - 0.14, 0.09)}
                position={[0, halfHeight - 0.1, 0]}
                material={stationBasicMaterial(PALETTE.brassGold)}
              />
              <mesh
                geometry={getPlaneGeometry(width - 0.14, 0.07)}
                position={[0, -halfHeight + 0.1, 0]}
                material={stationBasicMaterial(PALETTE.brassGold)}
              />
              <mesh
                geometry={getPlaneGeometry(0.06, height - 0.22)}
                position={[-width / 2 + 0.1, 0, 0]}
                material={stationBasicMaterial("#B8791A")}
              />
              <mesh
                geometry={getPlaneGeometry(0.06, height - 0.22)}
                position={[width / 2 - 0.1, 0, 0]}
                material={stationBasicMaterial("#B8791A")}
              />
              {/* Pointed tail tip at the bottom centre. */}
              <mesh
                geometry={getPlaneGeometry(0.5, 0.2)}
                position={[0, -halfHeight + 0.02, 0.001]}
                material={stationBasicMaterial(PALETTE.brassGold)}
              />
            </group>
          )}
        </group>
      </group>

      {/* Carved CHEM FACTORY sign hanging above the cloth (static). */}
      <group
        position={[
          BANNER_SIGN_OFFSET[0],
          BANNER_SIGN_OFFSET[1],
          BANNER_SIGN_OFFSET[2],
        ]}
        name="banner-sign"
      >
        {signSprite.texture ? (
          <mesh
            geometry={getPlaneGeometry(sign.width, sign.height)}
            material={stationBasicMaterial("#ffffff", {
              map: signSprite.texture,
              transparent: true,
              alphaTest: 0.5,
            })}
            name="banner-sign-sprite"
          />
        ) : (
          <group name="banner-sign-fallback">
            <mesh
              geometry={getBoxGeometry(1.9, 0.46, 0.08)}
              material={stationLambertMaterial(PALETTE.deepWood)}
            />
            <mesh
              geometry={getPlaneGeometry(1.74, 0.32)}
              position={[0, 0, 0.046]}
              material={stationLambertMaterial(PALETTE.oakBrown)}
            />
            {/* Brass hanger straps; the board itself stays blank (no text). */}
            <mesh
              geometry={getBoxGeometry(0.06, 0.2, 0.06)}
              position={[-0.7, 0.3, 0]}
              material={stationLambertMaterial(PALETTE.brassGold)}
            />
            <mesh
              geometry={getBoxGeometry(0.06, 0.2, 0.06)}
              position={[0.7, 0.3, 0]}
              material={stationLambertMaterial(PALETTE.brassGold)}
            />
          </group>
        )}
      </group>
    </group>
  )
}
