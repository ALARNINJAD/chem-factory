/**
 * RealShelfBank — left-wall shelf bank built from `shelf_bay.glb`: the 4
 * functional bays of the 2×2 bank from `planShelfBays` (S1 owned bottom-near,
 * S2 bottom-far, S3 top-far, S4 top-near slots 31–40; locked/unlocked as
 * planned) plus legacy bays for `slots_total > 40` (extra columns towards
 * "far"). There is no decorative nook: the top-near bay is Shelf 4.
 *
 * Same world placement as the legacy `ShelfBank` so DOM hotspot plates and
 * drag chips line up: group at `SHELF_BANK.groupPosition`, rotation +π/2
 * (bank-local +X = far = world −Z, +Z = out of the wall = world +X), bay
 * centres from `bankBayPosition(section)`.
 *
 * Owned bays show raw `shelf_bay.glb` boards with `RealContainer` vessels at
 * the exact `groovePosition` cells (base-centre origin resting on the board at
 * `groove.y − 0.21`, z = 0.04 per the art-kit README). Locked bays are a
 * darkened empty shelf with a real 3D brass padlock (DOM plate carries the
 * lock/cost label). Hotspots follow the plan: owned bays and the next
 * purchasable locked bay are interactive, later locked bays are dimmed.
 */
import { useMemo } from "react"
import * as THREE from "three"

import type { SlotItem } from "@/api/types"
import {
  CONTAINER_BASE_SIZE,
  SLOTS_PER_SECTION,
  bankBayPosition,
  planShelfBays,
  sectionSlots,
  type BayPlan,
} from "@/lib/container"
import {
  FallbackShelfBay,
} from "./ProceduralFallbacks"
import { RealContainer } from "./RealContainer"
import { RealModel } from "./RealModel"
import { SHELF_BAY_HIT_BOX } from "./realHitVolumes"
import {
  shelfContainerPose,
} from "./realLayout"
import { sharedRealMaterial } from "./realMaterials"

const EMPTY_SLOTS: readonly SlotItem[] = []

// ── Shared invisible hit material (world-click hotspot) ──────────────────────

let hitMaterial: THREE.MeshBasicMaterial | null = null
function getShelfHitMaterial(): THREE.MeshBasicMaterial {
  if (!hitMaterial) {
    hitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    hitMaterial.name = "real-shelf-bay-hit"
  }
  return hitMaterial
}

// ── Real 3D padlock for locked bays ──────────────────────────────────────────

function BayPadlock({ dim }: { dim: boolean }) {
  const brass = sharedRealMaterial("brass")
  const dark = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: "#1b1612",
        roughness: 0.7,
        metalness: 0.4,
      }),
    []
  )
  return (
    <group position={[0, 0.02, 0.2]} scale={dim ? 0.86 : 1} name="shelf-lock-3d">
      <mesh material={brass} castShadow>
        <boxGeometry args={[0.26, 0.2, 0.075]} />
      </mesh>
      <mesh position={[0, 0.145, 0]} material={brass}>
        <torusGeometry args={[0.075, 0.022, 12, 26, Math.PI]} />
      </mesh>
      <mesh position={[0, -0.015, 0.04]} rotation={[Math.PI / 2, 0, 0]} material={dark}>
        <cylinderGeometry args={[0.026, 0.026, 0.012, 16]} />
      </mesh>
      <mesh position={[0, -0.06, 0.04]} material={dark}>
        <boxGeometry args={[0.022, 0.065, 0.012]} />
      </mesh>
    </group>
  )
}

// ── Bay ──────────────────────────────────────────────────────────────────────

interface RealShelfBayProps {
  slots: readonly SlotItem[]
  sectionIndex: number
  sectionOwned: boolean
  locked: boolean
  dimmed: boolean
  position: readonly [number, number, number]
  onHotspot?: (section: number) => void
}

function RealShelfBay({
  slots,
  sectionIndex,
  sectionOwned,
  locked,
  dimmed,
  position,
  onHotspot,
}: RealShelfBayProps) {
  const showContainers = !locked && sectionOwned
  const entries = useMemo(
    () => (showContainers ? sectionSlots(slots, sectionIndex) : []),
    [showContainers, slots, sectionIndex]
  )
  const hotspotEnabled = !dimmed && onHotspot !== undefined
  const tint = locked ? (dimmed ? 0.52 : 0.66) : 1
  const pos: [number, number, number] = [position[0], position[1], position[2]]

  return (
    <group position={pos} name={`shelf-bay-${sectionIndex}`}>
      <RealModel
        model="shelf_bay"
        fallback={<FallbackShelfBay />}
        tint={tint}
        name="shelf-bay-model"
      />

      {showContainers
        ? entries.map(({ slotIndex, indexInSection, item }) => {
            if (item.material_id === null) return null
            const pose = shelfContainerPose(slotIndex, indexInSection)
            if (!pose) return null
            return (
              <RealContainer
                key={`${slotIndex}:${item.material_id}`}
                meta={item}
                materialName={item.material_name}
                logo={item.material_logo}
                materialId={item.material_id}
                size={CONTAINER_BASE_SIZE}
                position={pose.position}
                rotation={[0, pose.rotationY, 0]}
                favorite={item.favorite}
              />
            )
          })
        : null}

      {locked ? <BayPadlock dim={dimmed} /> : null}

      {hotspotEnabled && onHotspot ? (
        <mesh
          position={[
            SHELF_BAY_HIT_BOX.center[0],
            SHELF_BAY_HIT_BOX.center[1],
            SHELF_BAY_HIT_BOX.center[2],
          ]}
          material={getShelfHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onHotspot(sectionIndex)
          }}
          name="shelf-bay-hotspot"
        >
          <boxGeometry
            args={[
              SHELF_BAY_HIT_BOX.half[0] * 2,
              SHELF_BAY_HIT_BOX.half[1] * 2,
              SHELF_BAY_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>
  )
}

// ── Bank ─────────────────────────────────────────────────────────────────────

/** Default wall orientation of the bank: faces +X out of the left wall. */
export const REAL_SHELF_BANK_ROTATION = [0, Math.PI / 2, 0] as const

export interface RealShelfBankProps {
  /** Inventory slots (`inventory.slots`), any order. */
  slots: readonly SlotItem[]
  /** `inventory.slots_total` — authoritative slot count. */
  slotsTotal: number
  /** `inventory.next_shelf_cost`; `null` = fully expanded, no locked bay. */
  nextShelfCost: number | null
  /** Optional `inventory.shelves_owned` fallback. */
  shelvesOwned?: number | null
  /** Group position in world space (left wall x ≈ −4.6). */
  position?: readonly [number, number, number]
  /** Group rotation; default `[0, +π/2, 0]` (faces +X). */
  rotation?: readonly [number, number, number]
  /** Optional uniform scale of the whole bank. */
  scale?: number
  /** Hotspot callback for interactive bays (owned + next locked bay). */
  onBayHotspot?: (section: number) => void
}

/** Left-wall shelf bank in real 3D. */
export function RealShelfBank({
  slots = EMPTY_SLOTS,
  slotsTotal,
  nextShelfCost,
  shelvesOwned,
  position = [0, 0, 0],
  rotation,
  scale,
  onBayHotspot,
}: RealShelfBankProps) {
  const plans = useMemo<BayPlan[]>(
    () => planShelfBays({ slotsTotal, nextShelfCost, shelvesOwned }),
    [slotsTotal, nextShelfCost, shelvesOwned]
  )
  const rot: [number, number, number] = rotation
    ? [rotation[0], rotation[1], rotation[2]]
    : [
        REAL_SHELF_BANK_ROTATION[0],
        REAL_SHELF_BANK_ROTATION[1],
        REAL_SHELF_BANK_ROTATION[2],
      ]
  const pos: [number, number, number] = [position[0], position[1], position[2]]

  return (
    <group position={pos} rotation={rot} scale={scale} name="shelf-bank">
      {plans.map((plan) => {
        const bay = bankBayPosition(plan.section)
        const bayPos: [number, number, number] = bay ? [bay.x, bay.y, 0] : [0, 0, 0]
        return (
          <RealShelfBay
            key={plan.section}
            slots={slots}
            sectionIndex={plan.section}
            sectionOwned={plan.owned}
            locked={plan.locked}
            dimmed={plan.dimmed}
            position={bayPos}
            onHotspot={plan.interactive ? onBayHotspot : undefined}
          />
        )
      })}
    </group>
  )
}

/** Slots per section re-exported for scene tests. */
export const REAL_SLOTS_PER_SECTION = SLOTS_PER_SECTION

export default RealShelfBank
