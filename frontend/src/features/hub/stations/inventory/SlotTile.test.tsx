import type { ComponentProps } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { SlotItem } from "@/api/types"
import { qk } from "@/queries/keys"
import { useInventory } from "@/queries/queries"
import {
  anEmptySlotItem,
  makeFavoriteResponse,
  makeInventoryExport,
  makeSlotItem,
  makeSlots,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { FAVORITE_ERROR_MESSAGE, SlotTile } from "./SlotTile"

let client: QueryClient
let http: InstalledFetchStub

beforeEach(() => {
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Number.POSITIVE_INFINITY },
      mutations: { retry: 0 },
    },
  })
})

afterEach(() => {
  http.restore()
  client.clear()
  vi.restoreAllMocks()
})

function seed(slots: SlotItem[]) {
  const data = makeInventoryExport({ slots })
  client.setQueryData(qk.inventory, {
    ...data,
    inventory_list: data.inventory_list ?? [],
  })
}

/** Tile bound to the live inventory cache (so optimistic favorites flip `slot`). */
function LiveTile({
  index,
  ...props
}: { index: number } & Omit<ComponentProps<typeof SlotTile>, "slot">) {
  const inventory = useInventory()
  const slot = inventory.data?.slots.find((row) => row.slot_index === index)
  return (
    <QueryClientProvider client={client}>
      {slot ? <SlotTile slot={slot} {...props} /> : null}
    </QueryClientProvider>
  )
}

function renderTile(props: ComponentProps<typeof SlotTile>) {
  return render(
    <QueryClientProvider client={client}>
      <SlotTile {...props} />
    </QueryClientProvider>
  )
}

function tileRoot(container: HTMLElement): HTMLElement {
  const tile = container.querySelector<HTMLElement>('[data-slot="slot-tile"]')
  if (tile === null) throw new Error("tile not rendered")
  return tile
}

describe("SlotTile states", () => {
  it("renders an empty slot with a dashed groove, Empty label, capacity and no star", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const slot = anEmptySlotItem({ slot_index: 4, capacity: 10 })
    const { container } = renderTile({ slot, onSelect })
    const root = tileRoot(container)

    expect(root).toHaveAttribute("data-slot-index", "4")
    expect(root).toHaveAttribute("data-state", "empty")
    expect(root).not.toHaveAttribute("data-material-id")
    expect(root.querySelector('[data-part="empty-groove"]')).not.toBeNull()
    expect(screen.getByText("Empty")).toBeInTheDocument()
    expect(screen.getByText("Cap 10")).toBeInTheDocument()
    expect(within(root).queryByRole("button", { name: /favorites/ })).toBeNull()

    const button = screen.getByRole("button", {
      name: "Slot 4, empty, capacity 10",
    })
    expect(button).toHaveAttribute("aria-pressed", "false")
    expect(button).toHaveClass("min-h-[8.5rem]", "w-full", "min-w-0")
    await user.click(button)
    expect(onSelect).toHaveBeenCalledWith(slot)
  })

  it("renders a filled slot with preview, name, qty, capacity, star and data hooks", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const slot = makeSlotItem({
      slot_index: 3,
      material_id: 101,
      material_name: "Glowing Dust",
      amount: 4,
      capacity: 10,
      material_type: "liquid",
      favorite: false,
    })
    const { container } = renderTile({ slot, onSelect })
    const root = tileRoot(container)

    expect(root).toHaveAttribute("data-slot-index", "3")
    expect(root).toHaveAttribute("data-material-id", "101")
    expect(root).toHaveAttribute("data-state", "filled")
    expect(root).toHaveAttribute("data-favorite", "false")
    expect(
      root.querySelector('[data-slot="container-preview"]')
    ).toHaveAttribute("data-container", "liquid")
    expect(root.querySelector('[data-slot="logo-badge"]')).not.toBeNull()
    expect(screen.getByText("Glowing Dust")).toBeInTheDocument()
    expect(root.querySelector('[data-part="qty"]')).toHaveTextContent("×4")
    expect(root.querySelector('[data-part="capacity"]')).toHaveTextContent(
      "Cap 10"
    )
    expect(root.querySelector('[data-part="overfull"]')).toBeNull()
    expect(root.querySelector('[data-part="upgraded"]')).toBeNull()

    const button = screen.getByRole("button", {
      name: "Slot 3, Glowing Dust, 4 of 10 units, capacity 10",
    })
    expect(button).toHaveAttribute("aria-pressed", "false")
    // Compact mobile preview + room below the 44 px favorite star.
    expect(button).toHaveClass("w-full", "min-w-0", "pt-11", "sm:pt-1.5")
    expect(root.querySelector('[data-slot="container-preview"]')).toHaveClass(
      "size-10",
      "sm:size-12"
    )
    const star = within(root).getByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(star).toHaveAttribute("aria-pressed", "false")
    expect(star).toHaveClass("size-11")

    await user.click(button)
    expect(onSelect).toHaveBeenCalledWith(slot)
  })

  it("marks the selected tile with aria-pressed, a selected ring and label", () => {
    const slot = makeSlotItem({ slot_index: 2, amount: 4, capacity: 10 })
    const { container } = renderTile({ slot, selected: true })
    const root = tileRoot(container)
    const button = screen.getByRole("button", {
      name: "Slot 2, Glowing Dust, 4 of 10 units, capacity 10, selected",
    })
    expect(button).toHaveAttribute("aria-pressed", "true")
    expect(root).toHaveAttribute("data-selected", "true")
    expect(button).toHaveClass("outline-cf-potion")
  })

  it("shows an overfull legacy slot as 14/10 with an Overfull badge", () => {
    const slot = makeSlotItem({
      slot_index: 12,
      amount: 14,
      capacity: 10,
      is_legacy_overfull: true,
    })
    const { container } = renderTile({ slot })
    const root = tileRoot(container)

    expect(root).toHaveAttribute("data-overfull", "true")
    expect(root.querySelector('[data-part="qty"]')).toHaveTextContent("14/10")
    expect(root.querySelector('[data-part="overfull"]')).toHaveTextContent(
      "Overfull"
    )
    expect(
      screen.getByRole("button", {
        name: "Slot 12, Glowing Dust, 14 of 10 units, capacity 10, overfull",
      })
    ).toBeInTheDocument()
  })

  it("shows an upgraded capacity 20 slot with its badge and aria state", () => {
    const slot = makeSlotItem({ slot_index: 2, amount: 6, capacity: 20 })
    const { container } = renderTile({ slot })
    const root = tileRoot(container)

    expect(root).toHaveAttribute("data-upgraded", "true")
    expect(root.querySelector('[data-part="capacity"]')).toHaveTextContent(
      "Cap 20"
    )
    expect(root.querySelector('[data-part="upgraded"]')).toHaveTextContent(
      "Upgraded"
    )
    expect(
      screen.getByRole("button", {
        name: "Slot 2, Glowing Dust, 6 of 20 units, capacity 20, upgraded",
      })
    ).toBeInTheDocument()
  })

  it("disables the select button and star without unmounting when disabled", async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const slot = makeSlotItem({ slot_index: 1, amount: 4, capacity: 10 })
    renderTile({ slot, onSelect, disabled: true })

    const button = screen.getByRole("button", { name: /^Slot 1, Glowing Dust/ })
    const star = screen.getByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(button).toBeDisabled()
    expect(star).toBeDisabled()
    await user.click(button)
    expect(onSelect).not.toHaveBeenCalled()
  })
})

describe("SlotTile favorites", () => {
  it("toggles a favorite optimistically via useToggleFavorite, stays pending, then DELETEs", async () => {
    const user = userEvent.setup()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    http.stub.on("PUT", "/materials/:id/favorite", async () => {
      await gate
      return {
        json: makeFavoriteResponse({ material_id: 101, favorite: true }),
      }
    })
    http.stub.on("DELETE", "/materials/:id/favorite", {
      json: makeFavoriteResponse({ material_id: 101, favorite: false }),
    })
    seed(makeSlots(10, 2))
    render(
      <QueryClientProvider client={client}>
        <LiveTile index={1} />
      </QueryClientProvider>
    )

    await user.click(
      screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
    )
    // Optimistic flip from the patched inventory cache; pending = disabled.
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Remove Glowing Dust from favorites",
        })
      ).toHaveAttribute("aria-pressed", "true")
    )
    const star = screen.getByRole("button", {
      name: "Remove Glowing Dust from favorites",
    })
    expect(star).toBeDisabled()
    expect(star).toHaveAttribute("aria-busy", "true")
    expect(http.stub.calls("PUT", "/materials/101/favorite")).toHaveLength(1)

    release()
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Remove Glowing Dust from favorites",
        })
      ).toBeEnabled()
    )
    await user.click(
      screen.getByRole("button", {
        name: "Remove Glowing Dust from favorites",
      })
    )
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
      ).toHaveAttribute("aria-pressed", "false")
    )
    expect(http.stub.calls("DELETE", "/materials/101/favorite")).toHaveLength(1)
  })

  it("rolls back a failed favorite and announces the error inline", async () => {
    const user = userEvent.setup()
    http.stub.on(
      "PUT",
      "/materials/101/favorite",
      reply.error(409, "favorite conflict")
    )
    seed(makeSlots(10, 2))
    render(
      <QueryClientProvider client={client}>
        <LiveTile index={1} />
      </QueryClientProvider>
    )

    await user.click(
      screen.getByRole("button", { name: "Add Glowing Dust to favorites" })
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      FAVORITE_ERROR_MESSAGE
    )
    const star = await screen.findByRole("button", {
      name: "Add Glowing Dust to favorites",
    })
    expect(star).toHaveAttribute("aria-pressed", "false")
    await waitFor(() => expect(star).toBeEnabled())
  })
})
