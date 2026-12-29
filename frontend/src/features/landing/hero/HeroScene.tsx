/**
 * HeroScene — lazy landing hero diorama in real 3D (v2 GLB art kit).
 *
 * Default export for `React.lazy` in `LandingPage`. Mounted only when
 * `shouldMountHero({ webgl2, reducedMotion, saveData })` is true, layered on
 * top of the poster in `HeroStage`'s `heroSlot`; the poster stays underneath
 * as the loading and failure state. This module renders nothing but the canvas
 * — no DOM overlays, no text, no queries, no localStorage reads, no Robot and
 * no physics:
 *
 * - `<RealRoom>` — the dark-fantasy gothic alchemist laboratory: indigo
 *   stone walls / slate floor, blackened walnut trim, gothic stained-glass
 *   window + cold moon shaft, iron chandelier with candles / herbs / tattered
 *   cloth (shadow-casting spot), floor candelabras, grimoire bookcase,
 *   alchemy worktable with glowing potions / skull / crystal orb, barrels,
 *   arcane crystals, cauldron rune circle, lantern.glb fixtures, dark fog,
 *   PMREM RoomEnvironment and a shadow-mapped ACES lighting rig.
 * - `<RealMixerStation slot={1} mixer={HERO_MIXER_1}>` — the centerpiece: a
 *   blackened woody cauldron (`cauldron.glb`) on its obsidian pedestal
 *   (`pedestal.glb`), mixing with instanced arcane bubbles, glowing amber
 *   brew, offering wells, brass lever, upgrade rune and a warm point light.
 * - `<RealMixerStation slot={2} mixer={HERO_MIXER_2}>` — a second owned
 *   diamond cauldron (idle) with an icy crystal body + glowing rim ring.
 * - `<RealShelfBank>` with a local decorative inventory — dark walnut shelf
 *   bays populated with physical-glass potion flasks, gas jars and glazed
 *   bowls (the first two bays owned; S3 locked with a floating brass padlock).
 * - `<RealMarketStall>` — burgundy/charcoal awning cart (`market_stall.glb`)
 *   with BUY display shelf + SELL side table of real vessels and stock crates;
 *   `<RealDiscoveryBoard entries={HERO_NOTES}>` with blank parchment notes;
 *   `<RealWallBanner>` with the teal cloth waving gently and the carved gold
 *   “CHEM FACTORY” sign; `<RealChest>` closed.
 * - Floating dust motes (instanced micro-spheres) drifting through the moon
 *   shaft.
 * - `useHeroAnimation()` — hub-pose framing (`HUB_POSE`) with a slow float and
 *   eased pointer parallax.
 *
 * No `@react-three/rapier`, no data/store imports, no pixel sprites.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import {
  Canvas,
  useFrame,
  useThree,
  type CameraProps,
} from "@react-three/fiber"
import * as THREE from "three"

import type { InventoryExport, MixerState, SlotItem } from "@/api/types"
import type { DiscoveryEntry } from "@/lib/discoveries"
import type { LogoGrid } from "@/lib/logo"
import {
  CAMERA_FAR,
  CAMERA_FOV,
  CAMERA_NEAR,
  HUB_POSE,
} from "@/three/cameraPoses"
import { RealChest } from "@/three/real/RealChest"
import { RealDiscoveryBoard } from "@/three/real/RealDiscoveryBoard"
import { RealMarketStall } from "@/three/real/RealMarketStall"
import { RealMixerStation } from "@/three/real/RealMixerStation"
import { RealRoom } from "@/three/real/RealRoom"
import { RealShelfBank } from "@/three/real/RealShelfBank"
import { RealWallBanner } from "@/three/real/RealWallBanner"
import {
  REAL_DPR_RANGE,
  REAL_GL_PROPS,
  configureRealRenderer,
} from "@/three/real/renderer"
import { FrameLimiter, MAX_FPS } from "@/three/frameLimit"
import { useHeroAnimation } from "./useHeroAnimation"

// ── Local presentational fixtures (never fetched, never mutated) ─────────────

/** Slot 1: owner starter cauldron, tier 1 Woody, mixing (bubbles + glow). */
const HERO_MIXER_1: MixerState = {
  slot: 1,
  owned: true,
  mixer_id: 1,
  tier: 1,
  tier_key: "woody",
  tier_name: "Woody",
  speed_factor: 1,
  next_tier: null,
  upgrade_cost: null,
  purchase_cost: null,
  active_mix: {
    mix_id: 1,
    status: "mixing",
    ready_at: "2026-01-01T00:00:30.000Z",
    remaining_seconds: 30,
  },
}

/** Slot 2: owned diamond cauldron, idle — icy crystal body + glowing rim ring. */
const HERO_MIXER_2: MixerState = {
  slot: 2,
  owned: true,
  mixer_id: 2,
  tier: 6,
  tier_key: "diamond",
  tier_name: "Diamond",
  speed_factor: 2,
  next_tier: null,
  upgrade_cost: null,
  purchase_cost: null,
  active_mix: null,
}

/** Empty discovery list: keeps the board off the local discoveries cache. */
const HERO_NOTES: readonly DiscoveryEntry[] = Object.freeze([])

// ── Hero shelf fixture (decorative inventory for the shelf bank) ─────────────

const EMPTY_LOGO: LogoGrid | null = null

function heroSlot(
  slotIndex: number,
  materialId: number,
  type: "solid" | "gas" | "liquid",
  name: string,
  amount = 3,
  favorite = false
): SlotItem {
  return {
    slot_index: slotIndex,
    capacity: 10,
    material_id: materialId,
    material_name: name,
    material_type: type,
    material_logo: EMPTY_LOGO,
    amount,
    date_time: "2026-01-01T00:00:00.000Z",
    is_legacy_overfull: false,
    favorite,
    sold_count: 0,
    material_price: 12,
  }
}

function buildHeroSlots(): SlotItem[] {
  return [
    heroSlot(1, 101, "liquid", "Dew Tonic", 4),
    heroSlot(2, 102, "gas", "Warm Air", 2),
    heroSlot(3, 103, "solid", "Weed", 5),
    heroSlot(4, 104, "solid", "Weed Seed", 2, true),
    heroSlot(5, 105, "liquid", "Amber Elixir", 3),
    heroSlot(6, 106, "liquid", "Mist Water", 6),
    heroSlot(8, 108, "solid", "Dirt", 4),
    heroSlot(9, 109, "gas", "Breeze", 2),
    heroSlot(11, 111, "liquid", "Moonwater", 3),
    heroSlot(12, 112, "solid", "Dried Weed", 5),
    heroSlot(14, 114, "gas", "Vapor", 2),
    heroSlot(15, 115, "solid", "Paper", 4),
    heroSlot(17, 117, "liquid", "Berry Brew", 3, true),
    heroSlot(18, 118, "solid", "Planted Weed", 2),
  ]
}

const HERO_INVENTORY: InventoryExport = {
  slots: buildHeroSlots(),
  slots_total: 20,
  slots_used: 14,
  shelves_owned: 2,
  next_shelf_cost: 600,
  slot_upgrade_cost: 150,
  balance: 640,
  inventory_list: null,
}

// ── Floating dust motes (instanced real micro-geometry) ──────────────────────

const MOTE_COUNT = 34

function HeroDustMotes() {
  const meshRef = useRef<THREE.InstancedMesh>(null)
  const seeds = useMemo(
    () =>
      Array.from({ length: MOTE_COUNT }, (_, i) => {
        const h = (n: number) => {
          const v = Math.sin((i + 1) * n * 12.9898) * 43758.5453
          return v - Math.floor(v)
        }
        // Drifting through the moon shaft + warm hearth haze.
        const along = 0.2 + h(1) * 0.62
        return {
          x: -3.6 + along * 2.9 + (h(2) - 0.5) * 1.4,
          y: Math.max(0.5, 4.3 - along * 4.0 + (h(3) - 0.5) * 0.7),
          z: -3.6 + along * 3.4 + (h(7) - 0.5) * 1.2,
          size: 0.012 + h(4) * 0.018,
          phase: h(5) * Math.PI * 2,
          speed: 0.25 + h(6) * 0.45,
        }
      }),
    []
  )
  const dummy = useMemo(() => new THREE.Object3D(), [])
  const material = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        name: "hero-dust-mote",
        color: "#cfdcff",
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        toneMapped: false,
      }),
    []
  )
  useEffect(() => () => material.dispose(), [material])

  useFrame((state) => {
    const mesh = meshRef.current
    if (!mesh) return
    const t = state.clock.elapsedTime
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i]
      dummy.position.set(
        s.x + Math.sin(t * s.speed + s.phase) * 0.22,
        s.y + Math.sin(t * s.speed * 0.8 + s.phase * 1.7) * 0.2,
        s.z + Math.cos(t * s.speed * 0.6 + s.phase) * 0.16
      )
      const twinkle = 0.65 + 0.35 * Math.sin(t * 1.4 + s.phase * 3)
      dummy.scale.setScalar(s.size * twinkle)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  })

  return (
    <instancedMesh
      ref={meshRef}
      args={[undefined, material, MOTE_COUNT]}
      frustumCulled={false}
      name="hero-dust-motes"
    >
      <icosahedronGeometry args={[1, 1]} />
    </instancedMesh>
  )
}

// ── Canvas host helpers ──────────────────────────────────────────────────────

const HERO_CANVAS_STYLE = { touchAction: "none" } as const
const HERO_CAMERA_POSITION: [number, number, number] = [
  HUB_POSE.pos[0],
  HUB_POSE.pos[1],
  HUB_POSE.pos[2],
]
const HERO_CAMERA: CameraProps = {
  fov: CAMERA_FOV,
  near: CAMERA_NEAR,
  far: CAMERA_FAR,
  position: HERO_CAMERA_POSITION,
}

function useDocumentHidden(): boolean {
  const [hidden, setHidden] = useState<boolean>(
    () => typeof document !== "undefined" && document.hidden === true
  )
  useEffect(() => {
    if (typeof document === "undefined") return
    const update = () => setHidden(document.hidden === true)
    update()
    document.addEventListener("visibilitychange", update)
    return () => document.removeEventListener("visibilitychange", update)
  }, [])
  return hidden
}

// ── Diorama ──────────────────────────────────────────────────────────────────

/** The cozy real-3D miniature inside the canvas; owns the cosmetic camera motion. */
function HeroDiorama({ paused }: { paused: boolean }) {
  useHeroAnimation({ pose: HUB_POSE })

  // Harmless no-op while `frameloop="never"`; <FrameLimiter> repaints on resume.
  const invalidate = useThree((state) => state.invalidate)
  useEffect(() => {
    if (!paused) invalidate()
  }, [paused, invalidate])

  return (
    <group name="hero-diorama">
      <RealRoom />

      {/* Centerpiece: mixing woody cauldron + idle golden cauldron. */}
      <RealMixerStation slot={1} mixer={HERO_MIXER_1} />
      <RealMixerStation slot={2} mixer={HERO_MIXER_2} />

      {/* Left-wall shelf bank with a decorative inventory. */}
      <RealShelfBank
        slots={HERO_INVENTORY.slots}
        slotsTotal={HERO_INVENTORY.slots_total}
        nextShelfCost={HERO_INVENTORY.next_shelf_cost}
        shelvesOwned={HERO_INVENTORY.shelves_owned}
        position={[-4.6, 2.26, -0.6]}
      />

      {/* Striped-awning market cart, empty board with blank notes, banner, closed chest. */}
      <RealMarketStall />
      <RealDiscoveryBoard entries={HERO_NOTES} />
      <RealWallBanner />
      <RealChest />

      <HeroDustMotes />
    </group>
  )
}

// ── Default export ───────────────────────────────────────────────────────────

/**
 * Landing hero diorama (default export for `React.lazy`). Decorative only:
 * `aria-hidden`, no pointer handlers, no DOM overlays. Auto-cleans on unmount.
 */
export default function HeroScene() {
  const hidden = useDocumentHidden()

  const handleCreated = (state: { gl: THREE.WebGLRenderer }) => {
    state.gl.domElement.setAttribute("aria-hidden", "true")
    configureRealRenderer(state.gl)
  }

  return (
    <div
      data-slot="hero-scene"
      className="pointer-events-none h-full w-full select-none"
    >
      <Canvas
        aria-hidden="true"
        gl={{ ...REAL_GL_PROPS }}
        dpr={REAL_DPR_RANGE}
        camera={HERO_CAMERA}
        frameloop="never"
        style={HERO_CANVAS_STYLE}
        onCreated={handleCreated}
      >
        <HeroDiorama paused={hidden} />
        {/* 60 fps cap: sole driver of R3F `advance` (frameloop stays "never"). */}
        <FrameLimiter active={!hidden} fps={MAX_FPS} />
      </Canvas>
    </div>
  )
}
