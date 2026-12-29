/**
 * Social mutations (design `04` §5.6): `useToggleFavorite` and
 * `useAckRobotEvent`.
 *
 * Favorites are the only optimistic mutation in the app (§4.1 rule 3):
 * `favorite` is flipped in the inventory, market and mixes caches right away,
 * rolled back on error, and reconciled on settle. No other field (balance,
 * stock, listings, mixers) is ever written before the server answers.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ackRobotEvent, clearFavorite, setFavorite } from "@/api/endpoints"
import { playSfx } from "@/audio/sfx"
import type {
  NormalizedInventoryExport,
  NormalizedMarketExport,
  NormalizedMixesResponse,
  NormalizedRobotEventsResponse,
} from "@/api/endpoints"
import { isApiError } from "@/api/errors"
import type {
  AckRobotEventResponse,
  FavoriteResponse,
  RobotEvent,
} from "@/api/types"
import { qk } from "../keys"
import { invalidateResources, MUTATION_INVALIDATIONS } from "./invalidation"

// ---------------------------------------------------------------------------
// Favorites (`useToggleFavorite`)
// ---------------------------------------------------------------------------

/** Variables for `useToggleFavorite`: target material and desired flag. */
export interface ToggleFavoriteVariables {
  material_id: number
  /** `true` → `PUT /materials/:id/favorite`; `false` → `DELETE …`. */
  favorite: boolean
}

/** Cache values captured in `onMutate` so an error can restore them exactly. */
export interface FavoriteCaches {
  inventory: NormalizedInventoryExport | undefined
  market: NormalizedMarketExport | undefined
  mixes: NormalizedMixesResponse | undefined
}

/** Resources whose caches hold an optimistically patched `favorite` flag. */
export const FAVORITE_CACHE_KEYS = [qk.inventory, qk.market, qk.mixes] as const

type FavoriteCarrier = { material_id: number | null; favorite: boolean }

/** Patches matching items; returns the original array when nothing changed. */
function withFavorite<T extends FavoriteCarrier>(
  items: T[],
  materialId: number,
  favorite: boolean
): T[] {
  let changed = false
  const next = items.map((item) => {
    if (item.material_id !== materialId || item.favorite === favorite) {
      return item
    }
    changed = true
    return { ...item, favorite }
  })
  return changed ? next : items
}

/**
 * Sets `favorite` on every matching slot and aggregate row of the inventory
 * cache; returns the same object when nothing changed.
 */
export function applyFavoriteToInventory(
  data: NormalizedInventoryExport | undefined,
  materialId: number,
  favorite: boolean
): NormalizedInventoryExport | undefined {
  if (data === undefined) return data
  const slots = withFavorite(data.slots, materialId, favorite)
  const inventoryList = withFavorite(data.inventory_list, materialId, favorite)
  if (slots === data.slots && inventoryList === data.inventory_list) return data
  return { ...data, slots, inventory_list: inventoryList }
}

/** Sets `favorite` on every matching listing of the market cache. */
export function applyFavoriteToMarket(
  data: NormalizedMarketExport | undefined,
  materialId: number,
  favorite: boolean
): NormalizedMarketExport | undefined {
  if (data === undefined) return data
  const marketList = withFavorite(data.market_list, materialId, favorite)
  return marketList === data.market_list
    ? data
    : { ...data, market_list: marketList }
}

/** Sets `favorite` on every matching named mix of the mixes cache. */
export function applyFavoriteToMixes(
  data: NormalizedMixesResponse | undefined,
  materialId: number,
  favorite: boolean
): NormalizedMixesResponse | undefined {
  if (data === undefined) return data
  const mixes = withFavorite(data.mixes, materialId, favorite)
  return mixes === data.mixes ? data : { ...data, mixes }
}

/**
 * `PUT /materials/:id/favorite` when `favorite` is `true`,
 * `DELETE /materials/:id/favorite` when it is `false` (idempotent server).
 *
 * Variables: `{ material_id, favorite }`.
 *
 * - `onMutate`: cancels in-flight queries for inventory, market and mixes,
 *   snapshots those caches, then optimistically patches `favorite` on every
 *   matching slot/aggregate (inventory), listing (market) and named mix
 *   (mixes) with `setQueriesData`.
 * - `onError`: restores the snapshots (rollback); the error then propagates
 *   to the caller.
 * - `onSettled` (success and error): invalidates inventory, market, mixes.
 *
 * The localStorage discoveries cache and the "disabled while pending" guard
 * are caller concerns (FE-4j / StarToggle). Errors propagate unchanged.
 */
export function useToggleFavorite() {
  const queryClient = useQueryClient()
  return useMutation<
    FavoriteResponse,
    Error,
    ToggleFavoriteVariables,
    FavoriteCaches | undefined
  >({
    mutationFn: ({ material_id, favorite }) =>
      favorite ? setFavorite(material_id) : clearFavorite(material_id),
    retry: 0,
    onMutate: async ({ material_id, favorite }): Promise<FavoriteCaches> => {
      // Stop in-flight refetches first so their older server payload cannot
      // overwrite the optimistic flag.
      await Promise.all(
        FAVORITE_CACHE_KEYS.map((queryKey) =>
          queryClient.cancelQueries({ queryKey })
        )
      )
      const snapshot: FavoriteCaches = {
        inventory: queryClient.getQueryData<NormalizedInventoryExport>(
          qk.inventory
        ),
        market: queryClient.getQueryData<NormalizedMarketExport>(qk.market),
        mixes: queryClient.getQueryData<NormalizedMixesResponse>(qk.mixes),
      }
      queryClient.setQueriesData<NormalizedInventoryExport>(
        { queryKey: qk.inventory },
        (old) => applyFavoriteToInventory(old, material_id, favorite)
      )
      queryClient.setQueriesData<NormalizedMarketExport>(
        { queryKey: qk.market },
        (old) => applyFavoriteToMarket(old, material_id, favorite)
      )
      queryClient.setQueriesData<NormalizedMixesResponse>(
        { queryKey: qk.mixes },
        (old) => applyFavoriteToMixes(old, material_id, favorite)
      )
      return snapshot
    },
    onSuccess: () => {
      playSfx("favorite")
    },
    onError: (_error, _variables, snapshot) => {
      playSfx("error")
      if (snapshot === undefined) return
      if (snapshot.inventory !== undefined) {
        queryClient.setQueryData(qk.inventory, snapshot.inventory)
      }
      if (snapshot.market !== undefined) {
        queryClient.setQueryData(qk.market, snapshot.market)
      }
      if (snapshot.mixes !== undefined) {
        queryClient.setQueryData(qk.mixes, snapshot.mixes)
      }
    },
    onSettled: () => {
      void invalidateResources(
        queryClient,
        MUTATION_INVALIDATIONS.toggleFavorite
      )
    },
  })
}

// ---------------------------------------------------------------------------
// Robot events (`useAckRobotEvent`)
// ---------------------------------------------------------------------------

/**
 * Removes one event from a robot-events list; returns the original array when
 * the id is not present.
 */
export function removeRobotEvent(
  events: RobotEvent[],
  eventId: number
): RobotEvent[] {
  const next = events.filter((event) => event.id !== eventId)
  return next.length === events.length ? events : next
}

/**
 * `PATCH /robot-events/:id/ack` — acknowledges one seller pickup notice.
 *
 * Variables: the event id (`number`), e.g. `mutate(eventId)`.
 *
 * - On success the id is removed from the `qk.robotEvents` cache and
 *   `robotEvents` is invalidated (the cache write is the server-confirmed
 *   removal, not an economy optimisation).
 * - 404 (`robot event not found`) means the notice is already gone elsewhere
 *   and is treated as success: the id is removed and the call resolves with
 *   a synthetic `AckRobotEventResponse` (`acknowledged_at` = local time).
 * - Any other failure leaves the cache untouched and propagates, so the
 *   notice stays visible for inline retry and the robot animation is never
 *   replayed.
 *
 * `gameStore.removeRobot(id)` and the `Pickup notice cleared.` announcement
 * are caller concerns (NoticePanel / useRobotQueue).
 */
export function useAckRobotEvent() {
  const queryClient = useQueryClient()
  return useMutation<AckRobotEventResponse, Error, number>({
    mutationFn: async (eventId) => {
      try {
        return await ackRobotEvent(eventId)
      } catch (error) {
        if (isApiError(error) && error.status === 404) {
          return {
            message: "",
            id: eventId,
            acknowledged_at: new Date().toISOString(),
          }
        }
        throw error
      }
    },
    retry: 0,
    onSuccess: (_data, eventId) => {
      playSfx("notify")
      queryClient.setQueryData<NormalizedRobotEventsResponse>(
        qk.robotEvents,
        (old) => {
          if (old === undefined) return old
          const events = removeRobotEvent(old.events, eventId)
          return events === old.events ? old : { ...old, events }
        }
      )
      void invalidateResources(
        queryClient,
        MUTATION_INVALIDATIONS.ackRobotEvent
      )
    },
    onError: () => {
      playSfx("error")
    },
  })
}
