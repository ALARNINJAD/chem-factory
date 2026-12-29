/**
 * mixerWellsFor — offering-vessel contents for the 3D mixer stations.
 *
 * Pure mapping from the session mix drafts (`game.store.drafts`) + the
 * inventory export to the `mixerWells` prop of `<GameCanvas>` /
 * `<RealHubScene>` (`Partial<Record<MixerSlot, RealMixerWells>>`):
 *
 * - For every mixer slot 1..4 with a draft, ingredient A / B material ids are
 *   resolved to the FIRST inventory slot holding that material and mapped to
 *   `{ materialId, materialName, type, logo }` (`material_id`,
 *   `material_name`, `material_type`, `material_logo`).
 * - Missing materials (null draft slot, id not in the inventory, loading
 *   inventory `null`/`undefined`) are skipped; a slot with no resolvable
 *   ingredient is omitted entirely so the 3D wells stay empty.
 */
import type { InventoryExport, MixerSlot, SlotItem } from "@/api/types"
import type { Draft } from "@/stores/game.store"
import type {
  RealMixerResultInfo,
  RealMixerWells,
} from "@/three/real/RealMixerStation"

const MIXER_SLOTS: readonly MixerSlot[] = [1, 2, 3, 4]

/** Resolves one ingredient id against the inventory (first matching slot). */
function wellContentFor(
  materialId: number | null | undefined,
  slots: readonly SlotItem[]
): RealMixerResultInfo | null {
  if (
    typeof materialId !== "number" ||
    !Number.isFinite(materialId) ||
    materialId <= 0
  ) {
    return null
  }
  const slot = slots.find(
    (entry) => entry.material_id !== null && entry.material_id === materialId
  )
  if (!slot || slot.material_id === null) return null
  return {
    materialId: slot.material_id,
    materialName: slot.material_name,
    type: slot.material_type,
    logo: slot.material_logo,
  }
}

export function mixerWellsFor(
  drafts: Readonly<Record<number, Draft>>,
  inventory: InventoryExport | null | undefined
): Partial<Record<MixerSlot, RealMixerWells>> {
  const wells: Partial<Record<MixerSlot, RealMixerWells>> = {}
  const slots = inventory?.slots ?? []
  for (const slot of MIXER_SLOTS) {
    const draft = drafts[slot]
    if (!draft) continue
    const a = wellContentFor(draft.a, slots)
    const b = wellContentFor(draft.b, slots)
    if (a === null && b === null) continue
    const well: RealMixerWells = {}
    if (a !== null) well.a = a
    if (b !== null) well.b = b
    wells[slot] = well
  }
  return wells
}
