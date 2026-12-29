/**
 * WorldChestCloseUp — compact anchored popover next to the 3D money chest.
 *
 * Shows the full-precision balance (`CoinAmount size="lg" tone="dark"`),
 * "in your chest" and one short line: empty → "The chest is empty — sell a
 * brew at the stall."; otherwise the Workshop buyer payout note. No backdrop
 * and no separate card — the chest stays visible behind the bubble.
 *
 * The dialog's accessible name carries the balance ("Chest: 480 coins"). The
 * chest opening announcement is owned by HubShell (`chestOpenAnnouncement`),
 * so this close-up does not announce again.
 */
import { useMemo } from "react"
import { CoinsIcon } from "lucide-react"
import { cn } from "cn"

import { CoinAmount } from "@/components/game/CoinAmount"
import {
  chestBalanceValue,
  isChestEmpty,
} from "@/features/hub/stations/chest/ChestPlaque"
import { formatCoins } from "@/lib/format"
import { WORLD_OVERLINE } from "./styles"
import { useWorldAnchors } from "./useWorldAnchors"
import { WorldBackChip } from "./WorldBackChip"
import { WorldPopover } from "./WorldPopover"
import { WorldSpot } from "./WorldSpot"
import { chestPopoverAnchor } from "./worldAnchors"

/** Empty-chest line shown inside the chest popover. */
export const CHEST_EMPTY_LINE =
  "The chest is empty — sell a brew at the stall."
/** Non-empty chest line (Workshop buyer payout rule). */
export const CHEST_ACTIVE_LINE =
  "The Workshop buyer pays for unsold listings after ~20s."

const CHEST_POPOVER_ESTIMATE = { width: 280, height: 190 } as const
const CHEST_POINT = "chest"

export interface WorldChestCloseUpProps {
  /** Live `profile.balance` (full precision, grouped with `,`). */
  balance: number
  onClose: () => void
  /** Reserved for hosts that route "open chest" from other close-ups. */
  onOpenChest?: () => void
}

export function WorldChestCloseUp({ balance, onClose }: WorldChestCloseUpProps) {
  const coins = Math.round(chestBalanceValue(balance))
  const empty = isChestEmpty(balance)
  const points = useMemo(() => ({ [CHEST_POINT]: chestPopoverAnchor() }), [])
  const anchors = useWorldAnchors(points)

  return (
    <div
      data-slot="world-chest-closeup"
      className="pointer-events-none absolute inset-0"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label="Chest closeup"
        onBack={onClose}
      />
      <WorldSpot
        anchors={anchors}
        anchorId={CHEST_POINT}
        placement="center-bottom"
        offset={[0, -10]}
        estimate={CHEST_POPOVER_ESTIMATE}
      >
        <WorldPopover
          title="Chest"
          label={`Chest: ${formatCoins(coins)} coins`}
          closeLabel="Close chest"
          icon={<CoinsIcon aria-hidden="true" className="size-4" />}
          side="bottom"
          focusKey="chest"
          onClose={onClose}
        >
          <div
            data-part="chest-balance"
            className="flex flex-col items-center gap-1.5 py-1 text-center"
          >
            <CoinAmount value={coins} tone="dark" size="lg" label="coins" balance />
            <p className={cn(WORLD_OVERLINE, "text-cf-parchment/70")}>
              in your chest
            </p>
          </div>
          <p
            data-part="chest-copy"
            className="rounded-xl border border-cf-brass/20 bg-cf-deepwood/45 px-2.5 py-2 text-center font-body text-xs leading-snug font-semibold text-cf-parchment/85"
          >
            {empty ? CHEST_EMPTY_LINE : CHEST_ACTIVE_LINE}
          </p>
        </WorldPopover>
      </WorldSpot>
    </div>
  )
}
