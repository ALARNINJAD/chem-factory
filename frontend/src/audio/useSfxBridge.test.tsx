import { act, fireEvent, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { resetGameStore, useGameStore } from "@/stores/game.store"
import { FakeAudioContext } from "./fakeAudioContext"
import { __resetSfxForTests, isAmbienceRunning } from "./sfx"
import { layerTransitionSfx, useSfxBridge } from "./useSfxBridge"

interface Snapshot {
  oscillators: number
  buffers: number
  delays: number
  started: number
}

function snapshot(ctx: FakeAudioContext): Snapshot {
  return {
    oscillators: ctx.oscillators.length,
    buffers: ctx.bufferSources.length,
    delays: ctx.delays.length,
    started: ctx.startedSources.length,
  }
}

function diff(before: Snapshot, after: Snapshot): Snapshot {
  return {
    oscillators: after.oscillators - before.oscillators,
    buffers: after.buffers - before.buffers,
    delays: after.delays - before.delays,
    started: after.started - before.started,
  }
}

function makeButton(attrs: Record<string, string> = {}): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.textContent = "Press"
  for (const [key, value] of Object.entries(attrs)) {
    button.setAttribute(key, value)
  }
  document.body.appendChild(button)
  return button
}

/** Mount the bridge, perform the first gesture, return the fake context. */
function mountUnlocked(): { unmount: () => void; ctx: FakeAudioContext } {
  const { unmount, result } = renderHook(() => useSfxBridge())
  expect(result.current).toBeUndefined()
  act(() => {
    window.dispatchEvent(new Event("pointerdown"))
  })
  return { unmount, ctx: FakeAudioContext.latest }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeAudioContext.reset()
  __resetSfxForTests()
  resetGameStore()
  vi.stubGlobal("AudioContext", FakeAudioContext)
})

afterEach(() => {
  vi.useRealTimers()
  __resetSfxForTests()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  FakeAudioContext.reset()
  resetGameStore()
  document.body.innerHTML = ""
  delete (document as unknown as { hidden?: boolean }).hidden
})

describe("layerTransitionSfx (pure table)", () => {
  it("whooshes into stations and returns from them", () => {
    for (const kind of [
      "inventory",
      "market",
      "mixer",
      "chest",
      "discoveries",
      "player",
    ] as const) {
      expect(layerTransitionSfx("none", kind)).toBe("camera-whoosh")
      expect(layerTransitionSfx(kind, "none")).toBe("camera-return")
    }
    expect(layerTransitionSfx("none", "none")).toBeNull()
    expect(layerTransitionSfx("inventory", "inventory")).toBeNull()
    expect(layerTransitionSfx("none", "notices")).toBeNull()
    expect(layerTransitionSfx("notices", "none")).toBeNull()
    expect(layerTransitionSfx("none", "name")).toBeNull()
    expect(layerTransitionSfx("mixer", "name")).toBeNull()
    expect(layerTransitionSfx("name", "mixer")).toBeNull()
    expect(layerTransitionSfx("name", "none")).toBe("camera-return")
    expect(layerTransitionSfx("market", "chest")).toBe("camera-whoosh")
  })
})

describe("useSfxBridge", () => {
  it("unlocks audio on the first gesture and starts ambience", () => {
    expect(FakeAudioContext.instances).toHaveLength(0)
    renderHook(() => useSfxBridge())
    expect(FakeAudioContext.instances).toHaveLength(0)

    act(() => {
      window.dispatchEvent(new Event("pointerdown"))
    })
    expect(FakeAudioContext.instances).toHaveLength(1)
    expect(isAmbienceRunning()).toBe(true)
  })

  it("plays ui-click for a delegated click on a button", () => {
    const { ctx } = mountUnlocked()
    const button = makeButton()
    const before = snapshot(ctx)

    fireEvent.click(button)

    const added = diff(before, snapshot(ctx))
    // ui-click = 2 oscillators (wooden tap) + 1 noise tick.
    expect(added.oscillators).toBe(2)
    expect(added.buffers).toBe(1)
    expect(added.started).toBe(3)
  })

  it("plays ui-click for links, roles and labels (capture-phase delegation)", () => {
    const { ctx } = mountUnlocked()
    const link = document.createElement("a")
    link.href = "#workbench"
    link.textContent = "Workbench"
    document.body.appendChild(link)
    const tab = document.createElement("div")
    tab.setAttribute("role", "tab")
    tab.textContent = "Sell"
    document.body.appendChild(tab)

    const before = snapshot(ctx)
    fireEvent.click(link)
    expect(diff(before, snapshot(ctx)).started).toBe(3)

    // Advance past the 25 ms ui-click throttle.
    const afterLink = snapshot(ctx)
    act(() => {
      vi.advanceTimersByTime(30)
    })
    fireEvent.click(tab)
    expect(diff(afterLink, snapshot(ctx)).started).toBe(3)
  })

  it("honours data-sfx overrides on the element and on ancestors", () => {
    const { ctx } = mountUnlocked()

    // notify = 3 oscillators, 0 noise buffers, 1 echo delay.
    const notifyButton = makeButton({ "data-sfx": "notify" })
    let before = snapshot(ctx)
    fireEvent.click(notifyButton)
    let added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(3)
    expect(added.buffers).toBe(0)
    expect(added.delays).toBe(1)

    // Ancestor override: unlock = 8 oscillators + 2 noise buffers + 1 delay.
    const wrapper = document.createElement("div")
    wrapper.setAttribute("data-sfx", "unlock")
    const inner = document.createElement("span")
    inner.textContent = "Buy shelf"
    wrapper.appendChild(inner)
    document.body.appendChild(wrapper)
    before = snapshot(ctx)
    fireEvent.click(inner)
    added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(8)
    expect(added.buffers).toBe(2)
    expect(added.delays).toBe(1)
  })

  it("stays silent for disabled controls, data-sfx=none and plain text", () => {
    const { ctx } = mountUnlocked()

    const disabled = makeButton()
    disabled.disabled = true
    const ariaDisabled = makeButton({ "aria-disabled": "true" })
    const mutedWrapper = document.createElement("div")
    mutedWrapper.setAttribute("data-sfx", "none")
    const mutedButton = document.createElement("button")
    mutedButton.type = "button"
    mutedWrapper.appendChild(mutedButton)
    document.body.appendChild(mutedWrapper)
    const plain = document.createElement("p")
    plain.textContent = "Just text"
    document.body.appendChild(plain)

    const before = snapshot(ctx)
    fireEvent.click(disabled)
    fireEvent.click(ariaDisabled)
    fireEvent.click(mutedButton)
    fireEvent.click(plain)
    expect(diff(before, snapshot(ctx))).toEqual({
      oscillators: 0,
      buffers: 0,
      delays: 0,
      started: 0,
    })
  })

  it("plays nothing while a drag is armed or active", () => {
    const { ctx } = mountUnlocked()
    const button = makeButton()

    act(() => {
      useGameStore.getState().beginDrag({
        source: { kind: "slot", slotIndex: 1, materialId: 7 },
        pointerId: 1,
        startX: 10,
        startY: 10,
        x: 10,
        y: 10,
      })
    })
    const before = snapshot(ctx)
    fireEvent.click(button)
    expect(diff(before, snapshot(ctx)).started).toBe(0)

    act(() => {
      useGameStore.getState().cancelDrag()
    })
    fireEvent.click(button)
    expect(diff(before, snapshot(ctx)).started).toBe(3)
  })

  it("whooshes when a station opens from none and returns when it closes", () => {
    const { ctx } = mountUnlocked()

    let before = snapshot(ctx)
    act(() => {
      useGameStore
        .getState()
        .openLayer({ kind: "inventory", section: 1, invoker: "shelf-1" })
    })
    // camera-whoosh = 1 low tone + 2 swept noise layers.
    let added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(1)
    expect(added.buffers).toBe(2)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    before = snapshot(ctx)
    act(() => {
      useGameStore.getState().closeLayer()
    })
    // camera-return = 1 low tone + 2 swept noise layers.
    added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(1)
    expect(added.buffers).toBe(2)

    // Opening the notices popover is not a station flight.
    act(() => {
      vi.advanceTimersByTime(100)
    })
    before = snapshot(ctx)
    act(() => {
      useGameStore.getState().openLayer({ kind: "notices", invoker: "notices" })
    })
    expect(diff(before, snapshot(ctx)).started).toBe(0)
  })

  it("beeps once per robot cue (playingId transitions)", () => {
    const { ctx } = mountUnlocked()

    let before = snapshot(ctx)
    act(() => {
      useGameStore.getState().robotPlayStart(501)
    })
    // robot-beep = 4 oscillators (square + triangle per tone), no noise.
    let added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(4)
    expect(added.buffers).toBe(0)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    before = snapshot(ctx)
    act(() => {
      useGameStore.getState().robotPlayEnd(501)
    })
    expect(diff(before, snapshot(ctx)).started).toBe(0)

    act(() => {
      vi.advanceTimersByTime(100)
    })
    before = snapshot(ctx)
    act(() => {
      useGameStore.getState().robotPlayStart(502)
    })
    added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBe(4)
  })

  it("manages ambience with soundOn and plays a chime when sound returns", () => {
    const { ctx } = mountUnlocked()
    expect(isAmbienceRunning()).toBe(true)

    act(() => {
      useGameStore.getState().toggleSound()
    })
    expect(useGameStore.getState().soundOn).toBe(false)
    expect(isAmbienceRunning()).toBe(false)

    const before = snapshot(ctx)
    act(() => {
      useGameStore.getState().toggleSound()
    })
    expect(useGameStore.getState().soundOn).toBe(true)
    // Confirmation chime (success = 4 oscillators + echo) and ambience back.
    const added = diff(before, snapshot(ctx))
    expect(added.oscillators).toBeGreaterThanOrEqual(4)
    expect(added.delays).toBe(1)
    expect(isAmbienceRunning()).toBe(true)
  })

  it("pauses ambience while the page is hidden and resumes when visible", () => {
    mountUnlocked()
    expect(isAmbienceRunning()).toBe(true)

    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => true,
    })
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(isAmbienceRunning()).toBe(false)

    delete (document as unknown as { hidden?: boolean }).hidden
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(isAmbienceRunning()).toBe(true)
  })

  it("cleans up listeners, subscriptions and ambience on unmount", () => {
    const { unmount, ctx } = mountUnlocked()
    const button = makeButton()

    unmount()
    expect(isAmbienceRunning()).toBe(false)
    const before = snapshot(ctx)

    fireEvent.click(button)
    act(() => {
      useGameStore
        .getState()
        .openLayer({ kind: "market", tab: "buy", invoker: "market" })
      useGameStore.getState().robotPlayStart(777)
      useGameStore.getState().toggleSound()
    })
    expect(diff(before, snapshot(ctx)).started).toBe(0)
    // No gesture listener remains either: no new context is created.
    const instances = FakeAudioContext.instances.length
    window.dispatchEvent(new Event("keydown"))
    expect(FakeAudioContext.instances.length).toBe(instances)
  })

  it("is a silent no-op without AudioContext (jsdom / SSR)", () => {
    vi.stubGlobal("AudioContext", undefined)
    vi.stubGlobal("webkitAudioContext", undefined)
    const { unmount } = renderHook(() => useSfxBridge())
    const button = makeButton()

    expect(() => {
      window.dispatchEvent(new Event("pointerdown"))
      window.dispatchEvent(new Event("keydown"))
      fireEvent.click(button)
      act(() => {
        useGameStore
          .getState()
          .openLayer({ kind: "inventory", section: 1, invoker: "shelf-1" })
        useGameStore.getState().robotPlayStart(9)
        useGameStore.getState().toggleSound()
        document.dispatchEvent(new Event("visibilitychange"))
      })
    }).not.toThrow()
    expect(isAmbienceRunning()).toBe(false)
    unmount()
  })
})
