/**
 * Discoveries station card (design 04 §2 C6, §10.2; cozy UX §3.3; FE-4j).
 *
 * Parchment PixelPanel that works anywhere in the DOM layer (LayerStack card
 * on desktop, bottom Sheet on mobile, 2D Workbench dialog): it only reads the
 * client-side discoveries cache through `useSyncExternalStore`, so it has no
 * loading state and never fetches. No Three.js imports.
 *
 * - Plate: `DISCOVERIES {n}` where `n` is the cached discovery count — no
 *   denominator, ever (C6; there is no recipes endpoint).
 * - Notes: favorites first, then latest discovery ({@link pinnedNotes}), at
 *   most `maxNotes` (default 7, the board pin limit). Each note is a pinned
 *   parchment slip: brass pin, 10×10 `LogoBadge`, name, type badge,
 *   decorative mini `ContainerPreview`, `sold_count` when > 0, and a 44 px
 *   `StarToggle`.
 * - Favorite toggles go through `useToggleFavorite` (PUT/DELETE with the
 *   hook's optimistic inventory/market/mixes patch + rollback) and the
 *   discoveries cache is updated optimistically alongside it, rolled back
 *   and announced inline on failure.
 * - Empty state: "No discoveries yet — your first named brew gets pinned
 *   here." + "Keep mixing to discover more." + **Open mixers** when
 *   `onOpenMixers` is provided. Populated cards end with the footer note
 *   "Keep mixing to discover more."
 */

import * as React from "react"
import { useSyncExternalStore } from "react"

import { useNewDiscoveries } from "@/features/hub/useNewDiscoveries"
import { BookOpenIcon, FlaskConicalIcon } from "lucide-react"
import { ContainerPreview } from "@/components/game/ContainerPreview"
import { LogoBadge } from "@/components/game/LogoBadge"
import { PendingButton } from "@/components/game/PendingButton"
import { PixelPanel } from "@/components/game/PixelPanel"
import { StarToggle } from "@/components/game/StarToggle"
import { cn } from "@/lib/utils"
import {
  MAX_PINNED_NOTES,
  pinnedNotes,
  readDiscoveries,
  setDiscoveryFavorite,
  subscribe,
} from "@/lib/discoveries"
import type { DiscoveryEntry, DiscoveryType } from "@/lib/discoveries"
import { useToggleFavorite } from "@/queries/mutations/social"

export interface DiscoveriesCardProps {
  /**
   * Opens the mixer station from the empty state's **Open mixers** button.
   * When omitted the button is not rendered (e.g. a read-only preview).
   */
  onOpenMixers?: () => void
  /**
   * Maximum notes listed, favorites first then latest.
   * Default {@link MAX_PINNED_NOTES} (7).
   */
  maxNotes?: number
  /** Extra classes for the outer PixelPanel. */
  className?: string
}

/** Type badge label + token dot per stored material type (no raw colours). */
const TYPE_BADGES: Record<
  DiscoveryType,
  { label: string; dotClassName: string }
> = {
  solid: { label: "Solid", dotClassName: "bg-cf-amber" },
  gas: { label: "Gas", dotClassName: "bg-cf-glass" },
  liquid: { label: "Liquid", dotClassName: "bg-cf-potion" },
  "": { label: "Material", dotClassName: "bg-cf-oak" },
}

interface DiscoveryNoteProps {
  /** Newly discovered this session (one-time highlight when the card opens). */
  isNew?: boolean
  entry: DiscoveryEntry
  pending: boolean
  onFavoriteChange: (next: boolean) => void
}

/** One pinned parchment slip (list item). */
function DiscoveryNote({
  entry,
  pending,
  isNew = false,
  onFavoriteChange,
}: DiscoveryNoteProps) {
  const badge = TYPE_BADGES[entry.type] ?? TYPE_BADGES[""]
  return (
    <li
      data-slot="discovery-note"
      data-material-id={entry.materialId}
      data-favorite={entry.favorite ? "true" : "false"}
      data-new={isNew ? "true" : undefined}
      className={cn(
        "relative rounded-2xl border-2 px-3 pt-5 pb-3 shadow-sm",
        "odd:rotate-[-0.5deg] even:rotate-[0.5deg]",
        isNew && "animate-cf-flash motion-reduce:animate-none",
        entry.favorite
          ? "border-cf-brass bg-cf-frost"
          : "border-cf-oak/25 bg-muted"
      )}
    >
      {/* Brass pin: purely decorative; the note carries all the text. */}
      <span
        aria-hidden="true"
        data-slot="brass-pin"
        className="absolute top-1.5 left-1/2 size-3 -translate-x-1/2 rounded-full border border-cf-coin-rim bg-cf-brass shadow-sm"
      />
      <div className="flex items-center gap-2.5">
        <LogoBadge
          logo={entry.logo}
          materialId={entry.materialId}
          type={entry.type}
          size="md"
          decorative
        />
        <div className="min-w-0 flex-1">
          <p className="font-pixel text-base leading-tight font-semibold break-words text-foreground">
            {entry.name}
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span
              data-slot="discovery-type"
              className="inline-flex items-center gap-1.5 rounded-full border border-cf-oak/25 bg-cf-parchment px-2 py-0.5 font-pixel text-xs leading-none font-semibold text-foreground"
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-2 rounded-full border border-cf-deepwood/70",
                  badge.dotClassName
                )}
              />
              {badge.label}
            </span>
            {entry.soldCount > 0 ? (
              <span
                data-slot="discovery-sold"
                className="font-body text-xs font-bold text-muted-foreground"
              >
                Sold {entry.soldCount}
              </span>
            ) : null}
          </div>
        </div>
        <ContainerPreview
          type={entry.type}
          logo={entry.logo}
          materialId={entry.materialId}
          size="sm"
          decorative
        />
        <StarToggle
          pressed={entry.favorite}
          pending={pending}
          onPressedChange={onFavoriteChange}
          aria-label={`Favorite: ${entry.name}`}
        />
      </div>
    </li>
  )
}

/**
 * Discoveries station overlay card: pinned notes from the client-side
 * discoveries cache, favorites first then latest, with empty state and
 * favorite toggles. Must render under `QueryClientProvider` (hub layer).
 */
export function DiscoveriesCard({
  onOpenMixers,
  maxNotes = MAX_PINNED_NOTES,
  className,
}: DiscoveriesCardProps) {
  const entries = useSyncExternalStore(
    subscribe,
    readDiscoveries,
    readDiscoveries
  )
  const notes = React.useMemo(
    () => pinnedNotes(entries, maxNotes),
    [entries, maxNotes]
  )
  const newIds = useNewDiscoveries(notes)
  const toggleFavorite = useToggleFavorite()
  const [pendingIds, setPendingIds] = React.useState<ReadonlySet<number>>(
    () => new Set()
  )
  const [favoriteError, setFavoriteError] = React.useState(false)

  const markPending = React.useCallback(
    (materialId: number, pending: boolean) => {
      setPendingIds((previous) => {
        const next = new Set(previous)
        if (pending) next.add(materialId)
        else next.delete(materialId)
        return next
      })
    },
    []
  )

  const handleFavoriteChange = (entry: DiscoveryEntry, next: boolean) => {
    const { materialId } = entry
    setFavoriteError(false)
    markPending(materialId, true)
    // Optimistic: the note reorders on the board/card right away. The
    // mutation hook patches inventory/market/mixes and rolls those back on
    // error; the recorder copies the authoritative flag into this cache.
    setDiscoveryFavorite(materialId, next)
    toggleFavorite.mutate(
      { material_id: materialId, favorite: next },
      {
        onSuccess: (data) => {
          setDiscoveryFavorite(data.material_id, data.favorite)
        },
        onError: () => {
          const current = readDiscoveries().find(
            (candidate) => candidate.materialId === materialId
          )
          if (current?.favorite === next) {
            setDiscoveryFavorite(materialId, !next)
          }
          setFavoriteError(true)
        },
        onSettled: () => {
          markPending(materialId, false)
        },
      }
    )
  }

  const count = entries.length

  return (
    <PixelPanel
      tone="parchment"
      title={`DISCOVERIES ${count}`}
      titleAs="h2"
      titleIcon={<BookOpenIcon aria-hidden="true" />}
      bodyClassName="flex flex-col gap-4 p-4 sm:p-5"
      className={cn("w-full max-w-xl", className)}
      data-count={count}
    >
      {count === 0 ? (
        <div
          data-slot="discoveries-empty"
          className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-cf-oak/35 bg-muted/40 px-4 py-6 text-center"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-14 items-center justify-center rounded-full border border-cf-oak/30 bg-cf-parchment text-cf-oak shadow-sm"
          >
            <FlaskConicalIcon aria-hidden="true" className="size-7" />
          </span>
          <p className="max-w-sm font-pixel text-lg leading-snug font-semibold text-foreground">
            No discoveries yet — your first named brew gets pinned here.
          </p>
          <p className="font-body text-sm font-semibold text-muted-foreground">
            Keep mixing to discover more.
          </p>
          {onOpenMixers ? (
            <PendingButton
              onClick={onOpenMixers}
              icon={<FlaskConicalIcon aria-hidden="true" />}
            >
              Open mixers
            </PendingButton>
          ) : null}
        </div>
      ) : (
        <>
          <ul aria-label="Discovery notes" className="cf-stagger flex flex-col gap-3">
            {notes.map((entry) => (
              <DiscoveryNote
                key={entry.materialId}
                entry={entry}
                pending={pendingIds.has(entry.materialId)}
                isNew={newIds.has(entry.materialId)}
                onFavoriteChange={(next) => handleFavoriteChange(entry, next)}
              />
            ))}
          </ul>
          {count > notes.length ? (
            <p
              data-slot="discoveries-overflow"
              className="text-center font-body text-sm font-semibold text-muted-foreground"
            >
              Showing {notes.length} of {count} discoveries.
            </p>
          ) : null}
          <p
            data-slot="discoveries-footer"
            className="text-center font-body text-sm font-semibold text-muted-foreground"
          >
            Keep mixing to discover more.
          </p>
        </>
      )}
      {favoriteError ? (
        <p
          role="alert"
          data-slot="discoveries-favorite-error"
          className="rounded-xl border border-cf-alert/50 bg-cf-alert/10 px-3 py-2 text-center font-body text-sm font-bold text-cf-alert"
        >
          Couldn{"'"}t update that favorite. Try again.
        </p>
      ) : null}
    </PixelPanel>
  )
}

export default DiscoveriesCard
