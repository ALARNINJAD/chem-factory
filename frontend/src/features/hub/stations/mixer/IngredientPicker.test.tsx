import * as React from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import type { LogoGrid } from "@/api/types"
import { qk } from "@/queries/keys"
import { useInventory } from "@/queries/queries"
import { useAuthStore } from "@/stores/auth.store"
import {
  makeFavoriteResponse,
  makeInventoryExport,
  makeSlotItem,
} from "@/test/factories"
import { installFetchStub, reply } from "@/test/fetchStub"
import type { InstalledFetchStub } from "@/test/fetchStub"
import { IngredientPicker } from "./IngredientPicker"
import { aggregateMixMaterials } from "./useMixDraft"
import type { MixMaterial } from "./useMixDraft"

let http: InstalledFetchStub
let client: QueryClient

const LOGO_A: LogoGrid = Array.from({ length: 10 }, () =>
  Array.from({ length: 10 }, () => "#38b6ff")
)

function sampleMaterials(): MixMaterial[] {
  return [
    { id: 103, name: "Amber Sand", amount: 2, type: "solid", logo: LOGO_A, favorite: true },
    { id: 102, name: "Dewroot", amount: 5, type: "liquid", logo: LOGO_A, favorite: false },
    { id: 101, name: "Glowmoss", amount: 7, type: "solid", logo: LOGO_A, favorite: false },
  ]
}

function inventorySlots(dewrootFavorite: boolean) {
  return [
    makeSlotItem({
      slot_index: 1,
      material_id: 101,
      material_name: "Glowmoss",
      amount: 7,
      favorite: true,
    }),
    makeSlotItem({
      slot_index: 2,
      material_id: 102,
      material_name: "Dewroot",
      amount: 5,
      material_type: "liquid",
      favorite: dewrootFavorite,
    }),
    makeSlotItem({
      slot_index: 3,
      material_id: 103,
      material_name: "Amber Sand",
      amount: 2,
      favorite: false,
    }),
  ]
}

function seedInventory(dewrootFavorite: boolean) {
  const data = makeInventoryExport({ slots: inventorySlots(dewrootFavorite) })
  client.setQueryData(qk.inventory, {
    ...data,
    inventory_list: data.inventory_list ?? [],
  })
}

function PickerHarness({
  materials = sampleMaterials(),
  otherMaterialId = null,
  amount = 1,
  onPick = vi.fn(),
  onOpenMarket,
}: {
  materials?: MixMaterial[]
  otherMaterialId?: number | null
  amount?: number
  onPick?: (materialId: number) => void
  onOpenMarket?: () => void
}) {
  const [open, setOpen] = React.useState(true)
  return (
    <QueryClientProvider client={client}>
      <IngredientPicker
        open={open}
        onOpenChange={setOpen}
        activeWell="b"
        materials={materials}
        otherMaterialId={otherMaterialId}
        amount={amount}
        onPick={onPick}
        onOpenMarket={onOpenMarket}
      />
    </QueryClientProvider>
  )
}

/** Rows come from the live inventory cache so optimistic favorites reorder them. */
function LiveInventoryPicker() {
  const [open, setOpen] = React.useState(true)
  const inventory = useInventory()
  const materials = React.useMemo(
    () => aggregateMixMaterials(inventory.data?.slots),
    [inventory.data]
  )
  return (
    <IngredientPicker
      open={open}
      onOpenChange={setOpen}
      activeWell="a"
      materials={materials}
      onPick={vi.fn()}
    />
  )
}

beforeEach(() => {
  http = installFetchStub()
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: 0 } },
  })
  useAuthStore.setState({ token: "test-token", userId: 7 })
})

afterEach(() => {
  http.restore()
  client.clear()
  useAuthStore.getState().logout()
})

describe("IngredientPicker", () => {
  it("lists materials with owned counts and picks one (then closes)", async () => {
    const user = userEvent.setup()
    const onPick = vi.fn()
    render(<PickerHarness onPick={onPick} />)

    const dialog = screen.getByRole("dialog")
    expect(within(dialog).getByRole("heading", { name: "Add ingredient B" })).toBeInTheDocument()
    const list = within(dialog).getByRole("list", { name: "Ingredients on your shelves" })
    const rows = within(list).getAllByRole("listitem")
    expect(rows.map((row) => row.getAttribute("data-material-id"))).toEqual(["103", "102", "101"])
    expect(within(dialog).getByRole("button", { name: "Pick Amber Sand, 2 owned" })).toBeInTheDocument()
    expect(within(dialog).getByText("Favorites first, then by name · 3 on your shelves")).toBeInTheDocument()

    await user.click(within(dialog).getByRole("button", { name: "Pick Glowmoss, 7 owned" }))
    expect(onPick).toHaveBeenCalledWith(101)
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("filters by name case-insensitively and offers Clear search on no matches", async () => {
    const user = userEvent.setup()
    render(<PickerHarness />)
    const search = screen.getByRole("searchbox", { name: "Search ingredients" })

    await user.type(search, "dEW")
    expect(screen.getByRole("button", { name: "Pick Dewroot, 5 owned" })).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: /Pick Glowmoss/ })).not.toBeInTheDocument()

    await user.clear(search)
    await user.type(search, "zzz")
    expect(screen.getByText("No ingredients match “zzz”.")).toBeInTheDocument()
    expect(screen.queryByRole("list", { name: "Ingredients on your shelves" })).not.toBeInTheDocument()

    await user.click(screen.getByRole("button", { name: "Clear search" }))
    expect(screen.getByRole("button", { name: "Pick Glowmoss, 7 owned" })).toBeInTheDocument()
    expect(search).toHaveValue("")
  })

  it("explains the same-ingredient 2× rule and flags a shortfall on the matching row", async () => {
    const { rerender } = render(
      <PickerHarness otherMaterialId={101} amount={3} materials={sampleMaterials()} />
    )
    const helper = screen.getByText("Using the same ingredient twice? This uses 2× the amount.")
    expect(helper).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Pick Glowmoss, 7 owned, same as Ingredient A" })
    ).toBeEnabled()
    expect(screen.queryByText(/Needs 6 for a same-ingredient batch/)).not.toBeInTheDocument()

    rerender(<PickerHarness otherMaterialId={101} amount={4} materials={sampleMaterials()} />)
    expect(
      screen.getByText("Needs 8 for a same-ingredient batch — you have 7.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", {
        name: "Pick Glowmoss, 7 owned, same as Ingredient A, needs 8 for this batch",
      })
    ).toBeInTheDocument()
  })

  it("shows the empty-shelves state with Visit the market (closing first)", async () => {
    const user = userEvent.setup()
    const onOpenMarket = vi.fn()
    const onPick = vi.fn()
    render(<PickerHarness materials={[]} onPick={onPick} onOpenMarket={onOpenMarket} />)

    expect(
      screen.getByText("No ingredients yet. Visit the market to stock your shelves.")
    ).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Visit the market" }))
    expect(onOpenMarket).toHaveBeenCalledTimes(1)
    expect(onPick).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
  })

  it("omits the market button when no onOpenMarket handler is given", () => {
    render(<PickerHarness materials={[]} />)
    expect(
      screen.getByText("No ingredients yet. Visit the market to stock your shelves.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Visit the market" })).not.toBeInTheDocument()
  })

  it("toggles favorite optimistically (PUT), reorders favorites first and disables while pending", async () => {
    const user = userEvent.setup()
    let favorited = false
    http.stub.on("PUT", "/materials/:id/favorite", () => {
      favorited = true
      return reply.json(makeFavoriteResponse({ material_id: 102, favorite: true }))
    })
    http.stub.on(
      "GET",
      "/inventory/export",
      () => reply.json(makeInventoryExport({ slots: inventorySlots(favorited) }))
    )
    seedInventory(false)
    render(
      <QueryClientProvider client={client}>
        <LiveInventoryPicker />
      </QueryClientProvider>
    )

    const list = screen.getByRole("list", { name: "Ingredients on your shelves" })
    const ids = () =>
      within(list)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("data-material-id"))
    // Favorites first (Glowmoss), then by name (Amber Sand, Dewroot).
    expect(ids()).toEqual(["101", "103", "102"])

    const star = screen.getByRole("button", { name: "Add Dewroot to favorites" })
    expect(star).toHaveAttribute("aria-pressed", "false")
    await user.click(star)

    // Optimistic: the row flips and re-sorts immediately (before any refetch).
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Remove Dewroot from favorites" })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
      // Favorites first by name (Dewroot, Glowmoss), then Amber Sand.
      expect(ids()).toEqual(["102", "101", "103"])
    })
    const put = http.stub.calls("PUT", "/materials/102/favorite")
    expect(put).toHaveLength(1)
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Remove Dewroot from favorites" })).toBeEnabled()
    )
  })

  it("rolls back a failed favorite and shows an inline alert", async () => {
    const user = userEvent.setup()
    http.stub.on("PUT", "/materials/:id/favorite", reply.error(409, "favorite conflict"))
    http.stub.on(
      "GET",
      "/inventory/export",
      reply.json(makeInventoryExport({ slots: inventorySlots(false) }))
    )
    seedInventory(false)
    render(
      <QueryClientProvider client={client}>
        <LiveInventoryPicker />
      </QueryClientProvider>
    )

    await user.click(screen.getByRole("button", { name: "Add Dewroot to favorites" }))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't update that favorite. Try again."
    )
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add Dewroot to favorites" })).toHaveAttribute(
        "aria-pressed",
        "false"
      )
    )
  })
})
