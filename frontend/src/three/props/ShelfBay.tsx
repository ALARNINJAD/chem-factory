/**
 * `ShelfBay` — one shelf bay of the left-wall shelf bank (design 04 §7.2,
 * §7.4; C1/C20; HVR §3, §9; AM §2.4).
 *
 * A bay is a 128×96-aspect frame (`SHELF_BAY_SIZE` = 2.4 × 1.8 world units)
 * positioned by the parent (`ShelfBank`) in bank-local space:
 * - frame: `shelf-section` sprite plane when loaded, else a procedural plank
 *   assembly (back panel + 4 boards + 2 side posts) in palette colours;
 * - owned functional bay: 10 faint grooves (2 rows × 5) drawn as ONE
 *   `InstancedMesh`, and the bay's containers rendered at their physical
 *   `slot_index` groove (`sectionSlots` → C20), with qty chip + favorite star;
 * - locked bay: no containers, the frame is dimmed and a padlock sprite +
 *   price plaque (coin glyph, no digits) are layered on top;
 * - future bay (`dimmed`, not yet interactive — S3 while S2 is locked):
 *   same lock visual, dimmed harder;
 * - decorative pantry nook (`decor`, C1): frame + two procedural pantry jars
 *   (no grooves, no hotspot, no lock).
 *
 * Text rule (F8): no text is rendered in WebGL. The real `LOCKED · {cost}`
 * label lives in the DOM hotspot plate (FE-2h) fed from `lockCost`.
 * `onHotspot` is optional; when provided (and the bay is not a decor nook or a
 * dimmed future bay), an invisible backdrop plane behind
 * the containers calls it on click (containers and their pointer/drag handlers
 * sit in front and should `stopPropagation()` if they handle a pointerdown).
 */
import { useLayoutEffect, useMemo, useRef } from "react"
import type { ThreeElements } from "@react-three/fiber"
import * as THREE from "three"

import type { SlotItem } from "@/api/types"
import {
  CONTAINER_BASE_SIZE,
  SLOTS_PER_SECTION,
  SHELF_BAY_SIZE,
  bankBayPosition,
  groovePosition,
  sectionSlots,
} from "@/lib/container"
import { getPlaneGeometry } from "@/three/materials/geometries"
import { PALETTE } from "@/three/materials/palette"
import { useSprite } from "@/three/materials/spriteLoader"
import { Container, getContainerSpriteMaterial } from "./Container"
import {
  ContainerFallback,
  getFallbackMaterial,
} from "./ContainerFallback"

// ── Bay-local layout constants (bay centre = origin, +Z towards the room) ────

/** z of the container sprite planes (in front of grooves and frame). */
export const BAY_CONTAINER_Z = 0.02
/** z of the faint empty-groove instance planes. */
export const BAY_GROOVE_Z = 0.008
/** Groove quad size in bay-local world units (fits inside a 0.42 container). */
export const BAY_GROOVE_SIZE = { width: 0.36, height: 0.3 } as const
/** z of the dim overlay on locked/future bays (dims frame + grooves). */
export const BAY_DIM_Z = 0.03
/** z of the padlock sprite / plaque coin on locked bays. */
export const BAY_LOCK_Z = 0.075
/** Lock overlay strengths: locked bay ×0.65, future (not yet interactive) dimmer. */
export const BAY_DIM_OPACITY = { locked: 0.34, future: 0.46 } as const
/** Padlock sprite size and plaque plane size on a locked bay (world units). */
export const BAY_LOCK_PADLOCK_SIZE = 0.42
export const BAY_LOCK_PLAQUE = { width: 0.96, height: 0.32, y: -0.36 } as const
/** Decorative pantry jars (type, x, scale) sitting on the bottom board (C1). */
export const BAY_DECOR_JARS = [
  { type: "unknown", x: -0.45, y: -0.34, size: 0.5 },
  { type: "solid", x: 0.45, y: -0.34, size: 0.5 },
] as const
/** Procedural frame board layout for the sprite-less fallback (world units). */
export const BAY_FRAME_BOARDS = [
  { y: 0.8, height: 0.1, color: PALETTE.deepWood },
  { y: 0.04, height: 0.1, color: PALETTE.oakBrown },
  { y: -0.58, height: 0.1, color: PALETTE.oakBrown },
  { y: -0.84, height: 0.1, color: PALETTE.deepWood },
] as const

// ── Overlay materials (shared, lazily created) ───────────────────────────────

let grooveMaterial: THREE.MeshBasicMaterial | null = null
const dimMaterials = new Map<number, THREE.MeshBasicMaterial>()
let hitMaterial: THREE.MeshBasicMaterial | null = null

function getGrooveMaterial(): THREE.MeshBasicMaterial {
  if (!grooveMaterial) {
    grooveMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.nightWalnut),
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
    grooveMaterial.name = "shelf-groove"
  }
  return grooveMaterial
}

function getDimMaterial(opacity: number): THREE.MeshBasicMaterial {
  const existing = dimMaterials.get(opacity)
  if (existing) return existing
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(PALETTE.nightWalnut),
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  })
  material.name = `shelf-dim-${opacity}`
  dimMaterials.set(opacity, material)
  return material
}

function getBayHitMaterial(): THREE.MeshBasicMaterial {
  if (!hitMaterial) {
    hitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    hitMaterial.name = "shelf-bay-hit"
  }
  return hitMaterial
}

/** Disposes every shared bay overlay material (scene unmount / tests). */
export function disposeShelfBayMaterials(): void {
  for (const material of [
    grooveMaterial,
    hitMaterial,
    ...dimMaterials.values(),
  ]) {
    try {
      material?.dispose()
    } catch {
      // Disposal must never break unmount.
    }
  }
  grooveMaterial = null
  hitMaterial = null
  dimMaterials.clear()
}

// ── Sub-components ───────────────────────────────────────────────────────────

function BayFramePlane() {
  const frame = useSprite("shelfSection")
  if (frame.texture) {
    return (
      <mesh
        geometry={getPlaneGeometry(1, 1)}
        material={getContainerSpriteMaterial(frame.texture, "sprite")}
        scale={[SHELF_BAY_SIZE.width, SHELF_BAY_SIZE.height, 1]}
        renderOrder={0}
        name="shelf-frame-sprite"
      />
    )
  }
  return (
    <group name="shelf-frame-fallback">
      <mesh
        geometry={getPlaneGeometry(SHELF_BAY_SIZE.width - 0.08, SHELF_BAY_SIZE.height - 0.08)}
        material={getFallbackMaterial(PALETTE.deepWood)}
        position={[0, 0, -0.03]}
      />
      {BAY_FRAME_BOARDS.map((board, index) => (
        <mesh
          key={index}
          geometry={getPlaneGeometry(SHELF_BAY_SIZE.width - 0.04, board.height)}
          material={getFallbackMaterial(board.color)}
          position={[0, board.y, 0]}
        />
      ))}
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          geometry={getPlaneGeometry(0.1, SHELF_BAY_SIZE.height - 0.08)}
          material={getFallbackMaterial(PALETTE.oakBrown)}
          position={[side * (SHELF_BAY_SIZE.width / 2 - 0.07), 0, -0.01]}
        />
      ))}
    </group>
  )
}

const GROOVE_INDICES = Array.from({ length: SLOTS_PER_SECTION }, (_, i) => i + 1)

function BayGrooves() {
  const ref = useRef<THREE.InstancedMesh>(null)
  const args = useMemo<[THREE.BufferGeometry, THREE.Material, number]>(
    () => [getPlaneGeometry(1, 1), getGrooveMaterial(), SLOTS_PER_SECTION],
    []
  )

  useLayoutEffect(() => {
    const mesh = ref.current
    if (!mesh) return
    const dummy = new THREE.Object3D()
    for (const indexInSection of GROOVE_INDICES) {
      const groove = groovePosition(indexInSection)
      if (!groove) continue
      dummy.position.set(groove.x, groove.y, BAY_GROOVE_Z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(BAY_GROOVE_SIZE.width, BAY_GROOVE_SIZE.height, 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(indexInSection - 1, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
  }, [])

  return (
    <instancedMesh
      ref={ref}
      args={args}
      frustumCulled={false}
      renderOrder={0}
      name="shelf-grooves"
    />
  )
}

function LockOverlay({
  showPlaque,
  strength,
}: {
  showPlaque: boolean
  strength: "locked" | "future"
}) {
  const padlock = useSprite("padlock")
  const plaque = useSprite("plaque")
  const size = BAY_LOCK_PADLOCK_SIZE

  return (
    <group name="shelf-lock">
      <mesh
        geometry={getPlaneGeometry(SHELF_BAY_SIZE.width, SHELF_BAY_SIZE.height)}
        material={getDimMaterial(BAY_DIM_OPACITY[strength])}
        position={[0, 0, BAY_DIM_Z]}
        renderOrder={1}
        name="shelf-lock-dim"
      />
      {padlock.texture ? (
        <mesh
          geometry={getPlaneGeometry(1, 1)}
          material={getContainerSpriteMaterial(padlock.texture, "sprite")}
          position={[0, 0.14, BAY_LOCK_Z]}
          scale={[size, size, 1]}
          renderOrder={0}
          name="shelf-lock-padlock"
        />
      ) : (
        <group position={[0, 0.14, BAY_LOCK_Z - 0.02]} name="shelf-lock-padlock-fallback">
          <mesh
            geometry={getPlaneGeometry(0.26, 0.2)}
            material={getFallbackMaterial(PALETTE.brassGold)}
            position={[0, -0.03, 0.01]}
          />
          <mesh
            geometry={getPlaneGeometry(0.2, 0.05)}
            material={getFallbackMaterial(PALETTE.brassGold)}
            position={[0, 0.11, 0]}
          />
          {[-0.08, 0.08].map((x) => (
            <mesh
              key={x}
              geometry={getPlaneGeometry(0.045, 0.12)}
              material={getFallbackMaterial(PALETTE.brassGold)}
              position={[x, 0.06, 0]}
            />
          ))}
        </group>
      )}
      {showPlaque ? (
        plaque.texture ? (
          <mesh
            geometry={getPlaneGeometry(1, 1)}
            material={getContainerSpriteMaterial(plaque.texture, "sprite")}
            position={[0, BAY_LOCK_PLAQUE.y, BAY_LOCK_Z]}
            scale={[BAY_LOCK_PLAQUE.width, BAY_LOCK_PLAQUE.height, 1]}
            renderOrder={0}
            name="shelf-lock-plaque"
          />
        ) : (
          <group position={[0, BAY_LOCK_PLAQUE.y, BAY_LOCK_Z - 0.02]} name="shelf-lock-plaque-fallback">
            <mesh
              geometry={getPlaneGeometry(BAY_LOCK_PLAQUE.width, BAY_LOCK_PLAQUE.height)}
              material={getFallbackMaterial(PALETTE.oakBrown)}
              position={[0, 0, 0]}
            />
            {/* Coin glyph = price tag; digits are rendered by the DOM plate (F8). */}
            <mesh
              geometry={getPlaneGeometry(0.2, 0.2)}
              material={getFallbackMaterial(PALETTE.brassGold)}
              position={[-0.28, 0, 0.01]}
            />
          </group>
        )
      ) : null}
    </group>
  )
}

function DecorPantry() {
  return (
    <group name="shelf-decor-pantry">
      {BAY_DECOR_JARS.map((jar) => (
        <ContainerFallback
          key={jar.type}
          type={jar.type}
          materialId={`decor-${jar.type}`}
          size={jar.size}
          position={[jar.x, jar.y, BAY_CONTAINER_Z + 0.02]}
          showLogo={false}
        />
      ))}
    </group>
  )
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link ShelfBay} (design 04 §7.2, FE-2d). */
export interface ShelfBayProps {
  /** Inventory slots (any sections); the bay renders its own 10-slot slice. */
  slots: readonly SlotItem[]
  /** 1-based shelf section (C20); ignored when `decor` is set. */
  sectionIndex: number
  /** Owned sections show containers; locked sections show the lock overlay. */
  sectionOwned: boolean
  /** Explicit lock flag; defaults to `!sectionOwned`. */
  locked?: boolean
  /** Price for the lock plaque (digits are rendered by the DOM plate, F8). */
  lockCost?: number | null
  /** Future bay drawn dimmed (S3 before S2 is owned): locked + stronger dim. */
  dimmed?: boolean
  /** Decorative pantry nook (C1): frame + pantry jars only, never interactive. */
  decor?: boolean
  /** Bay centre in bank-local coordinates; default from `bankBayPosition`. */
  position?: readonly [number, number, number]
  rotation?: readonly [number, number, number]
  /** Optional bay hotspot callback (invisible backdrop behind containers). */
  onHotspot?: (section: number) => void
}

/**
 * One shelf bay: frame, grooves/containers (owned), lock overlay (locked /
 * future) or pantry jars (decor). Positioned in bank-local coordinates; the
 * parent `ShelfBank` owns the wall transform.
 */
export function ShelfBay({
  slots,
  sectionIndex,
  sectionOwned,
  locked,
  lockCost,
  dimmed = false,
  decor = false,
  position,
  rotation,
  onHotspot,
}: ShelfBayProps) {
  const isLocked = decor ? false : (locked ?? !sectionOwned)
  const showPlaque = isLocked && lockCost !== undefined && lockCost !== null
  const showContainers = !decor && !isLocked && sectionOwned
  // Dimmed future bays (S3 before S2 is owned) are never interactive (C1).
  const hotspotEnabled = !decor && !dimmed && onHotspot !== undefined

  const entries = useMemo(
    () => (showContainers ? sectionSlots(slots, sectionIndex) : []),
    [showContainers, slots, sectionIndex]
  )

  const defaultPos = decor
    ? bankBayPosition("decor")
    : bankBayPosition(sectionIndex)
  const pos: [number, number, number] = position
    ? [position[0], position[1], position[2]]
    : defaultPos
      ? [defaultPos.x, defaultPos.y, 0]
      : [0, 0, 0]
  const rot: [number, number, number] | undefined = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : undefined

  return (
    <group
      position={pos}
      rotation={rot}
      name={decor ? "shelf-bay-decor" : `shelf-bay-${sectionIndex}`}
    >
      <BayFramePlane />

      {decor ? <DecorPantry /> : null}

      {showContainers ? (
        <>
          <BayGrooves />
          {entries.map(({ slotIndex, indexInSection, item }, entryIndex) => {
            if (item.material_id === null) return null
            const groove = groovePosition(indexInSection)
            if (!groove) return null
            return (
              <Container
                key={`${slotIndex}:${item.material_id}:${entryIndex}`}
                meta={item}
                materialName={item.material_name}
                logo={item.material_logo}
                materialId={item.material_id}
                position={[groove.x, groove.y, BAY_CONTAINER_Z]}
                size={CONTAINER_BASE_SIZE}
                quantity={item.amount}
                capacity={item.capacity}
                favorite={item.favorite}
              />
            )
          })}
        </>
      ) : null}

      {isLocked ? (
        <LockOverlay
          showPlaque={showPlaque}
          strength={dimmed ? "future" : "locked"}
        />
      ) : null}

      {hotspotEnabled && onHotspot ? (
        <mesh
          geometry={getPlaneGeometry(SHELF_BAY_SIZE.width, SHELF_BAY_SIZE.height)}
          material={getBayHitMaterial()}
          position={[0, 0, 0.004]}
          onClick={(event) => {
            event.stopPropagation()
            onHotspot(sectionIndex)
          }}
          name="shelf-bay-hotspot"
        />
      ) : null}
    </group>
  )
}

/** R3F element type re-exported for hosts that type bay slots. */
export type ShelfBayElements = ThreeElements["group"]
