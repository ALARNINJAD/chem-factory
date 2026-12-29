/**
 * RobotTrack — dotted brass floor track for the tiny robot lane (design 04
 * §7.2, §10.3, C25; HVR §7; UX §3.1).
 *
 * Draws evenly spaced brass dots along `ROBOT_TRACK_POINTS` (hatch → stall
 * pickup → lane → turn → off right). One `InstancedMesh` of flat quads (shared
 * unit plane, canvas bubble disc tinted Brass Gold at 45 % alpha, no depth
 * writes) keeps the track to a single draw call. Dots sit on the floor at
 * `ROBOT_TRACK_Y = 0.032`, above the hearth inlay (0.02) and drop rings (0.03)
 * and below the chest/robot blob shadows (0.035+). The track is static — it is
 * identical under reduced motion — and never a drag target or hotspot.
 */
import { useLayoutEffect, useMemo, useRef } from "react"
import * as THREE from "three"

import { ROBOT_TRACK_POINTS, type Vec3 } from "../anchors"
import { getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { stationBasicMaterial } from "./Pedestal"

/** Floor height of the dots (above the hearth inlay 0.02 and drop rings 0.03). */
export const ROBOT_TRACK_Y = 0.032
/** Target spacing between dot centres along the path (world units). */
export const ROBOT_TRACK_SPACING = 0.24
/** Dot quad edge in world units. */
export const ROBOT_TRACK_DOT_SIZE = 0.1
/** Default brass opacity (HVR §7: `#F2B33D` at 45 % alpha). */
export const ROBOT_TRACK_OPACITY = 0.45

/** One floor dot centre (world X/Z). */
export interface TrackDot {
  readonly x: number
  readonly z: number
}

/**
 * Pure dot sampler: walks every polyline segment of `points` and places dots
 * at `t = 0, 1/steps … 1` (steps = round(segmentLength / spacing), minimum 1).
 * The first dot of every later segment is skipped so corners carry one dot.
 * Zero-length segments are ignored; non-finite / non-positive spacing falls
 * back to {@link ROBOT_TRACK_SPACING}.
 */
export function trackDots(
  points: readonly Vec3[] = ROBOT_TRACK_POINTS,
  spacing: number = ROBOT_TRACK_SPACING
): TrackDot[] {
  const gap =
    Number.isFinite(spacing) && spacing > 0 ? spacing : ROBOT_TRACK_SPACING
  const dots: TrackDot[] = []
  for (let index = 0; index < points.length - 1; index++) {
    const from = points[index]
    const to = points[index + 1]
    const dx = to[0] - from[0]
    const dz = to[2] - from[2]
    const length = Math.hypot(dx, dz)
    if (!(length > 1e-6)) continue
    const steps = Math.max(1, Math.round(length / gap))
    // Start at the segment's first point only for the first dot actually drawn.
    const startStep = dots.length === 0 ? 0 : 1
    for (let step = startStep; step <= steps; step++) {
      const t = step / steps
      dots.push({ x: from[0] + dx * t, z: from[2] + dz * t })
    }
  }
  return dots
}

/** Props of {@link RobotTrack}. */
export interface RobotTrackProps {
  /** Hide the whole track (default true). */
  visible?: boolean
  /** Brass opacity 0..1 (default {@link ROBOT_TRACK_OPACITY} = 0.45). */
  opacity?: number
  /** Dot colour (default Brass Gold `#F2B33D`). */
  color?: string
  /** Floor height of the dots (default {@link ROBOT_TRACK_Y}). */
  y?: number
}

/**
 * Dotted brass lane track (one instanced draw call). Purely decorative: no
 * pointer handlers, no animation, no physics.
 */
export function RobotTrack({
  visible = true,
  opacity = ROBOT_TRACK_OPACITY,
  color = PALETTE.brassGold,
  y = ROBOT_TRACK_Y,
}: RobotTrackProps) {
  const disc = useSprite("bubble")
  const dots = useMemo(() => trackDots(), [])
  const ref = useRef<THREE.InstancedMesh>(null)
  const alpha = Math.max(
    0,
    Math.min(1, Number.isFinite(opacity) ? opacity : ROBOT_TRACK_OPACITY)
  )

  // `bubble` is a white canvas disc (procedural fallback or FX sprite); tinted
  // Brass Gold it becomes a soft round brass dot. Without a disc texture
  // (SSR/jsdom) the quads stay square but keep the same layout and alpha.
  const material = useMemo(
    () =>
      stationBasicMaterial(color, {
        map: disc.texture,
        transparent: true,
        opacity: alpha,
        depthWrite: false,
      }),
    [color, disc.texture, alpha]
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    for (let index = 0; index < dots.length; index++) {
      dummy.position.set(dots[index].x, y, dots[index].z)
      dummy.rotation.set(-Math.PI / 2, 0, 0)
      dummy.scale.set(ROBOT_TRACK_DOT_SIZE, ROBOT_TRACK_DOT_SIZE, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(index, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [dots, y])

  if (dots.length === 0) return null

  return (
    <instancedMesh
      ref={ref}
      args={[getPlaneGeometry(1, 1), material, dots.length]}
      visible={visible}
      frustumCulled={false}
      renderOrder={1}
      name="robot-track"
    />
  )
}

/** Number of dots the default track draws (tests / diagnostics). */
export const ROBOT_TRACK_DOT_COUNT = trackDots().length
