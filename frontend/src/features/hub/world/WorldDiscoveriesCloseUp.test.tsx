import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { DiscoveryEntry } from "@/lib/discoveries"
import { pinnedNotes } from "@/lib/discoveries"
import {
  clearDiscoverySeen,
  seedIfUnseeded,
} from "@/lib/discoverySeen"
import {
  resetAnnounceForTests,
  subscribeAnnounce,
} from "@/features/hub/a11y/announce"
import {
  DISCOVERY_TAG_LABEL_MAX,
  WorldDiscoveriesCloseUp,
} from "./WorldDiscoveriesCloseUp"
import { WorldCloseUps } from "./WorldCloseUps"

vi.mock("@/three/useProjectedPoints", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/three/useProjectedPoints")>()
  const { fakeUseProjectedPoints } = await import("./testProjection")
  return { ...actual, useProjectedPoints: fakeUseProjectedPoints }
})

let announcements: string[] = []
let unsubscribeAnnounce: (() => void) | null = null

beforeEach(() => {
  announcements = []
  resetAnnounceForTests()
  unsubscribeAnnounce = subscribeAnnounce((message) => announcements.push(message))
})

afterEach(() => {
  unsubscribeAnnounce?.()
  resetAnnounceForTests()
  vi.restoreAllMocks()
})

function makeEntry(overrides: Partial<DiscoveryEntry> = {}): DiscoveryEntry {
  return {
    materialId: 201,
    name: "Sunlit Tonic",
    type: "liquid",
    logo: null,
    favorite: false,
    soldCount: 0,
    seenAt: 1000,
    lastSeenAt: 1000,
    order: 1,
    ...overrides,
  }
}

const ENTRIES: DiscoveryEntry[] = [
  makeEntry({ materialId: 1, name: "Alpha", type: "liquid", seenAt: 100, order: 1 }),
  makeEntry({
    materialId: 2,
    name: "Extremely Long Potion Name",
    type: "solid",
    soldCount: 3,
    seenAt: 300,
    order: 2,
  }),
  makeEntry({
    materialId: 3,
    name: "Gamma",
    type: "gas",
    favorite: true,
    soldCount: 1,
    seenAt: 200,
    order: 3,
  }),
]

function noteTags(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[data-part="note-tag"]')
  )
}

describe("WorldDiscoveriesCloseUp — empty board", () => {
  it("shows the empty label and the 'Go to a cauldron' tag anchored at the board centre", async () => {
    const user = userEvent.setup()
    const onGoMixer = vi.fn()
    render(
      <WorldDiscoveriesCloseUp
        entries={[]}
        onClose={vi.fn()}
        onGoMixer={onGoMixer}
      />
    )
    const root = document.querySelector('[data-slot="world-discoveries-closeup"]')
    expect(root).toHaveAttribute("data-state", "empty")
    expect(screen.getByText("No discoveries pinned yet")).toBeInTheDocument()
    expect(document.querySelector('[data-world-spot="board"]')).not.toBeNull()
    expect(noteTags()).toHaveLength(0)

    const go = screen.getByRole("button", { name: "Go to a cauldron" })
    expect(go).toHaveAttribute("data-tone", "primary")
    expect(go).toHaveAccessibleName("Go to a cauldron")
    await user.click(go)
    expect(onGoMixer).toHaveBeenCalledTimes(1)
    expect(announcements).toEqual([
      "Discoveries board closeup. No discoveries pinned yet.",
    ])
  })

  it("omits the cauldron tag without a handler", () => {
    render(<WorldDiscoveriesCloseUp entries={[]} onClose={vi.fn()} />)
    expect(screen.getByText("No discoveries pinned yet")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Go to a cauldron" })).toBeNull()
    expect(screen.getByRole("button", { name: "Back to workshop" })).toHaveTextContent(
      "Discoveries closeup"
    )
  })
})

describe("WorldDiscoveriesCloseUp — pinned notes", () => {
  it("pins one tag per note in the board's pinned order (favorites first, then latest) with truncated names", () => {
    render(<WorldDiscoveriesCloseUp entries={ENTRIES} onClose={vi.fn()} />)

    const root = document.querySelector('[data-slot="world-discoveries-closeup"]')
    expect(root).toHaveAttribute("data-state", "open")

    const expectedOrder = pinnedNotes(ENTRIES).map((entry) => entry.materialId)
    expect(expectedOrder).toEqual([3, 2, 1])
    const tags = noteTags()
    expect(tags.map((tag) => tag.getAttribute("data-material-id"))).toEqual([
      "3", "2", "1",
    ])
    // Keyboard order = DOM order = pinned note order.
    const group = screen.getByRole("group", { name: "Pinned discoveries" })
    expect(within(group).getAllByRole("button")).toEqual(tags)

    // Favorite note tag aria-label includes the favorite flag; sold copy too.
    expect(tags[0]).toHaveAccessibleName("Gamma, Gas, Sold 1 time, favorite")
    expect(tags[0]).toHaveTextContent("Gamma")
    expect(tags[1]).toHaveAccessibleName(
      "Extremely Long Potion Name, Solid, Sold 3 times"
    )
    // Long names are truncated on the tag but kept whole in the title tooltip.
    const label = tags[1].querySelector('[data-part="label"]')!
    expect(label.textContent).toBe("Extremely Lon…")
    expect(Array.from(label.textContent ?? "").length).toBeLessThanOrEqual(
      DISCOVERY_TAG_LABEL_MAX
    )
    expect(tags[1]).toHaveAttribute("title", "Extremely Long Potion Name")
    expect(tags[2]).toHaveAccessibleName("Alpha, Liquid")
    expect(tags[2]).toHaveTextContent("Alpha")

    expect(announcements).toEqual(["Discoveries board closeup. 3 pinned."])
    // One tag anchor per pinned note (indices follow pinned order); the
    // popover spot only exists while a note is selected.
    for (let index = 0; index < 3; index++) {
      expect(document.querySelector(`[data-world-spot="note-tag:${index}"]`)).not.toBeNull()
      expect(document.querySelector(`[data-world-spot="note-pop:${index}"]`)).toBeNull()
    }
  })

  it("opens a focused popover beside the note with badge, type label and sold copy; toggles closed", async () => {
    const user = userEvent.setup()
    render(<WorldDiscoveriesCloseUp entries={ENTRIES} onClose={vi.fn()} />)
    const tags = noteTags()

    await user.click(tags[1])
    const dialog = screen.getByRole("dialog", {
      name: "Discovery: Extremely Long Potion Name",
    })
    expect(dialog).toHaveAttribute("data-slot", "world-popover")
    expect(dialog).toHaveFocus()
    expect(within(dialog).getByRole("heading", { level: 2 })).toHaveTextContent(
      "Extremely Long Potion Name"
    )
    expect(dialog.querySelector('[data-part="discovery-type"]')).toHaveTextContent(
      "Solid"
    )
    expect(dialog.querySelector('[data-part="discovery-sold"]')).toHaveTextContent(
      "Sold 3 times"
    )
    // LogoBadge lg (size-16) inside the popover body.
    expect(dialog.querySelector(".size-16")).not.toBeNull()
    // The tag carries the sm badge (size-6).
    expect(tags[1].querySelector(".size-6")).not.toBeNull()
    expect(tags[1]).toHaveAttribute("aria-pressed", "true")
    expect(tags[1]).toHaveAttribute("data-tone", "selected")
    expect(document.querySelector('[data-world-spot="note-pop:1"]')).not.toBeNull()

    // Same tag toggles the popover closed.
    await user.click(tags[1])
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(tags[1]).toHaveAttribute("aria-pressed", "false")

    // Favorite gas note: sold once, no "Sold" copy when zero.
    await user.click(tags[0])
    const gamma = screen.getByRole("dialog", { name: "Discovery: Gamma" })
    expect(gamma.querySelector('[data-part="discovery-type"]')).toHaveTextContent("Gas")
    expect(gamma.querySelector('[data-part="discovery-sold"]')).toHaveTextContent(
      "Sold 1 time"
    )

    await user.click(tags[2])
    const alpha = screen.getByRole("dialog", { name: "Discovery: Alpha" })
    expect(alpha.querySelector('[data-part="discovery-type"]')).toHaveTextContent(
      "Liquid"
    )
    expect(alpha.querySelector('[data-part="discovery-sold"]')).toBeNull()

    // Close button closes only the popover.
    await user.click(screen.getByRole("button", { name: "Close Alpha" }))
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("pins at most 7 notes (board limit) even when more discoveries exist", () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      makeEntry({
        materialId: 100 + index,
        name: `Brew ${index}`,
        favorite: index === 8,
        seenAt: 1000 + index,
        order: index + 1,
      })
    )
    render(<WorldDiscoveriesCloseUp entries={many} onClose={vi.fn()} />)
    const tags = noteTags()
    expect(tags).toHaveLength(7)
    // Favorite Brew 8 leads, then latest first.
    expect(tags[0]).toHaveAccessibleName("Brew 8, Liquid, favorite")
    expect(tags.map((tag) => tag.getAttribute("data-note-index"))).toEqual([
      "0", "1", "2", "3", "4", "5", "6",
    ])
  })

  it("sits inside the WorldCloseUps root and closes on Escape", () => {
    const onClose = vi.fn()
    render(
      <WorldCloseUps
        layer={{ kind: "discoveries", invoker: "discoveries" }}
        profile={null}
        inventory={null}
        discoveryEntries={ENTRIES}
        onClose={onClose}
        onOpenUpgrade={vi.fn()}
        onGoMixer={vi.fn()}
      />
    )
    expect(
      document.querySelector('[data-slot="world-closeups"]')
    ).toHaveAttribute("data-layer", "discoveries")
    fireEvent.keyDown(window, { key: "Escape" })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe("WorldDiscoveriesCloseUp — new highlight", () => {
  it("flashes the newly discovered note tag once", () => {
    clearDiscoverySeen()
    seedIfUnseeded([1])
    const first = render(
      <WorldDiscoveriesCloseUp entries={ENTRIES} onClose={vi.fn()} />
    )
    const fresh = document.querySelector(
      '[data-part="note-tag"][data-material-id="2"]'
    )
    expect(fresh).toHaveAttribute("data-new", "true")
    expect(fresh).toHaveClass("animate-cf-flash")
    expect(fresh).not.toHaveClass("animate-cf-rise")
    const known = document.querySelector(
      '[data-part="note-tag"][data-material-id="1"]'
    )
    expect(known).not.toHaveAttribute("data-new")
    expect(known).toHaveClass("animate-cf-rise")
    first.unmount()

    render(<WorldDiscoveriesCloseUp entries={ENTRIES} onClose={vi.fn()} />)
    expect(
      document.querySelector(
        '[data-part="note-tag"][data-material-id="2"]'
      )
    ).not.toHaveAttribute("data-new")
  })
})
