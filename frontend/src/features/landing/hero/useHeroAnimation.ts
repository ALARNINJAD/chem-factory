/**
 * Cosmetic camera motion for the landing hero diorama (design 04 §7.6; UX §2;
 * FE-2g). Purely decorative: it never reads game data and no state depends on
 * it.
 *
 * - Base framing is the pinned hub pose (`HUB_POSE`, 16:9 cozy workshop view).
 *   On narrower canvases (the near-square desktop hero column) the pose is
 *   pulled back along the same view ray (`heroFramedPose`, up to ×1.5) so the
 *   stall, board and chest stay in frame, matching the 16:10 mobile crop.
 * - Slow drift: yaw ±2° (18 s cycle), pitch ±0.8° (23 s cycle) and a gentle
 *   vertical float (±0.12 world units, 9 s cycle) — "floating camera".
 * - Pointer parallax: the window pointer (NDC −1…1) eases toward ±5° yaw and
 *   ±2.5° pitch around the hub target; leaving the window / blur eases back
 *   to centre.
 * - Everything is computed into refs inside `useFrame` (no React state per
 *   frame, no allocations beyond tiny tuples). `reducedMotion` snaps straight
 *   to the base pose with zero drift / parallax (the landing page gate does
 *   not mount the hero under reduced motion anyway).
 *
 * Pure helpers (`heroDriftAngles`, `heroPointerAngles`, `heroCameraOffset`)
 * are exported for unit tests.
 */
import { useEffect, useMemo, useRef, type RefObject } from "react"
import { useFrame, useThree } from "@react-three/fiber"

import type { Vec3 } from "@/three/anchors"
import {
  HUB_POSE,
  MAX_FRAME_DT,
  dampFactor,
  type CameraPose,
} from "@/three/cameraPoses"

const DEG_TO_RAD = Math.PI / 180

/**
 * Canvas aspect (16:10, the mobile hero crop) at which `HUB_POSE` already
 * frames the whole workshop; narrower hero columns pull the camera back.
 */
export const HERO_REFERENCE_ASPECT = 1.6
/** Maximum pull-back factor along the hub view ray (near-square columns). */
export const HERO_MAX_PULLBACK = 1.5

/** Slow floating drift of the hero camera (amplitudes in degrees / units). */
export const HERO_DRIFT = {
  /** ± yaw around the hub target (design §7.6: ±2°). */
  yawDeg: 2,
  /** ± pitch around the hub target. */
  pitchDeg: 0.8,
  yawPeriodSeconds: 18,
  pitchPeriodSeconds: 23,
  /** Vertical float of the camera position in world units. */
  bobAmplitude: 0.12,
  bobPeriodSeconds: 9,
} as const

/** Pointer parallax budget at full deflection (design §7.6: ±5°). */
export const HERO_PARALLAX = {
  yawDeg: 5,
  pitchDeg: 2.5,
} as const

/** Easing rate (1/s) for the pointer → parallax damping. */
export const HERO_POINTER_DAMP_LAMBDA = 2.5
/** Elevation clamp (radians) so the orbit can never flip over the top. */
export const HERO_MAX_ELEVATION_RAD = 1.15

function clampNdc(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(-1, Math.min(1, value))
}

/** Camera offsets relative to a base pose. */
export interface HeroCameraOffset {
  /** Base yaw offset in radians (added to the pose azimuth). */
  readonly yaw: number
  /** Base pitch offset in radians (added to the pose elevation). */
  readonly pitch: number
  /** Vertical float added to the camera position (world units). */
  readonly bob: number
}

/**
 * Deterministic drift at `elapsedSeconds`: yaw / pitch / bob offsets. Invalid
 * or negative times read as 0 (all three terms start at 0).
 */
export function heroDriftAngles(elapsedSeconds: number): HeroCameraOffset {
  const t =
    Number.isFinite(elapsedSeconds) && elapsedSeconds > 0 ? elapsedSeconds : 0
  const tau = Math.PI * 2
  return {
    yaw:
      Math.sin((t * tau) / HERO_DRIFT.yawPeriodSeconds) *
      HERO_DRIFT.yawDeg *
      DEG_TO_RAD,
    pitch:
      Math.sin((t * tau) / HERO_DRIFT.pitchPeriodSeconds) *
      HERO_DRIFT.pitchDeg *
      DEG_TO_RAD,
    bob:
      Math.sin((t * tau) / HERO_DRIFT.bobPeriodSeconds) *
      HERO_DRIFT.bobAmplitude,
  }
}

/**
 * Pointer NDC (−1…1, both axes) → target parallax yaw / pitch in radians.
 * Out-of-range and non-finite coordinates are clamped / zeroed.
 */
export function heroPointerAngles(
  pointerX: number,
  pointerY: number
): { readonly yaw: number; readonly pitch: number } {
  return {
    yaw: clampNdc(pointerX) * HERO_PARALLAX.yawDeg * DEG_TO_RAD,
    pitch: clampNdc(pointerY) * HERO_PARALLAX.pitchDeg * DEG_TO_RAD,
  }
}

/**
 * Distance multiplier for the hero framing: `1` at / above
 * {@link HERO_REFERENCE_ASPECT} (16:10 or wider), then `reference / aspect`
 * clamped to `[1, HERO_MAX_PULLBACK]` so near-square hero columns show the
 * whole room. Non-finite or non-positive aspects read as `1`.
 */
export function heroFramingScale(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 1
  if (aspect >= HERO_REFERENCE_ASPECT) return 1
  return Math.min(
    HERO_MAX_PULLBACK,
    Math.max(1, HERO_REFERENCE_ASPECT / aspect)
  )
}

/**
 * Applies {@link heroFramingScale} to a base pose: the camera is moved along
 * the target → camera ray (target unchanged). Aspect ≥ 16:10 returns the base
 * pose untouched.
 */
export function heroFramedPose(
  base: Pick<CameraPose, "pos" | "target">,
  aspect: number
): { readonly pos: Vec3; readonly target: Vec3 } {
  const scale = heroFramingScale(aspect)
  const [tx, ty, tz] = base.target
  if (scale === 1) {
    return {
      pos: [base.pos[0], base.pos[1], base.pos[2]],
      target: [tx, ty, tz],
    }
  }
  return {
    pos: [
      tx + (base.pos[0] - tx) * scale,
      ty + (base.pos[1] - ty) * scale,
      tz + (base.pos[2] - tz) * scale,
    ],
    target: [tx, ty, tz],
  }
}

/**
 * Orbits `base.pos` around `base.target` from spherical coordinates:
 * azimuth += yaw, elevation = clamp(elevation + pitch), then adds `bob` to
 * the camera height. Radius and target stay fixed; zero offsets return the
 * base pose unchanged. Non-finite offsets read as 0.
 */
export function heroCameraOffset(
  base: Pick<CameraPose, "pos" | "target">,
  yawRad: number,
  pitchRad: number,
  bob = 0
): { readonly pos: Vec3; readonly target: Vec3 } {
  const [tx, ty, tz] = base.target
  const dx = base.pos[0] - tx
  const dy = base.pos[1] - ty
  const dz = base.pos[2] - tz
  const radius = Math.hypot(dx, dy, dz)
  if (!Number.isFinite(radius) || radius <= 0) {
    return {
      pos: [base.pos[0], base.pos[1], base.pos[2]],
      target: [tx, ty, tz],
    }
  }
  const baseAzimuth = Math.atan2(dx, dz)
  const baseElevation = Math.asin(Math.max(-1, Math.min(1, dy / radius)))
  const yaw = Number.isFinite(yawRad) ? yawRad : 0
  const pitch = Number.isFinite(pitchRad) ? pitchRad : 0
  const elevation = Math.max(
    -HERO_MAX_ELEVATION_RAD,
    Math.min(HERO_MAX_ELEVATION_RAD, baseElevation + pitch)
  )
  const azimuth = baseAzimuth + yaw
  const horizontal = Math.cos(elevation) * radius
  const lift = Number.isFinite(bob) ? bob : 0
  return {
    pos: [
      tx + Math.sin(azimuth) * horizontal,
      ty + Math.sin(elevation) * radius + lift,
      tz + Math.cos(azimuth) * horizontal,
    ],
    target: [tx, ty, tz],
  }
}

/** Options of {@link useHeroAnimation}. */
export interface UseHeroAnimationOptions {
  /** Freeze drift / parallax and snap to the base pose (live toggle safe). */
  reducedMotion?: boolean
  /** Base framing (default `HUB_POSE`). */
  pose?: Pick<CameraPose, "pos" | "target">
}

/** Mutable per-frame refs owned by {@link useHeroAnimation}. */
export interface HeroAnimationRefs {
  /** Smoothed pointer NDC x / y (eased toward the live pointer, 0 at rest). */
  readonly pointer: RefObject<{ x: number; y: number }>
  /** Current total yaw offset around the hub target (radians, drift + parallax). */
  readonly yaw: RefObject<number>
  /** Current total pitch offset around the hub target (radians, drift + parallax). */
  readonly pitch: RefObject<number>
  /** Current vertical float offset (world units). */
  readonly bob: RefObject<number>
}

/**
 * Drives the hero camera inside an R3F `<Canvas>`: call once from a component
 * under `<Canvas>`. Returns the refs it writes so other cosmetic layers can
 * read the eased values without triggering React renders.
 */
export function useHeroAnimation(
  options: UseHeroAnimationOptions = {}
): HeroAnimationRefs {
  const { reducedMotion = false, pose = HUB_POSE } = options

  const size = useThree((state) => state.size)
  const aspect = size.height > 0 ? size.width / size.height : 0
  const framedPose = useMemo(() => heroFramedPose(pose, aspect), [pose, aspect])

  const pointerRef = useRef({ x: 0, y: 0 })
  const targetRef = useRef({ x: 0, y: 0, active: false })
  const yawRef = useRef(0)
  const pitchRef = useRef(0)
  const bobRef = useRef(0)

  // Window pointer → NDC target (passive; leaving / blur eases back to 0).
  useEffect(() => {
    if (typeof window === "undefined") return
    const target = targetRef.current

    const onMove = (event: PointerEvent) => {
      const w = window.innerWidth || 1
      const h = window.innerHeight || 1
      target.x = clampNdc((event.clientX / w) * 2 - 1)
      target.y = clampNdc(-((event.clientY / h) * 2 - 1))
      target.active = true
    }
    const onLeave = () => {
      target.active = false
    }

    window.addEventListener("pointermove", onMove, { passive: true })
    window.addEventListener("pointercancel", onLeave, { passive: true })
    window.addEventListener("blur", onLeave)
    document.documentElement.addEventListener("pointerleave", onLeave)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointercancel", onLeave)
      window.removeEventListener("blur", onLeave)
      document.documentElement.removeEventListener("pointerleave", onLeave)
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(
      Math.max(Number.isFinite(delta) ? delta : 0, 0),
      MAX_FRAME_DT
    )
    const pointer = pointerRef.current
    let yaw = 0
    let pitch = 0
    let bob = 0

    if (!reducedMotion) {
      const target = targetRef.current
      const goalX = target.active ? target.x : 0
      const goalY = target.active ? target.y : 0
      const k = dampFactor(HERO_POINTER_DAMP_LAMBDA, dt)
      pointer.x += (goalX - pointer.x) * k
      pointer.y += (goalY - pointer.y) * k

      const drift = heroDriftAngles(state.clock.elapsedTime)
      const parallax = heroPointerAngles(pointer.x, pointer.y)
      yaw = drift.yaw + parallax.yaw
      pitch = drift.pitch + parallax.pitch
      bob = drift.bob
    } else {
      pointer.x = 0
      pointer.y = 0
    }

    yawRef.current = yaw
    pitchRef.current = pitch
    bobRef.current = bob

    const offset = heroCameraOffset(framedPose, yaw, pitch, bob)
    const camera = state.camera
    camera.position.set(offset.pos[0], offset.pos[1], offset.pos[2])
    camera.lookAt(offset.target[0], offset.target[1], offset.target[2])
  })

  return { pointer: pointerRef, yaw: yawRef, pitch: pitchRef, bob: bobRef }
}
