/**
 * RealDiscoveryBoard — the back-wall recipe board in real 3D.
 *
 * A walnut frame with brass trim hangs on the plaster wall at
 * `DISCOVERY_BOARD.center` (1.4, 2.4, −3.9). A parchment backing sheet holds
 * up to 7 pinned `parchment.png` note cards (slightly tilted, each with a real
 * 3D brass pin and the discovery's 10×10 `LogoDecal` as a physical emblem).
 * With no discoveries the board shows three clean blank notes. Notes re-pin
 * live from the discoveries cache unless `entries` is injected (hero/tests).
 *
 * Layout (`realBoardNoteLayout`) mirrors the legacy board so the DOM count
 * plate at the same anchor stays aligned. No text is baked into WebGL.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react"
import * as THREE from "three"

import { DISCOVERY_BOARD, type Vec3 } from "../anchors"
import {
  pinnedNotes,
  readDiscoveries,
  subscribe,
  type DiscoveryEntry,
} from "@/lib/discoveries"
import { LogoDecal } from "../logos/LogoDecal"
import { useRealTexture } from "./realAssets"
import { DISCOVERY_BOARD_HIT_BOX } from "./realHitVolumes"
import {
  REAL_NOTE_EMPTY_COUNT,
  REAL_NOTE_LOGO,
  REAL_NOTE_MAX,
  REAL_NOTE_PIN,
  REAL_NOTE_SIZE,
  realBoardNoteLayout,
} from "./realLayout"
import { sharedRealMaterial } from "./realMaterials"

/** Brass trim material (slightly warmer than the shared brass). */
let trimMaterial: THREE.MeshStandardMaterial | null = null
function getTrimMaterial(): THREE.MeshStandardMaterial {
  if (!trimMaterial) {
    trimMaterial = new THREE.MeshStandardMaterial({
      name: "real-board-trim",
      color: "#a9854a",
      metalness: 0.95,
      roughness: 0.42,
      emissive: "#4a2e0c",
      emissiveIntensity: 0.28,
    })
  }
  return trimMaterial
}

let noteShadowMaterial: THREE.MeshStandardMaterial | null = null
function getNoteShadowMaterial(): THREE.MeshStandardMaterial {
  if (!noteShadowMaterial) {
    noteShadowMaterial = new THREE.MeshStandardMaterial({
      name: "real-board-note-edge",
      color: "#1a130e",
      roughness: 0.95,
      metalness: 0,
    })
  }
  return noteShadowMaterial
}

let boardHitMaterial: THREE.MeshBasicMaterial | null = null
function getBoardHitMaterial(): THREE.MeshBasicMaterial {
  if (!boardHitMaterial) {
    boardHitMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
    })
    boardHitMaterial.name = "real-board-hit"
  }
  return boardHitMaterial
}

let pinGeometry: THREE.SphereGeometry | null = null
function getPinGeometry(): THREE.SphereGeometry {
  if (!pinGeometry) {
    pinGeometry = new THREE.SphereGeometry(0.024, 16, 12)
    pinGeometry.name = "real-board-pin"
  }
  return pinGeometry
}

export interface RealDiscoveryBoardProps {
  /** Explicit entries (hero / tests); omit to subscribe to the cache. */
  entries?: readonly DiscoveryEntry[]
  /** Board centre override (default `DISCOVERY_BOARD.center`). */
  position?: Vec3
  /** Maximum pinned notes (clamped 0..7; default 7). */
  maxNotes?: number
  /** World-click handler (no-menu interaction layer): open board close-up. */
  onSelect?: () => void
}

/** Wall discovery board in real 3D. */
export function RealDiscoveryBoard({
  entries,
  position,
  maxNotes = REAL_NOTE_MAX,
  onSelect,
}: RealDiscoveryBoardProps) {
  const cachedEntries = useSyncExternalStore(subscribe, readDiscoveries, readDiscoveries)
  const parchment = useRealTexture("parchment")

  const limit = Math.min(
    REAL_NOTE_MAX,
    Number.isFinite(maxNotes) ? Math.max(0, Math.floor(maxNotes)) : REAL_NOTE_MAX
  )
  const source = entries ?? cachedEntries
  const notes = useMemo(() => pinnedNotes(source, limit), [source, limit])
  const empty = notes.length === 0
  const placements = useMemo(
    () => realBoardNoteLayout(empty ? REAL_NOTE_EMPTY_COUNT : notes.length, REAL_NOTE_MAX),
    [empty, notes.length]
  )

  const paper = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-board-paper",
        color: parchment ? "#cdbb9c" : "#c2ae8a",
        map: parchment ?? null,
        roughness: 0.9,
        metalness: 0,
      }),
    [parchment]
  )
  const blankPaper = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        name: "real-board-paper-blank",
        color: parchment ? "#9a8a70" : "#958468",
        map: parchment ?? null,
        roughness: 0.92,
        metalness: 0,
      }),
    [parchment]
  )
  useEffect(
    () => () => {
      paper.dispose()
      blankPaper.dispose()
    },
    [paper, blankPaper]
  )

  const origin = position ?? DISCOVERY_BOARD.center
  const { width, height } = DISCOVERY_BOARD
  const walnut = sharedRealMaterial("walnut")
  const brass = sharedRealMaterial("brass")
  const trim = getTrimMaterial()

  const noteZ = 0.078

  return (
    <group name="discovery-board" position={[origin[0], origin[1], origin[2]]}>
      {/* Backing board + parchment sheet. */}
      <mesh position={[0, 0, -0.035]} material={walnut} castShadow receiveShadow>
        <boxGeometry args={[width - 0.08, height - 0.08, 0.07]} />
      </mesh>
      <mesh position={[0, 0, 0.012]} material={paper} receiveShadow>
        <boxGeometry args={[width - 0.24, height - 0.24, 0.024]} />
      </mesh>

      {/* Walnut frame rails (proud of the backing). */}
      {[1, -1].map((side) => (
        <group key={side}>
          <mesh position={[0, side * (height / 2 - 0.045), 0.025]} material={walnut} castShadow>
            <boxGeometry args={[width + 0.12, 0.15, 0.13]} />
          </mesh>
          <mesh position={[side * (width / 2 - 0.045), 0, 0.025]} material={walnut} castShadow>
            <boxGeometry args={[0.15, height - 0.04, 0.13]} />
          </mesh>
          {/* Thin brass inlay strips on the frame. */}
          <mesh position={[0, side * (height / 2 - 0.045), 0.094]} material={trim}>
            <boxGeometry args={[width - 0.02, 0.022, 0.018]} />
          </mesh>
          <mesh position={[side * (width / 2 - 0.045), 0, 0.094]} material={trim}>
            <boxGeometry args={[0.022, height - 0.14, 0.018]} />
          </mesh>
        </group>
      ))}

      {/* Brass corner studs + hanging straps to the wall. */}
      {[
        [-1, 1],
        [1, 1],
        [-1, -1],
        [1, -1],
      ].map(([sx, sy]) => (
        <mesh
          key={`${sx}:${sy}`}
          position={[sx * (width / 2 - 0.045), sy * (height / 2 - 0.045), 0.1]}
          material={brass}
        >
          <sphereGeometry args={[0.036, 16, 12]} />
        </mesh>
      ))}
      {[-0.72, 0.72].map((x) => (
        <mesh key={x} position={[x, height / 2 + 0.11, -0.025]} material={trim}>
          <boxGeometry args={[0.055, 0.26, 0.035]} />
        </mesh>
      ))}

      {/* Pinned notes (or three blank notes when the board is empty). */}
      {placements.map((placement) => {
        const entry: DiscoveryEntry | null = empty
          ? null
          : (notes[placement.index] ?? null)
        return (
          <group
            key={entry ? `note-${entry.materialId}` : `blank-${placement.index}`}
            position={[placement.x, placement.y, noteZ + placement.index * 0.002]}
            rotation={[placement.pitch, 0, placement.rotation]}
            name={`board-note-${placement.index}`}
          >
            {/* Dark card edge behind the parchment so notes pop on the board. */}
            <mesh
              position={[0.004, -0.005, -0.006]}
              material={getNoteShadowMaterial()}
              castShadow
            >
              <boxGeometry
                args={[REAL_NOTE_SIZE.width + 0.022, REAL_NOTE_SIZE.height + 0.022, 0.008]}
              />
            </mesh>
            <mesh material={empty ? blankPaper : paper} castShadow receiveShadow>
              <boxGeometry
                args={[REAL_NOTE_SIZE.width, REAL_NOTE_SIZE.height, REAL_NOTE_SIZE.thickness]}
              />
            </mesh>
            {entry ? (
              <LogoDecal
                logo={entry.logo}
                materialId={entry.materialId}
                type={entry.type}
                position={[0, REAL_NOTE_LOGO.y, REAL_NOTE_SIZE.thickness / 2 + 0.0015]}
                scale={REAL_NOTE_LOGO.size}
                renderOrder={3}
              />
            ) : null}
            <mesh
              geometry={getPinGeometry()}
              material={brass}
              position={[0, REAL_NOTE_PIN.y, REAL_NOTE_SIZE.thickness / 2 + 0.012]}
              castShadow
            />
          </group>
        )
      })}

      {onSelect ? (
        <mesh
          position={[
            DISCOVERY_BOARD_HIT_BOX.center[0],
            DISCOVERY_BOARD_HIT_BOX.center[1],
            DISCOVERY_BOARD_HIT_BOX.center[2],
          ]}
          material={getBoardHitMaterial()}
          onClick={(event) => {
            event.stopPropagation()
            onSelect()
          }}
          name="discovery-board-hotspot"
        >
          <boxGeometry
            args={[
              DISCOVERY_BOARD_HIT_BOX.half[0] * 2,
              DISCOVERY_BOARD_HIT_BOX.half[1] * 2,
              DISCOVERY_BOARD_HIT_BOX.half[2] * 2,
            ]}
          />
        </mesh>
      ) : null}
    </group>
  )
}

export default RealDiscoveryBoard
