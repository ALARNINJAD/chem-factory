/**
 * Compact 2D "robot lane" strip (design 04 §10.3, §13.3, FE-2i; cozy UX §3.3,
 * §5 "2D fallback", §9 A7).
 *
 * There is no robot travel in the 2D workshop: pending seller pickups are
 * surfaced as text with one 44 px **Open notices** button that opens the
 * shared `NoticePanel` (where every notice still requires **Got it** and acks
 * through `PATCH /robot-events/:id/ack`). No animation, no `three` /
 * `@react-three/*` / rapier imports.
 *
 * - Hidden while the live query is loading or when no unacknowledged event
 *   exists.
 * - The status line is a polite live region (`role="status"`,
 *   `aria-live="polite"`); the button sits outside it so focus and names stay
 *   stable (same pattern as `OfflineRibbon`).
 * - Omit `events` to read the live `useRobotEvents({ visible: true })` query
 *   (same cache entry as the hub); pass `events` to render a standalone copy
 *   or to reuse the caller's observer (Workbench2D).
 */

import { cn } from "cn"
import { BellRingIcon, BotIcon } from "lucide-react"

import type { RobotEvent } from "@/api/types"
import { pluralize } from "@/lib/format"
import { pendingRobotEvents } from "@/features/hub/stations/player/NoticesButton"
import { useRobotEvents } from "@/queries/queries"
import { useGameStore } from "@/stores/game.store"

export interface RobotLaneStatusProps {
  /**
   * Robot events override. When provided the live query is skipped; only
   * unacknowledged events (`acknowledged_at == null`) are counted.
   */
  events?: readonly RobotEvent[]
  /** Loading state for the live query (ignored with an `events` override). */
  loading?: boolean
  /**
   * Opens the pickup notices panel. Default: opens
   * `layer = {kind:'notices', invoker:'notices'}` through the game store.
   */
  onOpenNotices?: () => void
  className?: string
}

interface RobotLaneStatusViewProps {
  events: readonly RobotEvent[] | null | undefined
  loading?: boolean
  onOpenNotices?: () => void
  className?: string
}

function RobotLaneStatusView({
  events,
  loading = false,
  onOpenNotices,
  className,
}: RobotLaneStatusViewProps) {
  const pending = pendingRobotEvents(events)
  const count = pending.length
  if (loading || count === 0) return null

  function handleOpen() {
    if (onOpenNotices) {
      onOpenNotices()
      return
    }
    useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
  }

  return (
    <section
      data-slot="robot-lane-status"
      data-count={count}
      aria-label="Robot lane"
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-cf-walnut/50 bg-cf-deepwood px-3 py-2.5 text-cf-parchment shadow-md shadow-black/20",
        className
      )}
    >
      <span
        aria-hidden="true"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-cf-parchment/15 bg-cf-oak text-cf-brass"
      >
        <BotIcon aria-hidden="true" className="size-5" />
      </span>
      <p
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-slot="robot-lane-text"
        className="shrink-0 font-pixel text-sm leading-snug font-bold text-cf-parchment"
      >
        Robot pickup pending · {count}
      </p>
      <p className="min-w-0 flex-1 font-body text-sm leading-snug font-semibold text-cf-parchment/80">
        {count === 1
          ? "1 crate is waiting at the stall."
          : `${count} crates are waiting at the stall.`}
      </p>
      <button
        type="button"
        data-slot="robot-lane-open"
        aria-label={`Open notices (${count} pickup ${pluralize(count, "notice")})`}
        onClick={handleOpen}
        className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-cf-frame/20 bg-cf-amber px-3 py-2 font-pixel text-sm leading-none font-bold text-cf-walnut shadow-sm transition-all duration-150 hover:bg-cf-brass focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion active:scale-[0.98]"
      >
        <BellRingIcon aria-hidden="true" className="size-4 shrink-0" />
        <span>Open notices</span>
      </button>
    </section>
  )
}

/** Live strip: reads `useRobotEvents` and stays hidden until a pickup is pending. */
function ConnectedRobotLaneStatus(
  props: Omit<RobotLaneStatusProps, "events" | "loading">
) {
  const query = useRobotEvents({ visible: true })
  return (
    <RobotLaneStatusView
      {...props}
      events={query.data?.events}
      loading={query.isPending}
    />
  )
}

/**
 * 2D robot lane strip. Omit `events` to use the live robot-events query
 * (requires `QueryClientProvider` + session); pass `events` for a standalone
 * strip. Renders nothing while loading or when no unacknowledged pickup
 * exists.
 */
export function RobotLaneStatus({
  events,
  loading,
  ...props
}: RobotLaneStatusProps) {
  if (events !== undefined) {
    return <RobotLaneStatusView {...props} events={events} loading={loading} />
  }
  return <ConnectedRobotLaneStatus {...props} />
}

export default RobotLaneStatus
