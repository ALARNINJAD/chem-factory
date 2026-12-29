/**
 * Decor — procedural cozy richness for the hub (design 04 §7.2; AM §3.2/§3.4
 * palette). Every position comes from `anchors.ts`; nothing here is gameplay.
 *
 * - 3 potted plants (terracotta pot + two foliage boxes)   9 draw calls
 * - 3 hanging parchment notes on a twine line              4 draw calls
 * - 4 brass wall pipe runs (unit cylinder, instanced transform) 4 draw calls
 * - woven runner rug in front of the shelves (1 textured quad)  1 draw call
 * Total 18 draw calls, 7 shared materials, 0 lights, no animation (so it is
 * identical under reduced motion). All colours come from the Direction A
 * palette; no copyrighted art, no baked text.
 */
import { useEffect, useMemo } from "react"
import * as THREE from "three"

import {
  HANGING_NOTES,
  NOTES_STRING,
  PIPE_RUNS,
  PLANTS,
  RUG,
  type Vec3,
} from "../anchors"
import {
  getBoxGeometry,
  getCylinderGeometry,
  getPlaneGeometry,
} from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"

const TERRACOTTA = "#B5651D"
const RUG_W = 32
const RUG_H = 64
const UP = new THREE.Vector3(0, 1, 0)

let cachedRugTexture: THREE.CanvasTexture | null | undefined

/** Procedural woven-runner texture (moss, amber, parchment, Deep Wood). */
export function getRugTexture(): THREE.CanvasTexture | null {
  if (cachedRugTexture !== undefined) return cachedRugTexture
  cachedRugTexture = null
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = RUG_W
  canvas.height = RUG_H
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  rect(0, 0, RUG_W, RUG_H, PALETTE.mossGreen)
  // Side borders (Deep Wood) and end borders (Amber).
  rect(0, 0, 3, RUG_H, PALETTE.deepWood)
  rect(RUG_W - 3, 0, 3, RUG_H, PALETTE.deepWood)
  rect(0, 0, RUG_W, 3, PALETTE.amber)
  rect(0, RUG_H - 3, RUG_W, 3, PALETTE.amber)
  // Woven end stripes.
  rect(4, 6, RUG_W - 8, 2, PALETTE.parchment)
  rect(4, RUG_H - 8, RUG_W - 8, 2, PALETTE.parchment)
  rect(4, 10, RUG_W - 8, 1, PALETTE.leafLight)
  rect(4, RUG_H - 11, RUG_W - 8, 1, PALETTE.leafLight)
  // Central nested-diamond motif.
  rect(8, 24, 16, 16, PALETTE.parchment)
  rect(11, 27, 10, 10, PALETTE.deepWood)
  rect(14, 30, 4, 4, PALETTE.amber)
  rect(4, 20, 2, 24, PALETTE.leafLight)
  rect(RUG_W - 6, 20, 2, 24, PALETTE.leafLight)

  const texture = new THREE.CanvasTexture(canvas)
  texture.name = "procedural:rug"
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  cachedRugTexture = texture
  return texture
}

/** Test helper: drop the cached rug texture. */
export function resetRugTexture(): void {
  cachedRugTexture?.dispose()
  cachedRugTexture = undefined
}

interface RunTransform {
  readonly id: string
  readonly position: [number, number, number]
  readonly quaternion: THREE.Quaternion
  readonly length: number
  readonly radius: number
}

function runTransform(
  id: string,
  from: Vec3,
  to: Vec3,
  radius: number
): RunTransform {
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const dz = to[2] - from[2]
  const length = Math.hypot(dx, dy, dz) || 1
  const direction = new THREE.Vector3(dx / length, dy / length, dz / length)
  return {
    id,
    position: [from[0] + dx / 2, from[1] + dy / 2, from[2] + dz / 2],
    quaternion: new THREE.Quaternion().setFromUnitVectors(UP, direction),
    length,
    radius,
  }
}

export function Decor() {
  const paperSprite = useSprite("recipePaper")

  const materials = useMemo(() => {
    const lambert = (color: string) => new THREE.MeshLambertMaterial({ color })
    const rugTexture = getRugTexture()
    return {
      terracotta: lambert(TERRACOTTA),
      moss: lambert(PALETTE.mossGreen),
      leaf: lambert(PALETTE.leafLight),
      twine: lambert(PALETTE.deepWood),
      brass: new THREE.MeshLambertMaterial({
        color: PALETTE.brassGold,
        emissive: PALETTE.deepWood,
        emissiveIntensity: 0.25,
      }),
      paper: new THREE.MeshLambertMaterial(
        paperSprite.texture
          ? { map: paperSprite.texture, color: "#ffffff" }
          : { color: PALETTE.parchment }
      ),
      rug: new THREE.MeshLambertMaterial(
        rugTexture
          ? { map: rugTexture, color: "#ffffff" }
          : { color: PALETTE.mossGreen }
      ),
    }
  }, [paperSprite.texture])

  useEffect(
    () => () => {
      for (const material of Object.values(materials)) material.dispose()
    },
    [materials]
  )

  const pipes = useMemo(
    () =>
      PIPE_RUNS.map((run) =>
        runTransform(run.id, run.from, run.to, run.radius)
      ),
    []
  )
  const twine = useMemo(
    () =>
      runTransform(
        "twine",
        NOTES_STRING.from,
        NOTES_STRING.to,
        NOTES_STRING.radius
      ),
    []
  )

  const unitCylinder = getCylinderGeometry(1, 1, 1, 8)
  const potGeometry = getCylinderGeometry(0.2, 0.15, 0.28, 8)
  const foliageLow = getBoxGeometry(0.46, 0.36, 0.46)
  const foliageHigh = getBoxGeometry(0.28, 0.2, 0.28)
  const noteGeometry = getPlaneGeometry(0.34, 0.42)

  return (
    <group name="decor">
      {/* Potted plants. */}
      {PLANTS.map((plant, index) => (
        <group
          key={plant.id}
          position={[plant.position[0], plant.position[1], plant.position[2]]}
          scale={plant.scale}
        >
          <mesh
            position={[0, 0.14, 0]}
            geometry={potGeometry}
            material={materials.terracotta}
          />
          <mesh
            position={[0, 0.47, 0]}
            rotation={[0, index * 0.45, 0]}
            geometry={foliageLow}
            material={materials.moss}
          />
          <mesh
            position={[index % 2 === 0 ? 0.05 : -0.05, 0.7, -0.03]}
            rotation={[0, 0.6 + index * 0.3, 0]}
            geometry={foliageHigh}
            material={materials.leaf}
          />
        </group>
      ))}

      {/* Hanging parchment notes on the left wall (face +X, slight tilt). */}
      {HANGING_NOTES.map((note, index) => (
        <mesh
          key={`note-${index}`}
          position={[note.position[0], note.position[1], note.position[2]]}
          rotation={[0, Math.PI / 2, note.tilt]}
          geometry={noteGeometry}
          material={materials.paper}
        />
      ))}
      <mesh
        position={twine.position}
        quaternion={twine.quaternion}
        geometry={getBoxGeometry(
          NOTES_STRING.radius * 2,
          1,
          NOTES_STRING.radius * 2
        )}
        scale={[1, twine.length, 1]}
        material={materials.twine}
      />

      {/* Brass wall pipes along the wall tops + vertical drops. */}
      {pipes.map((pipe) => (
        <mesh
          key={pipe.id}
          position={pipe.position}
          quaternion={pipe.quaternion}
          scale={[pipe.radius, pipe.length, pipe.radius]}
          geometry={unitCylinder}
          material={materials.brass}
        />
      ))}

      {/* Woven runner rug in front of the shelf bank. */}
      <mesh
        position={[RUG.center[0], RUG.center[1], RUG.center[2]]}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={getPlaneGeometry(RUG.width, RUG.depth)}
        material={materials.rug}
      />
    </group>
  )
}

export default Decor
