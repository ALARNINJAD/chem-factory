/**
 * Pickup notices HUD button (design 04 §10.3, §12.4; UX §3.1/§4.3; FE-4k).
 *
 * Top-right wood button that appears only while at least one unacknowledged
 * seller robot event exists: visible label `Pickup notices · {n}` (count in a
 * Brass Gold badge), accessible name `Pickup notices, {n} unread.`, 44 px
 * target. Hidden while loading, on error/empty data and at 0.
 *
 * Data: omit `events` to read the live `useRobotEvents({ visible: true })`
 * query (shares the cache with HubShell / the robot queue); pass `events` to
 * render standalone (tests / previews) without fetching. Clicking calls
 * `onOpen`, else opens `layer = {kind:'notices', invoker:'notices'}`.
 */

import * as React from "react"
import { cn } from "cn"
import { BellRingIcon } from "lucide-react"

import type { RobotEvent } from "@/api/types"
import { useRobotEvents } from "@/queries/queries"
import { useGameStore } from "@/stores/game.store"

export interface NoticesButtonProps {
  /**
   * Robot events override. When provided the live query is skipped; unacked
   * events are counted here (`acknowledged_at == null`).
   */
  events?: readonly RobotEvent[]
  /** Called on click. Default: opens the notices layer via the game store. */
  onOpen?: () => void
  className?: string
}

/** Unacknowledged events (defensive: the endpoint already returns only those). */
export function pendingRobotEvents(
  events: readonly RobotEvent[] | null | undefined
): RobotEvent[] {
  return (events ?? []).filter((event) => event.acknowledged_at == null)
}

interface NoticesButtonViewProps {
  events: readonly RobotEvent[] | null | undefined
  onOpen?: () => void
  className?: string
}

function NoticesButtonView({ events, onOpen, className }: NoticesButtonViewProps) {
  const pending = React.useMemo(() => pendingRobotEvents(events), [events])
  const count = pending.length
  if (count === 0) return null

  function handleClick() {
    if (onOpen) {
      onOpen()
      return
    }
    useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
  }

  return (
    <button
      type="button"
      data-slot="notices-button"
      data-count={count}
      aria-label={`Pickup notices, ${count} unread.`}
      onClick={handleClick}
      className={cn(
        "inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-cf-walnut/40 bg-cf-deepwood px-3 py-2 font-pixel text-sm leading-none font-bold text-cf-parchment shadow-md shadow-black/15 transition-all duration-150 hover:bg-cf-oak active:scale-[0.98]",
        className
      )}
    >
      <BellRingIcon
        aria-hidden="true"
        className="size-5 shrink-0 text-cf-brass"
      />
      <span data-slot="notices-button-label">Pickup notices</span>{" "}
      <span
        aria-hidden="true"
        data-slot="notices-button-badge"
        className="inline-flex min-h-5 min-w-6 items-center justify-center rounded-full border border-cf-walnut/20 bg-cf-brass px-1.5 font-display text-xs leading-none font-semibold text-cf-walnut"
      >
        · {count}
      </span>
    </button>
  )
}

/** Live HUD button: counts unacked events from `useRobotEvents`. */
function ConnectedNoticesButton({
  onOpen,
  className,
}: Omit<NoticesButtonProps, "events">) {
  const query = useRobotEvents({ visible: true })
  return (
    <NoticesButtonView
      events={query.data?.events}
      onOpen={onOpen}
      className={className}
    />
  )
}

/**
 * Pickup notices button. Omit `events` to use the live robot-events query
 * (requires `QueryClientProvider` + session); pass `events` for a standalone
 * button. Renders nothing while no unacknowledged notice exists.
 */
export function NoticesButton({ events, onOpen, className }: NoticesButtonProps) {
  if (events !== undefined) {
    return (
      <NoticesButtonView events={events} onOpen={onOpen} className={className} />
    )
  }
  return <ConnectedNoticesButton onOpen={onOpen} className={className} />
}

export default NoticesButton
