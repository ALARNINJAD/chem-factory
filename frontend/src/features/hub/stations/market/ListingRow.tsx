/**
 * One market listing row (design 04 §2 C4/C7/C9, §6.3, §11.4; cozy UX §4.3
 * B.1; FE-4g / FE-4h).
 *
 * Presentational row used on the Buy tab (selectable — choosing a row opens
 * the `BuyPanel` for it) and on the Sell tab's "Your listings" list (own rows
 * are never selectable). Anatomy:
 * - 10×10 `LogoBadge` + `ContainerPreview`, material name, type chip, seller
 *   ("Workshop stall" for admin `user_id: 0`, "You" + `Your listing` badge for
 *   own rows, username for other players), optional "Sold N times".
 * - Unit price (`CoinAmount`), `amount / 10 left`, and a 44 px favorite
 *   `StarToggle` as a sibling of the select button (never nested inside it).
 * - The select button carries `aria-pressed` + an explicit aria-label; own
 *   rows are disabled (`Your listing`) but still render price/qty. Rows with
 *   nothing affordable stay selectable so `BuyPanel` can show the reason.
 * - Favorites go through `useToggleFavorite` (PUT/DELETE): the market cache
 *   is patched optimistically and rolled back by the hook on failure.
 */

import * as React from "react"
import { UserIcon } from "lucide-react"
import { cn } from "cn"

import type { MarketListing } from "@/api/types"
import { CoinAmount } from "@/components/game/CoinAmount"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { LogoBadge } from "@/components/game/LogoBadge"
import { StarToggle } from "@/components/game/StarToggle"
import { formatNumber } from "@/lib/format"
import {
  isOwnListing,
  MAX_LISTING_AMOUNT,
  sellerLabel,
} from "@/lib/market"
import { useToggleFavorite } from "@/queries/mutations/social"

export interface ListingRowProps {
  listing: MarketListing
  /** Requester's user id — own rows show "You" + "Your listing" and are not selectable. */
  userId: number
  /** Selected state of the row's select button (`aria-pressed`). */
  selected?: boolean
  /** Called with the listing id when the row is chosen. Own rows stay disabled. */
  onSelect?: (listingId: number) => void
  /** Extra classes for the `<li>`. */
  className?: string
}

const TYPE_LABELS: Record<string, string> = {
  solid: "Solid",
  gas: "Gas",
  liquid: "Liquid",
}

/**
 * A single market listing (buy-side row / card). Must render under
 * `QueryClientProvider` (favorite mutation).
 */
export function ListingRow({
  listing,
  userId,
  selected = false,
  onSelect,
  className,
}: ListingRowProps) {
  const own = isOwnListing(listing, userId)
  const interactive = !own && typeof onSelect === "function"
  const selectable = interactive && selected

  const [favoritePending, setFavoritePending] = React.useState(false)
  const toggleFavorite = useToggleFavorite()

  const name = listing.material_name?.trim() || "Unnamed material"
  const seller = sellerLabel(listing, userId)
  const typeLabel = TYPE_LABELS[listing.material_type] ?? "Material"
  const soldCount = Number.isFinite(listing.sold_count)
    ? Math.max(0, Math.floor(listing.sold_count))
    : 0
  const price = Number.isFinite(listing.price) ? Math.max(0, listing.price) : 0
  const amountLeft = Number.isFinite(listing.amount)
    ? Math.max(0, Math.floor(listing.amount))
    : 0

  const ariaLabel = own
    ? `${name}, your listing: ${formatNumber(amountLeft)} of ${MAX_LISTING_AMOUNT} left at ${formatNumber(price)} coins each`
    : `${name} by ${seller}: ${formatNumber(amountLeft)} of ${MAX_LISTING_AMOUNT} left at ${formatNumber(price)} coins each`

  function handleFavorite(next: boolean) {
    if (favoritePending) return
    setFavoritePending(true)
    toggleFavorite.mutate(
      { material_id: listing.material_id, favorite: next },
      {
        onSettled: () => {
          setFavoritePending(false)
        },
      }
    )
  }

  return (
    <li
      data-slot="listing-row"
      data-listing-id={listing.id}
      data-material-id={listing.material_id}
      data-own={own ? "true" : "false"}
      data-selected={selectable ? "true" : undefined}
      className={cn(
        "rounded-xl border-2 p-1.5 shadow-sm transition-colors",
        selectable
          ? "border-cf-amber/70 bg-cf-frost"
          : "border-cf-oak/25 bg-cf-parchment",
        !interactive && "bg-muted/60",
        className
      )}
    >
      <div className="flex items-start gap-1.5">
        <button
          type="button"
          disabled={!interactive}
          aria-pressed={interactive ? selectable : undefined}
          aria-label={ariaLabel}
          data-slot="listing-select"
          onClick={() => {
            if (interactive) onSelect?.(listing.id)
          }}
          className={cn(
            "flex min-h-11 min-w-0 flex-1 items-start gap-2.5 rounded-lg p-1.5 text-left transition-colors",
            interactive
              ? "cursor-pointer hover:bg-cf-frost focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
              : "cursor-default disabled:opacity-100"
          )}
        >
          <LogoBadge
            logo={listing.material_logo}
            materialId={listing.material_id}
            type={listing.material_type}
            size="md"
            decorative
          />
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 font-pixel text-base leading-tight font-semibold break-words text-foreground">
                {name}
              </span>
              {own ? (
                <span
                  data-slot="listing-own-badge"
                  className="inline-flex items-center rounded-full border border-cf-deepwood/80 bg-cf-deepwood px-2 py-0.5 font-pixel text-[0.6875rem] leading-none font-bold tracking-wide text-cf-parchment uppercase"
                >
                  Your listing
                </span>
              ) : null}
            </span>
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-xs leading-snug font-bold text-muted-foreground">
              <span
                data-slot="listing-type"
                className="inline-flex items-center rounded-full border border-cf-oak/30 bg-cf-parchment px-2 py-0.5 font-pixel text-xs leading-none font-semibold text-foreground"
              >
                {typeLabel}
              </span>
              <span
                data-slot="listing-seller"
                className="inline-flex items-center gap-1"
              >
                <UserIcon aria-hidden="true" className="size-3.5 shrink-0" />
                {seller}
              </span>
              {soldCount > 0 ? (
                <span data-slot="listing-sold">
                  Sold {formatNumber(soldCount)} times
                </span>
              ) : null}
            </span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <CoinAmount value={price} size="sm" label="coins each" />
              <span
                data-slot="listing-amount"
                className="font-pixel text-sm leading-none font-bold text-foreground"
              >
                {formatNumber(amountLeft)} / {MAX_LISTING_AMOUNT} left
              </span>
            </span>
          </span>
          <span className="hidden shrink-0 sm:inline-flex">
            <ContainerPreview
              type={listing.material_type}
              logo={listing.material_logo}
              materialId={listing.material_id}
              size="sm"
              decorative
            />
          </span>
        </button>
        <StarToggle
          pressed={listing.favorite === true}
          pending={favoritePending}
          onPressedChange={handleFavorite}
          disabled={favoritePending}
          aria-label={`Favorite: ${name}`}
          className="mt-0.5"
        />
      </div>
    </li>
  )
}

export default ListingRow
