import { afterEach, describe, expect, it, vi } from "vitest"
import {
  DEFAULT_ASSET_BASE_URL,
  DEFAULT_ROBOT_POLL_MS,
  env,
  parsePositiveInt,
  resolveApiBaseUrl,
  resolveAssetBaseUrl,
  resolveRobotPollMs,
  stripTrailingSlashes,
} from "./env"

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("stripTrailingSlashes", () => {
  it("removes one or many trailing slashes", () => {
    expect(stripTrailingSlashes("http://x/")).toBe("http://x")
    expect(stripTrailingSlashes("http://x///")).toBe("http://x")
  })

  it("leaves values without trailing slashes untouched", () => {
    expect(stripTrailingSlashes("http://x/a")).toBe("http://x/a")
    expect(stripTrailingSlashes("")).toBe("")
    expect(stripTrailingSlashes("/")).toBe("")
  })
})

describe("parsePositiveInt", () => {
  it("accepts positive integers as strings or numbers", () => {
    expect(parsePositiveInt("15000", 1)).toBe(15000)
    expect(parsePositiveInt(" 2500 ", 1)).toBe(2500)
    expect(parsePositiveInt("0500", 1)).toBe(500)
    expect(parsePositiveInt(3000, 1)).toBe(3000)
  })

  it.each([
    "",
    "   ",
    "0",
    "-5",
    "15.5",
    "1e3",
    "15000ms",
    "0x10",
    "abc",
    "Infinity",
    "9007199254740993",
    0,
    -1,
    1.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    null,
    undefined,
    true,
    {},
  ])("falls back for invalid value %j", (raw) => {
    expect(parsePositiveInt(raw, 42)).toBe(42)
  })
})

describe("resolveApiBaseUrl", () => {
  it("returns an empty string for unset, empty or whitespace input", () => {
    expect(resolveApiBaseUrl(undefined)).toBe("")
    expect(resolveApiBaseUrl("")).toBe("")
    expect(resolveApiBaseUrl("   ")).toBe("")
  })

  it("trims whitespace and trailing slashes", () => {
    expect(resolveApiBaseUrl(" https://api.example.com/ ")).toBe(
      "https://api.example.com"
    )
    expect(resolveApiBaseUrl("/api/")).toBe("/api")
  })

  it("ignores non-string values", () => {
    expect(resolveApiBaseUrl(123)).toBe("")
  })
})

describe("resolveAssetBaseUrl", () => {
  it("uses the MinIO default when unset or empty", () => {
    expect(DEFAULT_ASSET_BASE_URL).toBe(
      "http://localhost:9000/chem-factory-assets"
    )
    expect(resolveAssetBaseUrl(undefined)).toBe(DEFAULT_ASSET_BASE_URL)
    expect(resolveAssetBaseUrl("")).toBe(DEFAULT_ASSET_BASE_URL)
    expect(resolveAssetBaseUrl("   ")).toBe(DEFAULT_ASSET_BASE_URL)
    expect(resolveAssetBaseUrl("/")).toBe(DEFAULT_ASSET_BASE_URL)
  })

  it("trims whitespace and trailing slashes", () => {
    expect(resolveAssetBaseUrl(" https://cdn.example.com/assets/// ")).toBe(
      "https://cdn.example.com/assets"
    )
  })
})

describe("resolveRobotPollMs", () => {
  it("parses positive integers and defaults otherwise", () => {
    expect(DEFAULT_ROBOT_POLL_MS).toBe(15000)
    expect(resolveRobotPollMs("5000")).toBe(5000)
    expect(resolveRobotPollMs("0")).toBe(15000)
    expect(resolveRobotPollMs("-10")).toBe(15000)
    expect(resolveRobotPollMs("fast")).toBe(15000)
    expect(resolveRobotPollMs(undefined)).toBe(15000)
  })
})

describe("env getters", () => {
  it("uses defaults when env vars are empty", () => {
    vi.stubEnv("VITE_API_BASE_URL", "")
    vi.stubEnv("VITE_ASSET_BASE_URL", "")
    vi.stubEnv("VITE_ROBOT_POLL_MS", "")

    expect(env.apiBaseUrl).toBe("")
    expect(env.assetBaseUrl).toBe(DEFAULT_ASSET_BASE_URL)
    expect(env.robotPollMs).toBe(DEFAULT_ROBOT_POLL_MS)
  })

  it("reads stubbed import.meta.env values on each access", () => {
    vi.stubEnv("VITE_API_BASE_URL", "https://api.example.com/")
    vi.stubEnv("VITE_ASSET_BASE_URL", "https://cdn.example.com/bucket/")
    vi.stubEnv("VITE_ROBOT_POLL_MS", "2500")

    expect(env.apiBaseUrl).toBe("https://api.example.com")
    expect(env.assetBaseUrl).toBe("https://cdn.example.com/bucket")
    expect(env.robotPollMs).toBe(2500)

    vi.stubEnv("VITE_ROBOT_POLL_MS", "not-a-number")
    expect(env.robotPollMs).toBe(15000)
  })
})
