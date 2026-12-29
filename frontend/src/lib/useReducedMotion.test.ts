import { act, renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useReducedMotion } from "./useReducedMotion"

type ChangeHandler = (event: MediaQueryListEvent) => void

function stubMatchMedia(matches: boolean) {
  const listeners = new Set<ChangeHandler>()
  const query = {
    matches,
    addEventListener: (_type: string, handler: ChangeHandler) => {
      listeners.add(handler)
    },
    removeEventListener: (_type: string, handler: ChangeHandler) => {
      listeners.delete(handler)
    },
  }
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => query as unknown as MediaQueryList)
  )
  return {
    query,
    dispatch(next: boolean) {
      query.matches = next
      for (const handler of [...listeners]) {
        handler({ matches: next } as MediaQueryListEvent)
      }
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("useReducedMotion", () => {
  it("reads the initial matchMedia value", () => {
    stubMatchMedia(true)
    const { result } = renderHook(() => useReducedMotion())
    expect(result.current).toBe(true)
  })

  it("follows live changes", () => {
    const { query, dispatch } = stubMatchMedia(false)
    const { result } = renderHook(() => useReducedMotion())
    expect(result.current).toBe(false)
    act(() => dispatch(true))
    expect(query.matches).toBe(true)
    expect(result.current).toBe(true)
    act(() => dispatch(false))
    expect(result.current).toBe(false)
  })

  it("honours an explicit override", () => {
    stubMatchMedia(true)
    const { result } = renderHook(() => useReducedMotion(false))
    expect(result.current).toBe(false)
  })

  it("is false when matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined)
    const { result } = renderHook(() => useReducedMotion())
    expect(result.current).toBe(false)
  })
})
