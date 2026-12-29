/**
 * Procedural 3D fallbacks for the real-3D hub.
 *
 * Rendered only while a v2 GLB is loading or when MinIO / an asset is
 * unavailable. Every fallback is clean smooth PBR geometry (lathes, capsules,
 * tori, boxes) — never a sprite or a pixel plane — so the workshop still reads
 * as real 3D and every station stays playable offline.
 *
 * Geometry args are literal JSX (`<boxGeometry args={…} />`) so no extra
 * buffers are cached or leaked; the shared materials come from
 * `realMaterials.ts`.
 */
import type { Ref } from "react"
import * as THREE from "three"

import type { ContainerType } from "@/lib/container"
import {
  getRealGlassMaterial,
  sharedRealMaterial,
} from "./realMaterials"

// ── Shared cloth / ceramic / glow materials (lazy module singletons) ─────────

const fb = {
  _awningCream: null as THREE.MeshStandardMaterial | null,
  _awningTerra: null as THREE.MeshStandardMaterial | null,
  _cream: null as THREE.MeshStandardMaterial | null,
  _glow: null as THREE.MeshStandardMaterial | null,
  _eye: null as THREE.MeshStandardMaterial | null,
  _ivory: null as THREE.MeshStandardMaterial | null,
  _rubber: null as THREE.MeshStandardMaterial | null,
  get awningCream() {
    return (this._awningCream ??= new THREE.MeshStandardMaterial({
      color: "#f3e6d2",
      roughness: 0.92,
      side: THREE.DoubleSide,
    }))
  },
  get awningTerra() {
    return (this._awningTerra ??= new THREE.MeshStandardMaterial({
      color: "#c8793f",
      roughness: 0.9,
      side: THREE.DoubleSide,
    }))
  },
  get cream() {
    return (this._cream ??= new THREE.MeshStandardMaterial({
      color: "#e7d4b1",
      roughness: 0.45,
    }))
  },
  get glow() {
    return (this._glow ??= new THREE.MeshStandardMaterial({
      color: "#37a494",
      emissive: "#22897b",
      emissiveIntensity: 1.1,
      roughness: 0.2,
    }))
  },
  get eye() {
    return (this._eye ??= new THREE.MeshStandardMaterial({
      color: "#ffc35c",
      emissive: "#ff9429",
      emissiveIntensity: 2.2,
      roughness: 0.3,
    }))
  },
  get ivory() {
    return (this._ivory ??= new THREE.MeshStandardMaterial({
      color: "#efe2c7",
      roughness: 0.36,
      metalness: 0.05,
    }))
  },
  get rubber() {
    return (this._rubber ??= new THREE.MeshStandardMaterial({
      color: "#33312d",
      roughness: 0.86,
    }))
  },
}

// ── Props ────────────────────────────────────────────────────────────────────

export function FallbackPedestal() {
  const stone = sharedRealMaterial("stone")
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-pedestal">
      <mesh position={[0, 0.27, 0]} material={stone} castShadow receiveShadow>
        <cylinderGeometry args={[0.56, 0.64, 0.54, 40]} />
      </mesh>
      <mesh position={[0, 0.58, 0]} material={stone} castShadow receiveShadow>
        <cylinderGeometry args={[0.675, 0.675, 0.08, 40]} />
      </mesh>
      <mesh position={[0, 0.5, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.6, 0.025, 10, 48]} />
      </mesh>
    </group>
  )
}

export function FallbackCauldron() {
  const iron = sharedRealMaterial("iron")
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-cauldron">
      <mesh
        position={[0, 0.62, 0]}
        scale={[1, 0.92, 1]}
        material={iron}
        castShadow
        receiveShadow
      >
        <sphereGeometry args={[0.6, 36, 22]} />
      </mesh>
      <mesh position={[0, 1.06, 0]} rotation={[Math.PI / 2, 0, 0]} material={iron} castShadow>
        <torusGeometry args={[0.5, 0.075, 14, 48]} />
      </mesh>
      <mesh position={[0, 1.13, 0]} rotation={[-Math.PI / 2, 0, 0]} material={fb.glow}>
        <circleGeometry args={[0.43, 40]} />
      </mesh>
      {[0, 120, 240].map((deg) => {
        const a = (deg * Math.PI) / 180
        return (
          <mesh
            key={deg}
            position={[Math.cos(a) * 0.36, 0.16, Math.sin(a) * 0.36]}
            material={iron}
            castShadow
          >
            <cylinderGeometry args={[0.07, 0.05, 0.34, 12]} />
          </mesh>
        )
      })}
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          position={[side * 0.63, 0.74, 0]}
          rotation={[0, Math.PI / 2, 0]}
          material={brass}
        >
          <torusGeometry args={[0.11, 0.03, 10, 24]} />
        </mesh>
      ))}
    </group>
  )
}

export function FallbackShelfBay() {
  const wood = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-shelf-bay">
      <mesh position={[0, 0, -0.45]} material={wood} receiveShadow>
        <boxGeometry args={[2.4, 1.8, 0.06]} />
      </mesh>
      {[0.06, -0.56, -0.855].map((y, i) => (
        <mesh key={y} position={[0, y, -0.21]} material={wood} castShadow receiveShadow>
          <boxGeometry args={[2.3, i === 2 ? 0.09 : 0.08, 0.48]} />
        </mesh>
      ))}
      {[-1.14, 1.14].map((x) => (
        <mesh key={x} position={[x, 0, -0.1]} material={wood} castShadow receiveShadow>
          <boxGeometry args={[0.12, 1.8, 0.24]} />
        </mesh>
      ))}
      <mesh position={[0, 0.84, -0.1]} material={wood} castShadow>
        <boxGeometry args={[2.4, 0.12, 0.26]} />
      </mesh>
      <mesh position={[0, 0.84, 0.03]} material={brass}>
        <boxGeometry args={[0.4, 0.06, 0.03]} />
      </mesh>
    </group>
  )
}

export function FallbackStall() {
  const wood = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  const stripes = Array.from({ length: 10 }, (_, i) => i)
  return (
    <group name="fallback-stall">
      <mesh position={[0, 0.52, -0.05]} material={wood} castShadow receiveShadow>
        <boxGeometry args={[2.5, 1.04, 1.25]} />
      </mesh>
      <mesh position={[0, 1.085, 0]} material={wood} castShadow receiveShadow>
        <boxGeometry args={[2.62, 0.09, 1.48]} />
      </mesh>
      {[-1.24, 1.24].map((x) => (
        <mesh key={x} position={[x, 1.17, -0.72]} material={wood} castShadow>
          <boxGeometry args={[0.13, 2.34, 0.13]} />
        </mesh>
      ))}
      <group position={[0, 2.34, -0.02]} rotation={[0.1, 0, 0]}>
        {stripes.map((i) => (
          <mesh
            key={i}
            position={[-1.35 + i * 0.3, 0, 0]}
            material={i % 2 === 0 ? fb.awningCream : fb.awningTerra}
            castShadow
          >
            <boxGeometry args={[0.3, 0.06, 1.9]} />
          </mesh>
        ))}
      </group>
      {stripes.map((i) => (
        <mesh
          key={`valance-${i}`}
          position={[-1.35 + i * 0.3, 2.1, 0.9]}
          material={i % 2 === 0 ? fb.awningCream : fb.awningTerra}
        >
          <boxGeometry args={[0.3, 0.2, 0.04]} />
        </mesh>
      ))}
      <mesh position={[0, 2.46, -0.0]} material={brass}>
        <boxGeometry args={[2.84, 0.05, 0.08]} />
      </mesh>
    </group>
  )
}

/**
 * Chest fallback whose lid group is named `chest_lid` at the real hinge.
 * `lidRef` lets `RealChest` swing the fallback lid with the same damped
 * animation as the GLB lid when the model is unavailable.
 */
export function FallbackChest({
  lidRef,
}: {
  lidRef?: Ref<THREE.Group>
} = {}) {
  const wood = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-chest">
      <mesh position={[0, 0.25, 0]} material={wood} castShadow receiveShadow>
        <boxGeometry args={[1.3, 0.5, 0.8]} />
      </mesh>
      {[-0.44, 0.44].map((x) => (
        <mesh key={x} position={[x, 0.26, 0]} material={brass}>
          <boxGeometry args={[0.09, 0.52, 0.83]} />
        </mesh>
      ))}
      <mesh position={[0, 0.3, 0.405]} material={brass}>
        <boxGeometry args={[0.16, 0.18, 0.03]} />
      </mesh>
      <group ref={lidRef} name="chest_lid" position={[0, 0.5, -0.4]}>
        <mesh position={[0, 0.15, 0.4]} material={wood} castShadow receiveShadow>
          <boxGeometry args={[1.3, 0.3, 0.8]} />
        </mesh>
        {[-0.44, 0.44].map((x) => (
          <mesh key={x} position={[x, 0.16, 0.4]} material={brass}>
            <boxGeometry args={[0.09, 0.32, 0.83]} />
          </mesh>
        ))}
      </group>
    </group>
  )
}

export function FallbackLantern({ glow = true }: { glow?: boolean }) {
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-lantern">
      <mesh position={[0, -0.02, 0]} rotation={[0, Math.PI / 2, 0]} material={brass}>
        <torusGeometry args={[0.03, 0.01, 8, 20]} />
      </mesh>
      <mesh position={[0, -0.1, 0]} material={brass}>
        <coneGeometry args={[0.17, 0.13, 24]} />
      </mesh>
      <mesh position={[0, -0.24, 0]} material={glow ? fb.eye : fb.cream}>
        <sphereGeometry args={[0.105, 24, 18]} />
      </mesh>
      <mesh position={[0, -0.345, 0]} material={brass}>
        <cylinderGeometry args={[0.1, 0.07, 0.05, 24]} />
      </mesh>
      {[0, 90, 180, 270].map((deg) => (
        <mesh
          key={deg}
          position={[Math.cos((deg * Math.PI) / 180) * 0.115, -0.24, Math.sin((deg * Math.PI) / 180) * 0.115]}
          material={brass}
        >
          <cylinderGeometry args={[0.009, 0.009, 0.2, 8]} />
        </mesh>
      ))}
    </group>
  )
}

export function FallbackCrate() {
  const wood = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-crate">
      <mesh position={[0, 0.225, 0]} material={wood} castShadow receiveShadow>
        <boxGeometry args={[0.44, 0.45, 0.44]} />
      </mesh>
      {[-0.225, 0.225].map((x) => (
        <mesh key={x} position={[x, 0.225, 0]} material={brass}>
          <boxGeometry args={[0.02, 0.46, 0.46]} />
        </mesh>
      ))}
    </group>
  )
}

export function FallbackCoin() {
  const gold = sharedRealMaterial("brass")
  return (
    <mesh name="fallback-coin" rotation={[0, 0, 0]} material={gold} castShadow>
      <cylinderGeometry args={[0.1, 0.1, 0.03, 28]} />
    </mesh>
  )
}

/** Robot fallback with the same animated pivots as `robot.glb`. */
export function FallbackRobot() {
  const ivory = fb.ivory
  const brass = sharedRealMaterial("brass")
  return (
    <group name="fallback-robot">
      <mesh position={[0, 0.05, 0]} rotation={[0, 0, Math.PI / 2]} material={fb.rubber} castShadow>
        <cylinderGeometry args={[0.11, 0.11, 0.16, 24]} />
      </mesh>
      <mesh position={[0, 0.19, 0]} scale={[1, 1.12, 0.95]} material={ivory} castShadow>
        <sphereGeometry args={[0.125, 28, 20]} />
      </mesh>
      <mesh position={[0, 0.155, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
        <torusGeometry args={[0.124, 0.014, 8, 28]} />
      </mesh>
      <group name="robot_head" position={[0, 0.34, 0]}>
        <mesh position={[0, 0.06, 0]} scale={[1.18, 0.86, 0.98]} material={ivory} castShadow>
          <sphereGeometry args={[0.12, 28, 20]} />
        </mesh>
        <mesh position={[-0.048, 0.07, 0.104]} material={fb.eye}>
          <sphereGeometry args={[0.024, 16, 12]} />
        </mesh>
        <mesh position={[0.048, 0.07, 0.104]} material={fb.eye}>
          <sphereGeometry args={[0.024, 16, 12]} />
        </mesh>
        <mesh position={[0, 0.155, 0]} material={brass}>
          <cylinderGeometry args={[0.006, 0.006, 0.08, 8]} />
        </mesh>
        <mesh position={[0, 0.2, 0]} material={fb.eye}>
          <sphereGeometry args={[0.024, 16, 12]} />
        </mesh>
      </group>
      <group name="robot_arm_left" position={[-0.142, 0.262, 0]} rotation={[0, 0, -0.55]}>
        <mesh position={[-0.035, -0.07, 0]} material={ivory} castShadow>
          <capsuleGeometry args={[0.038, 0.09, 6, 14]} />
        </mesh>
      </group>
      <group name="robot_arm_right" position={[0.142, 0.262, 0]} rotation={[0, 0, 0.55]}>
        <mesh position={[0.035, -0.07, 0]} material={ivory} castShadow>
          <capsuleGeometry args={[0.038, 0.09, 6, 14]} />
        </mesh>
      </group>
    </group>
  )
}

/** Procedural container fallback (bowl / flask / apothecary jar). */
export function FallbackContainer({ kind }: { kind: ContainerType }) {
  const brass = sharedRealMaterial("brass")
  const glass = getRealGlassMaterial()
  if (kind === "solid") {
    return (
      <group name="fallback-bowl">
        <mesh position={[0, 0.02, 0]} material={sharedRealMaterial("stone")} castShadow>
          <cylinderGeometry args={[0.115, 0.12, 0.04, 28]} />
        </mesh>
        <mesh position={[0, 0.105, 0]} material={fb.cream} castShadow receiveShadow>
          <cylinderGeometry args={[0.205, 0.125, 0.15, 36]} />
        </mesh>
        <mesh position={[0, 0.185, 0]} rotation={[-Math.PI / 2, 0, 0]} material={fb.glow}>
          <circleGeometry args={[0.18, 32]} />
        </mesh>
        <mesh position={[0, 0.13, 0]} rotation={[Math.PI / 2, 0, 0]} material={brass}>
          <torusGeometry args={[0.185, 0.008, 8, 36]} />
        </mesh>
      </group>
    )
  }
  return (
    <group name="fallback-bottle">
      <mesh position={[0, 0.13, 0]} material={fb.glow}>
        <sphereGeometry args={[0.082, 22, 16]} />
      </mesh>
      <mesh position={[0, 0.12, 0]} material={glass} renderOrder={2}>
        <sphereGeometry args={[kind === "gas" ? 0.105 : 0.125, 28, 20]} />
      </mesh>
      {kind === "gas" ? (
        <mesh position={[0, 0.21, 0]} material={glass} renderOrder={2}>
          <cylinderGeometry args={[0.1, 0.1, 0.16, 28, 1, true]} />
        </mesh>
      ) : null}
      <mesh position={[0, 0.3, 0]} material={glass} renderOrder={2}>
        <cylinderGeometry args={[0.036, 0.036, 0.11, 20]} />
      </mesh>
      <mesh position={[0, 0.385, 0]} material={sharedRealMaterial("walnut")}>
        <cylinderGeometry args={[0.038, 0.032, 0.06, 20]} />
      </mesh>
    </group>
  )
}
