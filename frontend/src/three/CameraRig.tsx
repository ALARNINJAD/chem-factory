/**
 * CameraRig — animates the hub camera toward a `cameraPoses` pose
 * (design 04 §7.1: "damp pos/target toward pose with lambda 5; if
 * reducedMotion → snap"; pointer parallax ±6° only in the hub pose, never
 * while dragging, zero under reduced motion).
 *
 * - Uses `useFrame` + frame-rate independent damping (`dampFactor`,
 *   `1 − e^(−λ·dt)`); no React state is touched per frame — only refs, the
 *   THREE camera and the projection bridge published for DOM overlays.
 * - Interruptible: the desired pose is recomputed every frame from props, and
 *   damping always starts from the live camera position / look-at target, so a
 *   new `pose`, `viewport` or `reducedMotion` mid-flight retargets smoothly.
 * - The first frame snaps to the pose (no swing-in from the default camera).
 * - No drei / maath imports; R3F + three only.
 */
import { useEffect, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"

import {
  MAX_FRAME_DT,
  PARALLAX_DAMP_LAMBDA,
  POSE_DAMP_LAMBDA,
  adjustPoseForViewport,
  applyHubParallax,
  dampFactor,
  getCameraPose,
  isHubIdlePose,
  parallaxYawForPointer,
  type CameraPoseId,
  type CameraViewport,
} from "./cameraPoses"
import {
  clearHubCameraFrame,
  publishHubCameraFrame,
} from "./useProjectedAnchors"

export interface CameraRigProps {
  /** Target pose id (`hub`, a station hotspot, `banner`/player, `notices`…). */
  pose: CameraPoseId
  /** Reduced motion: camera cuts instantly, parallax is disabled. */
  reducedMotion: boolean
  /** Frameloop is off (hidden tab / sheet open): skip all camera updates. */
  paused?: boolean
  /** World drag active: pointer parallax eases back to zero and is ignored. */
  dragging?: boolean
  /** Master switch for pointer parallax (default true; only applies in `hub`). */
  parallax?: boolean
  /** Layout mode for responsive framing (compact/mobile pull back, §7.1). */
  viewport?: CameraViewport
  /** Damping rate for position/target in 1/s (default 5, §7.1). */
  lambda?: number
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

export function CameraRig({
  pose,
  reducedMotion,
  paused = false,
  dragging = false,
  parallax = true,
  viewport = "desktop",
  lambda = POSE_DAMP_LAMBDA,
}: CameraRigProps) {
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

    // 1. Desired pose for this frame (base framing + responsive pull-back).
    const base = adjustPoseForViewport(getCameraPose(pose), viewport)

    // 2. Pointer parallax: only in the hub pose, not while dragging, never
    //    under reduced motion; damped toward the pointer-driven yaw.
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
