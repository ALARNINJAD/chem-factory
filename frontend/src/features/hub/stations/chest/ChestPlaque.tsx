/**
 * ChestPlaque — DOM balance plaque for the open chest (design 04 §9, §2 C22,
 * HVR §6, UX §4.4/§10; FE-3e).
 *
 * The chest owns money, and only while it is open:
 * - **At rest (`open === false`) this component renders `null`** — no balance
 *   text anywhere in the hub at rest, no coins on the chest (C22). There is
 *   no hidden number in the DOM while closed.
 * - **Open** — a deep-wood pixel plaque (PixelPanel `tone="wood"`: Deep Wood
 *   `#3A2214` surface, 3 px Night Walnut `#241A14` frame, hard stage shadow,
 *   notched corners) docked by the host at the bottom-left of the stage:
 *   `CHEST · [coin] {balance} coins` with the **full-precision** balance
 *   (`CoinAmount` `tone="dark"` `size="lg"`: Brass Gold 700, 24 px numeric,
 *   `1,250` grouping, never K/M compaction) and a 44 px **Close chest**
 *   button. Zero balance still shows `CHEST · 0 coins` plus the empty copy
 *   “The chest is empty.” (UX §10, design 04 §9).
 * - **Announcement** — a polite `role="status"` live region speaks
 *   “Chest open. {n} coins.” exactly once per open (filled after mount so
 *   screen readers announce the newly inserted region). Later balance updates
 *   while open (profile refetch) update the visible plaque immediately and
 *   never re-announce; reopening announces the new balance. Hosts that
 *   announce the opening through the global live region instead can pass
 *   `announce={false}` to avoid a duplicate announcement.
 * - **No lag / no desync** — the number is rendered straight from the
 *   `balance` prop (no animated counter, no local copy): it always equals
 *   `profile.balance`, and a profile refresh while open updates it live.
 *   Offline handling (keep last value + ribbon) belongs to the host.
 *
 * Props: `{ balance, open, onClose?, className?, style?, announce? }`.
 * `onClose` is called by the Close chest button (the host also closes on Esc
 * / dimmed stage and restores focus to the Chest hotspot — FE-3d/FE-3f).
 * `CHEST_EMPTY_COPY` and `chestOpenAnnouncement()` are exported for hosts and
 * tests so the copy has a single source of truth.
 */
import * as React from "react"
import { cn } from "cn"
import { CoinsIcon, XIcon } from "lucide-react"

import { CoinAmount } from "@/components/game/CoinAmount"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { formatCoins, pluralize } from "@/lib/format"

/** Empty-chest copy (UX §10 resolution table, design 04 §9). */
export const CHEST_EMPTY_COPY = "The chest is empty."
/** Accessible name / label of the close button (UX §4.4, HVR §6). */
export const CHEST_CLOSE_LABEL = "Close chest"

/**
 * Normalises a balance for display: non-finite or non-positive values → `0`;
 * positive values keep full precision (formatting rounds halves away from 0).
 */
export function chestBalanceValue(balance: number): number {
  return typeof balance === "number" && Number.isFinite(balance) && balance > 0
    ? balance
    : 0
}

/** True when the plaque displays `0 coins` (anything below 0.5 rounds to 0). */
export function isChestEmpty(balance: number): boolean {
  return chestBalanceValue(balance) < 0.5
}

/**
 * Polite opening announcement (UX §4.4, HVR §6, design 04 §9):
 * `"Chest open. 250 coins."` — `0` → `"Chest open. 0 coins."`, `1` →
 * `"Chest open. 1 coin."`. Full precision with `,` grouping, never compact.
 */
export function chestOpenAnnouncement(balance: number): string {
  const coins = Math.round(chestBalanceValue(balance))
  return `Chest open. ${formatCoins(coins)} ${pluralize(coins, "coin")}.`
}

/**
 * Polite live region that speaks the opening announcement once per open.
 * Mounted only while the plaque is open (the plaque returns `null` at rest),
 * so `useState`'s initializer captures the balance at the moment of opening;
 * later balance updates re-render but keep the captured message. The text is
 * written to the DOM after mount so assistive tech announces the newly
 * inserted live region reliably.
 */
function ChestOpenStatus({
  balance,
  enabled,
}: {
  balance: number
  enabled: boolean
}) {
  const [message] = React.useState(() =>
    enabled ? chestOpenAnnouncement(balance) : ""
  )
  const statusRef = React.useRef<HTMLParagraphElement>(null)

  React.useEffect(() => {
    const node = statusRef.current
    if (!node) return
    node.textContent = message
    return () => {
      node.textContent = ""
    }
  }, [message])

  return (
    <p
      ref={statusRef}
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-slot="chest-plaque-status"
      className="sr-only"
    />
  )
}

/** Props of {@link ChestPlaque}. */
export interface ChestPlaqueProps {
  /** Live `profile.balance` (source of truth; full precision, grouped with `,`). */
  balance: number
  /** Chest layer open. At rest (`false`) the component renders nothing (C22). */
  open: boolean
  /** Close request from the 44 px **Close chest** button. */
  onClose?: () => void
  className?: string
  style?: React.CSSProperties
  /**
   * Speak “Chest open. {n} coins.” once through the plaque's own polite live
   * region (default `true`). Pass `false` only when the host already announces
   * the opening through the global live region, to avoid a duplicate.
   */
  announce?: boolean
}

/**
 * DOM plaque for the open chest: `CHEST · {balance} coins` + empty copy +
 * **Close chest**. Renders `null` while the chest is closed.
 */
export function ChestPlaque({
  balance,
  open,
  onClose,
  className,
  style,
  announce = true,
}: ChestPlaqueProps) {
  // C22: no balance text, no live region and no controls at rest.
  if (!open) return null

  const coins = chestBalanceValue(balance)
  // Whole coins only (balances are integers; `formatCoins` rounds the same way).
  const displayCoins = Math.round(coins)
  const empty = isChestEmpty(coins)

  function handleClose() {
    onClose?.()
  }

  return (
    <PixelPanel
      tone="wood"
      data-slot="chest-plaque"
      data-empty={empty ? "true" : "false"}
      role="group"
      aria-label="Chest"
      style={style}
      className={cn("w-[min(19rem,calc(100vw-1.5rem))] max-w-full", className)}
      bodyClassName="flex flex-col gap-3 p-3 sm:p-4"
    >
      <div
        data-slot="chest-plaque-balance"
        className="flex flex-wrap items-center gap-x-2 gap-y-1"
      >
        <CoinsIcon
          aria-hidden="true"
          focusable="false"
          className="size-5 shrink-0 text-cf-brass"
        />
        <span className="font-pixel text-base leading-none font-semibold tracking-wide text-cf-parchment uppercase">
          CHEST
        </span>{" "}
        <span
          aria-hidden="true"
          className="font-pixel text-base leading-none font-semibold text-cf-parchment"
        >
          ·
        </span>{" "}
        {/* Explicit spaces keep the accessible text “CHEST · 250 coins”. */}
        <CoinAmount value={displayCoins} tone="dark" size="lg" label="coins" balance />
      </div>

      {empty ? (
        <p
          data-slot="chest-plaque-empty"
          className="font-pixel text-base leading-snug font-semibold text-cf-parchment"
        >
          {CHEST_EMPTY_COPY}
        </p>
      ) : null}

      <div className="flex justify-end">
        <PendingButton
          icon={<XIcon aria-hidden="true" focusable="false" />}
          onClick={handleClose}
        >
          {CHEST_CLOSE_LABEL}
        </PendingButton>
      </div>

      <ChestOpenStatus balance={displayCoins} enabled={announce} />
    </PixelPanel>
  )
}

export default ChestPlaque
