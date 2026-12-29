import { useEffect, useState } from "react"

import type { DiscoveryEntry } from "@/lib/discoveries"
import {
  markDiscoveriesSeen,
  seedIfUnseeded,
  unseenDiscoveryIds,
} from "@/lib/discoverySeen"

/**
 * Mount-time snapshot of discovery ids that are new this session (not in the
 * seeded seen-set). Marks the passed entries seen after mount, so the
 * highlight shows once and the next open finds them seen.
 */
export function useNewDiscoveries(
  entries: readonly Pick<DiscoveryEntry, "materialId">[]
): ReadonlySet<number> {
  const [snapshot] = useState(() => {
    const ids = entries.map((entry) => entry.materialId)
    seedIfUnseeded(ids)
    return { ids, newIds: new Set(unseenDiscoveryIds(ids)) }
  })

  useEffect(() => {
    markDiscoveriesSeen(snapshot.ids)
  }, [snapshot])

  return snapshot.newIds
}
