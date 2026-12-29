/**
 * FE-3c — executes FE-3a `DropIntent`s against the game store, mutations and
 * a11y surfaces (design 04 §8.1–8.2, §5.6, §12.2; UX §4.1, §5).
 *
 * | intent      | effect                                                                 |
 * |-------------|------------------------------------------------------------------------|
 * | `fillDraft` | `setDraft(mixerId, draftPatch)` → `openLayer({kind:'mixer', slot})` → announce the FE-3a copy ("Glowmoss added to Mixer 1 as Ingredient A…") |
 * | `openSell`  | `openLayer({kind:'market', tab:'sell', materialId, invoker})`          |
 * | `nameResult`| `openLayer({kind:'name', mixId, mode:'pick', invoker})`                |
 * | `pickResult`| `PATCH /mixer {id}` via `usePickMix`; success toast "Picked up {n} × {name}."; `is_new && !is_picked` → naming layer (pick); 409 `inventory full` / other errors → human copy from `mapPickError` + refetch when the outcome is stale |
 *
 * No double execution:
 * - a pick for the same mix id is ignored while a `PATCH /mixer` is in flight
 *   (in-flight set, released in `finally` so a failed pick can be retried);
 * - synchronous intents ignore an identical repeat within
 *   `SYNC_INTENT_DEDUPE_MS` (guards against a double-fired pointerup).
 *
 * Live-region rule (§8.3): toasts already carry their own live region, so
 * events surfaced as a toast (pick success/failure, invalid-drop reasons) are
 * never duplicated through `announce()`. Only `fillDraft` (non-toast) announces.
 */
import { useCallback, useRef } from "react"
import { useQueryClient } from "@tanstack/react-query"

import type { NormalizedMixesResponse } from "@/api/endpoints"
import { useToast, type ToastOptions } from "@/components/ui/use-toast"
import { formatNumber } from "@/lib/format"
import { qk } from "@/queries/keys"
import { invalidateResources } from "@/queries/mutations/invalidation"
import { usePickMix } from "@/queries/mutations/mixer"
import { useGameStore } from "@/stores/game.store"
import { mixerInvoker, type DropIntent } from "@/three/interaction/dropRules"
import { announce } from "./a11y/announce"
import {
  PICK_REFETCH_KEYS,
  displayMixName,
  mapPickError,
  mapPickNotPicked,
} from "./stations/mixer/ReadyResult"

/** Window in which an identical synchronous intent is treated as a duplicate. */
export const SYNC_INTENT_DEDUPE_MS = 250

/** Stable identity of a `DropIntent` (pick keys ignore the in-flight set). */
export function dropIntentKey(intent: DropIntent): string {
  switch (intent.kind) {
    case "fillDraft":
      return `fillDraft:${intent.mixerId}:${intent.materialId}:${intent.slotIndex}`
    case "pickResult":
      return `pickResult:${intent.mixId}`
    case "nameResult":
      return `nameResult:${intent.mixId}`
    case "openSell":
      return `openSell:${intent.materialId}:${intent.slotIndex}`
  }
}

export interface UseDropIntentOptions {
  /** Live-region announcer (default: the hub `announce()`). */
  announce?: (message: string) => void
  /** Toast sink (default: the Base UI toast manager from `useToast`). */
  toast?: (options: ToastOptions) => unknown
}

export interface DropIntentApi {
  /** Executes one resolved drop intent. Never throws; errors become toasts. */
  runDrop(intent: DropIntent): Promise<void>
}

function positiveAmount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null
}

/**
 * Hook returning `runDrop(intent)`. Call once from the 3D hub (DragLayer);
 * requires a `QueryClientProvider` (present in the app and hub tests).
 */
export function useDropIntent(
  options: UseDropIntentOptions = {}
): DropIntentApi {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const announceFn = options.announce ?? announce
  const toastFn = options.toast ?? toast
  const { mutateAsync: pickMixAsync } = usePickMix()

  const inFlightRef = useRef<Set<string>>(new Set())
  const lastSyncRunRef = useRef<{ key: string; at: number } | null>(null)

  const runPick = useCallback(
    async (
      intent: Extract<DropIntent, { kind: "pickResult" }>
    ): Promise<void> => {
      const key = dropIntentKey(intent)
      if (inFlightRef.current.has(key)) return
      inFlightRef.current.add(key)
      try {
        const response = await pickMixAsync({ id: intent.mixId })
        if (response.is_picked) {
          const cached = queryClient
            .getQueryData<NormalizedMixesResponse>(qk.mixes)
            ?.mixes?.find((mix) => mix.id === intent.mixId)
          const name = cached ? displayMixName(cached) : "your brew"
          const amount = positiveAmount(cached?.amount) ?? intent.amount
          toastFn({
            title: `Picked up ${formatNumber(amount)} × ${name}.`,
            type: "success",
          })
          return
        }
        if (response.is_new) {
          // Unnamed response answered without a pick → name it first (§5.6).
          useGameStore.getState().openLayer({
            kind: "name",
            mixId: intent.mixId,
            mode: "pick",
            invoker: mixerInvoker(intent.mixerId),
          })
          return
        }
        const info = mapPickNotPicked()
        toastFn({
          title: info.title,
          description: info.detail,
          type: "warning",
        })
        void invalidateResources(queryClient, PICK_REFETCH_KEYS)
      } catch (error) {
        const info = mapPickError(error)
        toastFn({
          title: info.title,
          description: info.detail,
          type: info.tone === "warning" ? "warning" : "error",
        })
        if (info.refetch) {
          void invalidateResources(queryClient, PICK_REFETCH_KEYS)
        }
      } finally {
        inFlightRef.current.delete(key)
      }
    },
    [pickMixAsync, queryClient, toastFn]
  )

  const runDrop = useCallback(
    async (intent: DropIntent): Promise<void> => {
      if (intent.kind === "pickResult") {
        await runPick(intent)
        return
      }

      const key = dropIntentKey(intent)
      const now = Date.now()
      const last = lastSyncRunRef.current
      if (
        last !== null &&
        last.key === key &&
        now - last.at < SYNC_INTENT_DEDUPE_MS
      ) {
        return
      }
      lastSyncRunRef.current = { key, at: now }

      const store = useGameStore.getState()
      switch (intent.kind) {
        case "fillDraft":
          // Draft first, then open the card so the mixer layer shows the wells.
          store.setDraft(intent.mixerId, intent.draftPatch)
          store.openLayer({
            kind: "mixer",
            slot: intent.mixerId,
            invoker: intent.invoker,
          })
          announceFn(intent.announce)
          return
        case "nameResult":
          store.openLayer({
            kind: "name",
            mixId: intent.mixId,
            mode: "pick",
            invoker: intent.invoker,
          })
          return
        case "openSell":
          store.openLayer({
            kind: "market",
            tab: "sell",
            materialId: intent.materialId,
            invoker: intent.invoker,
          })
          return
      }
    },
    [announceFn, runPick]
  )

  return { runDrop }
}

export default useDropIntent
