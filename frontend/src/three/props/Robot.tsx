/**
 * Robot — tiny wind-up helper that hauls the sold-out crate along the C25
 * path (design 04 §10.3, C25; HVR §7; AM §2.6).
 *
 * - Path & timing come from `anchors.ts`: `sampleRobotPath(seconds)` over
 *   `ROBOT.totalSeconds` (2.8 s), damped per leg, with the in-place lift
 *   bounce at the stall pickup, facing left on the way in and right on the way
 *   out, and a 0.3 s exit fade (`sample.opacity`).
 * - `useSprite("robotSheet")` (256×128, 8×4 of 32×32) is framed with
 *   `sprite.frame(col, row)`; `robotFrameFor(sample, elapsed)` is the pure
 *   sheet mapping (HVR §7): row 1 walk-empty @ 10 fps, row 0 cols 4–7 pickup
 *   @ 0.07 s each, row 2 carry walk @ 8 fps (also used while fading out).
 *   Row 3 (place / celebrate) is exposed through `robotPlaceFrame` /
 *   `robotCelebrateFrame` for callers that want the one-shot cue.
 * - No sheet available (MinIO down / jsdom): a procedural box robot (≤ 0.5 u)
 *   with the same path, facing, carrying crate and exit fade — dedicated
 *   transparent materials so the fade is identical.
 * - Playback is driven only in `useFrame` through refs (no React state per
 *   frame). `onPlayEnd` fires exactly once per walk. Hidden when idle, when
 *   `visible === false`, or under `reducedMotion` (in which case `onPlayEnd`
 *   fires immediately so a queue can never stall — the crate swap itself is
 *   handled outside; reduced motion has no travel).
 * - Robot height ≤ 0.5 u (`ROBOT.frameSize = 0.7`, feet baseline at pixel
 *   row 30 of the 32 px frame); blob shadow 24×8 px at the feet. No pointer
 *   handlers, no physics, never a drag target.
 */
import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import {
  ROBOT,
  ROBOT_PATH,
  sampleRobotPath,
  type RobotPathSample,
} from "../anchors"
import { getBoxGeometry, getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { BlobShadow } from "./BlobShadow"

// ── Sheet layout & pure frame mapping (HVR §7, unit-tested) ──────────────────

/** `robot-sheet.png` grid: 8 columns × 4 rows of 32×32 frames. */
export const ROBOT_SHEET = {
  cols: 8,
  rows: 4,
  idleRow: 0,
  pickupRow: 0,
  walkEmptyRow: 1,
  carryRow: 2,
  placeRow: 3,
  celebrateRow: 3,
  /** First pickup frame (reach); frames 4–7 are the pickup one-shot. */
  pickupFirstCol: 4,
  /** Idle loop length (frames 0–3 of row 0, 1 fps). */
  idleFrames: 4,
} as const

/** Path time (seconds) when the pickup one-shot starts at the stall. */
export const ROBOT_PICKUP_AT = ROBOT_PATH[1].atSeconds
/** Path time (seconds) when the carry walk starts (row 2). */
export const ROBOT_CARRY_AT = ROBOT_PATH[2].atSeconds

/** Vertical offset from the floor anchor to the sprite plane centre (feet at px row 30). */
export const ROBOT_FEET_OFFSET_Y = ROBOT.frameSize * (30 / 32 - 0.5)

/** One resolved sprite frame of the robot sheet. */
export interface RobotFrame {
  readonly col: number
  readonly row: number
  /** Art faces right by default; mirror horizontally when walking left. */
  readonly flipX: boolean
}

const floorNonNegative = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0

/**
 * Pure sheet-frame mapping for a sampled C25 path pose (HVR §7):
 * - `walk-empty` → row 1, `floor(t · 10) mod 8` (hatch → stall);
 * - `pickup` → row 0, columns 4–7, 0.07 s per frame (reach, grab, lift, hold);
 * - `carry` / `exit` → row 2, `floor((t − carryStart) · 8) mod 8` (crate
 *   overhead while fading out over the last 0.3 s).
 * `flipX` mirrors the art while `sample.facing === "left"`. Non-finite or
 * negative `elapsed` clamps to 0.
 */
export function robotFrameFor(
  sample: RobotPathSample,
  elapsed: number
): RobotFrame {
  const t = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0
  const flipX = sample.facing === "left"
  if (sample.phase === "walk-empty") {
    return {
      row: ROBOT_SHEET.walkEmptyRow,
      col: floorNonNegative(t * ROBOT.walkEmptyFps) % ROBOT_SHEET.cols,
      flipX,
    }
  }
  if (sample.phase === "pickup") {
    const step = floorNonNegative(
      (t - ROBOT_PICKUP_AT) / ROBOT.pickupFrameSeconds
    )
    return {
      row: ROBOT_SHEET.pickupRow,
      col: ROBOT_SHEET.pickupFirstCol + Math.min(3, step),
      flipX,
    }
  }
  return {
    row: ROBOT_SHEET.carryRow,
    col:
      floorNonNegative((t - ROBOT_CARRY_AT) * ROBOT.carryFps) %
      ROBOT_SHEET.cols,
    flipX,
  }
}

/** Row 0 idle loop: frames 0–3 at 1 fps (HVR §7). */
export function robotIdleFrame(elapsed: number): {
  readonly col: number
  readonly row: number
} {
  const t = Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0
  return {
    row: ROBOT_SHEET.idleRow,
    col: floorNonNegative(t) % ROBOT_SHEET.idleFrames,
  }
}

/** Row 3 place one-shot: frames 0–3, one step per 0.07 s pickup frame. */
export function robotPlaceFrame(step: number): {
  readonly col: number
  readonly row: number
} {
  return {
    row: ROBOT_SHEET.placeRow,
    col: Math.min(3, floorNonNegative(step)),
  }
}

/** Row 3 celebrate one-shot: frames 4–7 (last frame = idle 0), one step per 0.07 s. */
export function robotCelebrateFrame(step: number): {
  readonly col: number
  readonly row: number
} {
  return {
    row: ROBOT_SHEET.celebrateRow,
    col: ROBOT_SHEET.pickupFirstCol + Math.min(3, floorNonNegative(step)),
  }
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link Robot}. */
export interface RobotProps {
  /** Start the 2.8 s walk. When false the robot is hidden (idle). */
  playing?: boolean
  /** Reduced motion: no travel and no animation; `onPlayEnd` fires instantly. */
  reducedMotion?: boolean
  /** Called exactly once when the walk ends (or immediately under reduced motion). */
  onPlayEnd?: () => void
  /**
   * Optional R3F clock time (seconds, `state.clock.elapsedTime` domain) when
   * the walk started. Omitted → latched on the first playing frame. Pass a new
   * value (or remount via `key`) to replay while `playing` stays true.
   */
  startedAt?: number
  /** Playback speed multiplier (default 1 → 2.8 s; 2 → 1.4 s). */
  speed?: number
  /** Master visibility switch (e.g. hidden stage). Default true. */
  visible?: boolean
}

const FALLBACK_COLORS = {
  body: PALETTE.parchment,
  brass: PALETTE.brassGold,
  dark: PALETTE.deepWood,
  eye: PALETTE.potionBlue,
  crate: "#8C5A2E",
} as const

type FallbackMaterials = Record<
  keyof typeof FALLBACK_COLORS,
  THREE.MeshBasicMaterial
>

/**
 * Tiny robot along the C25 track. Presentational only — no game rules, no
 * pointer handlers, no physics. See the module header for the timing model.
 */
export function Robot({
  playing = false,
  reducedMotion = false,
  onPlayEnd,
  startedAt,
  speed = 1,
  visible = true,
}: RobotProps) {
  const sheet = useSprite("robotSheet")
  const sheetTexture = sheet.texture

  const rootRef = useRef<THREE.Group>(null)
  const spriteRef = useRef<THREE.Mesh>(null)
  const shadowRef = useRef<THREE.Group>(null)
  const fallbackRef = useRef<THREE.Group>(null)
  const crateRef = useRef<THREE.Group>(null)
  const frameKeyRef = useRef("")
  const runRef = useRef<{
    token: string
    ended: boolean
    start: number | null
  }>({ token: "", ended: false, start: null })
  const onEndRef = useRef(onPlayEnd)
  useEffect(() => {
    onEndRef.current = onPlayEnd
  }, [onPlayEnd])

  const active = playing && !reducedMotion && visible !== false
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1

  // Dedicated transparent material so the exit fade can animate `opacity`
  // (only exists once the remote sheet is loaded — procedural fallback below).
  // The frame texture is assigned in `useFrame` before the first render, so the
  // full un-framed sheet is never displayed.
  const spriteMaterial = useMemo(() => {
    if (!sheetTexture) return null
    const material = new THREE.MeshBasicMaterial({
      map: sheetTexture,
      transparent: true,
      alphaTest: 0.2,
      depthWrite: false,
      toneMapped: false,
    })
    material.name = "robot-sheet"
    return material
  }, [sheetTexture])
  useEffect(() => () => spriteMaterial?.dispose(), [spriteMaterial])

  // Procedural fallback materials (only when no sheet texture is available).
  const fallbackMaterials = useMemo<FallbackMaterials | null>(() => {
    if (sheetTexture) return null
    const make = (color: string) => {
      const material = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        toneMapped: false,
      })
      return material
    }
    return {
      body: make(FALLBACK_COLORS.body),
      brass: make(FALLBACK_COLORS.brass),
      dark: make(FALLBACK_COLORS.dark),
      eye: make(FALLBACK_COLORS.eye),
      crate: make(FALLBACK_COLORS.crate),
    }
  }, [sheetTexture])
  useEffect(
    () => () => {
      if (fallbackMaterials) {
        for (const material of Object.values(fallbackMaterials)) {
          material.dispose()
        }
      }
    },
    [fallbackMaterials]
  )

  useFrame((state) => {
    const run = runRef.current
    const token = `${playing ? 1 : 0}|${startedAt ?? "auto"}|${
      visible === false ? 0 : 1
    }`
    if (run.token !== token) {
      // New playback session (idle → playing, new startedAt, visibility).
      run.token = token
      run.ended = false
      run.start = startedAt ?? null
    }
    if (!playing || visible === false) return
    if (reducedMotion) {
      // No travel, no frames: finish immediately so callers never stall.
      if (!run.ended) {
        run.ended = true
        onEndRef.current?.()
      }
      return
    }
    if (startedAt !== undefined) run.start = startedAt
    else if (run.start === null) run.start = state.clock.elapsedTime

    const elapsed =
      Math.max(0, state.clock.elapsedTime - (run.start ?? 0)) * safeSpeed
    const sample = sampleRobotPath(elapsed)
    const frame = robotFrameFor(sample, elapsed)

    // Re-show on a replay whose `playing` prop never changed (new startedAt):
    // React only re-applies `visible` when the prop value changes.
    const root = rootRef.current
    if (root) root.visible = sample.opacity > 0.001

    const shadow = shadowRef.current
    if (shadow) {
      shadow.position.set(sample.x, 0, sample.z)
      shadow.visible = sample.opacity > 0.04
    }

    const sprite = spriteRef.current
    const material = sprite?.material as THREE.MeshBasicMaterial | undefined
    if (sprite && material) {
      sprite.position.set(sample.x, sample.y + ROBOT_FEET_OFFSET_Y, sample.z)
      const scaleX = frame.flipX ? -ROBOT.frameSize : ROBOT.frameSize
      if (sprite.scale.x !== scaleX) sprite.scale.x = scaleX
      material.opacity = sample.opacity
      const key = `${frame.col}:${frame.row}`
      if (frameKeyRef.current !== key) {
        frameKeyRef.current = key
        const texture = sheet.frame(frame.col, frame.row)
        if (texture) material.map = texture
      }
    }

    const fallback = fallbackRef.current
    if (fallback && fallbackMaterials) {
      fallback.position.set(sample.x, sample.y, sample.z)
      fallback.scale.x = frame.flipX ? -1 : 1
      fallback.visible = sample.opacity > 0.02
      for (const part of Object.values(fallbackMaterials)) {
        part.opacity = sample.opacity
      }
      if (crateRef.current) crateRef.current.visible = sample.carrying
    }

    if (elapsed >= ROBOT.totalSeconds && !run.ended) {
      run.ended = true
      onEndRef.current?.()
    }
  })

  const start = sampleRobotPath(0)

  return (
    <group ref={rootRef} name="robot" visible={active}>
      <group ref={shadowRef} position={[start.x, 0, start.z]}>
        <BlobShadow
          position={[0, 0.037, 0]}
          width={ROBOT.shadowWidth}
          depth={ROBOT.shadowDepth}
          opacity={0.9}
        />
      </group>

      {sheetTexture && spriteMaterial ? (
        <mesh
          ref={spriteRef}
          geometry={getPlaneGeometry(1, 1)}
          material={spriteMaterial}
          position={[start.x, ROBOT_FEET_OFFSET_Y, start.z]}
          scale={[ROBOT.frameSize, ROBOT.frameSize, 1]}
          renderOrder={6}
          name="robot-sprite"
        />
      ) : fallbackMaterials ? (
        <group
          ref={fallbackRef}
          position={[start.x, 0, start.z]}
          name="robot-fallback"
        >
          {/* Feet (baseline y = 0), body 0.05–0.27, head 0.27–0.41, antenna to 0.50. */}
          <mesh
            geometry={getBoxGeometry(0.09, 0.05, 0.12)}
            position={[-0.09, 0.025, 0.02]}
            material={fallbackMaterials.dark}
          />
          <mesh
            geometry={getBoxGeometry(0.09, 0.05, 0.12)}
            position={[0.09, 0.025, 0.02]}
            material={fallbackMaterials.dark}
          />
          <mesh
            geometry={getBoxGeometry(0.3, 0.22, 0.2)}
            position={[0, 0.16, 0]}
            material={fallbackMaterials.body}
          />
          <mesh
            geometry={getBoxGeometry(0.05, 0.12, 0.06)}
            position={[-0.175, 0.17, 0.02]}
            material={fallbackMaterials.brass}
          />
          <mesh
            geometry={getBoxGeometry(0.05, 0.12, 0.06)}
            position={[0.175, 0.17, 0.02]}
            material={fallbackMaterials.brass}
          />
          <mesh
            geometry={getBoxGeometry(0.12, 0.06, 0.02)}
            position={[0, 0.17, 0.105]}
            material={fallbackMaterials.brass}
          />
          <mesh
            geometry={getBoxGeometry(0.24, 0.14, 0.18)}
            position={[0, 0.34, 0]}
            material={fallbackMaterials.body}
          />
          <mesh
            geometry={getBoxGeometry(0.045, 0.05, 0.02)}
            position={[-0.06, 0.35, 0.095]}
            material={fallbackMaterials.eye}
          />
          <mesh
            geometry={getBoxGeometry(0.045, 0.05, 0.02)}
            position={[0.06, 0.35, 0.095]}
            material={fallbackMaterials.eye}
          />
          <mesh
            geometry={getBoxGeometry(0.03, 0.06, 0.03)}
            position={[0, 0.44, 0]}
            material={fallbackMaterials.dark}
          />
          <mesh
            geometry={getBoxGeometry(0.06, 0.06, 0.06)}
            position={[0, 0.475, 0]}
            material={fallbackMaterials.brass}
          />

          {/* Carried crate overhead (only while `sample.carrying`). */}
          <group
            ref={crateRef}
            position={[0, 0.66, 0]}
            visible={start.carrying}
            name="robot-crate"
          >
            <mesh
              geometry={getBoxGeometry(0.3, 0.24, 0.22)}
              material={fallbackMaterials.crate}
            />
            <mesh
              geometry={getBoxGeometry(0.33, 0.05, 0.24)}
              material={fallbackMaterials.brass}
            />
          </group>
        </group>
      ) : null}
    </group>
  )
}
