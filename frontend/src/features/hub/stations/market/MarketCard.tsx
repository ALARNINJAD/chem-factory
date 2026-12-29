/**
 * Market station card (design 04 §2 C4/C7/C9, §5.5–5.6, §12.4, §16 FE-4g /
 * FE-4h; cozy UX §4.3; FE-4g).
 *
 * Parchment `PixelPanel` that works anywhere in the DOM layer (3D docked card
 * on desktop, bottom Sheet on mobile, 2D Workbench dialog): no Three.js
 * imports, no drag-only actions. It reads server state through the query
 * hooks — `useMarket({ active: open })` (polls every 20 s while the market is
 * open, §5.5), `useInventory()` and `useProfile()` — and owns:
 *
 * - Title bar "Market" with an optional 44 px close button (`onClose`).
 * - Header strip: `Stall spaces: {used} of {total}` (+ free count), an
 *   "Updating…" status while a background refetch keeps the old rows visible
 *   (§12.4), the stall expansion CTA (**Expand stall — {cost}** →
 *   `onOpenUpgrade({ kind: 'market' })`) whenever `market_expansion_cost` is
 *   not `null` (hidden at 20 spaces, C4), and the Workshop buyer note
 *   "Unsold listings are bought by the Workshop after ~20s." (economy v2).
 * - Tabs **Buy** / **Sell** (Base UI `Tabs`: real tab controls, Left/Right
 *   arrows, 44 px targets). Both panels stay mounted (`keepMounted`) so the
 *   Sell draft survives switching tabs. Initial tab + material come from the
 *   game-store layer `{ kind: 'market', tab, materialId?, invoker }` and stay
 *   in sync while the card is open; switching tabs writes the new tab back to
 *   the layer (keeping `invoker` so Esc/close still restores focus to the
 *   market hotspot/plate).
 * - Content: `BuyTab` (listings + `BuyPanel`) and `SellTab` (shelf picker +
 *   sale draft + "Your listings").
 * - States: loading skeleton ("Opening the market…"), market load error with
 *   `RetryButton`, slim "couldn't be refreshed" alert while stale data stays
 *   visible, sell-tab shelves loading skeleton / error retry, and the Buy
 *   tab's empty-market state.
 *
 * Props: `{ onClose?, onOpenUpgrade?, onOpenChest?, onOpenInventory?, open?, className? }`.
 */

import * as React from "react"
import { ExpandIcon, StoreIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { AlertBanner } from "@/components/game/AlertBanner"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { RetryButton } from "@/components/game/RetryButton"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui/tabs"
import { formatNumber } from "@/lib/format"
import { marketSpaceUsage } from "@/lib/market"
import type { UpgradeTarget } from "@/lib/upgrades"
import { useInventory, useMarket, useProfile } from "@/queries/queries"
import { selectLayer, useGameStore } from "@/stores/game.store"
import { BuyTab } from "./BuyTab"
import { SellTab } from "./SellTab"

export type MarketTab = "buy" | "sell"

export interface MarketCardProps {
  /** Renders a 44 px close button in the title bar (cards/sheets own Esc). */
  onClose?: () => void
  /**
   * Opens the upgrade confirm dialog for the stall expansion
   * (`{ kind: 'market' }`). Without it the expand CTAs are not rendered.
   */
  onOpenUpgrade?: (target: UpgradeTarget) => void
  /** Recovery for "Not enough coins" / 409 `insufficient balance` on Buy. */
  onOpenChest?: () => void
  /** Recovery for "Not enough room in your shelves" / 409 `inventory full` on Buy. */
  onOpenInventory?: () => void
  /** Whether the Market layer is open (gates the 20 s market poll). Default `true`. */
  open?: boolean
  /** Extra classes for the outer `PixelPanel`. */
  className?: string
}

const TAB_TRIGGER_CLASSES =
  "min-h-11 flex-1 gap-2 rounded-xl border-2 border-transparent px-3 py-2 font-pixel text-sm leading-none font-bold tracking-wide text-foreground uppercase transition-colors hover:bg-cf-frost/70 hover:text-foreground data-active:border-cf-frame/15 data-active:bg-cf-frost data-active:text-foreground data-active:shadow-sm focus-visible:border-cf-oak focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"

const OUTLINE_BUTTON_CLASSES =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

function MarketSkeleton() {
  return (
    <div
      role="status"
      data-slot="market-loading"
      className="flex flex-col gap-3 p-4 sm:p-5"
    >
      <span className="font-body text-sm font-semibold text-muted-foreground">
        Opening the market…
      </span>
      {[0, 1, 2].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="flex items-center gap-3 rounded-xl border border-cf-oak/25 bg-muted/40 p-3"
        >
          <Skeleton className="size-10 shrink-0 rounded-lg bg-cf-oak/30" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-4 w-2/3 bg-cf-oak/30" />
            <Skeleton className="h-3 w-1/2 bg-cf-oak/30" />
          </div>
        </div>
      ))}
    </div>
  )
}

function SellSkeleton() {
  return (
    <div
      role="status"
      data-slot="sell-loading"
      className="flex flex-col gap-3 p-4 sm:p-5"
    >
      <span className="font-body text-sm font-semibold text-muted-foreground">
        Opening your shelves…
      </span>
      <div aria-hidden="true" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((tile) => (
          <Skeleton key={tile} className="h-14 rounded-lg bg-cf-oak/30" />
        ))}
      </div>
    </div>
  )
}

/**
 * Market overlay card: header with stall spaces + expand CTA, Buy/Sell tabs,
 * `BuyTab` and `SellTab`. Must render under `QueryClientProvider` with an
 * authenticated session (hub layer).
 */
export function MarketCard({
  onClose,
  onOpenUpgrade,
  onOpenChest,
  onOpenInventory,
  open = true,
  className,
}: MarketCardProps) {
  const layer = useGameStore(selectLayer)
  const layerTab: MarketTab | null = layer.kind === "market" ? layer.tab : null
  const layerMaterialId: number | null =
    layer.kind === "market" ? (layer.materialId ?? null) : null

  const [tab, setTab] = React.useState<MarketTab>(layerTab ?? "buy")

  // Sync with the layer when it opens / changes while the card is mounted.
  const [prevLayerTab, setPrevLayerTab] = React.useState<MarketTab | null>(
    layerTab
  )
  if (layerTab !== prevLayerTab) {
    setPrevLayerTab(layerTab)
    if (layerTab !== null && layerTab !== tab) setTab(layerTab)
  }

  const marketQuery = useMarket({ active: open })
  const inventoryQuery = useInventory()
  const profileQuery = useProfile()

  const market = marketQuery.data ?? null
  const inventory = inventoryQuery.data ?? null
  const profile = profileQuery.data ?? null
  const spaces = marketSpaceUsage(market)
  const expansionCost = market?.market_expansion_cost ?? null
  const updating = marketQuery.isFetching && market !== null

  function handleTabChange(value: string | number | null) {
    const next: MarketTab = value === "sell" ? "sell" : "buy"
    if (next === tab) return
    setTab(next)
    const state = useGameStore.getState()
    if (state.layer.kind === "market") {
      // Keep `invoker` and any `materialId` prefill; only the tab changes.
      state.openLayer({ ...state.layer, tab: next })
    }
  }

  function refreshAll() {
    void marketQuery.refetch()
    void inventoryQuery.refetch()
    void profileQuery.refetch()
  }

  let content: React.ReactNode
  if (market === null && marketQuery.isPending) {
    content = <MarketSkeleton />
  } else if (market === null && marketQuery.isError) {
    content = (
      <div className="p-4 sm:p-5">
        <AlertBanner
          tone="error"
          data-slot="market-error"
          title="The workshop lamp flickered. Nothing was lost — try again."
          action={
            <RetryButton
              pending={marketQuery.isFetching}
              onRetry={refreshAll}
            />
          }
        >
          The market couldn&apos;t be loaded. Your other stations still work.
        </AlertBanner>
      </div>
    )
  } else if (market !== null) {
    content = (
      <>
        {marketQuery.isError ? (
          <div className="px-4 pt-4 sm:px-5">
            <AlertBanner
              tone="error"
              data-slot="market-refresh-error"
              title="The market couldn't be refreshed."
              action={
                <RetryButton
                  pending={marketQuery.isFetching}
                  onRetry={() => {
                    void marketQuery.refetch()
                  }}
                />
              }
            >
              Showing the crates we last saw.
            </AlertBanner>
          </div>
        ) : null}

        <Tabs
          value={tab}
          onValueChange={handleTabChange}
          data-slot="market-tabs"
          className="gap-0"
        >
          <TabsList
            aria-label="Market tabs"
            className="h-auto w-full items-stretch gap-1.5 rounded-2xl border border-cf-deepwood/10 bg-cf-oak/15 px-2 py-2"
          >
            <TabsTrigger
              value="buy"
              data-slot="market-tab-buy"
              className={TAB_TRIGGER_CLASSES}
            >
              Buy
            </TabsTrigger>
            <TabsTrigger
              value="sell"
              data-slot="market-tab-sell"
              className={TAB_TRIGGER_CLASSES}
            >
              Sell
            </TabsTrigger>
          </TabsList>

          <TabsContent
            value="buy"
            keepMounted
            data-slot="market-buy-panel"
            className="flex flex-col p-4 outline-none sm:p-5"
          >
            <BuyTab
              market={market}
              profile={profile}
              inventory={inventory}
              onOpenChest={onOpenChest}
              onOpenInventory={onOpenInventory}
              onGoToSell={() => handleTabChange("sell")}
              onRefresh={refreshAll}
              refreshing={marketQuery.isFetching}
            />
          </TabsContent>

          <TabsContent
            value="sell"
            keepMounted
            data-slot="market-sell-panel"
            className="flex flex-col p-4 outline-none sm:p-5"
          >
            {inventory === null && inventoryQuery.isPending ? (
              <SellSkeleton />
            ) : inventory === null && inventoryQuery.isError ? (
              <AlertBanner
                tone="error"
                data-slot="sell-shelves-error"
                title="Your shelves couldn't be loaded."
                action={
                  <RetryButton
                    pending={inventoryQuery.isFetching}
                    onRetry={() => {
                      void inventoryQuery.refetch()
                    }}
                  />
                }
              >
                Your ingredients are out of reach right now. Try again in a
                moment.
              </AlertBanner>
            ) : (
              <SellTab
                market={market}
                inventory={inventory}
                userId={profile?.id ?? 0}
                initialMaterialId={layerMaterialId}
                onOpenUpgrade={onOpenUpgrade}
                onOpenInventory={onOpenInventory}
              />
            )}
          </TabsContent>
        </Tabs>
      </>
    )
  }

  return (
    <PixelPanel
      tone="parchment"
      title="Market"
      titleAs="h2"
      titleIcon={<StoreIcon aria-hidden="true" />}
      titleRight={
        onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close market"
            data-slot="market-close"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/20 bg-cf-deepwood/40 px-2.5 text-cf-parchment transition-colors hover:bg-cf-walnut/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
          >
            <XIcon aria-hidden="true" className="size-5" />
          </button>
        ) : undefined
      }
      bodyClassName="flex flex-col p-0"
      className={cn("w-full max-w-[860px]", className)}
      data-slot="market-card"
      data-tab={tab}
      data-spaces-used={spaces.used}
      data-spaces-total={spaces.total}
    >
      <div
        data-slot="market-header"
        className="flex flex-col gap-1.5 border-b border-cf-deepwood/10 px-3 py-2.5 sm:px-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p
            data-slot="market-spaces"
            className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 font-body text-sm leading-snug font-bold text-foreground"
          >
            <StoreIcon
              aria-hidden="true"
              className="size-4 shrink-0 text-cf-oak"
            />
            <span>
              {market !== null
                ? `Stall spaces: ${spaces.used} of ${spaces.total}`
                : "Stall spaces: …"}
            </span>
            {market !== null ? (
              <span
                data-slot="market-spaces-free"
                className="font-body text-xs font-semibold text-muted-foreground"
              >
                ({spaces.free} free)
              </span>
            ) : null}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {updating ? (
              <span
                role="status"
                data-slot="market-updating"
                className="font-body text-xs font-bold text-muted-foreground"
              >
                Updating…
              </span>
            ) : null}
            {market !== null && expansionCost !== null && onOpenUpgrade ? (
              <PendingButton
                type="button"
                variant="outline"
                icon={<ExpandIcon aria-hidden="true" />}
                aria-label={`Expand stall +10 spaces — ${formatNumber(expansionCost)} coins`}
                onClick={() => onOpenUpgrade({ kind: "market" })}
                className={cn(
                  OUTLINE_BUTTON_CLASSES,
                  "px-3 text-sm normal-case"
                )}
              >
                Expand stall — {formatNumber(expansionCost)}
              </PendingButton>
            ) : null}
          </div>
        </div>
        <p
          data-slot="market-workshop-helper"
          className="font-body text-xs leading-snug font-semibold text-muted-foreground"
        >
          Unsold listings are bought by the Workshop after ~20s.
        </p>
      </div>

      {content}
    </PixelPanel>
  )
}

export default MarketCard
