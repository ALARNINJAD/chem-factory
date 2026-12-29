/**
 * Mix draft hook + pure availability rules (design 04 §5.6, §6.2, §8.2, §12.2;
 * cozy UX §4.1, §6.3; FE-4a / FE-4b).
 *
 * One mixer slot's session draft lives in the game store (`drafts[slot]`,
 * `Draft = {a, b, amount}` — never server state). This hook ties it to the
 * server-owned inventory (`useInventory`) and mixer bank (`useMixers`):
 *
 * - `materials`: inventory slots aggregated per material (favorites first,
 *   then name), each with the summed owned quantity across every matching
 *   slot (overfull/legacy slots included — there is no per-slot cap in a mix).
 * - `availability` (`computeMixAvailability`, pure): `maxMix` = largest
 *   `n <= 10` covered by the shelves — `min(10, ownedA, ownedB)` for two
 *   different ingredients, `min(10, floor(ownedA / 2))` when A === B (same
 *   ingredient fills both wells and consumes 2 × amount). `canStart` and a
 *   player-facing `disabledReason` ("Add your first ingredient.", "Add a
 *   second ingredient.", "You only have N of ….") plus the usage line
 *   ("Uses 2 × Glowmoss and 1 × Dewroot" / "Uses 4 × Glowmoss").
 * - `start()`: `POST /mixer` via `useStartMix` with
 *   `{ first_ingredient_id: min(a, b), second_ingredient_id: max(a, b),
 *   amount, mixer_id: mixer.mixer_id }` (ingredient order normalized here per
 *   §5.3; the explicit `mixer_id` never lets the backend auto-pick another
 *   cauldron). Success → draft cleared + toast "Mixer {n} is brewing."; the
 *   mutation hook invalidates mixers, mixes and inventory.
 * - Errors map to canonical §12.2 / §6.3 copy via `describeStartMixError`
 *   (raw codes and HTTP numbers never reach the UI). The draft is always
 *   kept on failure. Affected queries are refetched before the button
 *   re-enables; a network failure (unknown outcome, §12.3) is never blindly
 *   retried — mixers/mixes/inventory are refetched and, if the fresh mixer
 *   row shows the brew actually started, the draft is cleared and the
 *   success toast is shown instead of an error.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"

import { isApiError, isNetworkError } from "@/api/errors"
import type {
  LogoGrid,
  MaterialType,
  Mix,
  MixerState,
  MixersResponse,
  SlotItem,
} from "@/api/types"
import { useToast } from "@/components/ui/use-toast"
import { qk } from "@/queries/keys"
import { useStartMix } from "@/queries/mutations/mixer"
import { useInventory, useMixers } from "@/queries/queries"
import {
  MIX_AMOUNT_MAX,
  MIX_AMOUNT_MIN,
  selectDraft,
  useGameStore,
} from "@/stores/game.store"
import type { MixerSlot } from "@/stores/game.store"

/** Ingredient well keys on a draft (`a` = Ingredient A, `b` = Ingredient B). */
export type WellKey = "a" | "b"

/** Hard bounds of a single mix (no mixer batch upgrade exists — C2). */
export const MIX_MIN_AMOUNT = MIX_AMOUNT_MIN
export const MIX_MAX_AMOUNT = MIX_AMOUNT_MAX

/** One ingredient option aggregated from every inventory slot holding it. */
export interface MixMaterial {
  id: number
  name: string
  /** Total owned quantity summed across matching slots (never capped). */
  amount: number
  type: MaterialType | ""
  logo: LogoGrid | null
  favorite: boolean
  /** `true` for the synthetic placeholder of a draft id missing from the shelves. */
  missing?: boolean
}

/** The material that blocks the requested batch size. */
export interface MixShortfall {
  materialId: number
  name: string
  have: number
  need: number
}

/** One line of the usage summary ("2 × Glowmoss"). */
export interface MixUsageItem {
  materialId: number
  name: string
  qty: number
}

/** Pure result of `computeMixAvailability`. */
export interface MixAvailability {
  aId: number | null
  bId: number | null
  /** Requested amount clamped/rounded to 1..10. */
  amount: number
  sameIngredient: boolean
  haveA: number
  haveB: number
  /** Largest batch (0..10) the shelves currently cover; 0 until both wells are set. */
  maxMix: number
  canStart: boolean
  /** Visible reason why Start is disabled, or `null` when `canStart`. */
  disabledReason: string | null
  shortfall: MixShortfall | null
  /** "Uses 2 × Glowmoss and 1 × Dewroot" / "Uses 4 × Glowmoss"; `null` until both wells are set. */
  usageLine: string | null
  usage: MixUsageItem[]
}

export interface MixAvailabilityInput {
  aId: number | null
  bId: number | null
  amount: number
  /** Owned quantity per material id (aggregated across all slots). */
  available: ReadonlyMap<number, number>
  /** Display name for a material id; missing ids fall back to "that ingredient". */
  nameOf?: (materialId: number) => string | undefined
}

/** Player-facing start error plus the recovery work it implies. */
export interface MixStartError {
  /** Canonical human copy — never a raw backend code or HTTP status. */
  title: string
  detail?: string
  /** `true` = network/timeout with unknown outcome (never blindly retried). */
  unknown: boolean
  /** Queries to refetch before the Start button re-enables. */
  refetch: readonly MixRefetchResource[]
}

export type MixRefetchResource = "mixers" | "mixes" | "inventory"

const FALLBACK_NAME = "that ingredient"
const MISSING_MATERIAL_NAME = "Missing ingredient"

const MIX_ERROR_FALLBACK =
  "The workshop lamp flickered. Nothing was lost — try again."
const MIX_ERROR_OFFLINE =
  "The workshop is offline. We'll reconnect when we can."

function isPositiveId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function normalizeAmount(amount: number): number {
  if (typeof amount !== "number" || !Number.isFinite(amount)) {
    return MIX_MIN_AMOUNT
  }
  return Math.min(
    MIX_MAX_AMOUNT,
    Math.max(MIX_MIN_AMOUNT, Math.round(amount))
  )
}

/**
 * Pure max/usage/disabled-reason rules for one draft (UX §4.1 steps 4–5).
 * Never throws: non-finite amounts clamp to 1, unknown ids have 0 owned.
 */
export function computeMixAvailability(
  input: MixAvailabilityInput
): MixAvailability {
  const aId = isPositiveId(input.aId) ? input.aId : null
  const bId = isPositiveId(input.bId) ? input.bId : null
  const amount = normalizeAmount(input.amount)

  const owned = (id: number | null): number => {
    if (id === null) return 0
    const raw = input.available.get(id)
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0
    return Math.floor(raw)
  }
  const nameOf = (id: number): string => {
    const raw = input.nameOf?.(id)
    const trimmed = typeof raw === "string" ? raw.trim() : ""
    return trimmed === "" ? FALLBACK_NAME : trimmed
  }

  const haveA = owned(aId)
  const haveB = owned(bId)
  const sameIngredient = aId !== null && aId === bId

  let maxMix = 0
  if (aId !== null && bId !== null) {
    maxMix = sameIngredient
      ? Math.min(MIX_MAX_AMOUNT, Math.floor(haveA / 2))
      : Math.min(MIX_MAX_AMOUNT, haveA, haveB)
  }

  const usage: MixUsageItem[] = []
  if (aId !== null && bId !== null) {
    if (sameIngredient) {
      usage.push({ materialId: aId, name: nameOf(aId), qty: amount * 2 })
    } else {
      usage.push({ materialId: aId, name: nameOf(aId), qty: amount })
      usage.push({ materialId: bId, name: nameOf(bId), qty: amount })
    }
  }
  const usageLine =
    usage.length === 0
      ? null
      : usage.length === 1
        ? `Uses ${usage[0].qty} × ${usage[0].name}`
        : `Uses ${usage[0].qty} × ${usage[0].name} and ${usage[1].qty} × ${usage[1].name}`

  let disabledReason: string | null = null
  let shortfall: MixShortfall | null = null
  if (aId === null) {
    disabledReason = "Add your first ingredient."
  } else if (bId === null) {
    disabledReason = "Add a second ingredient."
  } else if (amount > maxMix) {
    if (sameIngredient) {
      shortfall = {
        materialId: aId,
        name: nameOf(aId),
        have: haveA,
        need: amount * 2,
      }
    } else if (haveA < amount) {
      shortfall = {
        materialId: aId,
        name: nameOf(aId),
        have: haveA,
        need: amount,
      }
    } else {
      shortfall = {
        materialId: bId,
        name: nameOf(bId),
        have: haveB,
        need: amount,
      }
    }
    disabledReason = `You only have ${shortfall.have} of ${shortfall.name}.`
  }

  return {
    aId,
    bId,
    amount,
    sameIngredient,
    haveA,
    haveB,
    maxMix,
    canStart: aId !== null && bId !== null && amount <= maxMix,
    disabledReason,
    shortfall,
    usageLine,
    usage,
  }
}

/** Favorites first, then name (case-insensitive), then id for stability. */
export function compareMixMaterials(a: MixMaterial, b: MixMaterial): number {
  if (a.favorite !== b.favorite) return a.favorite ? -1 : 1
  const byName = a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  return byName !== 0 ? byName : a.id - b.id
}

/**
 * Aggregates inventory slots into pickable materials: one entry per
 * `material_id` with the summed amount across every matching slot. Empty
 * slots (`material_id: null`) are skipped; favorite is true when any slot of
 * the material is favorited. Sorted favorites first, then name.
 */
export function aggregateMixMaterials(
  slots: readonly SlotItem[] | null | undefined
): MixMaterial[] {
  const byId = new Map<number, MixMaterial>()
  for (const slot of slots ?? []) {
    const id = slot?.material_id
    if (!isPositiveId(id)) continue
    const rawAmount = typeof slot.amount === "number" && Number.isFinite(slot.amount)
      ? Math.max(0, Math.floor(slot.amount))
      : 0
    const existing = byId.get(id)
    if (existing) {
      existing.amount += rawAmount
      if (slot.favorite) existing.favorite = true
      if (existing.type === "" && slot.material_type) {
        existing.type = slot.material_type
      }
      if (existing.logo === null && slot.material_logo) {
        existing.logo = slot.material_logo
      }
      const slotName = slot.material_name?.trim() ?? ""
      if (existing.name === "" && slotName !== "") existing.name = slotName
      continue
    }
    const name = slot.material_name?.trim() ?? ""
    byId.set(id, {
      id,
      name: name === "" ? `Ingredient ${id}` : name,
      amount: rawAmount,
      type: slot.material_type ?? "",
      logo: slot.material_logo ?? null,
      favorite: slot.favorite === true,
    })
  }
  return [...byId.values()].sort(compareMixMaterials)
}

/**
 * Maps a failed `POST /mixer` to canonical player-facing copy and the
 * recovery refetches of §5.6 / §12.2 / §6.3. Pure and exhaustively tested.
 */
export function describeStartMixError(error: unknown): MixStartError {
  if (isNetworkError(error)) {
    return {
      title: MIX_ERROR_OFFLINE,
      unknown: true,
      refetch: ["mixers", "mixes", "inventory"],
    }
  }
  if (isApiError(error)) {
    const code = error.code.trim().toLowerCase()
    switch (error.status) {
      case 401:
        return {
          title: "Your session expired. Sign in again to continue.",
          unknown: false,
          refetch: [],
        }
      case 403:
        return {
          title: "That belongs to another alchemist's workshop.",
          unknown: false,
          refetch: ["mixers"],
        }
      case 404:
        return code.includes("mixer")
          ? {
              title: "That cauldron isn't yours anymore.",
              unknown: false,
              refetch: ["mixers"],
            }
          : {
              title: "That brew isn't on the stove anymore.",
              unknown: false,
              refetch: ["mixers", "mixes"],
            }
      case 409:
        if (code === "insufficient items") {
          return {
            title: "You don't have enough of that ingredient for this mix.",
            detail: "Your shelves changed — lower the amount and try again.",
            unknown: false,
            refetch: ["inventory"],
          }
        }
        if (code === "mixer busy") {
          return {
            title: "Finish or collect the current brew first.",
            detail: "This cauldron is still working on another brew.",
            unknown: false,
            refetch: ["mixers"],
          }
        }
        if (code === "no idle mixer") {
          return {
            title: "That cauldron is busy right now.",
            detail: "Pick another mixer or wait for this brew to finish.",
            unknown: false,
            refetch: ["mixers", "mixes"],
          }
        }
        if (code === "mixer not found") {
          return {
            title: "That cauldron isn't yours anymore.",
            unknown: false,
            refetch: ["mixers"],
          }
        }
        return {
          title: "That cauldron is busy right now.",
          detail: "We refreshed your mixers — check the cauldron and try again.",
          unknown: false,
          refetch: ["mixers", "mixes", "inventory"],
        }
      case 400:
        if (code.includes("amount")) {
          return {
            title: "Choose an amount from 1 to 10.",
            unknown: false,
            refetch: [],
          }
        }
        if (code.includes("ingredient")) {
          return {
            title: "Pick two ingredients from your shelves first.",
            unknown: false,
            refetch: ["inventory"],
          }
        }
        return { title: MIX_ERROR_FALLBACK, unknown: false, refetch: [] }
      case 402:
        return {
          title: "Not enough coins in your chest.",
          unknown: false,
          refetch: [],
        }
      default:
        break
    }
  }
  return {
    title: MIX_ERROR_FALLBACK,
    unknown: false,
    refetch: ["mixers", "mixes", "inventory"],
  }
}

function missingMaterial(id: number): MixMaterial {
  return {
    id,
    name: MISSING_MATERIAL_NAME,
    amount: 0,
    type: "",
    logo: null,
    favorite: false,
    missing: true,
  }
}

/** Fresh mixer row after an unknown outcome shows this slot brewing. */
export function freshMixerIsBrewing(
  queryClient: Pick<ReturnType<typeof useQueryClient>, "getQueryData">,
  slot: MixerSlot
): boolean {
  const fresh = queryClient.getQueryData<MixersResponse>(qk.mixers)
  const row = fresh?.mixers.find((mixer) => mixer.slot === slot)
  return row?.owned === true && row.active_mix != null
}

/** Public result of `useMixDraft(slot)`. */
export interface UseMixDraftResult {
  slot: MixerSlot
  /** This slot's mixer row from `GET /mixers` (null while loading / missing). */
  mixer: MixerState | null
  /** Raw store draft for this slot (defaults to `{a: null, b: null, amount: 1}`). */
  draft: Readonly<{ a: number | null; b: number | null; amount: number }>
  /** Aggregated inventory materials, favorites first then name. */
  materials: MixMaterial[]
  /** Material in Ingredient A / B (synthetic "Missing ingredient" if no longer owned). */
  materialA: MixMaterial | null
  materialB: MixMaterial | null
  availableA: number
  availableB: number
  amount: number
  sameIngredient: boolean
  maxMix: number
  usageLine: string | null
  /** Final gate: shelves + mixer owned/idle + not pending. */
  canStart: boolean
  /** Visible reason when `canStart` is false. */
  disabledReason: string | null
  loading: boolean
  pending: boolean
  /** "Mixing…" or "Checking what happened…" while an unknown outcome is verified. */
  pendingLabel: string
  error: MixStartError | null
  selectIngredient: (materialId: number, well?: WellKey) => WellKey | null
  setAmount: (amount: number) => void
  /** Sets the amount to `maxMix` (no-op when no batch fits). */
  setMax: () => void
  clearWell: (well: WellKey) => void
  /** Clears both wells and resets the amount (keeps nothing). */
  clearDraft: () => void
  /** Starts the brew; resolves with the new mix, or `null` when blocked/failed. */
  start: () => Promise<Mix | null>
  clearError: () => void
}

/**
 * Draft state + actions for one mixer slot. Must be used under
 * `QueryClientProvider` with an authenticated session (hub layer).
 */
export function useMixDraft(slot: MixerSlot): UseMixDraftResult {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const startMix = useStartMix()

  const draft = useGameStore(selectDraft(slot))
  const setDraft = useGameStore((state) => state.setDraft)
  const clearStoreDraft = useGameStore((state) => state.clearDraft)

  const inventoryQuery = useInventory()
  const mixersQuery = useMixers()

  const [error, setError] = React.useState<MixStartError | null>(null)
  // Non-null while refetches triggered by a failed start are still in flight.
  const [refreshing, setRefreshing] = React.useState<{
    unknown: boolean
  } | null>(null)
  const inFlightRef = React.useRef(false)

  const materials = React.useMemo(
    () => aggregateMixMaterials(inventoryQuery.data?.slots),
    [inventoryQuery.data]
  )
  const byId = React.useMemo(
    () => new Map(materials.map((material) => [material.id, material])),
    [materials]
  )
  const available = React.useMemo(
    () => new Map(materials.map((material) => [material.id, material.amount])),
    [materials]
  )
  const nameOf = React.useCallback(
    (materialId: number) => byId.get(materialId)?.name,
    [byId]
  )

  const availability = React.useMemo(
    () =>
      computeMixAvailability({
        aId: draft.a,
        bId: draft.b,
        amount: draft.amount,
        available,
        nameOf,
      }),
    [draft.a, draft.b, draft.amount, available, nameOf]
  )

  const materialA = React.useMemo(
    () =>
      draft.a === null
        ? null
        : (byId.get(draft.a) ?? missingMaterial(draft.a)),
    [byId, draft.a]
  )
  const materialB = React.useMemo(
    () =>
      draft.b === null
        ? null
        : (byId.get(draft.b) ?? missingMaterial(draft.b)),
    [byId, draft.b]
  )

  const mixer = React.useMemo(
    () =>
      mixersQuery.data?.mixers.find((row) => row.slot === slot) ?? null,
    [mixersQuery.data, slot]
  )

  // Why Start cannot run even when the shelves cover the batch (mixer gate).
  let gateReason: string | null = null
  if (mixer === null) {
    gateReason = mixersQuery.isPending
      ? "Opening your cauldron…"
      : "That cauldron isn't yours anymore."
  } else if (!mixer.owned) {
    gateReason = `Mixer ${slot} is locked — unlock it first.`
  } else if (mixer.active_mix !== null) {
    gateReason = "Finish or collect the current brew first."
  } else if (mixer.mixer_id === null) {
    gateReason = "That cauldron isn't yours anymore."
  } else if (inventoryQuery.data === undefined) {
    gateReason = inventoryQuery.isError
      ? "Your shelves couldn't be loaded — try again."
      : "Opening your shelves…"
  }

  const pending = startMix.isPending || refreshing !== null
  const pendingLabel =
    refreshing?.unknown === true ? "Checking what happened…" : "Mixing…"
  const disabledReason = gateReason ?? availability.disabledReason
  const canStart =
    gateReason === null && availability.canStart && !pending

  const selectIngredient = React.useCallback(
    (materialId: number, well?: WellKey): WellKey | null => {
      if (!isPositiveId(materialId)) return null
      const target: WellKey | null =
        well ?? (draft.a === null ? "a" : draft.b === null ? "b" : null)
      if (target === null) return null
      setDraft(slot, { [target]: materialId })
      setError(null)
      return target
    },
    [draft.a, draft.b, setDraft, slot]
  )

  const setAmount = React.useCallback(
    (amount: number) => {
      if (typeof amount !== "number" || !Number.isFinite(amount)) return
      setDraft(slot, { amount })
      setError(null)
    },
    [setDraft, slot]
  )

  const setMax = React.useCallback(() => {
    if (availability.maxMix < MIX_MIN_AMOUNT) return
    setDraft(slot, { amount: availability.maxMix })
    setError(null)
  }, [availability.maxMix, setDraft, slot])

  const clearWell = React.useCallback(
    (well: WellKey) => {
      if (well !== "a" && well !== "b") return
      setDraft(slot, { [well]: null })
      setError(null)
    },
    [setDraft, slot]
  )

  const clearDraft = React.useCallback(() => {
    clearStoreDraft(slot)
    setError(null)
  }, [clearStoreDraft, slot])

  const clearError = React.useCallback(() => setError(null), [])

  const start = React.useCallback(async (): Promise<Mix | null> => {
    if (inFlightRef.current) return null
    const aId = draft.a
    const bId = draft.b
    if (
      gateReason !== null ||
      !availability.canStart ||
      aId === null ||
      bId === null ||
      mixer === null ||
      mixer.mixer_id === null
    ) {
      return null
    }

    inFlightRef.current = true
    setError(null)
    try {
      const mix = await startMix.mutateAsync({
        first_ingredient_id: Math.min(aId, bId),
        second_ingredient_id: Math.max(aId, bId),
        amount: availability.amount,
        mixer_id: mixer.mixer_id,
      })
      useGameStore.getState().clearDraft(slot)
      toast({ title: `Mixer ${slot} is brewing.`, type: "success" })
      return mix
    } catch (caught) {
      const info = describeStartMixError(caught)
      const willRefresh = info.refetch.length > 0
      if (willRefresh) setRefreshing({ unknown: info.unknown })
      try {
        if (willRefresh) {
          await Promise.allSettled(
            info.refetch.map((resource) =>
              queryClient.invalidateQueries({ queryKey: qk[resource] })
            )
          )
        }
        // Unknown outcome (§12.3): resolve from fresh server state. If the brew
        // did start, treat it as the success it was; never blind-retry.
        if (info.unknown && freshMixerIsBrewing(queryClient, slot)) {
          useGameStore.getState().clearDraft(slot)
          toast({ title: `Mixer ${slot} is brewing.`, type: "success" })
          setError(null)
          return null
        }
        setError(info)
        return null
      } finally {
        setRefreshing(null)
      }
    } finally {
      inFlightRef.current = false
    }
  }, [availability.canStart, availability.amount, draft.a, draft.b, gateReason, mixer, queryClient, slot, startMix, toast])

  return {
    slot,
    mixer,
    draft,
    materials,
    materialA,
    materialB,
    availableA: availability.haveA,
    availableB: availability.haveB,
    amount: availability.amount,
    sameIngredient: availability.sameIngredient,
    maxMix: availability.maxMix,
    usageLine: availability.usageLine,
    canStart,
    disabledReason,
    loading: inventoryQuery.isPending || mixersQuery.isPending,
    pending,
    pendingLabel,
    error,
    selectIngredient,
    setAmount,
    setMax,
    clearWell,
    clearDraft,
    start,
    clearError,
  }
}

export default useMixDraft
