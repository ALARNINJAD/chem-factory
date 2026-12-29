/**
 * `RealModel` — one true-3D GLB prop from the v2 art kit.
 *
 * Loading is isolated per instance: `<ErrorBoundary>` → `<Suspense>` →
 * `useRealModelInstance`. While the GLB is in flight (or when the asset is
 * missing / MinIO is down) the caller's `fallback` — a clean procedural 3D
 * prop, never a sprite — is rendered instead, so one slow or broken asset can
 * never blank the hub or suspend the whole scene.
 *
 * The model is a fresh clone of the optimized per-URL template (see
 * `realAssets.ts`): geometries / materials stay shared; `tint` (locked shelf
 * bays), `cloneMaterials` (robot fade) and `onInstance` (chest lid lookup)
 * operate on the instance only.
 */
import {
  Component,
  Suspense,
  useLayoutEffect,
  type ReactNode,
} from "react"
import * as THREE from "three"

import { useRealModelInstance, type RealModelName } from "./realAssets"
import { cloneAndTintInstance, cloneInstanceMaterials } from "./realMaterials"

// ── Error boundary (one per model instance) ──────────────────────────────────

interface ModelBoundaryProps {
  fallback: ReactNode
  resetKey: string
  children: ReactNode
}

interface ModelBoundaryState {
  failed: boolean
}

class ModelBoundary extends Component<ModelBoundaryProps, ModelBoundaryState> {
  state: ModelBoundaryState = { failed: false }

  static getDerivedStateFromError(): ModelBoundaryState {
    return { failed: true }
  }

  componentDidCatch(error: unknown): void {
    if (import.meta.env.DEV) {
      console.warn(
        "[real-hub] model unavailable; using the procedural 3D fallback.",
        error
      )
    }
  }

  componentDidUpdate(previous: ModelBoundaryProps): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false })
    }
  }

  render(): ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

// ── Ready instance ───────────────────────────────────────────────────────────

interface RealModelReadyProps {
  model: RealModelName
  castShadow: boolean
  receiveShadow: boolean
  tint?: number
  cloneMaterials: boolean
  onInstance?: (scene: THREE.Object3D | null) => void
}

function RealModelReady({
  model,
  castShadow,
  receiveShadow,
  tint,
  cloneMaterials,
  onInstance,
}: RealModelReadyProps) {
  const scene = useRealModelInstance(model)

  useLayoutEffect(() => {
    let owned: THREE.Material[] = []
    if (tint !== undefined && tint !== 1) {
      owned = cloneAndTintInstance(scene, tint, 0.3)
    } else if (cloneMaterials) {
      owned = cloneInstanceMaterials(scene)
    }
    scene.traverse((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh) return
      const material = Array.isArray(mesh.material)
        ? mesh.material[0]
        : (mesh.material as THREE.Material | undefined)
      const physical = material as THREE.MeshPhysicalMaterial | undefined
      const seeThrough =
        !!physical &&
        (physical.transparent === true || (physical.transmission ?? 0) > 0)
      mesh.castShadow = castShadow && !seeThrough
      mesh.receiveShadow = receiveShadow
    })
    onInstance?.(scene)
    return () => {
      onInstance?.(null)
      for (const material of owned) {
        try {
          material.dispose()
        } catch {
          // Disposal must never break unmount.
        }
      }
    }
  }, [scene, castShadow, receiveShadow, tint, cloneMaterials, onInstance])

  return <primitive object={scene} />
}

// ── Public component ─────────────────────────────────────────────────────────

export interface RealModelProps {
  /** v2 GLB model name. */
  model: RealModelName
  /** Procedural 3D stand-in shown while loading and on any load failure. */
  fallback?: ReactNode
  /** Cast shadows from the directional key light (default true). */
  castShadow?: boolean
  /** Receive shadows (default true). */
  receiveShadow?: boolean
  /**
   * Multiply all material colours (1 = unchanged). Clones the instance's
   * materials first — used to dim locked shelf bays.
   */
  tint?: number
  /** Give the instance its own cloned materials (robot exit fade). */
  cloneMaterials?: boolean
  /** Called with the live cloned scene once mounted (and `null` on unmount). */
  onInstance?: (scene: THREE.Object3D | null) => void
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  scale?: number | readonly [number, number, number]
  visible?: boolean
  /** Scene-graph name of the wrapper group. */
  name?: string
  /** Extra scene content rendered next to the model inside the wrapper. */
  children?: ReactNode
}

/** One real GLB prop with isolated Suspense + error-boundary fallback. */
export function RealModel({
  model,
  fallback = null,
  castShadow = true,
  receiveShadow = true,
  tint,
  cloneMaterials = false,
  onInstance,
  position,
  rotation,
  scale,
  visible,
  name,
  children,
}: RealModelProps) {
  const pos: [number, number, number] | undefined = position
    ? [position[0], position[1], position[2]]
    : undefined
  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined
  const scl: number | [number, number, number] | undefined =
    typeof scale === "number"
      ? scale
      : scale
        ? [scale[0], scale[1], scale[2]]
        : undefined

  return (
    <group name={name} position={pos} rotation={rot} scale={scl} visible={visible}>
      <ModelBoundary fallback={fallback} resetKey={model}>
        <Suspense fallback={fallback}>
          <RealModelReady
            model={model}
            castShadow={castShadow}
            receiveShadow={receiveShadow}
            tint={tint}
            cloneMaterials={cloneMaterials}
            onInstance={onInstance}
          />
        </Suspense>
      </ModelBoundary>
      {children}
    </group>
  )
}

export default RealModel
