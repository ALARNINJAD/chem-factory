/**
 * Room — the 10 × 8 cutaway workshop shell (design 04 §7.2; HVR §2; AM §2.2).
 *
 * Floor (`woodFloor`, repeat 6×5), slab base, back wall at z = −4 and left
 * wall at x = −5 (`woodWall`), wooden top-cap beams + inner corner post,
 * stone-hearth inlay under the mixer diamond (`stoneHearth`), the warm
 * hemisphere fill + stage-charcoal background, and the three lanterns from
 * `LANTERNS` (`#FFC66B` point lights). All surfaces come from `useSprite`
 * (procedural fallback synchronously, remote upgrade when available); tiled
 * materials clone the sprite texture so the shared cache is never mutated.
 *
 * Draw calls for the shell: floor 2 + walls 2 + trim 3 + hearth 1 + lanterns
 * 3 × 3 = 17 (budget ≤ 20). No physics, no shadow maps, no animation here.
 */
import { useEffect, useMemo } from "react"
import * as THREE from "three"

import { HEARTH_SLAB, LANTERNS, ROOM, ROOM_TRIM, type Vec3 } from "../anchors"
import { getBoxGeometry, getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { Lantern } from "./Lantern"

/** Warm room lighting rig (design 04 §7.2; HVR §2). */
export const ROOM_LIGHTING = {
  /** Hemisphere fill: sky = warm parchment, ground = Deep Wood. */
  hemisphere: {
    sky: PALETTE.parchment,
    ground: PALETTE.deepWood,
    /** Physically-based Lambert fill ≈ 2.2/π ≈ 0.70 of albedo. */
    intensity: 2.3,
  },
  /** Background behind the diorama (HVR §1 Stage Charcoal). */
  background: PALETTE.stageCharcoal,
} as const

/** Clones a sprite texture for tiled surfaces (never mutates the shared one). */
function useTiledTexture(
  source: THREE.Texture | null,
  repeatX: number,
  repeatY: number
): THREE.Texture | null {
  const tiled = useMemo(() => {
    if (!source) return null
    const clone = source.clone()
    clone.wrapS = THREE.RepeatWrapping
    clone.wrapT = THREE.RepeatWrapping
    clone.repeat.set(repeatX, repeatY)
    clone.needsUpdate = true
    return clone
  }, [source, repeatX, repeatY])
  useEffect(
    () => () => {
      tiled?.dispose()
    },
    [tiled]
  )
  return tiled
}

export interface RoomProps {
  /** Reduced motion: passed to the lanterns (no flicker). Default false. */
  reducedMotion?: boolean
  /** Render the three lanterns (tests / alternate lighting). Default true. */
  lanterns?: boolean
  /** Render the hemisphere fill light. Default true. */
  lights?: boolean
}

const FALLBACK = {
  floor: PALETTE.oakBrown,
  wall: "#B8926A",
  stone: "#6B7078",
} as const

export function Room({
  reducedMotion = false,
  lanterns = true,
  lights = true,
}: RoomProps) {
  const floorSprite = useSprite("woodFloor")
  const wallSprite = useSprite("woodWall")
  const stoneSprite = useSprite("stoneHearth")

  const floorMap = useTiledTexture(
    floorSprite.texture,
    ROOM.woodFloorRepeat[0],
    ROOM.woodFloorRepeat[1]
  )
  const wallBackMap = useTiledTexture(
    wallSprite.texture,
    ROOM.woodWallBackRepeat[0],
    ROOM.woodWallBackRepeat[1]
  )
  const wallLeftMap = useTiledTexture(
    wallSprite.texture,
    ROOM.woodWallLeftRepeat[0],
    ROOM.woodWallLeftRepeat[1]
  )
  const stoneMap = useTiledTexture(
    stoneSprite.texture,
    ROOM.stoneRepeat[0],
    ROOM.stoneRepeat[1]
  )

  const materials = useMemo(() => {
    const textured = (map: THREE.Texture | null, fallback: string) =>
      new THREE.MeshLambertMaterial(
        map ? { map, color: "#ffffff" } : { color: fallback }
      )
    return {
      floor: textured(floorMap, FALLBACK.floor),
      wallBack: textured(wallBackMap, FALLBACK.wall),
      wallLeft: textured(wallLeftMap, FALLBACK.wall),
      stone: textured(stoneMap, FALLBACK.stone),
      trim: new THREE.MeshLambertMaterial({ color: PALETTE.deepWood }),
      post: new THREE.MeshLambertMaterial({ color: PALETTE.oakBrown }),
    }
  }, [floorMap, wallBackMap, wallLeftMap, stoneMap])

  useEffect(
    () => () => {
      for (const material of Object.values(materials)) material.dispose()
    },
    [materials]
  )

  // Derived shell placement (single source: ROOM / HEARTH_SLAB / ROOM_TRIM).
  const wallMidY = ROOM.wallHeight / 2
  const capY = ROOM.wallHeight + ROOM_TRIM.capHeight / 2
  const capDepth = ROOM.wallThickness + ROOM_TRIM.capOverhang * 2
  const postHeight = ROOM.wallHeight + ROOM_TRIM.capHeight
  const hearthCenter: Vec3 = HEARTH_SLAB.center

  return (
    <group name="room">
      <color attach="background" args={[ROOM_LIGHTING.background]} />
      {lights ? (
        <hemisphereLight
          args={[
            ROOM_LIGHTING.hemisphere.sky,
            ROOM_LIGHTING.hemisphere.ground,
            ROOM_LIGHTING.hemisphere.intensity,
          ]}
        />
      ) : null}

      {/* Floor: textured plane on a dark slab base (hides the cutaway edge). */}
      <mesh
        position={[0, ROOM.floorY, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={getPlaneGeometry(ROOM.width, ROOM.depth)}
        material={materials.floor}
      />
      <mesh
        position={[0, -ROOM.floorThickness / 2 - 0.002, 0]}
        geometry={getBoxGeometry(ROOM.width, ROOM.floorThickness, ROOM.depth)}
        material={materials.trim}
      />

      {/* Back wall (inner face z = −4) and left wall (inner face x = −5). */}
      <mesh
        position={[0, wallMidY, ROOM.backWallZ - ROOM.wallThickness / 2]}
        geometry={getBoxGeometry(
          ROOM.width,
          ROOM.wallHeight,
          ROOM.wallThickness
        )}
        material={materials.wallBack}
      />
      <mesh
        position={[ROOM.leftWallX - ROOM.wallThickness / 2, wallMidY, 0]}
        geometry={getBoxGeometry(
          ROOM.wallThickness,
          ROOM.wallHeight,
          ROOM.depth
        )}
        material={materials.wallLeft}
      />

      {/* Wooden top-cap beams + inner corner post. */}
      <mesh
        position={[
          -ROOM.wallThickness / 2,
          capY,
          ROOM.backWallZ - ROOM.wallThickness / 2 + 0.02,
        ]}
        geometry={getBoxGeometry(
          ROOM.width + ROOM.wallThickness,
          ROOM_TRIM.capHeight,
          capDepth
        )}
        material={materials.trim}
      />
      <mesh
        position={[
          ROOM.leftWallX - ROOM.wallThickness / 2 + 0.02,
          capY,
          -ROOM.wallThickness / 2,
        ]}
        geometry={getBoxGeometry(
          capDepth,
          ROOM_TRIM.capHeight,
          ROOM.depth + ROOM.wallThickness
        )}
        material={materials.trim}
      />
      <mesh
        position={[
          ROOM_TRIM.cornerPost.x,
          postHeight / 2,
          ROOM_TRIM.cornerPost.z,
        ]}
        geometry={getBoxGeometry(
          ROOM_TRIM.cornerPost.width,
          postHeight,
          ROOM_TRIM.cornerPost.depth
        )}
        material={materials.post}
      />

      {/* Stone-hearth inlay under the mixer diamond (top at y = 0.02). */}
      <mesh
        position={[hearthCenter[0], hearthCenter[1], hearthCenter[2]]}
        geometry={getBoxGeometry(
          HEARTH_SLAB.width,
          HEARTH_SLAB.thickness,
          HEARTH_SLAB.depth
        )}
        material={materials.stone}
      />

      {lanterns
        ? LANTERNS.map((lantern) => (
            <Lantern
              key={lantern.id}
              position={lantern.position}
              mount={lantern.mount}
              intensity={lantern.intensity}
              color={lantern.color}
              distance={lantern.distance}
              reducedMotion={reducedMotion}
            />
          ))
        : null}
    </group>
  )
}

export default Room
