/**
 * RealRobot — the wind-up helper robot hauling the sold-out crate along the
 * C25 path (`anchors.ROBOT_PATH`, 2.8 s), rendered with `robot.glb` +
 * `crate.glb` (real 3D, no sprite sheet).
 *
 * Timing semantics match the legacy `Robot` exactly:
 * - `sampleRobotPath(seconds)` drives position / lift bounce / carrying /
 *   exit fade; the clock is latched on the first playing frame or taken from
 *   `startedAt`, scaled by `speed`;
 * - hidden while idle; `onPlayEnd` fires exactly once per walk; under
 *   `reducedMotion` it fires immediately and nothing travels.
 *
 * Real-3D motion: the robot turns to face its direction of travel (heading
 * damped per leg), bobs / leans while rolling, turns its head, raises both
 * arms overhead while carrying the `crate.glb` (origin base-centred, held
 * above the head), and fades out over the last 0.3 s by fading every cloned
 * material (robot + crate). A dotted brass inlay track marks the lane.
 */
import { useCallback, useEffect, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"

import {
  ROBOT,
  ROBOT_PATH,
  sampleRobotPath,
} from "../anchors"
import { dampFactor } from "../cameraPoses"
import { FallbackCrate, FallbackRobot } from "./ProceduralFallbacks"
import { RealModel } from "./RealModel"
import {
  ROBOT_ARM_CARRY_Z,
  ROBOT_CRATE_LIFT_Y,
  ROBOT_CRATE_SCALE,
  robotHeadingForLeg,
  shortestAngleDelta,
} from "./realLayout"
const ARM_REST_Z = 0.55

// ── Dotted brass lane inlay (one instanced draw call) ────────────────────────

/** Floor points of the dotted brass lane (skip the in-place lift waypoint). */
export function robotTrackDots(spacing = 0.27): [number, number, number][] {
  const legs: [number, number][] = [
    [0, 1],
    [1, 3],
    [3, 4],
    [4, 5],
  ]
  const dots: [number, number, number][] = []
  for (const [fromIndex, toIndex] of legs) {
    const from = ROBOT_PATH[fromIndex].position
    const to = ROBOT_PATH[toIndex].position
    const dx = to[0] - from[0]
    const dz = to[2] - from[2]
    const length = Math.hypot(dx, dz)
    const steps = Math.max(1, Math.round(length / spacing))
    for (let i = 0; i < steps; i++) {
      const u = i / steps
      dots.push([from[0] + dx * u, 0.018, from[2] + dz * u])
    }
  }
  return dots
}

const TRACK_DOTS = robotTrackDots()

let trackMaterial: THREE.MeshStandardMaterial | null = null
function getTrackMaterial(): THREE.MeshStandardMaterial {
  if (!trackMaterial) {
    trackMaterial = new THREE.MeshStandardMaterial({
      name: "real-robot-track",
      color: "#e0b25f",
      metalness: 0.95,
      roughness: 0.28,
      emissive: "#6b4410",
      emissiveIntensity: 0.35,
    })
  }
  return trackMaterial
}

/** Dotted brass lane inlay on the floor (real geometry, optional decoration). */
export function RealRobotTrack() {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const material = getTrackMaterial()

  useEffect(() => {
    const mesh = meshRef.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    for (let i = 0; i < TRACK_DOTS.length; i++) {
      const [x, y, z] = TRACK_DOTS[i]
      dummy.position.set(x, y, z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [])

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, material, TRACK_DOTS.length]}
      frustumCulled={false}
      receiveShadow
      name="robot-track"
    >
      <cylinderGeometry args={[0.036, 0.036, 0.01, 16]} />
    </instancedMesh>
  )
}

// ── Robot ────────────────────────────────────────────────────────────────────

export interface RealRobotProps {
  /** Start the 2.8 s walk. When false the robot is hidden (idle). */
  playing?: boolean
  /** Reduced motion: no travel; `onPlayEnd` fires instantly. */
  reducedMotion?: boolean
  /** Called exactly once when the walk ends (or immediately under reduced motion). */
  onPlayEnd?: () => void
  /** Optional R3F clock time (seconds) when the walk started. */
  startedAt?: number
  /** Playback speed multiplier (default 1 → 2.8 s; 2 → 1.4 s). */
  speed?: number
  /** Master visibility switch. Default true. */
  visible?: boolean
}

type FadeMaterial = THREE.Material & { opacity: number; transparent: boolean }

/** Applies the exit-fade opacity to every material under the robot subtree. */
function fadeSubtree(root: THREE.Object3D, opacity: number): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (const material of materials) {
      if (!material) continue
      const fade = material as FadeMaterial
      if (typeof fade.opacity !== "number") continue
      fade.transparent = true
      fade.opacity = opacity
      fade.depthWrite = opacity > 0.35
    }
  })
}

/** Real-3D helper robot along the C25 lane. Presentational only. */
export function RealRobot({
  playing = false,
  reducedMotion = false,
  onPlayEnd,
  startedAt,
  speed = 1,
  visible = true,
}: RealRobotProps) {
  const rootRef = useRef<THREE.Group>(null)
  const rigRef = useRef<THREE.Group>(null)
  const crateRef = useRef<THREE.Group>(null)
  const headRef = useRef<THREE.Object3D | null>(null)
  const armLeftRef = useRef<THREE.Object3D | null>(null)
  const armRightRef = useRef<THREE.Object3D | null>(null)
  const headingRef = useRef(robotHeadingForLeg("hatch") ?? -Math.PI / 2)

  const runRef = useRef<{ token: string; ended: boolean; start: number | null }>({
    token: "",
    ended: false,
    start: null,
  })
  const onEndRef = useRef(onPlayEnd)
  useEffect(() => {
    onEndRef.current = onPlayEnd
  }, [onPlayEnd])

  const active = playing && !reducedMotion && visible !== false
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 1

  useEffect(
    () => () => {
      headRef.current = null
      armLeftRef.current = null
      armRightRef.current = null
    },
    []
  )

  const handleRobotInstance = useCallback((scene: THREE.Object3D | null) => {
    headRef.current = scene?.getObjectByName("robot_head") ?? null
    armLeftRef.current = scene?.getObjectByName("robot_arm_left") ?? null
    armRightRef.current = scene?.getObjectByName("robot_arm_right") ?? null
  }, [])

  const startHeading = robotHeadingForLeg("hatch") ?? -Math.PI / 2
  const crateBaseY = ROBOT_CRATE_LIFT_Y - 0.5 * 0.45 * ROBOT_CRATE_SCALE

  useFrame((state, delta) => {
    const dt = Math.min(Math.max(Number.isFinite(delta) ? delta : 0, 0), 0.1)
    const run = runRef.current
    const token = `${playing ? 1 : 0}|${startedAt ?? "auto"}|${
      visible === false ? 0 : 1
    }`
    if (run.token !== token) {
      run.token = token
      run.ended = false
      run.start = startedAt ?? null
      headingRef.current = startHeading
    }
    const root = rootRef.current
    if (!playing || visible === false) {
      if (root) root.visible = false
      return
    }
    if (reducedMotion) {
      if (root) root.visible = false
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

    // Heading follows the travel direction of the current leg (damped).
    const legHeading = robotHeadingForLeg(sample.leg)
    if (legHeading !== null) {
      headingRef.current +=
        shortestAngleDelta(headingRef.current, legHeading) * dampFactor(7, dt)
    }

    const moving =
      sample.phase === "walk-empty" ||
      sample.phase === "carry" ||
      sample.phase === "exit"
    const bob = moving ? Math.abs(Math.sin(elapsed * 13)) * 0.018 : 0

    if (root) {
      root.visible = sample.opacity > 0.001
      root.position.set(sample.x, sample.y, sample.z)
      root.rotation.set(0, headingRef.current, 0)
    }
    const rig = rigRef.current
    if (rig) {
      rig.position.y = bob
      rig.rotation.z = moving ? Math.sin(elapsed * 13) * 0.025 : 0
      rig.rotation.x = moving ? 0.04 : 0
    }

    // Exit fade: fade every cloned material (robot + carried crate).
    if (root) fadeSubtree(root, sample.opacity)

    // Arms: raise overhead while carrying, swing while rolling.
    const swing = moving ? Math.sin(elapsed * 13) * 0.16 : 0
    const left = armLeftRef.current
    const right = armRightRef.current
    if (left) {
      const target = sample.carrying ? -ROBOT_ARM_CARRY_Z : -ARM_REST_Z + swing
      left.rotation.z += (target - left.rotation.z) * dampFactor(10, dt)
    }
    if (right) {
      const target = sample.carrying ? ROBOT_ARM_CARRY_Z : ARM_REST_Z - swing
      right.rotation.z += (target - right.rotation.z) * dampFactor(10, dt)
    }
    const head = headRef.current
    if (head) {
      const targetYaw = sample.carrying
        ? Math.sin(elapsed * 2.2) * 0.16
        : Math.sin(elapsed * 3.1) * 0.28
      head.rotation.y += (targetYaw - head.rotation.y) * dampFactor(6, dt)
      const targetNod = sample.carrying ? -0.08 : Math.sin(elapsed * 6.5) * 0.04
      head.rotation.x += (targetNod - head.rotation.x) * dampFactor(6, dt)
    }

    const crate = crateRef.current
    if (crate) crate.visible = sample.carrying

    if (elapsed >= ROBOT.totalSeconds && !run.ended) {
      run.ended = true
      onEndRef.current?.()
    }
  })

  return (
    <group ref={rootRef} name="real-robot" visible={active}>
      <group ref={rigRef} name="robot-rig">
        <RealModel
          model="robot"
          fallback={<FallbackRobot />}
          cloneMaterials
          onInstance={handleRobotInstance}
          name="robot-model"
        />
        <group ref={crateRef} position={[0, crateBaseY, 0.03]} visible={false} name="robot-crate">
          <RealModel
            model="crate"
            fallback={<FallbackCrate />}
            cloneMaterials
            scale={ROBOT_CRATE_SCALE}
            position={[0, 0, 0]}
            rotation={[0, 0.2, 0]}
            name="robot-crate-model"
          />
        </group>
      </group>
    </group>
  )
}

export default RealRobot
