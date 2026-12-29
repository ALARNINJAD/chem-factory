/**
 * Ready brew result + collect actions (design 04 §2 C8/C10, §5.6, §7.5,
 * §11.2, §12.1–§12.2, §16 FE-4c; cozy UX §3.2, §4.1 steps 7–9, §4.2, §4.6).
 *
 * Renders the result card for a server-confirmed `ready` mix (never shown
 * before server confirmation — that gate lives in `useMixClockSync`):
 *
 * - **Unnamed** (`is_new`, `material_id <= 0` or blank name): mystery vessel
 *   (`ContainerPreview empty` + `?` seal), "A new material!", primary
 *   **Name & pick up** (naming layer `mode:'pick'`), secondary **Name
 *   discovery** (`mode:'nameOnly'`, saves the name without picking) and the
 *   note "Naming doesn't free the mixer until you pick it up."
 * - **Named**: `ContainerPreview` (server type/logo) with name, amount and
 *   meta line, primary **Pick up {name}** → `usePickMix({ id })`
 *   (`Picking up…` pending, double-submit guarded). Success toasts
 *   `Picked up {a} × {name}.` (no invented XP, C8) and calls `onPicked`.
 *   `is_new && !is_picked` → opens the naming layer (`mode:'pick'`).
 * - **409 `inventory full`**: inline full-shelf `AlertBanner` ("Your shelves
 *   are full — sell something or unlock a shelf.") with **Open market**
 *   (defaults to the Sell-tab market layer) and **Unlock shelf** (rendered
 *   only when `onUnlockShelf` is passed — pass it only when
 *   `next_shelf_cost !== null`). The brew stays ready; nothing is consumed.
 * - **Other failures**: human copy from §12.2 (never raw codes/statuses) and
 *   the pick-related queries are refreshed before another attempt.
 * - Legacy mixes (`mixer_id === null`) use the exact same API and UI.
 *
 * No naming dialog is rendered here: HubShell/LayerStack mounts `NamingDialog`
 * once and reacts to the `name` layer this component opens through the game
 * store (`openLayer({kind:'name', mixId, mode, invoker})`), or the caller
 * overrides that with `onName(mix, mode)`.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { cn } from "cn"
import {
  LockOpenIcon,
  PackageOpenIcon,
  ShoppingBasketIcon,
  SparklesIcon,
} from "lucide-react"

import { isApiError, isNetworkError } from "@/api/errors"
import type { Mix, MixerSlot } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { useToast } from "@/components/ui/use-toast"
import { emitPickArc } from "@/features/hub/world/pickArcBus"
import { formatNumber } from "@/lib/format"
import { qk } from "@/queries/keys"
import { invalidateResources } from "@/queries/mutations/invalidation"
import { usePickMix } from "@/queries/mutations/mixer"
import { useGameStore } from "@/stores/game.store"
import type { Layer, StationId } from "@/stores/game.store"

/** Naming flow opened from the ready card (`pick` = Save & pick up; `nameOnly` = save name). */
export type MixNameMode = "pick" | "nameOnly"

/** Queries refreshed after an uncertain or stale pick outcome (§12.2–§12.3). */
export const PICK_REFETCH_KEYS = [
  qk.mixes,
  qk.mixers,
  qk.inventory,
  qk.profile,
] as const

/** Reason a pick attempt did not free the mixer. */
export type PickErrorKind =
  | "inventory-full"
  | "not-picked"
  | "gone"
  | "forbidden"
  | "already-named"
  | "offline"
  | "generic"

/** Human-facing feedback state of one pick attempt. */
export interface PickErrorInfo {
  kind: PickErrorKind
  /** Bold inline alert title (never a raw backend code or HTTP status). */
  title: string
  /** Supporting line under the title. */
  detail: string
  /** AlertBanner tone: `warning` for full shelves, `error` otherwise. */
  tone: "warning" | "error"
  /** `true` when pick-related queries must be refreshed (stale/unknown outcome). */
  refetch: boolean
}

/** §12.2 copy for every pick failure we can map; unmapped errors fall back to `generic`. */
export function mapPickError(error: unknown): PickErrorInfo {
  if (isApiError(error)) {
    if (error.status === 409 && error.code === "inventory full") {
      return {
        kind: "inventory-full",
        title: "Your shelves are full — sell something or unlock a shelf.",
        detail:
          "Nothing was picked up — your brew stays ready in the cauldron.",
        tone: "warning",
        refetch: false,
      }
    }
    if (error.status === 404) {
      return {
        kind: "gone",
        title: "That brew isn’t on the stove anymore.",
        detail: "We refreshed your workshop to show what’s left.",
        tone: "error",
        refetch: true,
      }
    }
    if (error.status === 403) {
      return {
        kind: "forbidden",
        title: "That belongs to another alchemist’s workshop.",
        detail: "We refreshed your workshop — try another brew.",
        tone: "error",
        refetch: true,
      }
    }
    if (error.status === 409 && error.code === "mix already named") {
      return {
        kind: "already-named",
        title: "This brew already has a name.",
        detail: "We refreshed it for you — pick it up now.",
        tone: "error",
        refetch: true,
      }
    }
  }
  if (isNetworkError(error)) {
    return {
      kind: "offline",
      title: "The workshop is offline. We’ll reconnect when we can.",
      detail:
        "We’re checking whether your brew was picked up before trying again.",
      tone: "error",
      refetch: true,
    }
  }
  return {
    kind: "generic",
    title: "The workshop lamp flickered. Nothing was lost — try again.",
    detail: "We refreshed your workshop before letting you try again.",
    tone: "error",
    refetch: true,
  }
}

/** Defensive copy for a 200 response with `is_picked: false` on an already-named mix. */
export function mapPickNotPicked(): PickErrorInfo {
  return {
    kind: "not-picked",
    title: "Nothing was picked up yet.",
    detail: "Your brew is still ready — try again in a moment.",
    tone: "warning",
    refetch: true,
  }
}

/**
 * `true` when the mix still needs a name: `is_new`, `material_id <= 0` or a
 * blank `material_name` (§7.5 "ready unnamed").
 */
export function isUnnamedMix(
  mix: Pick<Mix, "is_new" | "material_id" | "material_name">
): boolean {
  return (
    mix.is_new ||
    !(typeof mix.material_id === "number" && mix.material_id > 0) ||
    mix.material_name.trim() === ""
  )
}

/** Display name of a mix; never empty (`"your brew"` fallback). */
export function displayMixName(mix: Pick<Mix, "material_name">): string {
  const name = mix.material_name.trim()
  return name !== "" ? name : "your brew"
}

/** Type badge label for a resolved material type, or `null` for unnamed mixes. */
export function mixTypeLabel(
  materialType: Mix["material_type"]
): string | null {
  if (materialType === "solid") return "Solid"
  if (materialType === "gas") return "Gas"
  if (materialType === "liquid") return "Liquid"
  return null
}

/** Secondary meta line of a named result: `Liquid · Glowing Dust + Fizzy Tonic`. */
export function mixMetaLine(
  mix: Pick<
    Mix,
    "material_type" | "first_ingredient_name" | "second_ingredient_name"
  >
): string {
  const parts: string[] = []
  const type = mixTypeLabel(mix.material_type)
  if (type !== null) parts.push(type)
  const first = mix.first_ingredient_name?.trim() ?? ""
  const second = mix.second_ingredient_name?.trim() ?? ""
  if (first !== "" && second !== "") parts.push(`${first} + ${second}`)
  else if (first !== "") parts.push(first)
  else if (second !== "") parts.push(second)
  return parts.join(" · ")
}

/** Station id of a mixer slot (focus target for the naming layer). */
export function mixerStationId(slot: number): StationId {
  if (slot === 2) return "mixer-2"
  if (slot === 3) return "mixer-3"
  if (slot === 4) return "mixer-4"
  return "mixer-1"
}

/**
 * Station that receives focus when the naming layer closes: the explicit
 * `preferred` invoker, else the open mixer layer's invoker, else `mixer-1`.
 */
export function resolveNameInvoker(preferred?: StationId): StationId {
  if (preferred !== undefined) return preferred
  const layer: Layer = useGameStore.getState().layer
  if (layer.kind === "mixer" || layer.kind === "name") return layer.invoker
  return "mixer-1"
}

/**
 * Opens the naming layer for a mix through the game store (default action of
 * "Name & pick up" / "Name discovery"). HubShell/LayerStack mounts the single
 * `NamingDialog` and reads this layer.
 */
export function openMixNamingLayer(
  mixId: number,
  mode: MixNameMode = "pick",
  invoker?: StationId
): void {
  useGameStore.getState().openLayer({
    kind: "name",
    mixId,
    mode,
    invoker: resolveNameInvoker(invoker),
  })
}

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

const CARD_BASE =
  "flex animate-cf-pop flex-col gap-3 rounded-xl border border-cf-oak/25 bg-cf-frost/60 p-3 motion-reduce:animate-none"

export interface PickUpMixOptions {
  /** Called after a successful pick, with the mix snapshot that was picked. */
  onPicked?: (mix: Mix) => void
  /** `is_new && !is_picked` response: open the naming layer (`mode:"pick"`). */
  onNeedsNaming: () => void
  /**
   * Mixer slot the result sits on. When set, a successful pick emits the
   * decorative pickup arc (`emitPickArc`).
   */
  slot?: MixerSlot
}

/** Mixer slot for a station id (`"mixer-1".."mixer-4"` → 1..4), else `null`. */
export function mixerSlotFromStation(
  id: StationId | undefined
): MixerSlot | null {
  if (id === "mixer-1") return 1
  if (id === "mixer-2") return 2
  if (id === "mixer-3") return 3
  if (id === "mixer-4") return 4
  return null
}

export interface PickUpMixController {
  /** `true` while `PATCH /mixer` is in flight. */
  pending: boolean
  /** Inline feedback of the last attempt (`null` before the first attempt / while pending). */
  feedback: PickErrorInfo | null
  /** Starts the pick (double-submit guarded; ignored while pending). */
  pickUp: () => void
}

/**
 * Shared "Pick up" controller (`PATCH /mixer {id}`): success toast without
 * invented XP (C8), naming fallback for unnamed responses, §12.2 error copy
 * and refetching of pick-related queries on stale/unknown outcomes. Used by
 * `ReadyResult` and every ready row of `LegacyMixStrip`.
 */
export function usePickUpMix(
  mix: Mix,
  options: PickUpMixOptions
): PickUpMixController {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const pick = usePickMix()
  const [feedback, setFeedback] = React.useState<PickErrorInfo | null>(null)
  const inFlightRef = React.useRef(false)
  const { onPicked, onNeedsNaming, slot } = options
  const name = displayMixName(mix)

  function pickUp() {
    if (inFlightRef.current || pick.isPending) return
    inFlightRef.current = true
    setFeedback(null)
    pick.mutate(
      { id: mix.id },
      {
        onSuccess: (response) => {
          inFlightRef.current = false
          if (response.is_picked) {
            toast({
              title: `Picked up ${formatNumber(mix.amount)} × ${name}.`,
              type: "success",
            })
            if (slot !== undefined) {
              emitPickArc({
                slot,
                mixId: mix.id,
                name,
                type: mix.material_type,
                logo: mix.material_logo,
                materialId: mix.material_id,
              })
            }
            onPicked?.(mix)
            return
          }
          if (response.is_new) {
            // Unnamed/legacy brew answered without a pick → name it first (§5.6).
            onNeedsNaming()
            return
          }
          setFeedback(mapPickNotPicked())
          void invalidateResources(queryClient, PICK_REFETCH_KEYS)
        },
        onError: (error) => {
          inFlightRef.current = false
          const info = mapPickError(error)
          setFeedback(info)
          if (info.refetch) {
            void invalidateResources(queryClient, PICK_REFETCH_KEYS)
          }
        },
      }
    )
  }

  return { pending: pick.isPending, feedback, pickUp }
}

export interface ReadyResultProps {
  /** Server-confirmed ready mix (named or unnamed; active or legacy). */
  mix: Mix
  /** Station that receives focus after naming closes. */
  invoker?: StationId
  /**
   * Override for opening the naming layer. `mode` is `"pick"` for
   * "Name & pick up" and `"nameOnly"` for "Name discovery". Default:
   * `openMixNamingLayer(mix.id, mode, invoker)`.
   */
  onName?: (mix: Mix, mode: MixNameMode) => void
  /** Called after a successful pick, with the mix snapshot that was picked. */
  onPicked?: (mix: Mix) => void
  /**
   * Full shelves → "Open market". Default: open the market layer on the Sell
   * tab through the game store.
   */
  onOpenMarket?: () => void
  /**
   * Full shelves → "Unlock shelf". Only rendered when provided; pass it only
   * when `next_shelf_cost !== null`.
   */
  onUnlockShelf?: () => void
  /** Tighter layout for compact rows/cards. */
  compact?: boolean
  className?: string
}

/**
 * Ready result card with collect/name actions. Must render under
 * `QueryClientProvider` (hub layer). Works for active and legacy mixes alike.
 */
export function ReadyResult({
  mix,
  invoker,
  onName,
  onPicked,
  onOpenMarket,
  onUnlockShelf,
  compact = false,
  className,
}: ReadyResultProps) {
  const unnamed = isUnnamedMix(mix)
  const name = displayMixName(mix)
  const metaLine = mixMetaLine(mix)

  function openName(mode: MixNameMode) {
    if (onName) onName(mix, mode)
    else openMixNamingLayer(mix.id, mode, invoker)
  }

  const {
    pending: pickPending,
    feedback,
    pickUp,
  } = usePickUpMix(mix, {
    slot: mixerSlotFromStation(invoker) ?? undefined,
    onPicked,
    onNeedsNaming: () => openName("pick"),
  })

  function handleOpenMarket() {
    if (onOpenMarket) {
      onOpenMarket()
      return
    }
    useGameStore.getState().openLayer({
      kind: "market",
      tab: "sell",
      invoker: resolveNameInvoker(invoker),
    })
  }

  const feedbackAlert =
    feedback !== null ? (
      <AlertBanner
        tone={feedback.tone}
        data-slot="ready-result-feedback"
        data-kind={feedback.kind}
        title={feedback.title}
        action={
          feedback.kind === "inventory-full" ? (
            <>
              <PendingButton
                variant="outline"
                icon={<ShoppingBasketIcon aria-hidden="true" />}
                onClick={handleOpenMarket}
                className={SECONDARY_BUTTON_CLASS}
              >
                Open market
              </PendingButton>
              {onUnlockShelf !== undefined ? (
                <PendingButton
                  variant="outline"
                  icon={<LockOpenIcon aria-hidden="true" />}
                  onClick={onUnlockShelf}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  Unlock shelf
                </PendingButton>
              ) : null}
            </>
          ) : undefined
        }
      >
        {feedback.detail}
      </AlertBanner>
    ) : null

  if (unnamed) {
    return (
      <section
        data-slot="ready-result"
        data-state="unnamed"
        data-mix-id={mix.id}
        data-legacy={mix.mixer_id === null ? "true" : undefined}
        aria-label="A new material is ready"
        className={cn(CARD_BASE, compact && "gap-2 p-2.5", className)}
      >
        <div className="flex items-center gap-3">
          <span
            data-slot="ready-mystery-vessel"
            className="relative inline-flex size-16 shrink-0 items-center justify-center rounded-full border border-cf-oak/35 bg-cf-parchment/80"
          >
            <ContainerPreview empty size="md" decorative />
            <span
              aria-hidden="true"
              data-slot="ready-mystery-seal"
              className="absolute -right-0.5 -bottom-0.5 inline-flex size-7 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass font-pixel text-base leading-none font-bold text-foreground shadow-sm"
            >
              ?
            </span>
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="font-pixel text-base leading-snug font-bold text-foreground">
              A new material!
            </h3>
            <p className="font-body text-sm leading-snug font-semibold text-muted-foreground">
              Something new is bubbling. Name it and pick it up.
            </p>
            <p
              data-slot="ready-unnamed-amount"
              className="mt-1 font-body text-xs leading-snug font-bold text-cf-oak"
            >
              Mystery brew ×{formatNumber(mix.amount)}
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <PendingButton
            icon={<SparklesIcon aria-hidden="true" />}
            onClick={() => openName("pick")}
            className="w-full sm:w-auto"
          >
            Name &amp; pick up
          </PendingButton>
          <PendingButton
            variant="outline"
            onClick={() => openName("nameOnly")}
            className={cn(SECONDARY_BUTTON_CLASS, "w-full sm:w-auto")}
          >
            Name discovery
          </PendingButton>
        </div>
        <p
          data-slot="ready-naming-note"
          className="font-body text-xs leading-snug font-semibold text-muted-foreground"
        >
          Naming doesn&apos;t free the mixer until you pick it up.
        </p>
      </section>
    )
  }

  return (
    <section
      data-slot="ready-result"
      data-state="named"
      data-mix-id={mix.id}
      data-legacy={mix.mixer_id === null ? "true" : undefined}
      aria-label={`Ready: ${name}`}
      className={cn(CARD_BASE, compact && "gap-2 p-2.5", className)}
    >
      <div className="flex items-center gap-3">
        <ContainerPreview
          type={mix.material_type}
          logo={mix.material_logo}
          materialId={mix.material_id}
          size={compact ? "sm" : "md"}
          decorative
        />
        <div className="min-w-0 flex-1">
          <p className="font-body text-xs leading-snug font-bold text-cf-oak">
            Ready!
          </p>
          <h3
            data-slot="ready-result-name"
            className="font-pixel text-base leading-snug font-bold break-words text-foreground"
          >
            {name}{" "}
            <span data-slot="ready-result-amount" className="text-cf-oak">
              ×{formatNumber(mix.amount)}
            </span>
          </h3>
          {metaLine !== "" ? (
            <p
              data-slot="ready-result-meta"
              className="font-body text-xs leading-snug font-semibold text-muted-foreground"
            >
              {metaLine}
            </p>
          ) : null}
        </div>
      </div>
      {feedbackAlert}
      <PendingButton
        onClick={pickUp}
        pending={pickPending}
        pendingLabel="Picking up…"
        icon={<PackageOpenIcon aria-hidden="true" />}
        className="w-full sm:w-auto sm:self-start"
      >
        Pick up {name}
      </PendingButton>
    </section>
  )
}

export default ReadyResult
