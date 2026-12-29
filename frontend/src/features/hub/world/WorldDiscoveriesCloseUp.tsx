/**
 * WorldDiscoveriesCloseUp — close-up of the back-wall discovery board.
 *
 * The 3D notes are placed with `realBoardNoteLayout(count)`; each pinned note
 * gets the same `pinnedNotes(entries, 7)` order the board renders, and a
 * compact `WorldTag` pinned right above the card (`LogoBadge sm` + name
 * truncated to 14 code points). Clicking a tag opens an anchored popover
 * beside the note with `LogoBadge lg`, the full name, the type label
 * (Solid / Liquid / Gas / Material) and "Sold N times" when `soldCount > 0`.
 * Keyboard order follows the pinned-note order (left → right, top → bottom).
 *
 * Empty board: a glass pill "No discoveries pinned yet" plus the primary
 * "Go to a cauldron" tag when `onGoMixer` is wired, both anchored at the
 * board centre.
 */
import { useCallback, useMemo, useState } from "react"
import { BookOpenIcon, FlaskConicalIcon } from "lucide-react"
import { cn } from "cn"

import type { DiscoveryEntry } from "@/lib/discoveries"
import { MAX_PINNED_NOTES, pinnedNotes } from "@/lib/discoveries"
import { useNewDiscoveries } from "@/features/hub/useNewDiscoveries"
import { LogoBadge } from "@/components/game/LogoBadge"
import type { Vec3 } from "@/three/anchors"
import {
  REAL_NOTE_MAX,
  realBoardNoteLayout,
} from "@/three/real/realLayout"
import { truncateLabel } from "./geometry"
import {
  discoverySoldCopy,
  discoveryTagAriaLabel,
  discoveryTypeLabel,
} from "./labels"
import { WORLD_PANEL } from "./styles"
import { useWorldAnnounce } from "./useWorldAnnounce"
import { useWorldAnchors } from "./useWorldAnchors"
import { WorldBackChip } from "./WorldBackChip"
import { WorldPopover } from "./WorldPopover"
import { WorldSpot } from "./WorldSpot"
import { WorldTag } from "./WorldTag"
import {
  discoveryBoardAnchor,
  discoveryNoteCenter,
  discoveryNoteTagAnchor,
} from "./worldAnchors"

/** Max code points of a note's name on its tag (full name lives in the popover). */
export const DISCOVERY_TAG_LABEL_MAX = 14

const NOTE_TAG_ESTIMATE = { width: 150, height: 40 } as const
const NOTE_POPOVER_ESTIMATE = { width: 280, height: 150 } as const
const EMPTY_CLUSTER_ESTIMATE = { width: 300, height: 108 } as const
/** Pixel gap between a note's popover anchor and the bubble's left edge. */
const NOTE_POPOVER_OFFSET_X = 36

const BOARD_CENTER_POINT = "board"
const noteTagPointId = (index: number): string => `note-tag:${index}`
const notePopoverPointId = (index: number): string => `note-pop:${index}`

export interface WorldDiscoveriesCloseUpProps {
  entries: readonly DiscoveryEntry[]
  onClose: () => void
  /** Empty-state "Go to a cauldron" → opens a mixer close-up. */
  onGoMixer?: () => void
}

export function WorldDiscoveriesCloseUp({
  entries,
  onClose,
  onGoMixer,
}: WorldDiscoveriesCloseUpProps) {
  // Same order/limit as the 3D board (favorites first, then latest, max 7).
  const notes = useMemo(
    () => pinnedNotes(entries, MAX_PINNED_NOTES),
    [entries]
  )
  const newIds = useNewDiscoveries(notes)
  const placements = useMemo(
    () => realBoardNoteLayout(notes.length, REAL_NOTE_MAX),
    [notes.length]
  )

  useWorldAnnounce(
    notes.length === 0
      ? "Discoveries board closeup. No discoveries pinned yet."
      : `Discoveries board closeup. ${notes.length} pinned.`
  )

  const [selectedId, setSelectedId] = useState<number | null>(null)
  const selectedIndex =
    selectedId === null
      ? null
      : notes.findIndex((entry) => entry.materialId === selectedId)
  const resolvedIndex =
    selectedIndex !== null && selectedIndex >= 0 ? selectedIndex : null
  const selectedEntry = resolvedIndex !== null ? notes[resolvedIndex] : null
  const selectedPlacement =
    resolvedIndex !== null ? placements[resolvedIndex] : null

  const points = useMemo<Record<string, Vec3>>(() => {
    if (notes.length === 0) {
      return { [BOARD_CENTER_POINT]: discoveryBoardAnchor() }
    }
    const map: Record<string, Vec3> = {}
    for (const placement of placements) {
      map[noteTagPointId(placement.index)] = discoveryNoteTagAnchor(placement)
      map[notePopoverPointId(placement.index)] =
        discoveryNoteCenter(placement)
    }
    return map
  }, [notes.length, placements])
  const anchors = useWorldAnchors(points)

  const handleTagClick = useCallback(
    (materialId: number) => {
      setSelectedId((current) => (current === materialId ? null : materialId))
    },
    []
  )
  const closePopover = useCallback(() => setSelectedId(null), [])

  return (
    <div
      data-slot="world-discoveries-closeup"
      data-state={notes.length === 0 ? "empty" : "open"}
      className="pointer-events-none absolute inset-0"
    >
      <WorldBackChip
        backLabel="Back to workshop"
        label="Discoveries closeup"
        onBack={onClose}
      />

      {notes.length === 0 ? (
        <WorldSpot
          anchors={anchors}
          anchorId={BOARD_CENTER_POINT}
          placement="center"
          estimate={EMPTY_CLUSTER_ESTIMATE}
        >
          <div
            role="group"
            aria-label="Discoveries board"
            className="flex max-w-[min(320px,calc(100vw-24px))] flex-col items-center gap-2"
          >
            <span
              data-part="empty-label"
              className={cn(
                WORLD_PANEL,
                "inline-flex min-h-11 items-center px-3.5 text-center font-body text-sm font-semibold"
              )}
            >
              No discoveries pinned yet
            </span>
            {onGoMixer ? (
              <WorldTag
                data-part="go-mixer"
                tone="primary"
                size="md"
                icon={<FlaskConicalIcon aria-hidden="true" className="size-4" />}
                label="Go to a cauldron"
                onClick={() => onGoMixer()}
              />
            ) : null}
          </div>
        </WorldSpot>
      ) : (
        <>
          <div
            role="group"
            aria-label="Pinned discoveries"
            className="pointer-events-none absolute inset-0"
          >
            {placements.map((placement) => {
              const entry = notes[placement.index]
              if (!entry) return null
              const selected = selectedId === entry.materialId
              return (
                <WorldSpot
                  key={entry.materialId}
                  anchors={anchors}
                  anchorId={noteTagPointId(placement.index)}
                  placement="center-bottom"
                  estimate={NOTE_TAG_ESTIMATE}
                >
                  <WorldTag
                    data-part="note-tag"
                    data-material-id={entry.materialId}
                    data-new={newIds.has(entry.materialId) ? "true" : undefined}
                    data-note-index={placement.index}
                    rise={!newIds.has(entry.materialId)}
                    className={
                      newIds.has(entry.materialId)
                        ? "animate-cf-flash motion-reduce:animate-none"
                        : undefined
                    }
                    icon={
                      <LogoBadge
                        logo={entry.logo}
                        materialId={entry.materialId}
                        type={entry.type || null}
                        size="sm"
                        decorative
                      />
                    }
                    label={truncateLabel(entry.name, DISCOVERY_TAG_LABEL_MAX)}
                    tone={selected ? "selected" : "default"}
                    size="sm"
                    pressed={selected}
                    aria-label={discoveryTagAriaLabel(entry)}
                    title={entry.name}
                    onClick={() => handleTagClick(entry.materialId)}
                  />
                </WorldSpot>
              )
            })}
          </div>

          {selectedEntry && selectedPlacement && resolvedIndex !== null ? (
            <WorldSpot
              key={`note-popover-${selectedEntry.materialId}`}
              anchors={anchors}
              anchorId={notePopoverPointId(resolvedIndex)}
              placement="right"
              offset={[NOTE_POPOVER_OFFSET_X, 0]}
              estimate={NOTE_POPOVER_ESTIMATE}
              className="z-20"
            >
              <WorldPopover
                title={selectedEntry.name}
                label={`Discovery: ${selectedEntry.name}`}
                closeLabel={`Close ${selectedEntry.name}`}
                icon={<BookOpenIcon aria-hidden="true" className="size-4" />}
                side="left"
                focusKey={selectedEntry.materialId}
                onClose={closePopover}
              >
                <div className="flex items-center gap-3">
                  <LogoBadge
                    logo={selectedEntry.logo}
                    materialId={selectedEntry.materialId}
                    type={selectedEntry.type || null}
                    size="lg"
                    decorative
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <span
                      data-part="discovery-type"
                      className="inline-flex w-fit items-center rounded-full border border-cf-brass/30 bg-cf-deepwood/60 px-2.5 py-1 font-body text-xs leading-none font-bold text-cf-parchment/90"
                    >
                      {discoveryTypeLabel(selectedEntry.type)}
                    </span>
                    {discoverySoldCopy(selectedEntry.soldCount) ? (
                      <span
                        data-part="discovery-sold"
                        className="font-body text-xs leading-snug font-bold text-cf-amber"
                      >
                        {discoverySoldCopy(selectedEntry.soldCount)}
                      </span>
                    ) : null}
                  </div>
                </div>
              </WorldPopover>
            </WorldSpot>
          ) : null}
        </>
      )}
    </div>
  )
}
