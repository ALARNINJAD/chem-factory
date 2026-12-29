/**
 * Sell tab of the Market card (design 04 §2 C4/C7, §5.6, §12.2–12.3; cozy UX
 * §4.3 A; FE-4h).
 *
 * - **Your shelves** picker: every owned material aggregated from the
 *   inventory slots (`aggregateOwnedMaterials`), favorites first then name.
 *   Each tile shows a `LogoBadge`, the name, the owned quantity and — when a
 *   listing exists — `Listed E/10`. Selecting sets the sale draft (amount 1);
 *   the layer's `materialId` prefill is applied on open and whenever it
 *   changes. Empty shelves show "You have nothing to sell — mix or buy
 *   something first." + optional **Open inventory**.
 * - **Selected material panel**: owned qty, existing own listing amount, free
 *   spaces helper ("Uses 1 of F free stall spaces." for a new listing or
 *   "Adds to your listing (E/10)." for a merge), unit price line from the
 *   material's own `material_price` (economy v2; legacy fallback to a
 *   `market_list` row, otherwise "Sells at the stall's going price when a
 *   buyer purchases."), the Workshop buyer note ("The Workshop buyer collects
 *   unsold listings after about 20 seconds."), amount `Stepper`
 *   1..maxSellAmount (+ Max), and the blocked reasons from `sellRules`:
 *   - stall full (new listing only) → "Your stall is full (10 of 10)." with
 *     **Expand stall +10 spaces — 500 coins** → `onOpenUpgrade({kind:'market'})`
 *     (hidden when `market_expansion_cost` is `null` or no handler);
 *   - existing listing at 10 → "Your listing for {name} is full (10/10).";
 *   - no stock → "You have no {name} to sell."
 *   Adding to an existing listing keeps working while the stall is full.
 * - **List for sale** (`PendingButton`, pending "Listing…") calls
 *   `useSetForSell()` with `{material_id, amount}`; the hook invalidates
 *   market + inventory. Success → toast "Listed for sale!" (description
 *   "Listed {a} × {name}…") and the draft amount resets to 1. Errors map via
 *   `describeSellError` (listing limit reached, no free market spaces,
 *   insufficient items, insufficient balance, …) to human `AlertBanner` copy
 *   after refetching the affected resources; a network failure (unknown
 *   outcome) is resolved from fresh server state and never blind-retried.
 *   Double submits are guarded (`inFlightRef` + pending).
 * - **Your listings**: own rows rendered with `ListingRow` (disabled "Your
 *   listing" rows with qty/10 and price). Always visible whenever the player
 *   has any own listing — even when the shelves hold nothing sellable (after
 *   listing the last stack, the picker shows the empty-shelves note and the
 *   own rows stay below it).
 *
 * Expects already-loaded `market` and `inventory` (MarketCard handles
 * loading/error skeletons). Must render under `QueryClientProvider`.
 */

import * as React from "react"
import { useQueryClient } from "@tanstack/react-query"
import { ExpandIcon, PackageOpenIcon } from "lucide-react"
import { cn } from "cn"

import type {
  NormalizedInventoryExport,
  NormalizedMarketExport,
} from "@/api/endpoints"
import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PendingButton } from "@/components/game/PendingButton"
import { Stepper } from "@/components/game/Stepper"
import { useToast } from "@/components/ui/use-toast"
import { formatNumber } from "@/lib/format"
import {
  aggregateOwnedMaterials,
  describeSellError,
  MAX_LISTING_AMOUNT,
  ownListing,
  ownListings,
  sellRules,
} from "@/lib/market"
import type { MarketErrorInfo, OwnedMaterial } from "@/lib/market"
import type { UpgradeTarget } from "@/lib/upgrades"
import { qk } from "@/queries/keys"
import { useSetForSell } from "@/queries/mutations/market"
import { ListingRow } from "./ListingRow"

export interface SellTabProps {
  market: NormalizedMarketExport
  inventory: NormalizedInventoryExport | null
  /** Requester's user id (own listing row + "Your listings"). */
  userId: number
  /** Material preselected from the `{kind:'market', tab:'sell', materialId}` layer. */
  initialMaterialId?: number | null
  /** Expand stall CTA → opens the upgrade confirm dialog for `{kind:'market'}`. */
  onOpenUpgrade?: (target: UpgradeTarget) => void
  /** Empty-shelves CTA. */
  onOpenInventory?: () => void
  /** Extra classes for the root column. */
  className?: string
}

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/** Economy v2: the Workshop buyer NPC collects unsold listings shortly after listing. */
const WORKSHOP_BUYER_HELPER =
  "The Workshop buyer collects unsold listings after about 20 seconds."

/**
 * Sell tab: shelf picker, sale draft with C4 rules and "Your listings".
 * Must render under `QueryClientProvider`.
 */
export function SellTab({
  market,
  inventory,
  userId,
  initialMaterialId = null,
  onOpenUpgrade,
  onOpenInventory,
  className,
}: SellTabProps) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const setForSell = useSetForSell()

  const owned = React.useMemo(
    () => aggregateOwnedMaterials(inventory?.slots),
    [inventory?.slots]
  )
  const myListings = ownListings(market, userId)

  const [selectedId, setSelectedId] = React.useState<number | null>(
    initialMaterialId ?? null
  )
  const [requested, setRequested] = React.useState(1)
  const [error, setError] = React.useState<MarketErrorInfo | null>(null)
  const [refreshing, setRefreshing] = React.useState<{
    unknown: boolean
  } | null>(null)
  const inFlightRef = React.useRef(false)

  // Apply a new layer prefill while mounted (render-phase adjustment).
  const [prevPrefill, setPrevPrefill] = React.useState<number | null>(
    initialMaterialId ?? null
  )
  const prefillId = initialMaterialId ?? null
  if (prefillId !== prevPrefill) {
    setPrevPrefill(prefillId)
    if (prefillId !== null && owned.some((row) => row.id === prefillId)) {
      setSelectedId(prefillId)
      setRequested(1)
      setError(null)
    }
  }

  // Derived selection: a material that is no longer owned clears the panel.
  const selected = owned.find((row) => row.id === selectedId) ?? null
  const rules = React.useMemo(
    () =>
      sellRules({
        inventorySlots: inventory?.slots,
        materialId: selected?.id ?? null,
        materialName: selected?.name,
        materialPrice: selected?.materialPrice ?? null,
        market,
        userId,
      }),
    [
      inventory?.slots,
      selected?.id,
      selected?.name,
      selected?.materialPrice,
      market,
      userId,
    ]
  )

  const pending = setForSell.isPending || refreshing !== null
  const pendingLabel =
    refreshing?.unknown === true ? "Checking what happened…" : "Listing…"
  const stepperMax = Math.max(1, rules.maxSellAmount)
  const amount = Math.min(Math.max(1, requested), stepperMax)
  const canSell = rules.canListAtAll && !pending
  const expansionCost = rules.expansionCost

  // New listing → "Uses 1 of F free stall spaces."; existing → "Adds to your
  // listing (E/10)."; blocked / no selection → no helper (the reason shows).
  const spaceHelper = rules.helper

  function handleSelect(materialId: number) {
    if (materialId === selectedId) return
    setSelectedId(materialId)
    setRequested(1)
    setError(null)
  }

  function listedToast(material: OwnedMaterial, listAmount: number) {
    const priceNote =
      rules.priceKnown && rules.unitPrice !== null
        ? ` at ${formatNumber(rules.unitPrice)} coins each`
        : ""
    toast({
      title: "Listed for sale!",
      description: `Listed ${listAmount} × ${material.name}${priceNote}.`,
      type: "success",
    })
  }

  async function resolveSellError(
    caught: unknown,
    material: OwnedMaterial,
    listAmount: number
  ): Promise<void> {
    let info = describeSellError(caught, {
      materialName: material.name,
      materialId: material.id,
      market,
      userId,
    })
    setRefreshing({ unknown: info.unknown })
    try {
      if (info.refetch.length > 0) {
        await Promise.allSettled(
          info.refetch.map((resource) =>
            queryClient.invalidateQueries({ queryKey: qk[resource] })
          )
        )
      }
      const fresh = queryClient.getQueryData<NormalizedMarketExport>(qk.market)
      if (info.unknown) {
        // Unknown outcome (§12.3): resolve from fresh server state; never blind-retry.
        const before = ownListing(market, userId, material.id)?.amount ?? 0
        const after = fresh
          ? (ownListing(fresh, userId, material.id)?.amount ?? 0)
          : before
        if (after >= before + listAmount) {
          listedToast(material, listAmount)
          setRequested(1)
          setError(null)
          return
        }
      }
      if (fresh && info.kind === "stall-full") {
        // Re-read the stall numbers from the refreshed market (§12.2 copy).
        info = describeSellError(caught, {
          materialName: material.name,
          materialId: material.id,
          market: fresh,
          userId,
        })
      }
      setError(info)
    } finally {
      setRefreshing(null)
    }
  }

  async function handleList(): Promise<void> {
    if (inFlightRef.current || pending || !selected || !rules.canListAtAll) {
      return
    }
    inFlightRef.current = true
    const material = selected
    const listAmount = amount
    setError(null)
    try {
      await setForSell.mutateAsync({
        material_id: material.id,
        amount: listAmount,
      })
      listedToast(material, listAmount)
      setRequested(1)
    } catch (caught) {
      await resolveSellError(caught, material, listAmount)
    } finally {
      inFlightRef.current = false
    }
  }

  const yourListings =
    myListings.length > 0 ? (
      <section
        aria-label="Your listings"
        data-slot="sell-my-listings"
        className="flex min-w-0 flex-col gap-2"
      >
        <h3 className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
          Your listings
        </h3>
        <ul className="cf-stagger flex min-w-0 flex-col gap-2">
          {myListings.map((listing) => (
            <ListingRow key={listing.id} listing={listing} userId={userId} />
          ))}
        </ul>
      </section>
    ) : null

  // Nothing on the shelves: show the empty-shelves note, but keep any own
  // listings visible (e.g. right after listing the last stack).
  if (owned.length === 0) {
    return (
      <div
        data-slot="sell-tab"
        data-empty="true"
        className={cn("flex min-w-0 flex-col gap-4", className)}
      >
        <div
          data-slot="sell-empty"
          className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
          >
            <PackageOpenIcon aria-hidden="true" className="size-7" />
          </span>
          <p className="max-w-md font-pixel text-lg leading-snug font-semibold text-foreground">
            You have nothing to sell — mix or buy something first.
          </p>
          {onOpenInventory ? (
            <PendingButton
              type="button"
              variant="outline"
              onClick={onOpenInventory}
              className={OUTLINE_BUTTON_CLASSES}
            >
              Open inventory
            </PendingButton>
          ) : null}
        </div>
        {yourListings}
      </div>
    )
  }

  return (
    <div
      data-slot="sell-tab"
      className={cn("flex min-w-0 flex-col gap-4", className)}
    >
      {/* Your shelves picker */}
      <section
        aria-label="Your shelves"
        data-slot="sell-picker"
        className="flex min-w-0 flex-col gap-2"
      >
        <h3 className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
          Your shelves
        </h3>
        <ul className="cf-stagger grid grid-cols-2 gap-2 sm:grid-cols-3">
          {owned.map((material) => {
            const existingQty = ownListing(
              market,
              userId,
              material.id
            )?.amount ?? 0
            const isSelected = selected?.id === material.id
            return (
              <li key={material.id} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={isSelected}
                  aria-label={`${material.name}, owned ${formatNumber(material.amount)}${existingQty > 0 ? `, listed ${formatNumber(existingQty)} of ${MAX_LISTING_AMOUNT}` : ""}`}
                  data-slot="sell-picker-item"
                  data-material-id={material.id}
                  data-selected={isSelected ? "true" : undefined}
                  onClick={() => handleSelect(material.id)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-2 rounded-xl border-2 px-2.5 py-2 text-left shadow-sm transition-colors focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion",
                    isSelected
                      ? "border-cf-amber/70 bg-cf-frost"
                      : "border-cf-oak/25 bg-cf-parchment hover:bg-cf-frost/70"
                  )}
                >
                  <LogoBadge
                    logo={material.logo}
                    materialId={material.id}
                    type={material.type}
                    size="sm"
                    decorative
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-pixel text-sm leading-tight font-semibold break-words text-foreground">
                      {material.name}
                    </span>
                    <span className="mt-0.5 block font-body text-xs leading-snug font-bold text-muted-foreground">
                      Owned ×{formatNumber(material.amount)}
                      {existingQty > 0
                        ? ` · Listed ${formatNumber(existingQty)}/${MAX_LISTING_AMOUNT}`
                        : ""}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      </section>

      {selected === null ? (
        <p
          data-slot="sell-prompt"
          className="rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-5 text-center font-body text-sm leading-snug font-semibold text-foreground"
        >
          Pick a material from your shelves to list it at the stall.
        </p>
      ) : (
        <section
          aria-label={`Sell ${selected.name}`}
          data-slot="sell-panel"
          data-material-id={selected.id}
          className="flex min-w-0 flex-col gap-3 rounded-xl border border-cf-deepwood/15 bg-muted/50 p-3"
        >
          <header className="flex items-start gap-2.5">
            <LogoBadge
              logo={selected.logo}
              materialId={selected.id}
              type={selected.type}
              size="md"
              decorative
            />
            <div className="min-w-0 flex-1">
              <h3 className="font-pixel text-lg leading-tight font-semibold break-words text-foreground">
                {selected.name}
              </h3>
              <p
                data-slot="sell-owned"
                className="mt-0.5 font-body text-xs leading-snug font-bold text-muted-foreground"
              >
                Owned: {formatNumber(rules.ownedQty)}
              </p>
              {rules.existingQty > 0 ? (
                <p
                  data-slot="sell-existing"
                  className="mt-0.5 font-body text-xs leading-snug font-bold text-foreground"
                >
                  Your listing: {formatNumber(rules.existingQty)} /{" "}
                  {MAX_LISTING_AMOUNT}
                </p>
              ) : null}
            </div>
            <ContainerPreview
              type={selected.type}
              logo={selected.logo}
              materialId={selected.id}
              size="sm"
              decorative
            />
          </header>

          <p
            data-slot="sell-price"
            className="font-body text-sm leading-snug font-semibold text-foreground"
          >
            {rules.priceKnown && rules.unitPrice !== null
              ? rules.canListAtAll
                ? `Unit price: ${formatNumber(rules.unitPrice)} coins · You'll receive ${formatNumber(amount * rules.unitPrice)} coins when sold.`
                : `Unit price: ${formatNumber(rules.unitPrice)} coins.`
              : "Sells at the stall's going price when a buyer purchases."}
          </p>

          <p
            data-slot="sell-workshop-helper"
            className="font-body text-xs leading-snug font-semibold text-muted-foreground"
          >
            {WORKSHOP_BUYER_HELPER}
          </p>

          {spaceHelper !== null ? (
            <p
              data-slot="sell-space-helper"
              className="font-body text-sm leading-snug font-bold text-foreground"
            >
              {spaceHelper}
            </p>
          ) : null}

          <div
            data-slot="sell-amount"
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2.5"
          >
            <span className="font-pixel text-xs leading-[1.6] font-bold tracking-wide text-cf-oak uppercase">
              Amount
            </span>
            <div className="flex items-center gap-2">
              <Stepper
                value={amount}
                onChange={(next) => {
                  setRequested(next)
                  setError(null)
                }}
                min={1}
                max={stepperMax}
                disabled={pending || rules.maxSellAmount < 1}
                label="Sell amount"
                decrementLabel="Decrease sell amount"
                incrementLabel="Increase sell amount"
              />
              <PendingButton
                type="button"
                variant="outline"
                onClick={() => {
                  if (rules.maxSellAmount >= 1) {
                    setRequested(rules.maxSellAmount)
                    setError(null)
                  }
                }}
                disabled={
                  pending ||
                  rules.maxSellAmount < 1 ||
                  amount === rules.maxSellAmount
                }
                className={OUTLINE_BUTTON_CLASSES}
              >
                Max
              </PendingButton>
            </div>
          </div>

          {rules.maxSellAmount >= 1 ? (
            <p
              data-slot="sell-limit"
              className="font-body text-xs leading-snug font-semibold text-muted-foreground"
            >
              You can list up to {rules.maxSellAmount} right now.
            </p>
          ) : null}

          {rules.reasons.map((reason) => (
            <AlertBanner
              key={reason.code}
              tone="warning"
              data-slot="sell-block-reason"
              data-reason={reason.code}
              title={reason.title}
              action={
                reason.code === "stall-full" &&
                onOpenUpgrade &&
                expansionCost !== null ? (
                  <PendingButton
                    type="button"
                    variant="outline"
                    disabled={pending}
                    icon={<ExpandIcon aria-hidden="true" />}
                    onClick={() => onOpenUpgrade({ kind: "market" })}
                    className={OUTLINE_BUTTON_CLASSES}
                  >
                    Expand stall +10 spaces — {formatNumber(expansionCost)}{" "}
                    coins
                  </PendingButton>
                ) : undefined
              }
            >
              {reason.detail ?? null}
            </AlertBanner>
          ))}

          {error !== null ? (
            <AlertBanner
              tone="error"
              data-slot="sell-error"
              data-kind={error.kind}
              title={error.title}
              action={
                error.recovery === "expand" &&
                onOpenUpgrade &&
                expansionCost !== null ? (
                  <PendingButton
                    type="button"
                    variant="outline"
                    disabled={pending}
                    icon={<ExpandIcon aria-hidden="true" />}
                    onClick={() => onOpenUpgrade({ kind: "market" })}
                    className={OUTLINE_BUTTON_CLASSES}
                  >
                    Expand stall +10 spaces — {formatNumber(expansionCost)}{" "}
                    coins
                  </PendingButton>
                ) : undefined
              }
            >
              {error.detail ?? null}
            </AlertBanner>
          ) : null}

          <PendingButton
            type="button"
            pending={pending}
            pendingLabel={pendingLabel}
            disabled={!canSell}
            onClick={() => {
              void handleList()
            }}
            className="w-full"
          >
            List for sale
          </PendingButton>
        </section>
      )}

      {yourListings}
    </div>
  )
}

export default SellTab
