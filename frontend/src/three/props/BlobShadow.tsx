/**
 * BlobShadow — flat soft contact shadow under props (design 04 §7.2; HVR §2:
 * "no shadow maps, flat blob shadows").
 *
 * `useSprite("blobShadow")` yields the P1 `blob-shadow.png` sprite when it is
 * available and the procedural 32×16 alpha ellipse fallback otherwise; both
 * are drawn on a single floor-plane quad with a shared `MeshBasicMaterial`
 * (`depthWrite: false`, `toneMapped: false`, `renderOrder = 1`). No animation,
 * no physics, no lights. Default height 0.035 sits above the floor (y = 0),
 * the stone-hearth inlay top (0.02) and the drop rings (0.03).
 */
import { useEffect, useMemo } from "react"
import * as THREE from "three"

import type { Vec3 } from "../anchors"
import { getPlaneGeometry } from "../materials/geometries"
import { useSprite } from "../materials/spriteLoader"

/** Default shadow height above the floor (above hearth inlay + drop rings). */
export const BLOB_SHADOW_Y = 0.035

export interface BlobShadowProps {
  /** World position of the shadow centre. Default `[0, 0.035, 0]`. */
  position?: Vec3
  /** Ellipse width along world X (default 1). */
  width?: number
  /** Ellipse depth along world Z (default 1). */
  depth?: number
  /** Opacity multiplier 0..1 (default 0.85). */
  opacity?: number
  /** Rotation around the floor normal in radians (default 0). */
  rotation?: number
}

export function BlobShadow({
  position = [0, BLOB_SHADOW_Y, 0],
  width = 1,
  depth = 1,
  opacity = 0.85,
  rotation = 0,
}: BlobShadowProps) {
  const { texture } = useSprite("blobShadow")

  const clampedOpacity = Math.max(0, Math.min(1, opacity))
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        // Tinted sprite keeps its own walnut alpha ramp; flat fallback is solid.
        color: texture ? "#ffffff" : "#120B07",
        map: texture,
        transparent: true,
        opacity: clampedOpacity,
        depthWrite: false,
        toneMapped: false,
      }),
    [clampedOpacity, texture]
  )

  useEffect(() => () => material.dispose(), [material])

  return (
    <mesh
      position={[position[0], position[1], position[2]]}
      rotation={[-Math.PI / 2, 0, rotation]}
      scale={[width, depth, 1]}
      geometry={getPlaneGeometry(1, 1)}
      material={material}
      renderOrder={1}
    />
  )
}

export default BlobShadow
