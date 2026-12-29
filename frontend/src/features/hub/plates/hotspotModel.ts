/**
 * Pure hotspot plate model (design 04 §8.3–8.4, §7.5, §9, §10; UX §3–§5;
 * FE-2h). Maps `hotspot id + live state` to everything a DOM plate renders:
 * short label/caption, accessible name (always current), visual state
 * (locked price, mixer timer/ready, notices badge, shelf lock cost) and the
 * action (an `openLayer` payload or an upgrade target for the confirm dialog).
 *
 * No React / Three / DOM imports so the model is unit-testable and shared by
 * `HotspotPlates` (3D) without pulling the 3D scene into 2D bundles.
 */
import type {
  InventoryExport,
  MarketExport,
  Mix,
  MixerSlot,
  MixerState,
  MixersResponse,
  MixesResponse,
  Profile,
} from "@/api/types"
import { formatCountdown, readyAt, remainingMs, serverNow } from "@/lib/clock"
import { planShelfBays, type BayPlan } from "@/lib/container"
import { formatNumber, nextXpForLevel } from "@/lib/format"
import type { UpgradeTarget } from "@/lib/upgrades"
import type { Layer, StationId } from "@/stores/game.store"
import {
  HOTSPOT_IDS,
  visibleHotspotIds,
  type HotspotId,
} from "@/three/anchors"

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

export type HotspotKind =
  | "banner"
  | "shelf"
  | "mixer"
  | "chest"
  | "market"
  | "discoveries"

/** Coarse visual state of a plate (drives icon + colour + data attribute). */
export type HotspotVisualState =
  | "default"
  | "locked"
  | "idle"
  | "mixing"
  | "finishing"
  | "ready"
  | "ready-unnamed"

/** What activating a plate does. */
export type HotspotAction =
  | { readonly type: "openLayer"; readonly layer: Layer }
  | { readonly type: "openUpgrade"; readonly target: UpgradeTarget }

export interface HotspotPlateModel {
  readonly id: HotspotId
  readonly kind: HotspotKind
  /** First plate line, uppercase (e.g. `MIXER 1 · WOODY`, `SHELF 2`). */
  readonly label: string
  /** Second plate line (e.g. `IDLE`, `LOCKED · 800`, `MIXING 00:24`). */
  readonly caption: string
  /** Full stateful accessible name (UX §5 examples). */
  readonly ariaLabel: string
  readonly action: HotspotAction
  readonly state: HotspotVisualState
  /** This hotspot's layer/dialog is the active one. */
  readonly active: boolean
  readonly locked: boolean
  /** Unlock cost in coins for locked shelves / mixers, else `null`. */
  readonly price: number | null
  /** `balance >= price` for locked items (`null` when not applicable/unknown). */
  readonly affordable: boolean | null
  /** Pickup notices badge count (market plate; `0` when none). */
  readonly badge: number
  /** `mm:ss` for a mixing mixer (`null` otherwise). */
  readonly timerText: string | null
  /** Named ready result (`null` unless a named ready brew waits). */
  readonly readyName: string | null
}

export interface HotspotModelState {
  /** Active overlay layer (drives `active` states). */
  layer: Layer
  profile?: Profile | null
  inventory?: InventoryExport | null
  mixers?: MixersResponse | null
  mixes?: MixesResponse | null
  market?: MarketExport | null
  /** Unacknowledged pickup notices (>= 0). */
  notices?: number
  /** Discovered materials in the local cache. */
  discoveryCount?: number
  /** Server-clock ms (defaults to `serverNow()`). */
  nowMs?: number
  /** Mix ids currently in the `finishing` phase (`useMixClockSync`). */
  finishingIds?: readonly number[]
}

/* -------------------------------------------------------------------------- */
/* Constants & small helpers                                                  */
/* -------------------------------------------------------------------------- */

/** Starter/locked mixer prices used only when `/mixers` data is unavailable. */
export const FALLBACK_MIXER_PRICES: Readonly<Record<MixerSlot, number | null>> =
  { 1: null, 2: 800, 3: 1600, 4: 3200 }

/** Default shelf unlock prices used only when inventory data is unavailable. */
export const FALLBACK_SHELF_COSTS: Readonly<Record<number, number | null>> = {
  1: 0,
  2: 300,
  3: 600,
  4: 1200,
}

function clampNotices(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0
}

function capitalize(text: string): string {
  return text.length === 0 ? text : text[0].toUpperCase() + text.slice(1)
}

/** `×1`, `×1.25`, `×1.6` (max 2 decimals, never `×1.00`). */
export function formatSpeedFactor(factor: number | null | undefined): string | null {
  if (typeof factor !== "number" || !Number.isFinite(factor) || factor <= 0) {
    return null
  }
  return `×${Number(factor.toFixed(2))}`
}

/** Server mixer row for a slot (by `slot` field, positional fallback). */
export function mixerForSlot(
  mixers: MixersResponse | null | undefined,
  slot: MixerSlot
): MixerState | null {
  const list = mixers?.mixers ?? []
  return list.find((entry) => entry.slot === slot) ?? list[slot - 1] ?? null
}

/** Shelf bay plans derived from inventory (starter layout when absent). */
export function shelfPlansFor(
  inventory: InventoryExport | null | undefined
): BayPlan[] {
  if (!inventory) {
    return planShelfBays({ slotsTotal: 10, nextShelfCost: 300, shelvesOwned: 1 })
  }
  return planShelfBays({
    slotsTotal: inventory.slots_total,
    nextShelfCost: inventory.next_shelf_cost,
    shelvesOwned: inventory.shelves_owned,
  })
}

/**
 * `true` when the Shelf 3 hotspot is present: Shelf 2 is owned or legacy
 * `slots_total > 20` (i.e. bay 3 is owned or is the next purchasable bay).
 */
export function hasShelf3Hotspot(
  inventory: InventoryExport | null | undefined
): boolean {
  const plan = shelfPlansFor(inventory).find((entry) => entry.section === 3)
  return plan !== undefined && (plan.owned || plan.interactive)
}

/**
 * `true` when the Shelf 4 hotspot is present: Shelf 3 is owned or legacy
 * `slots_total > 30` (i.e. bay 4 is owned or is the next purchasable bay).
 */
export function hasShelf4Hotspot(
  inventory: InventoryExport | null | undefined
): boolean {
  const plan = shelfPlansFor(inventory).find((entry) => entry.section === 4)
  return plan !== undefined && (plan.owned || plan.interactive)
}

/** Filled slots + owned capacity in one physical shelf section. */
export function shelfUsage(
  inventory: InventoryExport | null | undefined,
  section: number
): { used: number; total: number } {
  const slots = inventory?.slots ?? []
  const slotsTotal = inventory?.slots_total ?? 10
  const first = (section - 1) * 10 + 1
  const last = first + 9
  const used = slots.filter(
    (slot) =>
      slot.slot_index >= first &&
      slot.slot_index <= last &&
      slot.material_id !== null &&
      slot.amount > 0
  ).length
  const total = Math.min(10, Math.max(0, Math.trunc(slotsTotal) - (section - 1) * 10))
  return { used, total }
}

/** Resolved mix row behind an active mix id. */
function mixForId(
  mixes: MixesResponse | null | undefined,
  mixId: number
): Mix | null {
  return (mixes?.mixes ?? []).find((mix) => mix.id === mixId) ?? null
}

/** A ready result is "known/named" when it is not new and has a name + id. */
export function isNamedReadyMix(mix: Mix | null | undefined): mix is Mix {
  if (!mix) return false
  return (
    mix.is_new !== true &&
    typeof mix.material_id === "number" &&
    mix.material_id > 0 &&
    typeof mix.material_name === "string" &&
    mix.material_name.trim() !== ""
  )
}

function openLayer(layer: Layer): HotspotAction {
  return { type: "openLayer", layer }
}

/* -------------------------------------------------------------------------- */
/* Per-hotspot builders                                                       */
/* -------------------------------------------------------------------------- */

function bannerModel(state: HotspotModelState): HotspotPlateModel {
  const profile = state.profile ?? null
  const active = state.layer.kind === "player"
  if (!profile) {
    return {
      id: "banner",
      kind: "banner",
      label: "WORKSHOP",
      caption: "",
      ariaLabel: "Workshop banner — profile unavailable. Open player menu.",
      action: openLayer({ kind: "player", invoker: "banner" }),
      state: "default",
      active,
      locked: false,
      price: null,
      affordable: null,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }
  const level =
    Number.isFinite(profile.level) && profile.level >= 1
      ? Math.floor(profile.level)
      : 1
  const xp = Number.isFinite(profile.xp) ? Math.max(0, profile.xp) : 0
  const nextXp = nextXpForLevel(level)
  return {
    id: "banner",
    kind: "banner",
    label: profile.username,
    caption: `LEVEL ${level}`,
    ariaLabel: `Workshop banner — ${profile.username}, Level ${level}, ${formatNumber(xp)} of ${formatNumber(nextXp)} XP. Open player menu.`,
    action: openLayer({ kind: "player", invoker: "banner" }),
    state: "default",
    active,
    locked: false,
    price: null,
    affordable: null,
    badge: 0,
    timerText: null,
    readyName: null,
  }
}

function shelfModel(
  section: 1 | 2 | 3 | 4,
  state: HotspotModelState,
  plans: readonly BayPlan[]
): HotspotPlateModel {
  const id = `shelf-${section}` as const
  const invoker: StationId = id
  const inventory = state.inventory ?? null
  const plan = plans.find((entry) => entry.section === section)
  const owned = plan?.owned ?? (section === 1 && inventory == null)
  const balance = state.profile?.balance ?? null
  const activeSection =
    state.layer.kind === "inventory" ? state.layer.section : null
  // Shelf 4 is the last standard section: legacy sections (≥ 5) also open it
  // (their camera pose and invoker collapse to `shelf-4`).
  const active =
    activeSection !== null &&
    (section === 4 ? activeSection >= 4 : activeSection === section)

  if (owned) {
    const { used, total } = shelfUsage(inventory, section)
    return {
      id,
      kind: "shelf",
      label: `SHELF ${section}`,
      caption: `${formatNumber(used)} of ${formatNumber(total)} used`,
      ariaLabel: `Shelf ${section}, ${formatNumber(used)} of ${formatNumber(total)} slots used. Open shelves.`,
      action: openLayer({ kind: "inventory", section, invoker }),
      state: "default",
      active,
      locked: false,
      price: null,
      affordable: null,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }

  const price =
    plan?.cost ??
    (inventory ? null : (FALLBACK_SHELF_COSTS[section] ?? null))
  const priceText = price !== null ? formatNumber(price) : null
  const balanceValue = typeof balance === "number" && Number.isFinite(balance) ? balance : null
  const affordable =
    price === null || balanceValue === null ? null : balanceValue >= price
  return {
    id,
    kind: "shelf",
    label: `SHELF ${section}`,
    caption: priceText !== null ? `LOCKED · ${priceText}` : "LOCKED",
    ariaLabel:
      priceText !== null
        ? `Shelf ${section}, locked. ${priceText} coins to unlock.`
        : `Shelf ${section}, locked. Open the upgrade dialog.`,
    action: { type: "openUpgrade", target: { kind: "shelf" } },
    state: "locked",
    active,
    locked: true,
    price,
    affordable,
    badge: 0,
    timerText: null,
    readyName: null,
  }
}

function mixerModel(
  slot: MixerSlot,
  state: HotspotModelState,
  nowMs: number
): HotspotPlateModel {
  const id = `mixer-${slot}` as const
  const invoker: StationId = id
  const mixer = mixerForSlot(state.mixers, slot)
  const owned = mixer ? mixer.owned : slot === 1
  const active =
    (state.layer.kind === "mixer" && state.layer.slot === slot) ||
    (state.layer.kind === "name" && state.layer.invoker === id)

  if (!owned) {
    const price = mixer?.purchase_cost ?? FALLBACK_MIXER_PRICES[slot] ?? null
    const priceText = price !== null ? formatNumber(price) : null
    const balance = state.profile?.balance
    const affordable =
      price === null || typeof balance !== "number" || !Number.isFinite(balance)
        ? null
        : balance >= price
    return {
      id,
      kind: "mixer",
      label: `MIXER ${slot}`,
      caption: priceText !== null ? `LOCKED · ${priceText}` : "LOCKED",
      ariaLabel:
        priceText !== null
          ? `Mixer ${slot}, locked. ${priceText} coins to unlock.`
          : `Mixer ${slot}, locked. Open the upgrade dialog.`,
      action: {
        type: "openUpgrade",
        target: { kind: "mixerSlot", slot },
      },
      state: "locked",
      active,
      locked: true,
      price,
      affordable,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }

  const tierName =
    typeof mixer?.tier_name === "string" && mixer.tier_name.trim() !== ""
      ? mixer.tier_name.trim()
      : "Woody"
  const label = `MIXER ${slot} · ${tierName.toUpperCase()}`
  const speed = formatSpeedFactor(mixer?.speed_factor ?? 1)
  const mixAction = openLayer({ kind: "mixer", slot, invoker })
  const activeMix = mixer?.owned === true ? mixer.active_mix : null

  if (!activeMix) {
    return {
      id,
      kind: "mixer",
      label,
      caption: "IDLE",
      ariaLabel: `Mixer ${slot}, idle. ${capitalize(tierName)}${speed ? `, ${speed} speed` : ""}. Open mixer.`,
      action: mixAction,
      state: "idle",
      active,
      locked: false,
      price: null,
      affordable: null,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }

  if (activeMix.status === "ready") {
    const mix = mixForId(state.mixes, activeMix.mix_id)
    if (isNamedReadyMix(mix)) {
      const name = mix.material_name
      return {
        id,
        kind: "mixer",
        label,
        caption: "READY",
        ariaLabel: `Mixer ${slot}, ready. ${name} ×${formatNumber(mix.amount)}. Open to collect.`,
        action: mixAction,
        state: "ready",
        active,
        locked: false,
        price: null,
        affordable: null,
        badge: 0,
        timerText: null,
        readyName: name,
      }
    }
    return {
      id,
      kind: "mixer",
      label,
      caption: "READY · NAME ME",
      ariaLabel: `Mixer ${slot}, ready. New discovery. Open to name it.`,
      action: mixAction,
      state: "ready-unnamed",
      active,
      locked: false,
      price: null,
      affordable: null,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }

  // `active_mix.status === "mixing"`: compare the calibrated clock to ready_at.
  const readyMs = readyAt(activeMix)
  const finishing =
    (state.finishingIds?.includes(activeMix.mix_id) ?? false) ||
    (Number.isFinite(readyMs) && remainingMs(readyMs, nowMs) <= 0)
  if (finishing) {
    return {
      id,
      kind: "mixer",
      label,
      caption: "FINISHING…",
      ariaLabel: `Mixer ${slot}, finishing. Waiting for the workshop to confirm. Open mixer.`,
      action: mixAction,
      state: "finishing",
      active,
      locked: false,
      price: null,
      affordable: null,
      badge: 0,
      timerText: null,
      readyName: null,
    }
  }

  const remainingSeconds = Number.isFinite(readyMs)
    ? Math.max(0, Math.ceil(remainingMs(readyMs, nowMs) / 1000))
    : 0
  const timerText = formatCountdown(remainingSeconds)
  return {
    id,
    kind: "mixer",
    label,
    caption: `MIXING ${timerText}`,
    ariaLabel: `Mixer ${slot}, mixing. Ready in ${formatNumber(remainingSeconds)} ${remainingSeconds === 1 ? "second" : "seconds"}. Open timer.`,
    action: mixAction,
    state: "mixing",
    active,
    locked: false,
    price: null,
    affordable: null,
    badge: 0,
    timerText,
    readyName: null,
  }
}

function chestModel(state: HotspotModelState): HotspotPlateModel {
  // C22: never a number at rest, never in the plate accessible name.
  return {
    id: "chest",
    kind: "chest",
    label: "CHEST",
    caption: "",
    ariaLabel: "Chest. Open to count your coins.",
    action: openLayer({ kind: "chest", invoker: "chest" }),
    state: "default",
    active: state.layer.kind === "chest",
    locked: false,
    price: null,
    affordable: null,
    badge: 0,
    timerText: null,
    readyName: null,
  }
}

function marketModel(state: HotspotModelState): HotspotPlateModel {
  const used = state.market?.market_slots_used ?? 0
  const total = state.market?.market_slots_total ?? 10
  const notices = clampNotices(state.notices)
  const noticeCopy =
    notices > 0
      ? ` ${notices} pickup ${notices === 1 ? "notice" : "notices"}.`
      : ""
  return {
    id: "market",
    kind: "market",
    label: "MARKET",
    caption: `${formatNumber(used)} of ${formatNumber(total)} spaces`,
    ariaLabel: `Market stall. ${formatNumber(used)} of ${formatNumber(total)} stall spaces used. Open market.${noticeCopy}`,
    action: openLayer({ kind: "market", tab: "buy", invoker: "market" }),
    state: "default",
    active: state.layer.kind === "market",
    locked: false,
    price: null,
    affordable: null,
    badge: notices,
    timerText: null,
    readyName: null,
  }
}

function discoveriesModel(state: HotspotModelState): HotspotPlateModel {
  const count =
    typeof state.discoveryCount === "number" &&
    Number.isFinite(state.discoveryCount) &&
    state.discoveryCount > 0
      ? Math.floor(state.discoveryCount)
      : 0
  const countText = formatNumber(count)
  return {
    id: "discoveries",
    kind: "discoveries",
    label: `DISCOVERIES ${countText}`,
    caption: "",
    ariaLabel: `Discovery board. ${countText} ${count === 1 ? "discovery" : "discoveries"}. Open discoveries.`,
    action: openLayer({ kind: "discoveries", invoker: "discoveries" }),
    state: "default",
    active: state.layer.kind === "discoveries",
    locked: false,
    price: null,
    affordable: null,
    badge: 0,
    timerText: null,
    readyName: null,
  }
}

/* -------------------------------------------------------------------------- */
/* Public builders                                                            */
/* -------------------------------------------------------------------------- */

/** Builds the plate model for one hotspot id from the live state. */
export function buildHotspotModel(
  id: HotspotId,
  state: HotspotModelState
): HotspotPlateModel {
  const nowMs = state.nowMs ?? serverNow()
  switch (id) {
    case "banner":
      return bannerModel(state)
    case "shelf-1":
    case "shelf-2":
    case "shelf-3":
    case "shelf-4": {
      const section = Number(id.slice("shelf-".length)) as 1 | 2 | 3 | 4
      return shelfModel(section, state, shelfPlansFor(state.inventory))
    }
    case "mixer-1":
    case "mixer-2":
    case "mixer-3":
    case "mixer-4": {
      const slot = Number(id.slice("mixer-".length)) as MixerSlot
      return mixerModel(slot, state, nowMs)
    }
    case "chest":
      return chestModel(state)
    case "market":
      return marketModel(state)
    case "discoveries":
      return discoveriesModel(state)
  }
}

/**
 * All visible hotspot models in keyboard / read order (§8.4:
 * `banner → shelf-1 → shelf-2 → shelf-3* → shelf-4* → mixer-1..4 → chest →
 * market → discoveries`). `shelf-3` is included only when Shelf 3 exists
 * (Shelf 2 owned / legacy > 20 slots) and `shelf-4` only when Shelf 4 exists
 * (Shelf 3 owned / legacy > 30 slots).
 */
export function buildHotspotModels(
  state: HotspotModelState
): HotspotPlateModel[] {
  const ids = visibleHotspotIds(
    hasShelf3Hotspot(state.inventory),
    hasShelf4Hotspot(state.inventory)
  )
  return ids.map((id) => buildHotspotModel(id, state))
}

/** Hotspot ids that should be rendered for this state (for projection). */
export function hotspotIdsForState(
  state: Pick<HotspotModelState, "inventory">
): readonly HotspotId[] {
  return visibleHotspotIds(
    hasShelf3Hotspot(state.inventory),
    hasShelf4Hotspot(state.inventory)
  )
}

export { HOTSPOT_IDS }
