/**
 * WorldMarketCloseUp — no-menu close-up interaction for the 3D market stall
 * (BUY display shelf + alchemist's SELL side table).
 *
 * - Root: `pointer-events-none absolute inset-0 overflow-hidden`
 *   (`data-slot="world-market-closeup"`), `WorldBackChip` "Market stall" →
 *   `onClose`, `useWorldEscape(onClose, true)` and the mount announcement
 *   "Market stall closeup.".
 * - Every rendered BUY listing gets a compact dark-glass `WorldTag` pinned
 *   above its 3D vessel (same order/slice as `RealMarketStall`:
 *   `market_list.slice(0, 10)` → `marketBuyItemWorldPositions`), showing the
 *   logo, the unit price and `×{amount}` (+ "Yours" marker on own rows).
 *   Every aggregated SELL material (`aggregateSellTray(slots, 8)` →
 *   `marketSellItemWorldPositions`) gets a tag with the logo, truncated name,
 *   `×{qty}`, its `material_price` (when > 0) and `Listed E/10` when listed.
 * - Clicking a tag opens ONE anchored `WorldPopover` beside that vessel
 *   (`BuyPopover` / `SellPopover` in `marketCloseUpPopovers.tsx`) mirroring
 *   `BuyPanel` / `SellTab` rules, copy, toasts, error mapping and refetch
 *   behaviour; clicking the same tag toggles it closed. Escape inside a
 *   popover closes only the popover (the root's window Escape then closes the
 *   close-up when no popover is open).
 * - `tab` sets the initial focus: tags of the other group are dimmed
 *   (`opacity-50`, still clickable) and clicking any tag switches focus.
 * - `materialId` prefill (from the inventory "Sell at market" action): on
 *   mount and whenever it changes, focus SELL and open that material's sell
 *   popover when it is in the SELL tray; otherwise show a compact anchored
 *   notice over the side table ("You have no {name} to sell." + optional
 *   "Open shelves" → `onOpenInventory`). The prefill is applied once the
 *   shelves are loaded (never on a null inventory).
 * - Empty / loading states are anchored glass pills at the shelf centre
 *   ("The stall is empty — be the first to list a brew.") and the SELL table
 *   centre ("Nothing to sell yet — brew or buy something first.").
 * - Stall expansion (`market_expansion_cost != null`): a ghost tag on the
 *   extension plank ("Expand stall · {cost}") → `onOpenUpgrade({kind:'market'})`.
 *
 * Keyboard order: BUY tags in listing order → SELL tags in tray order →
 * expand tag → notice actions. Every tag is a real `<button>` with a 44 px
 * target on primary controls and the shared brass focus ring.
 */
import { useCallback, useMemo, useState } from "react"
import type { ReactNode } from "react"
import { ExpandIcon, Loader2Icon, PackageOpenIcon } from "lucide-react"
import { cn } from "cn"

import type { InventoryExport, MarketExport, Profile } from "@/api/types"
import { CoinGlyph } from "@/components/game/CoinAmount"
import { LogoBadge } from "@/components/game/LogoBadge"
import { formatNumber } from "@/lib/format"
import { isOwnListing } from "@/lib/market"
import type { UpgradeTarget } from "@/lib/upgrades"
import { truncateLabel } from "./geometry"
import {
  MARKET_ANNOUNCE,
  MARKET_BUY_GROUP_LABEL,
  MARKET_EMPTY_BUY_COPY,
  MARKET_EMPTY_SELL_COPY,
  MARKET_LOADING_BUY_COPY,
  MARKET_LOADING_SELL_COPY,
  MARKET_OPEN_SHELVES_LABEL,
  MARKET_POINTS,
  MARKET_SELL_GROUP_LABEL,
  OWN_LISTING_MARKER,
  SELL_TAG_NAME_MAX,
  buildMarketPoints,
  buyPopoverPointId,
  buyTagAriaLabel,
  buyTagCaption,
  buyTagPointId,
  expandTagAriaLabel,
  expandTagLabel,
  listingName,
  listingUnitPrice,
  marketBuyListings,
  marketSellTray,
  materialNameFor,
  noStockNoticeCopy,
  ownListingAmount,
  positiveId,
  resolveExpansionCost,
  sellPopoverPointId,
  sellTagAriaLabel,
  sellTagCaption,
  sellTagPointId,
  sellTrayView,
  type MarketFocus,
  type MarketPopoverState,
} from "./marketCloseUpModel"
import { BuyPopover, SellPopover } from "./marketCloseUpPopovers"
import { WORLD_PANEL } from "./styles"
import { useWorldAnchors } from "./useWorldAnchors"
import { useWorldAnnounce } from "./useWorldAnnounce"
import { useWorldEscape } from "./useWorldEscape"
import { WorldBackChip } from "./WorldBackChip"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"

/** Fallback content boxes for viewport clamping before layout (and in jsdom). */
const BUY_TAG_ESTIMATE = { width: 150, height: 40 } as const
const SELL_TAG_ESTIMATE = { width: 170, height: 40 } as const
const BUY_POPOVER_ESTIMATE = { width: 280, height: 360 } as const
const SELL_POPOVER_ESTIMATE = { width: 280, height: 400 } as const
const NOTICE_ESTIMATE = { width: 260, height: 48 } as const
const NOTICE_CLUSTER_ESTIMATE = { width: 260, height: 100 } as const
const EXPAND_TAG_ESTIMATE = { width: 170, height: 40 } as const
/** Pixel gap between a vessel's popover anchor and the bubble edge. */
const BUY_POPOVER_OFFSET = [26, 0] as const
const SELL_POPOVER_OFFSET = [-26, 0] as const

export interface WorldMarketCloseUpProps {
  /** Initial focus / prefill mode from the market layer. */
  tab: "buy" | "sell"
  /** SELL prefill (from inventory "Sell at market"). */
  materialId?: number
  /** Market export; `null` lists are treated as empty, `null` market as loading. */
  market: MarketExport | null | undefined
  /** Inventory export; `null`/`undefined` is treated as shelves still loading. */
  inventory: InventoryExport | null | undefined
  /** Profile snapshot: balance (purse) + user id (own listings). */
  profile: Profile | null
  /** Closes the close-up (`closeLayer()`). */
  onClose: () => void
  /** Opens the Upgrade dialog (stall expansion → `{kind:'market'}`). */
  onOpenUpgrade: (target: UpgradeTarget) => void
  /** BUY recovery: "Open chest" (insufficient coins). */
  onOpenChest?: () => void
  /** BUY / SELL recovery: "Open inventory" / "Open shelves". */
  onOpenInventory?: () => void
}

function MarketNoticePill({
  part,
  loading = false,
  children,
}: {
  part: string
  loading?: boolean
  children: ReactNode
}) {
  return (
    <span
      data-part={part}
      role="status"
      className={cn(
        WORLD_PANEL,
        "inline-flex min-h-11 max-w-[min(280px,calc(100vw-24px))] items-center gap-2 px-3.5 py-2 text-center font-body text-sm leading-snug font-semibold",
        loading && "animate-pulse motion-reduce:animate-none"
      )}
    >
      {loading ? (
        <Loader2Icon
          aria-hidden="true"
          className="size-4 shrink-0 animate-spin"
        />
      ) : null}
      {children}
    </span>
  )
}

function OpenShelvesTag({ onOpenInventory }: { onOpenInventory?: () => void }) {
  if (!onOpenInventory) return null
  return (
    <WorldTag
      data-part="market-open-shelves"
      tone="default"
      size="sm"
      icon={<PackageOpenIcon aria-hidden="true" className="size-4" />}
      label={MARKET_OPEN_SHELVES_LABEL}
      onClick={onOpenInventory}
      className="min-h-11"
    />
  )
}

export function WorldMarketCloseUp({
  tab,
  materialId,
  market,
  inventory,
  profile,
  onClose,
  onOpenUpgrade,
  onOpenChest,
  onOpenInventory,
}: WorldMarketCloseUpProps) {
  const userId = profile?.id ?? null
  const balance = profile?.balance ?? 0
  const marketLoaded = market != null
  const inventoryLoaded = inventory != null

  // Scene-identical ordering (see marketCloseUpModel).
  const listings = useMemo(() => marketBuyListings(market), [market])
  const slots = inventory?.slots ?? null
  const tray = useMemo(() => marketSellTray(inventory), [inventory])
  const sellViews = useMemo(
    () => tray.map((item) => sellTrayView(item, slots)),
    [tray, slots]
  )
  const expansionCost = resolveExpansionCost(marketLoaded ? market : null)

  const points = useMemo(
    () => buildMarketPoints(listings.length, sellViews.length),
    [listings.length, sellViews.length]
  )
  const anchors = useWorldAnchors(points)

  useWorldAnnounce(MARKET_ANNOUNCE)
  useWorldEscape(onClose, true)

  const incomingPrefill = positiveId(materialId)

  const [focus, setFocus] = useState<MarketFocus>(() =>
    incomingPrefill !== null ? "sell" : tab
  )
  const [prevTab, setPrevTab] = useState<MarketFocus>(tab)
  if (tab !== prevTab) {
    setPrevTab(tab)
    setFocus(tab)
  }

  const [popover, setPopover] = useState<MarketPopoverState>(() =>
    incomingPrefill !== null &&
    tray.some((item) => item.materialId === incomingPrefill)
      ? { kind: "sell", materialId: incomingPrefill }
      : null
  )
  const [missingId, setMissingId] = useState<number | null>(() =>
    incomingPrefill !== null &&
    inventoryLoaded &&
    !tray.some((item) => item.materialId === incomingPrefill)
      ? incomingPrefill
      : null
  )

  // Apply each new materialId prop value once, as soon as the shelves are
  // loaded (render-phase adjustment, same pattern as SellTab's prefill):
  // focus SELL + open the material's popover, or show the no-stock notice.
  // A repeated prop value never re-opens a popover the player closed, and a
  // prefill arriving while `inventory` is null waits for the shelves.
  const [prefillSync, setPrefillSync] = useState(() => ({
    seenId: incomingPrefill,
    seq: 0,
    appliedSeq: incomingPrefill !== null && inventoryLoaded ? 0 : -1,
  }))
  if (prefillSync.seenId !== incomingPrefill) {
    setPrefillSync({
      seenId: incomingPrefill,
      seq: prefillSync.seq + 1,
      appliedSeq: prefillSync.appliedSeq,
    })
  } else if (
    prefillSync.seenId !== null &&
    inventoryLoaded &&
    prefillSync.appliedSeq !== prefillSync.seq
  ) {
    const prefillTarget = prefillSync.seenId
    setPrefillSync({ ...prefillSync, appliedSeq: prefillSync.seq })
    setFocus("sell")
    if (tray.some((item) => item.materialId === prefillTarget)) {
      setMissingId(null)
      setPopover({ kind: "sell", materialId: prefillTarget })
    } else {
      setPopover(null)
      setMissingId(prefillTarget)
    }
  }

  const activeBuyIndex =
    popover?.kind === "buy"
      ? listings.findIndex((row) => row.id === popover.marketId)
      : -1
  const activeBuy = activeBuyIndex >= 0 ? listings[activeBuyIndex] : null
  const activeSellIndex =
    popover?.kind === "sell"
      ? sellViews.findIndex((view) => view.materialId === popover.materialId)
      : -1
  const activeSell = activeSellIndex >= 0 ? sellViews[activeSellIndex] : null

  // A popover whose vessel vanished (listing removed, tray changed, shelves
  // reloading) closes in place instead of lingering or reopening later.
  if (
    popover !== null &&
    (popover.kind === "buy" ? activeBuy === null : activeSell === null)
  ) {
    setPopover(null)
  }

  const closePopover = useCallback(() => setPopover(null), [])

  const toggleBuy = useCallback((listingId: number) => {
    setFocus("buy")
    setMissingId(null)
    setPopover((current) =>
      current?.kind === "buy" && current.marketId === listingId
        ? null
        : { kind: "buy", marketId: listingId }
    )
  }, [])

  const toggleSell = useCallback((sellMaterialId: number) => {
    setFocus("sell")
    setMissingId(null)
    setPopover((current) =>
      current?.kind === "sell" && current.materialId === sellMaterialId
        ? null
        : { kind: "sell", materialId: sellMaterialId }
    )
  }, [])

  const missingVisible =
    missingId !== null &&
    inventoryLoaded &&
    !sellViews.some((view) => view.materialId === missingId)
  const missingCopy = missingVisible
    ? noStockNoticeCopy(materialNameFor(slots, market, userId, missingId))
    : null

  return (
    <div
      data-slot="world-market-closeup"
      data-focus={focus}
      data-state={marketLoaded && inventoryLoaded ? "open" : "loading"}
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label="Market stall"
        onBack={onClose}
      />

      {/* BUY shelf: one tag per listing vessel, in scene order. */}
      <div
        role="group"
        aria-label={MARKET_BUY_GROUP_LABEL}
        className="pointer-events-none absolute inset-0"
      >
        {listings.map((listing, index) => {
          const own = isOwnListing(listing, userId)
          const selected = activeBuy?.id === listing.id
          const dimmed = focus !== "buy" && !selected
          return (
            <WorldSpot
              key={`buy-${listing.id}`}
              anchors={anchors}
              anchorId={buyTagPointId(index)}
              placement="center-bottom"
              estimate={BUY_TAG_ESTIMATE}
            >
              <WorldTag
                data-part="market-buy-tag"
                data-listing-id={listing.id}
                data-index={index}
                data-own={own ? "true" : undefined}
                data-dimmed={dimmed ? "true" : undefined}
                icon={
                  <LogoBadge
                    logo={listing.material_logo}
                    materialId={listing.material_id}
                    type={listing.material_type || null}
                    size="sm"
                    decorative
                  />
                }
                label={
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <CoinGlyph className="size-3.5" />
                    {formatNumber(listingUnitPrice(listing))}
                  </span>
                }
                caption={buyTagCaption(listing)}
                badge={
                  own ? (
                    <span
                      data-part="own-marker"
                      className="rounded-full border border-cf-brass/45 bg-cf-deepwood/85 px-1.5 py-0.5 font-body text-[10px] leading-none font-bold text-cf-amber"
                    >
                      {OWN_LISTING_MARKER}
                    </span>
                  ) : undefined
                }
                tone={selected ? "selected" : own ? "ghost" : "default"}
                size="sm"
                pressed={selected}
                aria-label={buyTagAriaLabel(listing, userId)}
                title={listingName(listing)}
                onClick={() => toggleBuy(listing.id)}
                className={cn(dimmed && "opacity-50")}
              />
            </WorldSpot>
          )
        })}
      </div>

      {/* SELL table: one tag per aggregated tray vessel, in scene order. */}
      <div
        role="group"
        aria-label={MARKET_SELL_GROUP_LABEL}
        className="pointer-events-none absolute inset-0"
      >
        {sellViews.map((view, index) => {
          const listed = ownListingAmount(market, userId, view.materialId)
          const selected = activeSell?.materialId === view.materialId
          const dimmed = focus !== "sell" && !selected
          return (
            <WorldSpot
              key={`sell-${view.materialId}`}
              anchors={anchors}
              anchorId={sellTagPointId(index)}
              placement="center-bottom"
              estimate={SELL_TAG_ESTIMATE}
            >
              <WorldTag
                data-part="market-sell-tag"
                data-material-id={view.materialId}
                data-index={index}
                data-listed={listed}
                data-dimmed={dimmed ? "true" : undefined}
                icon={
                  <LogoBadge
                    logo={view.logo}
                    materialId={view.materialId}
                    type={view.type || null}
                    size="sm"
                    decorative
                  />
                }
                label={truncateLabel(view.name, SELL_TAG_NAME_MAX)}
                caption={sellTagCaption(view, listed)}
                tone={selected ? "selected" : "default"}
                size="sm"
                pressed={selected}
                aria-label={sellTagAriaLabel(view, listed)}
                title={view.name}
                onClick={() => toggleSell(view.materialId)}
                className={cn(dimmed && "opacity-50")}
              />
            </WorldSpot>
          )
        })}
      </div>

      {/* Stall expansion plank → opens the Upgrade dialog for the stall. */}
      {expansionCost !== null ? (
        <div
          role="group"
          aria-label="Stall expansion"
          className="pointer-events-none absolute inset-0"
        >
          <WorldSpot
            anchors={anchors}
            anchorId={MARKET_POINTS.plank}
            placement="center-bottom"
            estimate={EXPAND_TAG_ESTIMATE}
          >
            <WorldTag
              data-part="market-expand-tag"
              data-expansion-cost={expansionCost}
              tone="ghost"
              size="sm"
              icon={<ExpandIcon aria-hidden="true" className="size-4" />}
              label={expandTagLabel(expansionCost)}
              aria-label={expandTagAriaLabel(expansionCost)}
              title={expandTagAriaLabel(expansionCost)}
              onClick={() => onOpenUpgrade({ kind: "market" })}
            />
          </WorldSpot>
        </div>
      ) : null}

      {/* Empty / loading notices (non-interactive glass pills + Open shelves). */}
      {!marketLoaded ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MARKET_POINTS.shelf}
          placement="center"
          estimate={NOTICE_ESTIMATE}
        >
          <MarketNoticePill part="market-buy-loading" loading>
            {MARKET_LOADING_BUY_COPY}
          </MarketNoticePill>
        </WorldSpot>
      ) : listings.length === 0 ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MARKET_POINTS.shelf}
          placement="center"
          estimate={NOTICE_ESTIMATE}
        >
          <MarketNoticePill part="market-buy-empty">
            {MARKET_EMPTY_BUY_COPY}
          </MarketNoticePill>
        </WorldSpot>
      ) : null}

      {!inventoryLoaded ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MARKET_POINTS.sellTable}
          placement="center"
          estimate={NOTICE_ESTIMATE}
        >
          <MarketNoticePill part="market-sell-loading" loading>
            {MARKET_LOADING_SELL_COPY}
          </MarketNoticePill>
        </WorldSpot>
      ) : missingVisible && missingCopy !== null ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MARKET_POINTS.sellTable}
          placement="center"
          estimate={NOTICE_CLUSTER_ESTIMATE}
        >
          <div
            data-part="market-no-stock"
            role="group"
            aria-label="Sell table notice"
            className="flex max-w-[min(300px,calc(100vw-24px))] flex-col items-center gap-2"
          >
            <MarketNoticePill part="market-no-stock-copy">
              {missingCopy}
            </MarketNoticePill>
            <OpenShelvesTag onOpenInventory={onOpenInventory} />
          </div>
        </WorldSpot>
      ) : sellViews.length === 0 ? (
        <WorldSpot
          anchors={anchors}
          anchorId={MARKET_POINTS.sellTable}
          placement="center"
          estimate={NOTICE_CLUSTER_ESTIMATE}
        >
          <div
            data-part="market-sell-empty"
            role="group"
            aria-label="Sell table notice"
            className="flex max-w-[min(300px,calc(100vw-24px))] flex-col items-center gap-2"
          >
            <MarketNoticePill part="market-sell-empty-copy">
              {MARKET_EMPTY_SELL_COPY}
            </MarketNoticePill>
            <OpenShelvesTag onOpenInventory={onOpenInventory} />
          </div>
        </WorldSpot>
      ) : null}

      {/* One anchored popover at a time, beside the selected vessel. */}
      {activeBuy ? (
        <WorldSpot
          key={`buy-pop-${activeBuy.id}`}
          anchors={anchors}
          anchorId={buyPopoverPointId(activeBuyIndex)}
          placement="right"
          offset={BUY_POPOVER_OFFSET}
          estimate={BUY_POPOVER_ESTIMATE}
          className="z-20"
        >
          <BuyPopover
            key={activeBuy.id}
            listing={activeBuy}
            userId={userId}
            balance={balance}
            inventorySlots={slots}
            focusKey={activeBuy.id}
            onClose={closePopover}
            onOpenChest={onOpenChest}
            onOpenInventory={onOpenInventory}
          />
        </WorldSpot>
      ) : activeSell ? (
        <WorldSpot
          key={`sell-pop-${activeSell.materialId}`}
          anchors={anchors}
          anchorId={sellPopoverPointId(activeSellIndex)}
          placement="left"
          offset={SELL_POPOVER_OFFSET}
          estimate={SELL_POPOVER_ESTIMATE}
          className="z-20"
        >
          <SellPopover
            key={activeSell.materialId}
            material={activeSell}
            market={market}
            inventorySlots={slots}
            userId={userId}
            focusKey={activeSell.materialId}
            onClose={closePopover}
            onOpenUpgrade={onOpenUpgrade}
          />
        </WorldSpot>
      ) : null}
    </div>
  )
}

export default WorldMarketCloseUp
