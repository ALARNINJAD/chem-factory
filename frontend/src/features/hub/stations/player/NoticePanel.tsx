/**
 * Pickup notices panel (design 04 §10.3, §2 C12, §5.6; UX §4.3C/§6.2; FE-4k).
 *
 * Parchment PixelPanel with the oak "Pickup notices" title bar, listing every
 * pending seller robot event in FIFO order (id ascending). Each notice shows
 * the sold crate art (`ContainerPreview` + robot badge), the copy
 *
 *   Sold out! Your {material_name} crate is on its way. +{coins} coins are in
 *   your chest.
 *
 * where `coins = amount * price` (always shown, C12), a small amount × price
 * line with the received time, one 44 px **Got it** button and (on failure) an
 * inline `AlertBanner`.
 *
 * Acknowledgement: `useAckRobotEvent` (PATCH `/robot-events/:id/ack`; 404 is
 * treated as success by the hook and removes the notice from the cache). On
 * success the id is also removed from the local list, `robotRemove(id)` stops
 * the robot / remembers it, `onDismissed(id)` fires, and focus moves to the
 * next enabled **Got it** or the Close button. The mutation is never fired
 * twice: all buttons disable while one ack is in flight and a ref guard
 * rejects re-entrant clicks.
 *
 * Disabling: **Got it** shows "Collecting…" and is disabled while a robot
 * walk is in progress (`gameStore.robot.playingId !== null`) or the event is
 * locked. The host (FE-4l robot queue / LayerStack) passes `canDismiss(id)` to
 * decide per notice (e.g. lock queued events until their own walk ends); the
 * event currently being walked is always locked. Without `canDismiss` every
 * notice is locked while `playingId !== null`.
 *
 * Copy + announcements: the host announces "Pickup notice cleared." from
 * `onDismissed` (the single polite live region lives in HubShell/a11y).
 * `onClose` closes the panel; without it the store's `closeLayer()` runs while
 * the notices layer is open.
 */

import * as React from "react"
import { cn } from "cn"
import { BellRingIcon, BotIcon, CheckIcon, XIcon } from "lucide-react"

import { AlertBanner } from "@/components/game/AlertBanner"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { isApiError } from "@/api/errors"
import type { RobotEvent } from "@/api/types"
import { formatCoins, formatNumber } from "@/lib/format"
import { useRobotEvents } from "@/queries/queries"
import { useAckRobotEvent } from "@/queries/mutations/social"
import { useGameStore } from "@/stores/game.store"

/** Inline error copy for a failed acknowledgement (design 04 §10.3). */
export const NOTICE_ACK_ERROR_COPY =
  "The robot couldn't dismiss that notice. Try again."
/** Canonical 500 copy reused when the notices list itself cannot load. */
export const NOTICE_LOAD_ERROR_COPY =
  "The workshop lamp flickered. Nothing was lost — try again."

const SECONDARY_BUTTON_CLASS =
  "border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"

const NOTICE_TIME = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
})

/** `coins = amount * price` for one pickup notice (C12). */
export function noticeCoins(
  event: Pick<RobotEvent, "amount" | "price">
): number {
  return event.amount * event.price
}

/** Exact notice sentence with `amount * price` coins (C12, §10.3). */
export function noticeCopy(
  event: Pick<RobotEvent, "material_name" | "amount" | "price">
): string {
  return `Sold out! Your ${event.material_name} crate is on its way. +${formatCoins(noticeCoins(event))} coins are in your chest.`
}

function formatNoticeTime(iso: string): string | null {
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? NOTICE_TIME.format(ms) : null
}

export interface NoticePanelProps {
  /**
   * Robot events override. When omitted the panel reads the live
   * `useRobotEvents({ visible: true })` query; acknowledged events are never
   * listed and the rest are sorted FIFO by id.
   */
  events?: readonly RobotEvent[]
  /**
   * Whether one notice may be acknowledged right now (robot walk finished,
   * not queued/playing). Return `false` to show "Collecting…" disabled.
   * Default: locked while `gameStore.robot.playingId !== null` (any robot
   * walk in progress). The event with `playingId === id` is always locked.
   */
  canDismiss?: (id: number) => boolean
  /** Fired after an acknowledgement succeeds (including 404 = already gone). */
  onDismissed?: (id: number) => void
  /** Close request (✕ or Close). Default: `closeLayer()` if notices are open. */
  onClose?: () => void
  className?: string
}

interface NoticePanelViewProps extends Omit<NoticePanelProps, "events"> {
  events: readonly RobotEvent[] | null | undefined
  loading?: boolean
  failed?: boolean
  onRetry?: () => void
}

function NoticePanelView({
  events,
  loading = false,
  failed = false,
  onRetry,
  canDismiss,
  onDismissed,
  onClose,
  className,
}: NoticePanelViewProps) {
  const ackRobotEvent = useAckRobotEvent()
  const playingId = useGameStore((state) => state.robot.playingId)
  const [pendingId, setPendingId] = React.useState<number | null>(null)
  const [errorId, setErrorId] = React.useState<number | null>(null)
  const [dismissedIds, setDismissedIds] = React.useState<ReadonlySet<number>>(
    () => new Set<number>()
  )
  const inFlightRef = React.useRef<number | null>(null)
  const pendingFocusRef = React.useRef<number | "close" | null>(null)
  const gotItRefs = React.useRef<Map<number, HTMLButtonElement | null>>(
    new Map()
  )
  const headerCloseRef = React.useRef<HTMLButtonElement | null>(null)
  const footerCloseRef = React.useRef<HTMLButtonElement | null>(null)
  const emptyCloseRef = React.useRef<HTMLButtonElement | null>(null)
  const baseId = React.useId()

  const notices = React.useMemo(
    () =>
      (events ?? [])
        .filter(
          (event) =>
            event.acknowledged_at == null && !dismissedIds.has(event.id)
        )
        .sort((a, b) => a.id - b.id),
    [events, dismissedIds]
  )

  // Move focus after a successful ack once the list has re-rendered. No state
  // is written here — the ref is set by the click handler.
  React.useEffect(() => {
    const target = pendingFocusRef.current
    if (target === null || pendingId !== null) return
    pendingFocusRef.current = null
    if (target === "close") {
      const closeButton =
        emptyCloseRef.current ?? footerCloseRef.current ?? headerCloseRef.current
      closeButton?.focus()
    } else {
      gotItRefs.current.get(target)?.focus()
    }
  }, [notices, pendingId])

  // While a robot walk is in progress (`playingId !== null`) the default is to
  // lock every Got it until the walk ends. The host's `canDismiss(id)` refines
  // that per notice (e.g. lock only queued/not-yet-walked events); the event
  // currently being walked is always locked.
  function isLocked(id: number): boolean {
    if (playingId === id) return true
    return canDismiss ? !canDismiss(id) : playingId !== null
  }

  function isDismissable(id: number): boolean {
    if (playingId === id) return false
    return canDismiss ? canDismiss(id) : playingId === null
  }

  function handleClose() {
    if (onClose) {
      onClose()
      return
    }
    const store = useGameStore.getState()
    if (store.layer.kind === "notices") store.closeLayer()
  }

  async function handleDismiss(event: RobotEvent) {
    // Belt and braces against double acks: synchronous ref guard + disabled UI.
    if (inFlightRef.current !== null || pendingId !== null) return
    if (isLocked(event.id)) return
    inFlightRef.current = event.id
    setErrorId(null)
    setPendingId(event.id)
    try {
      await ackRobotEvent.mutateAsync(event.id)
      useGameStore.getState().robotRemove(event.id)
      const remaining = notices.filter((notice) => notice.id !== event.id)
      const nextEnabled = remaining.find((notice) =>
        isDismissable(notice.id)
      )
      pendingFocusRef.current = nextEnabled ? nextEnabled.id : "close"
      setDismissedIds((previous) => {
        const next = new Set(previous)
        next.add(event.id)
        return next
      })
      onDismissed?.(event.id)
    } catch (error) {
      // 401 is handled by the HTTP layer (session expiry redirect); keep the
      // notice without a misleading "try again" message.
      if (!(isApiError(error) && error.status === 401)) {
        setErrorId(event.id)
      }
    } finally {
      inFlightRef.current = null
      setPendingId(null)
    }
  }

  const showLoading = loading && notices.length === 0
  const showFailed = !showLoading && failed && notices.length === 0
  const showEmpty = !showLoading && !showFailed && notices.length === 0

  const headerClose = (
    <button
      ref={headerCloseRef}
      type="button"
      data-slot="notice-panel-close"
      aria-label="Close notices"
      onClick={handleClose}
      className="-my-2.5 -mr-3 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-cf-parchment/15 px-3 text-cf-parchment transition-colors hover:bg-cf-walnut/30"
    >
      <XIcon aria-hidden="true" className="size-4" />
    </button>
  )

  return (
    <PixelPanel
      tone="parchment"
      data-slot="notice-panel"
      data-count={notices.length}
      title="Pickup notices"
      titleAs="h2"
      titleIcon={<BellRingIcon aria-hidden="true" />}
      titleRight={headerClose}
      bodyClassName="flex flex-col gap-4 p-4 sm:p-5"
      className={cn("w-full max-w-xl", className)}
    >
      {showLoading ? (
        <p
          role="status"
          data-slot="notices-loading"
          className="rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center font-pixel text-base font-semibold text-foreground"
        >
          Checking for pickups…
        </p>
      ) : showFailed ? (
        <>
          <AlertBanner
            data-slot="notices-load-error"
            tone="error"
            title="Pickups couldn't load"
            action={
              onRetry ? (
                <PendingButton
                  variant="outline"
                  className={SECONDARY_BUTTON_CLASS}
                  onClick={onRetry}
                >
                  Try again
                </PendingButton>
              ) : undefined
            }
          >
            {NOTICE_LOAD_ERROR_COPY}
          </AlertBanner>
          <div className="flex justify-end">
            <PendingButton
              ref={footerCloseRef}
              variant="outline"
              className={SECONDARY_BUTTON_CLASS}
              onClick={handleClose}
            >
              Close
            </PendingButton>
          </div>
        </>
      ) : showEmpty ? (
        <div
          data-slot="notices-empty"
          className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
          >
            <BotIcon aria-hidden="true" className="size-7" />
          </span>
          <p className="font-pixel text-lg leading-snug font-semibold text-foreground">
            No pickups right now.
          </p>
          <PendingButton
            ref={emptyCloseRef}
            variant="outline"
            className={SECONDARY_BUTTON_CLASS}
            onClick={handleClose}
          >
            Close
          </PendingButton>
        </div>
      ) : (
        <>
          <ol
            aria-label="Pickup notices awaiting pickup"
            className="flex flex-col gap-3"
          >
            {notices.map((event) => {
              const coins = noticeCoins(event)
              const copyId = `${baseId}-notice-${event.id}`
              const isPending = pendingId === event.id
              const locked = isLocked(event.id)
              const disabled = pendingId !== null || locked
              const received = formatNoticeTime(event.created_at)
              const label = isPending
                ? "Dismissing…"
                : locked
                  ? "Collecting…"
                  : "Got it"
              return (
                <li
                  key={event.id}
                  data-slot="notice-item"
                  data-event-id={event.id}
                  data-locked={locked ? "true" : undefined}
                  className="flex flex-col gap-3 rounded-xl border border-cf-oak/30 bg-muted/60 p-3 shadow-sm"
                >
                  <div className="flex items-start gap-3">
                    <span
                      aria-hidden="true"
                      data-slot="notice-art"
                      className="relative inline-flex shrink-0 items-center justify-center rounded-xl border border-cf-deepwood/15 bg-cf-parchment p-1.5"
                    >
                      <ContainerPreview
                        type={event.material_type}
                        logo={event.material_logo}
                        materialId={event.material_id}
                        size="md"
                        decorative
                      />
                      <span className="absolute -right-2 -bottom-2 inline-flex size-6 items-center justify-center rounded-full border border-cf-walnut/40 bg-cf-deepwood text-cf-brass">
                        <BotIcon className="size-3.5" />
                      </span>
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <p
                        id={copyId}
                        data-slot="notice-copy"
                        className="font-body text-base leading-relaxed font-bold break-words text-foreground"
                      >
                        Sold out! Your {event.material_name} crate is on its
                        way. +{formatCoins(coins)} coins are in your chest.
                      </p>
                      <p
                        data-slot="notice-meta"
                        className="font-pixel text-xs leading-snug font-semibold text-muted-foreground"
                      >
                        {formatNumber(event.amount)} ×{" "}
                        {formatNumber(event.price)} coins each
                        {received !== null ? (
                          <>
                            {" · "}
                            <time dateTime={event.created_at}>{received}</time>
                          </>
                        ) : null}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <PendingButton
                      ref={(node) => {
                        if (node) gotItRefs.current.set(event.id, node)
                        else gotItRefs.current.delete(event.id)
                      }}
                      data-slot="notice-ack"
                      pending={isPending}
                      pendingLabel="Dismissing…"
                      disabled={disabled}
                      aria-describedby={copyId}
                      icon={
                        locked ? undefined : <CheckIcon aria-hidden="true" />
                      }
                      onClick={() => void handleDismiss(event)}
                    >
                      {label}
                    </PendingButton>
                  </div>

                  {errorId === event.id ? (
                    <AlertBanner data-slot="notice-error" tone="error">
                      {NOTICE_ACK_ERROR_COPY}
                    </AlertBanner>
                  ) : null}
                </li>
              )
            })}
          </ol>
          <div className="flex justify-end">
            <PendingButton
              ref={footerCloseRef}
              variant="outline"
              className={SECONDARY_BUTTON_CLASS}
              onClick={handleClose}
            >
              Close
            </PendingButton>
          </div>
        </>
      )}
    </PixelPanel>
  )
}

/** Live panel: reads `useRobotEvents({ visible: true })` and the ack mutation. */
function ConnectedNoticePanel(props: Omit<NoticePanelProps, "events">) {
  const query = useRobotEvents({ visible: true })
  return (
    <NoticePanelView
      {...props}
      events={query.data?.events}
      loading={query.isPending}
      failed={query.isError && query.data === undefined}
      onRetry={() => {
        void query.refetch()
      }}
    />
  )
}

/**
 * Pickup notices overlay panel. Must render under `QueryClientProvider`. Pass
 * `events` only to render a standalone copy (tests/previews); the ack
 * mutation, `robotRemove`, error and focus handling are identical.
 */
export function NoticePanel({ events, ...props }: NoticePanelProps) {
  if (events !== undefined) {
    return <NoticePanelView {...props} events={events} />
  }
  return <ConnectedNoticePanel {...props} />
}

export default NoticePanel
