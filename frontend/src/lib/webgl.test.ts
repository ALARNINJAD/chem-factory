import { afterEach, describe, expect, it, vi } from "vitest"

async function loadWebgl() {
  vi.resetModules()
  return import("./webgl")
}

function fakeContext() {
  const loseContext = vi.fn()
  const getExtension = vi.fn(() => ({ loseContext }))
  const gl = { getExtension } as unknown as WebGL2RenderingContext
  return { gl, getExtension, loseContext }
}

function mockGetContext(impl: (contextId: string) => unknown) {
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockImplementation(((contextId: string) =>
      impl(contextId)) as typeof HTMLCanvasElement.prototype.getContext)
}

const originalConnection = Object.getOwnPropertyDescriptor(
  navigator,
  "connection"
)

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalConnection) {
    Object.defineProperty(navigator, "connection", originalConnection)
  } else {
    Reflect.deleteProperty(navigator, "connection")
  }
})

describe("hasWebGL2", () => {
  it("returns true when a webgl2 context is available and releases the probe", async () => {
    const { gl, getExtension, loseContext } = fakeContext()
    const getContext = mockGetContext(() => gl)
    const { hasWebGL2, supportsWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(true)
    expect(getContext).toHaveBeenCalledWith("webgl2")
    expect(getExtension).toHaveBeenCalledWith("WEBGL_lose_context")
    expect(loseContext).toHaveBeenCalledTimes(1)
    expect(supportsWebGL2).toBe(hasWebGL2)
  })

  it("caches the first probe result", async () => {
    const { gl } = fakeContext()
    const getContext = mockGetContext(() => gl)
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(true)
    getContext.mockReturnValue(null)
    expect(hasWebGL2()).toBe(true)
    expect(getContext).toHaveBeenCalledTimes(1)
  })

  it("caches a negative result too", async () => {
    const getContext = mockGetContext(() => null)
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(false)
    expect(hasWebGL2()).toBe(false)
    expect(getContext).toHaveBeenCalledTimes(1)
  })

  it("still returns true when the lose-context extension is missing", async () => {
    const gl = {
      getExtension: vi.fn(() => null),
    } as unknown as WebGL2RenderingContext
    mockGetContext(() => gl)
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(true)
  })

  it("returns false when no webgl2 context can be created", async () => {
    mockGetContext(() => null)
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(false)
  })

  it("returns false when getContext throws", async () => {
    mockGetContext(() => {
      throw new Error("not implemented")
    })
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(false)
  })

  it("returns false when canvas creation fails", async () => {
    vi.spyOn(document, "createElement").mockImplementation(() => {
      throw new Error("no canvas")
    })
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(false)
  })

  it("returns false when there is no document (SSR)", async () => {
    vi.stubGlobal("document", undefined)
    const { hasWebGL2 } = await loadWebgl()

    expect(hasWebGL2()).toBe(false)
  })
})

describe("prefersReducedData / isSaveData", () => {
  function setConnection(connection: unknown) {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => connection,
    })
  }

  it("is true only when navigator.connection.saveData is true", async () => {
    const { prefersReducedData, isSaveData } = await loadWebgl()
    expect(isSaveData).toBe(prefersReducedData)

    setConnection({ saveData: true })
    expect(prefersReducedData()).toBe(true)

    setConnection({ saveData: false })
    expect(prefersReducedData()).toBe(false)

    setConnection({})
    expect(prefersReducedData()).toBe(false)

    setConnection(undefined)
    expect(prefersReducedData()).toBe(false)
  })

  it("returns false when navigator.connection throws", async () => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      get: () => {
        throw new Error("blocked")
      },
    })
    const { prefersReducedData } = await loadWebgl()

    expect(prefersReducedData()).toBe(false)
  })
})
