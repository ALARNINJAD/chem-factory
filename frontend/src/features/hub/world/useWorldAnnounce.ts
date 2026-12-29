/**
 * Announces the opened close-up through the hub's single polite live region
 * (`src/features/hub/a11y/announce.ts`). Fires on mount and whenever the
 * message changes; `null` / empty messages are ignored.
 *
 * The chest close-up does not use this: HubShell already announces
 * "Chest open. {n} coins." when the chest layer opens.
 */
import { useEffect } from "react"

import { announce } from "@/features/hub/a11y/announce"

export function useWorldAnnounce(message: string | null | undefined): void {
  useEffect(() => {
    if (typeof message === "string" && message.trim() !== "") {
      announce(message)
    }
  }, [message])
}
