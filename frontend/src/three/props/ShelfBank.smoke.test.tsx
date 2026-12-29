import { describe, expect, it } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

import type { SlotItem } from "@/api/types"
import { Container } from "./Container"
import { ContainerFallback } from "./ContainerFallback"
import { ShelfBank } from "./ShelfBank"
import { ShelfBay } from "./ShelfBay"
import { LogoDecal } from "@/three/logos/LogoDecal"

function slot(over: Partial<SlotItem>): SlotItem {
  return {
    slot_index: 1,
    capacity: 10,
    material_id: 1,
    material_name: "Water",
    material_type: "",
    material_logo: null,
    favorite: false,
    sold_count: 0,
    material_price: 0,
    amount: 3,
    date_time: "",
    is_legacy_overfull: false,
    ...over,
  }
}

/**
 * Server-render smoke tests: no network effects run, so every component takes
 * its MinIO-off procedural path (fallback frame, bowls/bottles, sigil decals).
 * Catches hook-order and prop-shape mistakes without needing WebGL.
 */
describe("ShelfBank / ShelfBay / Container SSR smoke (MinIO-off path)", () => {
  it("renders the 4 functional bays (owned, locked, future-dimmed) for a fresh account", () => {
    const slots = [
      slot({ slot_index: 1 }),
      slot({ slot_index: 6, material_id: 2, material_name: "Warm Air" }),
      slot({ slot_index: 2, material_id: 3, material_name: "Dirt", favorite: true }),
      slot({ slot_index: 11, material_id: null, material_name: "", amount: 0 }),
    ]
    const html = renderToStaticMarkup(
      <ShelfBank
        slots={slots}
        slotsTotal={10}
        nextShelfCost={300}
        position={[-4.6, 2.1, 0]}
      />
    )
    expect(html).toContain("shelf-bank")
    expect(html).toContain("shelf-bay-1")
    expect(html).toContain("shelf-bay-2")
    expect(html).toContain("shelf-bay-3")
    expect(html).toContain("shelf-bay-4")
    // Shelf 4 is functional: the decorative pantry nook no longer exists.
    expect(html).not.toContain("shelf-bay-decor")
    expect(html).not.toContain("shelf-decor-pantry")
    // Owned bay: grooves + three containers (solid bowl, gas bottle, solid bowl) + decals.
    expect(html).toContain("shelf-grooves")
    expect(html).toContain("container-liquid") // Water via seeded name map
    expect(html).toContain("container-gas") // Warm Air via seeded name map
    expect(html).toContain("logo-decal")
    // Locked + future bays show the lock overlay (S2, S3, S4).
    expect(html).toContain("shelf-lock-padlock-fallback")
    expect(html).toContain("shelf-lock-plaque-fallback")
    // S2 is locked but interactive; S3/S4 are dimmed and get no hotspot backdrop.
    expect(html.match(/shelf-bay-hotspot/g)).toBeNull()
  })

  it("renders all 4 shelves owned at 40 slots, extra bays for legacy > 40, and no lock when expanded", () => {
    const html = renderToStaticMarkup(
      <ShelfBank
        slots={[slot({ slot_index: 31 })]}
        slotsTotal={40}
        nextShelfCost={null}
        onBayHotspot={() => undefined}
      />
    )
    expect(html).toContain("shelf-bay-4")
    expect(html).not.toContain("shelf-lock")
    // Every owned bay exposes the optional hotspot backdrop when a callback is given.
    expect(html.match(/shelf-bay-hotspot/g)?.length).toBe(4)

    const legacy = renderToStaticMarkup(
      <ShelfBank
        slots={[slot({ slot_index: 41 })]}
        slotsTotal={50}
        nextShelfCost={null}
      />
    )
    expect(legacy).toContain("shelf-bay-4")
    expect(legacy).toContain("shelf-bay-5")
    expect(legacy).not.toContain("shelf-lock")
  })

  it("renders locked, dimmed, sprite and fallback containers standalone", () => {
    const html = renderToStaticMarkup(
      <>
        <ShelfBay slots={[]} sectionIndex={2} sectionOwned={false} lockCost={300} onHotspot={() => undefined} />
        <ShelfBay slots={[]} sectionIndex={3} sectionOwned={false} dimmed lockCost={600} onHotspot={() => undefined} />
        <Container
          meta={{ material_type: "gas" }}
          materialId={5}
          materialName="Warm Air"
          quantity={1}
          capacity={10}
          position={[0, 0, 0]}
        />
        <Container type="liquid" materialId={6} quantity={1} capacity={10} favorite />
        <Container type="" materialName="water" materialId={7} />
        <ContainerFallback type="solid" materialId={8} size={0.5} />
        <LogoDecal
          logo={null}
          materialId={1}
          type="gas"
          rect={{ x: 11, y: 15, width: 10, height: 10 }}
          containerSize={0.42}
        />
      </>
    )
    expect(html).toContain("shelf-bay-2")
    expect(html).toContain("shelf-bay-3")
    expect(html).toContain("container-gas")
    expect(html).toContain("container-liquid")
    expect(html).toContain("container-fallback-solid")
    expect(html).toContain("logo-decal")
    // Future bay (S3) is not interactive even with a callback; S2 is.
    expect(html.match(/shelf-bay-hotspot/g)?.length).toBe(1)
  })
})
