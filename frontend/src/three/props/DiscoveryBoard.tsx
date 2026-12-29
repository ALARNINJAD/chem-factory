/**
 * DiscoveryBoard — recipe board on the back wall with up to 7 pinned notes
 * from the client-side discoveries cache (design 04 §7.2, §10.2, C6; UX §3.3;
 * HVR §3; AM §3.4).
 *
 * - Frame: `recipeBoard` sprite (128×96) when loaded, else a procedural oak
 *   frame + parchment backing (`recipePaper` texture when available).
 * - Notes: `pinnedNotes(entries, maxNotes)` (favorites first, then latest,
 *   ≤ 7). Without an explicit `entries` prop the component subscribes to the
 *   discoveries cache (`useSyncExternalStore(subscribe, readDiscoveries)`), so
 *   it re-pins as soon as the cache changes. Each note is a parchment plane
 *   (`recipeNote1/2` sprite when loaded, else a cached procedural 32×40 note
 *   with scribble lines — no glyphs) plus a separate 10×10 `LogoDecal` over
 *   the note's logo window (`polygonOffset`, 1:1 texels, sigil fallback).
 * - Empty board: three blank decorative notes (dimmed, no logos / silks) so
 *   the board never reads as broken; the DOM plate (`FE-2h`) carries the
 *   `DISCOVERIES {n}` count and the empty-state copy.
 * - Layout is the pure `boardNoteLayout(count, max)` (unit-tested): 1–4 notes
 *   form one row, 5–7 fill 4 + 3 on two rows; slight deterministic tilts.
 * - No text in WebGL (F8), no pointer handlers, nothing shared is disposed.
 */
import { useMemo, useSyncExternalStore } from "react"
import * as THREE from "three"

import { DISCOVERY_BOARD, type Vec3 } from "../anchors"
import {
  pinnedNotes,
  readDiscoveries,
  subscribe,
  type DiscoveryEntry,
} from "@/lib/discoveries"
import { LogoDecal } from "../logos/LogoDecal"
import { getBoxGeometry, getPlaneGeometry } from "../materials/geometries"
import { PALETTE } from "../materials/palette"
import { useSprite } from "../materials/spriteLoader"
import { stationBasicMaterial, stationLambertMaterial } from "./Pedestal"

// ── Layout constants & pure note layout (unit-tested) ────────────────────────

/** Note plane size for the procedural 32×40 parchment note (world units). */
export const BOARD_NOTE_SIZE = { width: 0.336, height: 0.42 } as const
/** Note plane size for the 24×32 `recipeNote1/2` sprites (aspect preserved). */
export const BOARD_NOTE_SPRITE_SIZE = { width: 0.315, height: 0.42 } as const
/** Logo decal placement inside a note group (note-local units). */
export const BOARD_NOTE_LOGO = { y: 0.063, size: 0.21, zOffset: 0.006 } as const
/** Maximum pinned notes (C6 / HVR §3: 7). */
export const BOARD_NOTE_MAX = DISCOVERY_BOARD.maxNotes
/** Blank decorative notes shown while the board is empty. */
export const BOARD_EMPTY_NOTES = 3
/** Column pitch (x) and two-row centre offset (y) of pinned notes. */
export const BOARD_NOTE_INSET = { x: 0.46, y: 0.3 } as const
/** Single-row centre height (slightly above the board centre). */
export const BOARD_SINGLE_ROW_Y = 0.06
/** Deterministic small tilts in radians (≤ 3°), cycled by note index. */
export const BOARD_NOTE_TILTS = [
  0.05, -0.04, 0.035, -0.05, -0.03, 0.045, -0.02,
] as const

/** Rounds layout coordinates to 0.1 mm so float noise never leaks out. */
const roundCoord = (value: number): number => Math.round(value * 1e4) / 1e4

/** One pinned note position in board-local coordinates. */
export interface BoardNotePlacement {
  readonly index: number
  readonly x: number
  readonly y: number
  /** Roll around the board normal (radians). */
  readonly rotation: number
}

/**
 * Pure note layout: clamps `count` to `0..min(max, 7)`; 1–4 notes sit in one
 * centred row, 5–7 notes fill two centred rows (`ceil(n/2)` on top, rest
 * below). Returns an empty array for 0 / non-finite counts.
 */
export function boardNoteLayout(
  count: number,
  max: number = BOARD_NOTE_MAX
): BoardNotePlacement[] {
  const cap = Math.min(
    BOARD_NOTE_MAX,
    Number.isFinite(max) ? Math.max(0, Math.floor(max)) : BOARD_NOTE_MAX
  )
  const total = Number.isFinite(count)
    ? Math.min(cap, Math.max(0, Math.floor(count)))
    : 0
  if (total === 0) return []

  const topCount = total <= 4 ? total : Math.ceil(total / 2)
  const rows = total <= 4 ? [total] : [topCount, total - topCount]
  const placements: BoardNotePlacement[] = []

  let index = 0
  for (let row = 0; row < rows.length; row++) {
    const columns = rows[row]
    const y =
      rows.length === 1
        ? BOARD_SINGLE_ROW_Y
        : row === 0
          ? BOARD_NOTE_INSET.y
          : -BOARD_NOTE_INSET.y
    for (let col = 0; col < columns; col++) {
      placements.push({
        index,
        x: roundCoord((col - (columns - 1) / 2) * BOARD_NOTE_INSET.x),
        y,
        rotation: BOARD_NOTE_TILTS[index % BOARD_NOTE_TILTS.length],
      })
      index += 1
    }
  }
  return placements
}

// ── Procedural blank note texture (32×40, cached) ────────────────────────────

/** Pixel size of the procedural note texture and its blank logo window. */
export const BOARD_NOTE_TEXTURE_SIZE = { width: 32, height: 40 } as const
export const BOARD_NOTE_LOGO_RECT = {
  x: 6,
  y: 4,
  width: 20,
  height: 20,
} as const

let cachedNoteTexture: THREE.CanvasTexture | null | undefined

/**
 * Cached procedural note `CanvasTexture` (parchment sheet, shade border,
 * dog-eared corner, brass pin dot, blank 20×20 logo window at px (6, 4), four
 * ink scribble lines below — no glyphs). `null` when 2D canvas is unavailable
 * (SSR / jsdom); the null result is cached too.
 */
export function getBoardNoteTexture(): THREE.CanvasTexture | null {
  if (cachedNoteTexture !== undefined) return cachedNoteTexture
  cachedNoteTexture = null
  if (typeof document === "undefined") return null
  const { width, height } = BOARD_NOTE_TEXTURE_SIZE
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  const rect = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  // Shade border + parchment sheet + top highlight + inner side shading.
  rect(0, 0, width, height, "#B89B6A")
  rect(1, 1, width - 2, height - 2, PALETTE.parchment)
  rect(1, 1, width - 2, 1, "#FFF6DC")
  rect(2, 2, 1, height - 4, "#D9C294")
  rect(width - 3, 2, 1, height - 4, "#D9C294")
  // Dog-eared bottom-right corner.
  rect(width - 5, height - 3, 4, 2, "#B89B6A")
  rect(width - 3, height - 5, 2, 2, "#B89B6A")
  // Brass pin at the top centre (rows 1–2; the logo window starts at row 4).
  rect(15, 1, 2, 2, PALETTE.brassGold)
  rect(14, 2, 4, 1, PALETTE.brassGold)
  // Scribble lines under the logo window (rows 27–36, no readable text).
  for (const [x, y, w] of [
    [5, 27, 22],
    [5, 30, 17],
    [5, 33, 21],
    [5, 36, 11],
  ] as const) {
    rect(x, y, w, 1, PALETTE.deepWood)
  }

  const texture = new THREE.CanvasTexture(canvas)
  texture.name = "procedural:boardNote"
  texture.magFilter = THREE.NearestFilter
  texture.minFilter = THREE.NearestFilter
  texture.generateMipmaps = false
  texture.colorSpace = THREE.SRGBColorSpace
  texture.wrapS = THREE.ClampToEdgeWrapping
  texture.wrapT = THREE.ClampToEdgeWrapping
  texture.needsUpdate = true
  cachedNoteTexture = texture
  return texture
}

/** Test helper: drop the cached procedural note texture. */
export function resetBoardNoteTexture(): void {
  cachedNoteTexture?.dispose()
  cachedNoteTexture = undefined
}

function noteMaterial(
  texture: THREE.Texture | null,
  sprite: boolean,
  dim: boolean
): THREE.MeshBasicMaterial {
  const opacity = dim ? 0.55 : 1
  if (texture) {
    return stationBasicMaterial("#ffffff", {
      map: texture,
      transparent: sprite || dim,
      alphaTest: sprite ? 0.5 : 0,
      opacity,
    })
  }
  return stationBasicMaterial(PALETTE.parchment, { transparent: dim, opacity })
}

// ── Component ────────────────────────────────────────────────────────────────

/** Props of {@link DiscoveryBoard}. */
export interface DiscoveryBoardProps {
  /** Explicit entries (tests / alternate sources); omit to subscribe to the cache. */
  entries?: readonly DiscoveryEntry[]
  /** Board centre override (default `DISCOVERY_BOARD.center`). */
  position?: Vec3
  /** Maximum pinned notes (clamped 0..7; default 7). */
  maxNotes?: number
}

/**
 * Wall discovery board: frame + pinned logo notes (or blank decorative notes
 * when empty). Re-renders when the discoveries cache version changes.
 */
export function DiscoveryBoard({
  entries,
  position,
  maxNotes = BOARD_NOTE_MAX,
}: DiscoveryBoardProps) {
  const cachedEntries = useSyncExternalStore(
    subscribe,
    readDiscoveries,
    readDiscoveries
  )
  const boardSprite = useSprite("recipeBoard")
  const paperSprite = useSprite("recipePaper")
  const noteSpriteA = useSprite("recipeNote1")
  const noteSpriteB = useSprite("recipeNote2")
  const pinSprite = useSprite("bubble")

  const proceduralNote = useMemo(() => getBoardNoteTexture(), [])
  const limit = Math.min(
    BOARD_NOTE_MAX,
    Number.isFinite(maxNotes)
      ? Math.max(0, Math.floor(maxNotes))
      : BOARD_NOTE_MAX
  )
  const source = entries ?? cachedEntries
  const notes = useMemo(() => pinnedNotes(source, limit), [source, limit])
  const empty = notes.length === 0
  const placements = useMemo(
    () => boardNoteLayout(empty ? BOARD_EMPTY_NOTES : notes.length),
    [empty, notes.length]
  )

  const origin = position ?? DISCOVERY_BOARD.center
  const { width, height } = DISCOVERY_BOARD
  // `recipe-board.png` is 128×96 → keep its 4:3 aspect inside the 2.2 u width.
  const spriteHeight = width / (128 / 96)
  const spriteFrame = boardSprite.texture !== null
  const noteZ = spriteFrame ? 0.035 : 0.078
  const pinMaterial = pinSprite.texture
    ? stationBasicMaterial(PALETTE.brassGold, {
        map: pinSprite.texture,
        transparent: true,
        alphaTest: 0.5,
      })
    : null

  return (
    <group name="discovery-board" position={[origin[0], origin[1], origin[2]]}>
      {boardSprite.texture ? (
        <mesh
          geometry={getPlaneGeometry(width, spriteHeight)}
          material={stationBasicMaterial("#ffffff", {
            map: boardSprite.texture,
            transparent: true,
            alphaTest: 0.5,
          })}
          name="board-frame-sprite"
        />
      ) : (
        <group name="board-frame-fallback">
          {/* Oak backing board + parchment sheet (unlit, exact colours). */}
          <mesh
            geometry={getBoxGeometry(width, height, 0.08)}
            material={stationLambertMaterial(PALETTE.oakBrown)}
          />
          <mesh
            geometry={getPlaneGeometry(width - 0.22, height - 0.22)}
            position={[0, 0, 0.044]}
            material={
              paperSprite.texture
                ? stationBasicMaterial("#ffffff", { map: paperSprite.texture })
                : stationBasicMaterial(PALETTE.parchment)
            }
            name="board-parchment"
          />
          {/* Deep Wood frame rails. */}
          <mesh
            geometry={getBoxGeometry(width + 0.08, 0.1, 0.12)}
            position={[0, height / 2 - 0.02, 0.02]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
          <mesh
            geometry={getBoxGeometry(width + 0.08, 0.1, 0.12)}
            position={[0, -height / 2 + 0.02, 0.02]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, height, 0.12)}
            position={[-width / 2 + 0.02, 0, 0.02]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
          <mesh
            geometry={getBoxGeometry(0.1, height, 0.12)}
            position={[width / 2 - 0.02, 0, 0.02]}
            material={stationLambertMaterial(PALETTE.deepWood)}
          />
        </group>
      )}

      {placements.map((placement) => {
        const entry: DiscoveryEntry | null = empty
          ? null
          : (notes[placement.index] ?? null)
        const spriteNote = entry
          ? ((placement.index % 2 === 0
              ? noteSpriteA.texture
              : noteSpriteB.texture) ?? null)
          : null
        const baseTexture = spriteNote ?? proceduralNote
        const material = noteMaterial(baseTexture, spriteNote !== null, empty)
        const size = spriteNote ? BOARD_NOTE_SPRITE_SIZE : BOARD_NOTE_SIZE
        return (
          <group
            key={
              entry ? `note-${entry.materialId}` : `blank-${placement.index}`
            }
            position={[placement.x, placement.y, noteZ]}
            rotation={[0, 0, placement.rotation]}
            name={`board-note-${placement.index}`}
          >
            <mesh
              geometry={getPlaneGeometry(size.width, size.height)}
              material={material}
              name="board-note-paper"
            />
            {entry ? (
              <LogoDecal
                logo={entry.logo}
                materialId={entry.materialId}
                type={entry.type}
                position={[0, BOARD_NOTE_LOGO.y, BOARD_NOTE_LOGO.zOffset]}
                scale={BOARD_NOTE_LOGO.size}
                renderOrder={3}
              />
            ) : null}
            {spriteNote && pinMaterial ? (
              <mesh
                geometry={getPlaneGeometry(1, 1)}
                material={pinMaterial}
                position={[
                  0,
                  size.height / 2 - 0.03,
                  BOARD_NOTE_LOGO.zOffset + 0.004,
                ]}
                scale={[0.05, 0.05, 1]}
                renderOrder={4}
                name="board-note-pin"
              />
            ) : null}
          </group>
        )
      })}
    </group>
  )
}
