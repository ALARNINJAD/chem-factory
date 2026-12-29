/**
 * Buy tab of the Market card (design 04 §2 C4/C7/C9, §12.4; cozy UX §4.3 B;
 * FE-4g).
 *
 * Left column (desktop) / first block (mobile): every listing row from
 * `market.market_list` sorted as the server sent it. Selecting a row opens
 * its `BuyPanel`; selecting is always allowed for other players' rows (even
 * when nothing is affordable) so the panel can explain the blocking reason.
 * Own rows render disabled (`Your listing`). The empty market state shows the
 * §12.4 copy with **Refresh** and **Go to Sell** (only when shelves hold at
 * least one material). When every row is the player's own, the list stays
 * visible and a note reads "No one else has crates up right now."
 *
 * Selection lifecycle: choosing another row swaps the panel (the panel is
 * keyed by listing id, so its draft resets). After a successful purchase the
 * selection clears (`onBought`). If the selected listing disappears from the
 * refreshed market data, the selection clears and a "That crate just sold
 * out." notice stays above the list.
 */

import * as React from "react"
import { StoreIcon } from "lucide-react"
import { cn } from "cn"

import type { NormalizedInventoryExport, NormalizedMarketExport } from "@/api/endpoints"
import type { Profile } from "@/api/types"
import { AlertBanner } from "@/components/game/AlertBanner"
import { PendingButton } from "@/components/game/PendingButton"
import { RetryButton } from "@/components/game/RetryButton"
import { aggregateOwnedMaterials, isOwnListing } from "@/lib/market"
import { BuyPanel } from "./BuyPanel"
import { ListingRow } from "./ListingRow"

export interface BuyTabProps {
  market: NormalizedMarketExport
  profile: Profile | null
  inventory: NormalizedInventoryExport | null
  /** Open chest recovery for blocking reasons / errors. */
  onOpenChest?: () => void
  /** Open inventory recovery for blocking reasons / errors. */
  onOpenInventory?: () => void
  /** "Go to Sell" in the empty market state (tap to switch tab). */
  onGoToSell?: () => void
  /** Refresh button of the empty market state. */
  onRefresh?: () => void
  /** Spinner state for the empty state's Refresh button. */
  refreshing?: boolean
  /** Extra classes for the root grid. */
  className?: string
}

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

/**
 * Buy tab: listing rows + purchase panel. Must render under
 * `QueryClientProvider`.
 */
export function BuyTab({
  market,
  profile,
  inventory,
  onOpenChest,
  onOpenInventory,
  onGoToSell,
  onRefresh,
  refreshing = false,
  className,
}: BuyTabProps) {
  const userId = profile?.id ?? 0
  const balance = profile?.balance ?? 0
  const listings = market.market_list
  const slots = inventory?.slots ?? null

  const [selectedId, setSelectedId] = React.useState<number | null>(null)
  const [goneNotice, setGoneNotice] = React.useState(false)

  // Adjust state when fresh market data arrives (render-phase pattern):
  // a selected listing that vanished was bought out → clear + notice.
  const [prevListings, setPrevListings] = React.useState(listings)
  if (prevListings !== listings) {
    setPrevListings(listings)
    if (selectedId !== null && !listings.some((row) => row.id === selectedId)) {
      setSelectedId(null)
      setGoneNotice(true)
    }
  }

  const selected =
    selectedId === null
      ? null
      : (listings.find((row) => row.id === selectedId) ?? null)
  const hasOtherListings = listings.some((row) => !isOwnListing(row, userId))
  const hasInventory = React.useMemo(
    () => aggregateOwnedMaterials(slots).length > 0,
    [slots]
  )

  function handleSelect(listingId: number) {
    setSelectedId(listingId)
    setGoneNotice(false)
  }

  function handleBought() {
    setSelectedId(null)
    setGoneNotice(false)
  }

  return (
    <div
      data-slot="buy-tab"
      className={cn(
        "grid gap-4 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:items-start",
        className
      )}
    >
      <div className="flex min-w-0 flex-col gap-3">
        {goneNotice ? (
          <AlertBanner tone="warning" data-slot="buy-gone">
            That crate just sold out.
          </AlertBanner>
        ) : null}

        {listings.length === 0 ? (
          <div
            data-slot="market-empty"
            className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
          >
            <span
              aria-hidden="true"
              className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
            >
              <StoreIcon aria-hidden="true" className="size-7" />
            </span>
            <p className="max-w-md font-pixel text-lg leading-snug font-semibold text-foreground">
              The market is quiet today.
            </p>
            <p className="max-w-md font-body text-sm leading-snug font-semibold text-muted-foreground">
              No crates on the stall yet — check back soon, or list something
              from your shelves.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {onRefresh ? (
                <RetryButton
                  label="Refresh"
                  pendingLabel="Refreshing…"
                  onRetry={onRefresh}
                  pending={refreshing}
                />
              ) : null}
              {hasInventory && onGoToSell ? (
                <PendingButton
                  type="button"
                  variant="outline"
                  onClick={onGoToSell}
                  className={OUTLINE_BUTTON_CLASSES}
                >
                  Go to Sell
                </PendingButton>
              ) : null}
            </div>
          </div>
        ) : (
          <ul
            aria-label="Market listings"
            data-slot="market-list"
            className="cf-stagger flex min-w-0 flex-col gap-2"
          >
            {listings.map((listing) => (
              <ListingRow
                key={listing.id}
                listing={listing}
                userId={userId}
                selected={selected?.id === listing.id}
                onSelect={handleSelect}
              />
            ))}
          </ul>
        )}

        {listings.length > 0 && !hasOtherListings ? (
          <p
            data-slot="market-own-only"
            className="rounded-xl border border-cf-deepwood/15 bg-muted/60 px-3 py-2 text-center font-body text-sm leading-snug font-semibold text-foreground"
          >
            No one else has crates up right now.
          </p>
        ) : null}
      </div>

      <BuyPanel
        listing={selected}
        userId={userId}
        balance={balance}
        inventorySlots={slots}
        onOpenChest={onOpenChest}
        onOpenInventory={onOpenInventory}
        onBought={handleBought}
      />
    </div>
  )
}

export default BuyTab
