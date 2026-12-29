/**
 * Cozy confirm dialog for every upgrade (FE-4i; design 04 §2 C1–C4, §5.6,
 * §12.2, UX §4.5 "Confirmation dialog"). Controlled and presentational: the
 * caller passes a resolved `UpgradeOffer` (usually from `useUpgradeOffer`)
 * and receives open/close changes; the dialog wires the five economy
 * mutation hooks, the toast, error mapping and post-error refetch itself.
 *
 * Layout: shadcn/Base UI `Dialog` (focus trap, Esc, focus restore) hosting a
 * `PixelPanel` with an oak title bar (`DialogTitle`), parchment body with
 * `DialogDescription` (what changes), optional before → after summary, cost +
 * purse before → after (`CoinAmount`), inline blocked / error / completed
 * `AlertBanner`s and `PendingButton` actions ("Not now" + priced confirm,
 * pending → "Working…" with every action disabled). The server stays the
 * source of truth: nothing is written optimistically, errors refetch the
 * affected resources, and success closes the dialog, shows a friendly toast
 * and leaves the scene/cards to re-render from the invalidated queries.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { XIcon } from "lucide-react"
import { cn } from "cn"

import { AlertBanner } from "@/components/game/AlertBanner"
import { CoinAmount } from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog"
import { useToast } from "@/components/ui/use-toast"
import {
  canPurchaseUpgrade,
  classifyUpgradeError,
  errorCoveredByOffer,
} from "@/lib/upgrades"
import type { UpgradeErrorInfo, UpgradeOffer } from "@/lib/upgrades"
import { allQueryKeys } from "@/queries/keys"
import { invalidateResources } from "@/queries/mutations/invalidation"
import { useBuyShelf, useUpgradeSlot } from "@/queries/mutations/inventory"
import { useExpandMarket } from "@/queries/mutations/market"
import { useBuyMixer, useUpgradeMixer } from "@/queries/mutations/mixers"
import {
  UPGRADE_AFFECTED_KEYS,
  upgradeBlockedCopy,
  upgradeCopy,
  upgradeErrorCopy,
  upgradeSummary,
} from "./upgradeSpecs"

export interface UpgradeDialogProps {
  /** Controlled open state (only open when `offer` is non-null). */
  open: boolean
  /** Called with `false` on Esc, backdrop, ✕, "Not now"/"Done", success or "Open chest"; ignored while pending. */
  onOpenChange: (open: boolean) => void
  /** Resolved offer, e.g. `useUpgradeOffer({ kind: "shelf" })`. `null` renders nothing. */
  offer: UpgradeOffer | null
  /** Recovery action for an empty purse ("Open chest"); the dialog closes first. */
  onOpenChest?: () => void
  /** Called after a successful purchase (dialog already asked to close) — e.g. to move focus. */
  onSuccess?: (offer: UpgradeOffer) => void
  /** Extra classes for the `PixelPanel` frame. */
  className?: string
}

/**
 * Upgrades confirm dialog. Mount it once (HubShell / LayerStack / 2D
 * workbench) and drive it with `{ open, onOpenChange, offer }`.
 */
function UpgradeDialog({
  open,
  onOpenChange,
  offer,
  onOpenChest,
  onSuccess,
  className,
}: UpgradeDialogProps) {
  const queryClient = useQueryClient()
  const { toast } = useToast()
  const buyShelf = useBuyShelf()
  // `useUpgradeSlot` fixes its slot per hook instance (§5.6); 0 is a harmless
  // placeholder while no slot offer is open because the mutation is guarded.
  const upgradeSlot = useUpgradeSlot(
    offer?.kind === "slot" ? (offer.slotIndex ?? 0) : 0
  )
  const expandMarket = useExpandMarket()
  const buyMixer = useBuyMixer()
  const upgradeMixer = useUpgradeMixer()
  const inFlightRef = React.useRef(false)
  // Base UI's `initialFocus` (not React `autoFocus`) moves focus on open and
  // still restores it to the invoking control on close.
  const initialFocusRef = React.useRef<HTMLButtonElement | null>(null)

  const pending =
    buyShelf.isPending ||
    upgradeSlot.isPending ||
    expandMarket.isPending ||
    buyMixer.isPending ||
    upgradeMixer.isPending

  function requestClose() {
    if (pending || inFlightRef.current) return
    onOpenChange(false)
  }

  function handleRootOpenChange(next: boolean) {
    if (next) onOpenChange(true)
    else requestClose()
  }

  async function purchase(current: UpgradeOffer): Promise<UpgradeErrorInfo | null> {
    if (inFlightRef.current || pending || !canPurchaseUpgrade(current)) {
      return null
    }
    inFlightRef.current = true
    try {
      switch (current.kind) {
        case "shelf":
          await buyShelf.mutateAsync()
          break
        case "slot":
          await upgradeSlot.mutateAsync()
          break
        case "market":
          await expandMarket.mutateAsync()
          break
        case "mixerSlot":
          await buyMixer.mutateAsync()
          break
        case "mixerTier": {
          // `canPurchaseUpgrade` already requires a mixer id for tier offers.
          const mixerId = current.mixerId
          if (mixerId == null) {
            return classifyUpgradeError(
              new Error("mixerTier offer without mixerId"),
              current
            )
          }
          await upgradeMixer.mutateAsync(mixerId)
          break
        }
      }
      toast({ title: upgradeCopy(current).successToast, type: "success" })
      onOpenChange(false)
      onSuccess?.(current)
      return null
    } catch (error) {
      const info = classifyUpgradeError(error, current)
      if (info.refetch === "all") {
        void invalidateResources(queryClient, allQueryKeys)
      } else if (info.refetch === "affected") {
        void invalidateResources(
          queryClient,
          UPGRADE_AFFECTED_KEYS[current.kind]
        )
      }
      return info
    } finally {
      inFlightRef.current = false
    }
  }

  function handleOpenChest() {
    if (pending || onOpenChest == null) return
    onOpenChange(false)
    onOpenChest()
  }

  return (
    <Dialog open={open && offer != null} onOpenChange={handleRootOpenChange}>
      <DialogContent
        showCloseButton={false}
        initialFocus={initialFocusRef}
        data-upgrade-dialog=""
        className="block max-h-[90dvh] w-[min(92vw,45rem)] max-w-[min(92vw,45rem)] gap-0 overflow-y-auto rounded-2xl bg-transparent p-0 ring-0 outline-none sm:max-w-[min(92vw,45rem)]"
      >
        {offer != null ? (
          <UpgradeDialogBody
            key={offer.id}
            offer={offer}
            pending={pending}
            focusRef={initialFocusRef}
            onConfirm={() => purchase(offer)}
            onCancel={requestClose}
            onOpenChest={onOpenChest != null ? handleOpenChest : undefined}
            className={className}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

interface UpgradeDialogBodyProps {
  offer: UpgradeOffer
  pending: boolean
  /** Receives the element Base UI focuses when the dialog opens. */
  focusRef: React.RefObject<HTMLButtonElement | null>
  onConfirm: () => Promise<UpgradeErrorInfo | null>
  onCancel: () => void
  onOpenChest?: () => void
  className?: string
}

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Popup content. Mounted by Base UI only while the dialog is open and keyed
 * by offer id, so the transient server-error state resets on close and
 * whenever the target changes — without effects or state syncing.
 */
function UpgradeDialogBody({
  offer,
  pending,
  focusRef,
  onConfirm,
  onCancel,
  onOpenChest,
  className,
}: UpgradeDialogBodyProps) {
  const [error, setError] = React.useState<UpgradeErrorInfo | null>(null)
  const descriptionId = React.useId()
  const reasonId = React.useId()

  const copy = upgradeCopy(offer)
  const Icon = copy.icon
  const maxed = offer.status === "maxed"
  const purchasable = canPurchaseUpgrade(offer)
  const insufficient = offer.blocked === "insufficient-balance"
  const blockedReason = maxed ? null : upgradeBlockedCopy(offer)
  const summary = upgradeSummary(offer)
  const serverError =
    error != null && !errorCoveredByOffer(error, offer)
      ? upgradeErrorCopy(error, offer)
      : null

  type FocusTarget = "confirm" | "open-chest" | "cancel" | "done"
  const focusTarget: FocusTarget = maxed
    ? "done"
    : (insufficient || serverError?.openChest === true) && onOpenChest != null
      ? "open-chest"
      : purchasable
        ? "confirm"
        : "cancel"

  const describedBy =
    [descriptionId, blockedReason != null ? reasonId : undefined]
      .filter(Boolean)
      .join(" ") || undefined

  async function handleConfirm() {
    if (pending || !purchasable) return
    setError(null)
    const info = await onConfirm()
    if (info != null) setError(info)
  }

  const openChestButton =
    onOpenChest != null ? (
      <PendingButton
        type="button"
        variant="outline"
        disabled={pending}
        ref={focusTarget === "open-chest" ? focusRef : undefined}
        onClick={onOpenChest}
        className={SECONDARY_BUTTON_CLASS}
      >
        Open chest
      </PendingButton>
    ) : null

  return (
    <div className="p-1">
      <PixelPanel
        data-upgrade-panel={offer.kind}
        data-kind={offer.kind}
        data-status={offer.status}
        className={cn("w-full", className)}
        bodyClassName="p-0"
      >
        <div className="flex items-stretch justify-between gap-1 border-b border-cf-walnut/60 bg-linear-to-b from-cf-oak to-cf-deepwood text-cf-parchment">
          <DialogTitle className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2.5 font-display text-xs leading-[1.6] font-semibold tracking-[0.12em] break-words text-cf-parchment uppercase">
            <Icon
              data-icon="inline-start"
              aria-hidden="true"
              className="size-4 shrink-0"
            />
            <span className="min-w-0">{copy.title}</span>
          </DialogTitle>
          <button
            type="button"
            onClick={onCancel}
            disabled={pending}
            aria-label="Close"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-cf-parchment/15 px-3 text-cf-parchment transition-colors hover:bg-cf-walnut/30 disabled:pointer-events-none disabled:opacity-50"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-4">
          <div className="flex flex-col gap-1.5">
            <DialogDescription
              id={descriptionId}
              className="text-sm leading-relaxed text-foreground"
            >
              {copy.body}
            </DialogDescription>
            {summary != null ? (
              <p
                data-slot="upgrade-summary"
                className="font-pixel text-sm font-bold text-muted-foreground"
              >
                {summary}
              </p>
            ) : null}
          </div>

          {offer.cost != null && !maxed ? (
            <div
              data-slot="upgrade-purse"
              className="flex flex-col gap-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <span className="flex items-center gap-2">
                <span className="font-pixel text-xs font-bold tracking-wide text-muted-foreground uppercase">
                  Cost
                </span>
                <CoinAmount
                  value={offer.cost}
                  size="sm"
                  label="coins"
                  affordable={offer.affordable}
                />
              </span>
              {purchasable && offer.balanceAfter != null ? (
                <p
                  data-slot="upgrade-purse-line"
                  className="text-sm text-muted-foreground"
                >
                  In your chest:{" "}
                  <CoinAmount
                    value={offer.balance}
                    after={offer.balanceAfter}
                    size="sm"
                    hideIcon
                    className="text-foreground"
                  />{" "}
                  after purchase.
                </p>
              ) : null}
            </div>
          ) : null}

          {maxed ? (
            <AlertBanner
              data-upgrade-alert="maxed"
              tone="success"
              title={copy.maxedLabel}
            />
          ) : null}

          {blockedReason != null ? (
            <AlertBanner
              id={reasonId}
              data-upgrade-alert="reason"
              tone={insufficient ? "error" : "warning"}
              action={insufficient ? openChestButton : undefined}
            >
              {blockedReason}
            </AlertBanner>
          ) : null}

          {serverError != null ? (
            <AlertBanner
              data-upgrade-alert="error"
              tone="error"
              title={serverError.title}
              action={
                serverError.openChest && !insufficient
                  ? openChestButton
                  : undefined
              }
            >
              {serverError.detail}
            </AlertBanner>
          ) : null}

          <div
            data-slot="upgrade-actions"
            className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"
          >
            {maxed ? (
              <PendingButton
                type="button"
                onClick={onCancel}
                ref={focusTarget === "done" ? focusRef : undefined}
              >
                Done
              </PendingButton>
            ) : (
              <>
                <PendingButton
                  type="button"
                  variant="outline"
                  onClick={onCancel}
                  disabled={pending}
                  ref={focusTarget === "cancel" ? focusRef : undefined}
                  className={SECONDARY_BUTTON_CLASS}
                >
                  Not now
                </PendingButton>
                <PendingButton
                  type="button"
                  pending={pending}
                  pendingLabel={copy.pendingLabel}
                  disabled={!purchasable}
                  ref={focusTarget === "confirm" ? focusRef : undefined}
                  aria-describedby={describedBy}
                  onClick={handleConfirm}
                >
                  {copy.confirmLabel}
                </PendingButton>
              </>
            )}
          </div>
        </div>
      </PixelPanel>
    </div>
  )
}

export { UpgradeDialog }
export default UpgradeDialog
