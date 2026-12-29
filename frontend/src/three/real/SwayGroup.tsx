import { useRef, type ReactNode } from "react"
import { useFrame } from "@react-three/fiber"
import type * as THREE from "three"

import { ambientSway } from "./ambientMotion"

export interface SwayGroupProps {
  amplitudeRad: number
  periodSec: number
  phase?: number
  axis?: "x" | "z"
  reducedMotion?: boolean
  children: ReactNode
  name?: string
}

/**
 * Wraps children in a `<group>` whose rotation on `axis` sways with
 * `ambientSway` each frame (frozen under `reducedMotion`). No allocations in
 * the frame loop.
 */
export function SwayGroup({
  amplitudeRad,
  periodSec,
  phase = 0,
  axis = "z",
  reducedMotion = false,
  children,
  name,
}: SwayGroupProps) {
  const ref = useRef<THREE.Group>(null)
  useFrame((state) => {
    const group = ref.current
    if (!group) return
    group.rotation[axis] = ambientSway(
      state.clock.elapsedTime,
      amplitudeRad,
      periodSec,
      phase,
      reducedMotion
    )
  })
  return (
    <group ref={ref} name={name}>
      {children}
    </group>
  )
}
