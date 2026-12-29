import * as React from "react"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"

import type { MixerState } from "@/api/types"
import {
  makeActiveMix,
  makeLockedMixerState,
  makeOwnedMixerState,
} from "@/test/factories"
import type { MixerSlot } from "@/stores/game.store"
import {
  MIXER_SLOTS,
  MixerTabs,
  mixerPanelId,
  mixerSlotStatus,
  mixerTabId,
} from "./MixerTabs"

function fourMixers(activeMix: MixerState["active_mix"] = null): MixerState[] {
  return [
    makeOwnedMixerState(1, { active_mix: activeMix }),
    makeLockedMixerState(2),
    makeLockedMixerState(3),
    makeLockedMixerState(4),
  ]
}

function Harness({
  mixers,
  initial = 1,
  loading = false,
  onChange,
}: {
  mixers: readonly MixerState[]
  initial?: MixerSlot
  loading?: boolean
  onChange?: (slot: MixerSlot) => void
}) {
  const [value, setValue] = React.useState<MixerSlot>(initial)
  return (
    <MixerTabs
      mixers={mixers}
      value={value}
      loading={loading}
      idBase="mixer-x"
      onChange={(slot) => {
        setValue(slot)
        onChange?.(slot)
      }}
    />
  )
}

describe("MixerTabs", () => {
  it("renders four tabs with owned tier/state and locked price labels", () => {
    render(<Harness mixers={fourMixers()} />)
    const list = screen.getByRole("tablist", { name: "Mixer slots" })
    expect(list).toHaveClass("cf-stagger")
    const tabs = within(list).getAllByRole("tab")
    expect(tabs).toHaveLength(4)
    expect(MIXER_SLOTS).toEqual([1, 2, 3, 4])

    const owned = screen.getByRole("tab", { name: "Mixer 1, Woody, idle" })
    expect(owned).toHaveAttribute("aria-selected", "true")
    expect(owned).toHaveAttribute("tabindex", "0")
    expect(owned).toHaveAttribute("id", mixerTabId("mixer-x", 1))
    expect(owned).toHaveAttribute("aria-controls", mixerPanelId("mixer-x"))
    expect(owned).toHaveClass("min-h-14")
    expect(within(owned).getByText("Woody")).toBeInTheDocument()
    expect(within(owned).getByText("Idle")).toBeInTheDocument()

    const locked = screen.getByRole("tab", { name: "Mixer 2, locked, 800 coins to unlock" })
    expect(locked).toHaveAttribute("aria-selected", "false")
    expect(locked).toHaveAttribute("tabindex", "-1")
    expect(locked).toBeEnabled()
    expect(within(locked).getByText("Locked · 800")).toBeInTheDocument()
    expect(
      within(screen.getByRole("tab", { name: "Mixer 3, locked, 1,600 coins to unlock" })).getByText(
        "Locked · 1,600"
      )
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole("tab", { name: "Mixer 4, locked, 3,200 coins to unlock" })).getByText(
        "Locked · 3,200"
      )
    ).toBeInTheDocument()
  })

  it("shows mixing and ready indicators from the server active_mix", () => {
    const mixing = render(
      <Harness mixers={fourMixers(makeActiveMix({ status: "mixing", remaining_seconds: 20 }))} />
    )
    expect(screen.getByRole("tab", { name: "Mixer 1, Woody, mixing" })).toHaveTextContent("Mixing")
    mixing.unmount()

    render(<Harness mixers={fourMixers(makeActiveMix({ status: "ready", remaining_seconds: 0 }))} />)
    const ready = screen.getByRole("tab", { name: "Mixer 1, Woody, ready" })
    expect(ready).toHaveTextContent("Ready")
    expect(ready).toHaveAttribute("data-state", "ready")
  })

  it("falls back defensively for missing rows and while loading", () => {
    const empty = render(<Harness mixers={[]} />)
    expect(screen.getByRole("tab", { name: "Slot 1 locked" })).toHaveTextContent("Locked")
    expect(screen.getByRole("tab", { name: "Slot 4 locked" })).toBeInTheDocument()
    empty.unmount()

    render(<Harness mixers={[]} loading />)
    const loadingTab = screen.getByRole("tab", { name: "Slot 1, loading" })
    expect(loadingTab).toHaveTextContent("Loading…")
    expect(loadingTab).toHaveAttribute("data-state", "unknown")
  })

  it("selects tabs on click (locked tabs stay selectable)", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness mixers={fourMixers()} onChange={onChange} />)

    await user.click(screen.getByRole("tab", { name: "Mixer 3, locked, 1,600 coins to unlock" }))
    expect(onChange).toHaveBeenCalledWith(3)
    expect(
      screen.getByRole("tab", { name: "Mixer 3, locked, 1,600 coins to unlock" })
    ).toHaveAttribute("aria-selected", "true")
    expect(screen.getByRole("tab", { name: "Mixer 1, Woody, idle" })).toHaveAttribute(
      "aria-selected",
      "false"
    )
  })

  it("moves with ArrowLeft/ArrowRight (wrapping), Home and End", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness mixers={fourMixers()} onChange={onChange} />)

    const first = screen.getByRole("tab", { name: "Mixer 1, Woody, idle" })
    first.focus()
    await user.keyboard("{ArrowRight}")
    expect(onChange).toHaveBeenLastCalledWith(2)
    expect(document.activeElement).toBe(
      screen.getByRole("tab", { name: "Mixer 2, locked, 800 coins to unlock" })
    )

    await user.keyboard("{End}")
    expect(onChange).toHaveBeenLastCalledWith(4)
    expect(document.activeElement).toHaveAttribute("data-mixer-slot", "4")

    await user.keyboard("{ArrowRight}")
    expect(onChange).toHaveBeenLastCalledWith(1)
    expect(document.activeElement).toHaveAttribute("data-mixer-slot", "1")

    await user.keyboard("{ArrowLeft}")
    expect(onChange).toHaveBeenLastCalledWith(4)

    await user.keyboard("{Home}")
    expect(onChange).toHaveBeenLastCalledWith(1)

    await user.keyboard("a")
    expect(onChange).toHaveBeenCalledTimes(5)
  })

  it("derives slot states with mixerSlotStatus", () => {
    expect(mixerSlotStatus(null)).toBe("unknown")
    expect(mixerSlotStatus(makeLockedMixerState(2))).toBe("locked")
    expect(mixerSlotStatus(makeOwnedMixerState(1))).toBe("idle")
    expect(
      mixerSlotStatus(makeOwnedMixerState(1, { active_mix: makeActiveMix({ status: "mixing" }) }))
    ).toBe("mixing")
    expect(
      mixerSlotStatus(makeOwnedMixerState(1, { active_mix: makeActiveMix({ status: "ready" }) }))
    ).toBe("ready")
  })
})
