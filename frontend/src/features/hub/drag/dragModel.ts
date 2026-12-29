/**
 * Pure drag model for the 3D hub DOM drag layer (design 04 §8.1–8.2; UX §4–§5;
 * FE-3b/FE-3c). Derives everything the DragLayer renders from the injected
 * query payloads — no React / DOM / store-runtime imports, so it is unit-tested
 * directly against the FE-3a drop matrix.
 *
 * - **Chips**: one per filled inventory slot rendered in an owned shelf bay
 *   (world position from `slotWorldPosition`), plus one per server-ready mixer
 *   result floating above an owned cauldron (`mixerResultAnchor`). Sources use
 *   the canonical `DragSource` shape (`mixerId` = mixer SLOT 1–4, as read by
 *   `dropRules.isResultReady`).
 * - **Snapshot**: `buildDropSnapshot` maps query payloads + store drafts to the
 *   `DropSnapshot` `canDrop` expects (empty collections fail closed).
 * - **Ghost**: `ghostFromChip` / `describeDragSource` (works even if the source
 *   vanished from a refetch mid-drag).
 * - **Click fallback**: `clickLayerForSource` — a tap without the 7 px drag
 *   threshold opens Inventory for the shelf section, Naming (pick mode) for an
 *   unnamed ready result, or the Mixer card otherwise.
 * - **Announcements**: `dragStartAnnouncement` ("Moving Glowmoss ×4. Valid
 *   targets: Mixer 1, Market stall.").
 */
import type {
  InventoryExport,
  LogoGrid,
  MarketExport,
  Mix,
  MixerState,
  MixersResponse,
  MixesResponse,
  SlotItem,
} from "@/api/types"
import { serverNow } from "@/lib/clock"
import { ownedSectionCount, sectionOfSlot, slotCell } from "@/lib/container"
import { formatNumber } from "@/lib/format"
import type {
  Draft,
  DragSource,
  Layer,
  MixerSlot,
  Selection,
  StationId,
} from "@/stores/game.store"
import type { Vec3 } from "@/three/anchors"
import {
  resultWorldPosition,
  slotWorldPosition,
} from "@/three/interaction/dragGeometry"
import {
  mixerInvoker,
  validDropTargets,
  type DropSnapshot,
} from "@/three/interaction/dropRules"
import { DROP_ZONE_META } from "@/three/interaction/dropZones"
import { isNamedReadyMix } from "../plates/hotspotModel"

/** The four mixer slots in unlock order. */
export const MIXER_SLOT_ORDER = [
  1, 2, 3, 4,
] as const satisfies readonly MixerSlot[]

/** Market fallback when the market export has not loaded (never blocks slot → stall). */
export const EMPTY_MARKET: MarketExport = {
  market_slots_used: 0,
  market_slots_total: 10,
  market_expansion_cost: null,
  market_list: null,
}

const UNNAMED_LABEL = "unnamed brew"

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export interface DragChipBase {
  /** Stable DOM id (`slot-3`, `result-1-501`); also the projection key. */
  readonly id: string
  readonly kind: "slot" | "result"
  readonly source: DragSource
  /** World position of the 3D object the chip sits on. */
  readonly world: Vec3
  /** Accessible name of the grab chip. */
  readonly ariaLabel: string
  /** Material name, or `"unnamed brew"` for an unnamed ready result. */
  readonly name: string
  /** Quantity shown on the ghost (`0` = unknown, hide the qty line). */
  readonly amount: number
  readonly materialId: number | null
  readonly type: string | null
  readonly logo: LogoGrid | null
  readonly unnamed: boolean
}

export interface SlotDragChip extends DragChipBase {
  readonly kind: "slot"
  readonly source: Extract<DragSource, { kind: "slot" }>
  readonly slotIndex: number
  /** 1-based shelf section the slot physically lives in. */
  readonly section: number
  readonly materialId: number
}

export interface ResultDragChip extends DragChipBase {
  readonly kind: "result"
  readonly source: Extract<DragSource, { kind: "result" }>
  /** Mixer SLOT 1–4 the cauldron belongs to. */
  readonly mixerSlot: MixerSlot
  readonly mixId: number
}

export type DragChip = SlotDragChip | ResultDragChip

/** Everything the ghost renders (derived from a chip or a live drag source). */
export interface DragGhostModel {
  readonly kind: "slot" | "result"
  readonly name: string
  readonly amount: number
  readonly materialId: number | null
  readonly type: string | null
  readonly logo: LogoGrid | null
  readonly unnamed: boolean
}

export interface DragChipsInput {
  readonly inventory?: InventoryExport | null
  readonly mixers?: MixersResponse | null
  readonly mixes?: MixesResponse | null
}

export interface DropSnapshotInput {
  readonly inventory?: InventoryExport | null
  readonly mixers?: MixersResponse | null
  readonly mixes?: MixesResponse | null
  readonly market?: MarketExport | null
  readonly drafts?: Readonly<Record<number, Draft>> | null
  readonly selection?: Selection | null
  /** Server-clock ms override (tests); defaults to `serverNow()`. */
  readonly now?: number
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

export function slotChipId(slotIndex: number): string {
  return `slot-${slotIndex}`
}

export function resultChipId(mixerSlot: number, mixId: number): string {
  return `result-${mixerSlot}-${mixId}`
}

/** Mixer slot clamped to 1–4 (invalid ids fall back to slot 1). */
export function clampMixerSlot(value: number): MixerSlot {
  return value === 2 || value === 3 || value === 4 ? value : 1
}

function displayName(raw: string | null | undefined, fallback: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : ""
  return trimmed !== "" ? trimmed : fallback
}

function normalizeType(raw: string | null | undefined): string | null {
  return typeof raw === "string" && raw.trim() !== "" ? raw : null
}

function positiveAmount(value: number | null | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : 0
}

/** Server mixer row for a slot (by `slot` field, positional fallback, else null). */
export function mixerStateForSlot(
  mixers: readonly MixerState[],
  slot: MixerSlot
): MixerState | null {
  return mixers.find((entry) => entry.slot === slot) ?? mixers[slot - 1] ?? null
}

/* -------------------------------------------------------------------------- */
/* Chips                                                                      */
/* -------------------------------------------------------------------------- */

function slotChipModel(
  slot: SlotItem,
  ownedSections: number
): SlotDragChip | null {
  const materialId = slot.material_id
  if (
    typeof materialId !== "number" ||
    !Number.isSafeInteger(materialId) ||
    materialId <= 0
  ) {
    return null
  }
  if (positiveAmount(slot.amount) <= 0) return null
  const cell = slotCell(slot.slot_index)
  if (!cell || cell.section > ownedSections) return null
  const world = slotWorldPosition(slot.slot_index)
  if (!world) return null
  const name = displayName(slot.material_name, `Ingredient #${materialId}`)
  return {
    id: slotChipId(slot.slot_index),
    kind: "slot",
    source: { kind: "slot", slotIndex: slot.slot_index, materialId },
    slotIndex: slot.slot_index,
    section: cell.section,
    world,
    ariaLabel: `Drag ${name} from slot ${slot.slot_index}`,
    name,
    amount: slot.amount,
    materialId,
    type: normalizeType(slot.material_type),
    logo: slot.material_logo ?? null,
    unnamed: false,
  }
}

function resultChipModel(
  slot: MixerSlot,
  mixer: MixerState | null,
  mixes: readonly Mix[]
): ResultDragChip | null {
  if (!mixer || mixer.owned !== true) return null
  const active = mixer.active_mix
  // Only server-confirmed ready results can be dragged (finishing is not ready).
  if (!active || active.status !== "ready") return null
  const mix = mixes.find((row) => row.id === active.mix_id)
  if (!mix) return null

  const named = isNamedReadyMix(mix)
  const name = named ? displayName(mix.material_name, "Brew") : UNNAMED_LABEL
  const source: Extract<DragSource, { kind: "result" }> = {
    kind: "result",
    mixerId: slot,
    mixId: mix.id,
    materialId: named ? mix.material_id : null,
    isNew: !named,
  }
  return {
    id: resultChipId(slot, mix.id),
    kind: "result",
    source,
    mixerSlot: slot,
    mixId: mix.id,
    world: resultWorldPosition(slot),
    ariaLabel: named
      ? `Drag ready ${name} from Mixer ${slot}`
      : `Drag ready ${UNNAMED_LABEL} from Mixer ${slot}`,
    name,
    amount: positiveAmount(mix.amount),
    materialId: named ? mix.material_id : null,
    type: named ? normalizeType(mix.material_type) : null,
    logo: named ? (mix.material_logo ?? null) : null,
    unnamed: !named,
  }
}

/**
 * Draggable chips in visual/DOM order: filled shelf slots of owned sections
 * (ascending `slot_index`), then ready mixer results (slots 1–4).
 */
export function buildDragChips(input: DragChipsInput): DragChip[] {
  const inventory = input.inventory ?? null
  const ownedSections = inventory
    ? ownedSectionCount(inventory.slots_total, inventory.shelves_owned)
    : 0
  const slotChips: SlotDragChip[] = []
  if (ownedSections > 0) {
    const ordered = [...(inventory?.slots ?? [])].sort(
      (a, b) => a.slot_index - b.slot_index
    )
    for (const slot of ordered) {
      const chip = slotChipModel(slot, ownedSections)
      if (chip) slotChips.push(chip)
    }
  }
  const mixerRows = input.mixers?.mixers ?? []
  const mixRows = input.mixes?.mixes ?? []
  const resultChips: ResultDragChip[] = []
  for (const slot of MIXER_SLOT_ORDER) {
    const chip = resultChipModel(
      slot,
      mixerStateForSlot(mixerRows, slot),
      mixRows
    )
    if (chip) resultChips.push(chip)
  }
  return [...slotChips, ...resultChips]
}

/* -------------------------------------------------------------------------- */
/* Snapshot                                                                   */
/* -------------------------------------------------------------------------- */

/** Builds the FE-3a `DropSnapshot` from query payloads + session drafts. */
export function buildDropSnapshot(input: DropSnapshotInput): DropSnapshot {
  return {
    slots: input.inventory?.slots ?? [],
    mixers: input.mixers?.mixers ?? [],
    mixes: input.mixes?.mixes ?? [],
    market: input.market ?? EMPTY_MARKET,
    drafts: input.drafts ?? {},
    selection: input.selection ?? null,
    now: input.now ?? serverNow(),
  }
}

/* -------------------------------------------------------------------------- */
/* Ghost                                                                      */
/* -------------------------------------------------------------------------- */

/** Ghost model of a chip. */
export function ghostFromChip(chip: DragChip): DragGhostModel {
  return {
    kind: chip.kind,
    name: chip.name,
    amount: chip.amount,
    materialId: chip.materialId,
    type: chip.type,
    logo: chip.logo,
    unnamed: chip.unnamed,
  }
}

/**
 * Ghost model for a live drag source (resolved against the latest snapshot,
 * so it still renders if the source vanished from a refetch mid-drag).
 */
export function describeDragSource(
  source: DragSource,
  snapshot: DropSnapshot
): DragGhostModel {
  if (source.kind === "slot") {
    const item = snapshot.slots.find(
      (slot) =>
        slot.slot_index === source.slotIndex &&
        slot.material_id === source.materialId
    )
    return {
      kind: "slot",
      name: displayName(item?.material_name, "Ingredient"),
      amount: positiveAmount(item?.amount),
      materialId: source.materialId,
      type: normalizeType(item?.material_type),
      logo: item?.material_logo ?? null,
      unnamed: false,
    }
  }
  const mix = snapshot.mixes.find((row) => row.id === source.mixId)
  if (
    mix &&
    isNamedReadyMix(mix) &&
    !source.isNew &&
    source.materialId !== null &&
    source.materialId > 0
  ) {
    return {
      kind: "result",
      name: displayName(mix.material_name, "Brew"),
      amount: positiveAmount(mix.amount),
      materialId: source.materialId,
      type: normalizeType(mix.material_type),
      logo: mix.material_logo ?? null,
      unnamed: false,
    }
  }
  return {
    kind: "result",
    name: UNNAMED_LABEL,
    amount: positiveAmount(mix?.amount),
    materialId: null,
    type: null,
    logo: null,
    unnamed: true,
  }
}

/* -------------------------------------------------------------------------- */
/* Click fallback (tap without drag)                                          */
/* -------------------------------------------------------------------------- */

/**
 * Layer opened when a chip is tapped/clicked without passing the drag
 * threshold (design §8.1, UX §5):
 * - shelf slot → Inventory focused on the slot's section (`shelf-n` invoker);
 * - unnamed ready result → Naming in pick mode (`mixer-n` invoker);
 * - named ready result (or unresolved mix) → that Mixer card.
 */
export function clickLayerForSource(
  source: DragSource,
  mixes: readonly Mix[]
): Layer {
  if (source.kind === "slot") {
    const section = Math.max(1, sectionOfSlot(source.slotIndex) ?? 1)
    const invoker: StationId =
      section >= 4
        ? "shelf-4"
        : section === 3
          ? "shelf-3"
          : section === 2
            ? "shelf-2"
            : "shelf-1"
    return { kind: "inventory", section, invoker }
  }
  const slot = clampMixerSlot(source.mixerId)
  const invoker: StationId = mixerInvoker(slot)
  const mix = mixes.find((row) => row.id === source.mixId)
  if (mix && !isNamedReadyMix(mix)) {
    return { kind: "name", mixId: source.mixId, mode: "pick", invoker }
  }
  return { kind: "mixer", slot, invoker }
}

/* -------------------------------------------------------------------------- */
/* Announcements                                                              */
/* -------------------------------------------------------------------------- */

/** Short spoken label of the dragged thing, e.g. `Glowmoss ×4`, `ready Sunlit Tonic ×2`. */
export function sourceSpokenLabel(
  source: DragSource,
  snapshot: DropSnapshot
): string {
  const ghost = describeDragSource(source, snapshot)
  const base = ghost.unnamed ? UNNAMED_LABEL : ghost.name
  const qty = ghost.amount > 0 ? ` ×${formatNumber(ghost.amount)}` : ""
  return ghost.kind === "result" ? `ready ${base}${qty}` : `${base}${qty}`
}

/**
 * Polite live-region announcement when a drag passes the 7 px threshold:
 * "Moving Glowmoss ×4. Valid targets: Mixer 1, Market stall."
 */
export function dragStartAnnouncement(
  source: DragSource,
  snapshot: DropSnapshot
): string {
  const label = sourceSpokenLabel(source, snapshot)
  const targets = validDropTargets(source, snapshot).map(
    (id) => DROP_ZONE_META[id].name
  )
  if (targets.length === 0) {
    return `Moving ${label}. No drop targets are available right now.`
  }
  return `Moving ${label}. Valid targets: ${targets.join(", ")}.`
}
