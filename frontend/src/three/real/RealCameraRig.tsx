/**
 * RealCameraRig — close-up camera rig for the real-3D hub.
 *
 * Same behaviour as `CameraRig` (damped pos/target toward the pose with
 * lambda 5, instant cut under reduced motion, ±6° pointer parallax only in
 * the hub pose and never while dragging, publishes the camera to the DOM
 * projection bridge so hotspot plates, drag chips and drop rings keep
 * projecting from the live camera) but resolves poses from
 * `realCameraPoses.ts` (tight close-ups per object), accepts per-pose
 * `overrides` from `RealHubScene`, and frames for the live canvas aspect
 * (`getAspectAdjustedRealPose`): narrow portrait canvases pull back along the
 * view ray so the hub anchors and every close-up tag stay on-screen, while
 * landscape / 4:3 / compact aspects keep the authored poses unchanged.
 *
 * The legacy `CameraRig` + `cameraPoses` stay untouched for the old pixel
 * scene tests.
 */
import { useEffect, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"

import {
  MAX_FRAME_DT,
  PARALLAX_DAMP_LAMBDA,
  POSE_DAMP_LAMBDA,
  applyHubParallax,
  dampFactor,
  isHubIdlePose,
  parallaxYawForPointer,
  type CameraPoseId,
  type CameraViewport,
} from "../cameraPoses"
import {
  clearHubCameraFrame,
  publishHubCameraFrame,
} from "../useProjectedAnchors"
import {
  getAspectAdjustedRealPose,
  realFarPlane,
  type RealPoseOverrides,
} from "./realCameraPoses"

export interface RealCameraRigProps {
  /** Target pose id (`hub`, a station close-up, `banner`/player, `notices`…). */
  pose: CameraPoseId
  /** Reduced motion: camera cuts instantly, parallax is disabled. */
  reducedMotion: boolean
  /** Frameloop is off (hidden tab / sheet open): skip all camera updates. */
  paused?: boolean
  /** World drag active: pointer parallax eases back to zero and is ignored. */
  dragging?: boolean
  /** Master switch for pointer parallax (default true; only applies in `hub`). */
  parallax?: boolean
  /**
   * Legacy layout bucket (compact / mobile / landscape). Accepted for API
   * compatibility only: the real camera is framed from the live canvas aspect
   * (`aspectAdjustedPose`), which already pulls back on narrow portrait
   * screens while leaving 4:3 / compact identical to desktop.
   */
  viewport?: CameraViewport
  /** Damping rate for position/target in 1/s (default 5). */
  lambda?: number
  /** Optional per-pose overrides (the no-menu interaction layer may pass these). */
  overrides?: RealPoseOverrides
}

const MOVE_EPSILON = 1e-4

interface PointerState {
  x: number
  y: number
  active: boolean
}

interface PublishedState {
  x: number
  y: number
  z: number
  qx: number
  qy: number
  qz: number
  qw: number
  fov: number
  width: number
  height: number
}

export function RealCameraRig({
  pose,
  reducedMotion,
  paused = false,
  dragging = false,
  parallax = true,
  lambda = POSE_DAMP_LAMBDA,
  overrides,
}: RealCameraRigProps) {
  const camera = useThree((state) => state.camera)
  const gl = useThree((state) => state.gl)
  const width = useThree((state) => state.size.width)
  const height = useThree((state) => state.size.height)

  const pointerRef = useRef<PointerState>({ x: 0, y: 0, active: false })
  const lookAtRef = useRef(new THREE.Vector3(0.2, 1.3, -0.4))
  const yawRef = useRef(0)
  const initializedRef = useRef(false)
  const publishedRef = useRef<PublishedState | null>(null)
  const desiredPosRef = useRef(new THREE.Vector3())
  const desiredTargetRef = useRef(new THREE.Vector3())

  // Pointer position in canvas-normalised device coords (−1…1).
  useEffect(() => {
    if (typeof window === "undefined") return
    const pointer = pointerRef.current

    const onMove = (event: PointerEvent) => {
      const canvas = gl.domElement
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      const w = rect.width || window.innerWidth
      const h = rect.height || window.innerHeight
      if (w <= 0 || h <= 0) return
      const nx = ((event.clientX - rect.left) / w) * 2 - 1
      const ny = -(((event.clientY - rect.top) / h) * 2 - 1)
      pointer.x = Math.max(-1, Math.min(1, nx))
      pointer.y = Math.max(-1, Math.min(1, ny))
      pointer.active = Number.isFinite(pointer.x) && Number.isFinite(pointer.y)
    }
    const onLeave = () => {
      pointer.x = 0
      pointer.y = 0
      pointer.active = false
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
  }, [gl])

  // Forget the published camera when this rig goes away (canvas unmount).
  useEffect(() => {
    const cam = camera
    return () => clearHubCameraFrame(cam)
  }, [camera])

  useFrame((state, delta) => {
    if (paused) return
    const cam = state.camera
    const dt = Math.min(
      Math.max(Number.isFinite(delta) ? delta : 0, 0),
      MAX_FRAME_DT
    )

    // 1. Desired pose: per-pose overrides first, then aspect-aware pull-back
    //    along the view ray (narrow portrait canvases dolly out; landscape
    //    aspects leave the authored pose untouched).
    const { width: liveWidth, height: liveHeight } = state.size
    const aspect =
      liveWidth > 0 && liveHeight > 0 ? liveWidth / liveHeight : 0
    const base = getAspectAdjustedRealPose(pose, aspect, overrides)

    // 2. Pointer parallax: hub pose only, not while dragging, never reduced.
    const pointer = pointerRef.current
    const parallaxActive =
      parallax &&
      isHubIdlePose(pose) &&
      !dragging &&
      !reducedMotion &&
      pointer.active
    const yawTarget = parallaxActive ? parallaxYawForPointer(pointer.x) : 0
    if (reducedMotion) {
      yawRef.current = 0
    } else {
      yawRef.current +=
        (yawTarget - yawRef.current) * dampFactor(PARALLAX_DAMP_LAMBDA, dt)
    }
    const desired =
      yawRef.current !== 0 ? applyHubParallax(base, yawRef.current) : base

    const desiredPos = desiredPosRef.current.set(
      desired.pos[0],
      desired.pos[1],
      desired.pos[2]
    )
    const desiredTarget = desiredTargetRef.current.set(
      desired.target[0],
      desired.target[1],
      desired.target[2]
    )

    // 3. Snap on the first frame or under reduced motion; otherwise damp.
    if (reducedMotion || !initializedRef.current) {
      cam.position.copy(desiredPos)
      lookAtRef.current.copy(desiredTarget)
      initializedRef.current = true
    } else {
      const k = dampFactor(lambda, dt)
      cam.position.lerp(desiredPos, k)
      lookAtRef.current.lerp(desiredTarget, k)
    }
    cam.lookAt(lookAtRef.current)

    const perspective = cam as THREE.PerspectiveCamera
    if (
      typeof perspective.fov === "number" &&
      perspective.fov !== desired.fov
    ) {
      perspective.fov = desired.fov
      perspective.updateProjectionMatrix()
    }
    // Grow the far plane when a long portrait pull-back needs it (never shrink
    // below the authored CAMERA_FAR) so the room's far corner never clips.
    if (typeof perspective.far === "number") {
      const requiredFar = realFarPlane(cam.position.distanceTo(lookAtRef.current))
      if (Math.abs(perspective.far - requiredFar) > 1e-3) {
        perspective.far = requiredFar
        perspective.updateProjectionMatrix()
      }
    }
    cam.updateMatrixWorld()

    // 4. Publish to the DOM projection bridge when the camera moved / resized.
    const last = publishedRef.current
    const fov = typeof perspective.fov === "number" ? perspective.fov : 0
    const moved =
      !last ||
      last.width !== width ||
      last.height !== height ||
      last.fov !== fov ||
      Math.abs(last.x - cam.position.x) > MOVE_EPSILON ||
      Math.abs(last.y - cam.position.y) > MOVE_EPSILON ||
      Math.abs(last.z - cam.position.z) > MOVE_EPSILON ||
      Math.abs(last.qx - cam.quaternion.x) > MOVE_EPSILON ||
      Math.abs(last.qy - cam.quaternion.y) > MOVE_EPSILON ||
      Math.abs(last.qz - cam.quaternion.z) > MOVE_EPSILON ||
      Math.abs(last.qw - cam.quaternion.w) > MOVE_EPSILON
    publishHubCameraFrame(cam, width, height, moved)
    if (moved) {
      publishedRef.current = {
        x: cam.position.x,
        y: cam.position.y,
        z: cam.position.z,
        qx: cam.quaternion.x,
        qy: cam.quaternion.y,
        qz: cam.quaternion.z,
        qw: cam.quaternion.w,
        fov,
        width,
        height,
      }
    }
  })

  return null
}

export default RealCameraRig
