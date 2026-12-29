import { afterEach, describe, expect, it, vi } from "vitest"
import {
  MAX_TIMEOUT_MS,
  decodeJwtPayload,
  getTokenExpiry,
  isTokenExpired,
  msUntilExpiry,
  timeoutDelay,
} from "./jwt"

function base64UrlFromBytes(bytes: Uint8Array): string {
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function base64Url(text: string): string {
  return base64UrlFromBytes(new TextEncoder().encode(text))
}

/** Standard base64 (with `=` padding) for a JSON string. */
function base64Padded(text: string): string {
  return btoa(text)
}

const HEADER = base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))
const SIGNATURE = "c2lnbmF0dXJl"

function tokenFor(payload: unknown, signature: string = SIGNATURE): string {
  return `${HEADER}.${base64Url(JSON.stringify(payload))}.${signature}`
}

const FUTURE_EXP = 1_800_000_000
const VALID_PAYLOAD = { username: "alice", user_id: 7, exp: FUTURE_EXP }

afterEach(() => {
  vi.useRealTimers()
})

describe("decodeJwtPayload", () => {
  it("decodes username, user_id and exp from a valid token", () => {
    const token = tokenFor(VALID_PAYLOAD)

    expect(decodeJwtPayload(token)).toEqual({
      username: "alice",
      userId: 7,
      exp: FUTURE_EXP,
    })
  })

  it("decodes a backend-shaped token with extra claims and hyphen/underscore base64url", () => {
    const token = tokenFor({
      username: "ÿÿÿ>>>???",
      user_id: 42,
      exp: 1_900_000_000,
      iat: 1_900_000_000 - 3600,
    })
    // The encoded payload must actually exercise the URL-safe alphabet.
    expect(token.split(".")[1]).toMatch(/[-_]/)

    expect(decodeJwtPayload(token)).toEqual({
      username: "ÿÿÿ>>>???",
      userId: 42,
      exp: 1_900_000_000,
    })
  })

  it("decodes unicode usernames (UTF-8) intact", () => {
    const username = "Ægir 炼金 🧪"
    const token = tokenFor({ username, user_id: 3, exp: FUTURE_EXP })

    expect(decodeJwtPayload(token)?.username).toBe(username)
  })

  it("accepts correctly padded base64url payload segments", () => {
    const onePad = JSON.stringify({
      username: "ali",
      user_id: 7,
      exp: FUTURE_EXP,
    })
    const twoPad = JSON.stringify({
      username: "al",
      user_id: 7,
      exp: FUTURE_EXP,
    })
    const paddedOne = base64Padded(onePad)
    const paddedTwo = base64Padded(twoPad)
    expect(paddedOne.endsWith("=") && !paddedOne.endsWith("==")).toBe(true)
    expect(paddedTwo.endsWith("==")).toBe(true)

    const toUrl = (value: string) =>
      value.replace(/\+/g, "-").replace(/\//g, "_")

    expect(
      decodeJwtPayload(`${HEADER}.${toUrl(paddedOne)}.${SIGNATURE}`)?.username
    ).toBe("ali")
    expect(
      decodeJwtPayload(`${HEADER}.${toUrl(paddedTwo)}.${SIGNATURE}`)?.username
    ).toBe("al")
  })

  it("does not verify the signature (any non-empty signature segment is accepted)", () => {
    const token = `${HEADER}.${base64Url(JSON.stringify(VALID_PAYLOAD))}.x`

    expect(decodeJwtPayload(token)?.userId).toBe(7)
  })

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a number", 12345],
    ["an object", { token: "a.b.c" }],
    ["an empty string", ""],
    ["a single segment", "abc"],
    ["two segments", `${HEADER}.${base64Url(JSON.stringify(VALID_PAYLOAD))}`],
    [
      "four segments",
      `${HEADER}.${base64Url(JSON.stringify(VALID_PAYLOAD))}.${SIGNATURE}.extra`,
    ],
    [
      "an empty header segment",
      `.${base64Url(JSON.stringify(VALID_PAYLOAD))}.${SIGNATURE}`,
    ],
    ["an empty payload segment", `${HEADER}..${SIGNATURE}`],
    [
      "an empty signature segment",
      `${HEADER}.${base64Url(JSON.stringify(VALID_PAYLOAD))}.`,
    ],
    [
      "a header with invalid base64url",
      `!!!.${base64Url(JSON.stringify(VALID_PAYLOAD))}.${SIGNATURE}`,
    ],
    [
      "a header that is not JSON",
      `${base64Url("hello")}.${base64Url(JSON.stringify(VALID_PAYLOAD))}.${SIGNATURE}`,
    ],
    ["a token with surrounding whitespace", ` ${tokenFor(VALID_PAYLOAD)}`],
  ])("returns null for a token with %s", (_label, token) => {
    expect(decodeJwtPayload(token)).toBeNull()
  })

  it.each([
    ["invalid base64url characters", "@@@@"],
    ["base64url length 1 mod 4", "a"],
    ["standard base64 '+' alphabet", "ab+c"],
    ["standard base64 '/' alphabet", "ab/c"],
    ["too much padding", "eyJhIjoxfQ==="],
    ["padding with a wrong length", "eyJhIjoxfQ="],
    ["padding where none belongs", "eyJh="],
    ["padding in the middle", "eyJ=hIjoxfQ"],
    ["non-JSON text", base64Url("not json")],
    ["a JSON array", base64Url("[1,2,3]")],
    ["a JSON string", base64Url('"hello"')],
    ["a JSON number", base64Url("42")],
    ["JSON null", base64Url("null")],
    [
      "invalid UTF-8 bytes",
      base64UrlFromBytes(new Uint8Array([0xff, 0xfe, 0x7b])),
    ],
  ])("returns null for a payload with %s", (_label, payloadSegment) => {
    expect(
      decodeJwtPayload(`${HEADER}.${payloadSegment}.${SIGNATURE}`)
    ).toBeNull()
  })

  it.each([
    ["exp is missing", { username: "alice", user_id: 7 }],
    ["exp is zero", { username: "alice", user_id: 7, exp: 0 }],
    ["exp is negative", { username: "alice", user_id: 7, exp: -10 }],
    ["exp is a string", { username: "alice", user_id: 7, exp: "1800000000" }],
    ["exp is null", { username: "alice", user_id: 7, exp: null }],
    ["username is missing", { user_id: 7, exp: FUTURE_EXP }],
    ["username is empty", { username: "", user_id: 7, exp: FUTURE_EXP }],
    ["username is not a string", { username: 12, user_id: 7, exp: FUTURE_EXP }],
    ["user_id is missing", { username: "alice", exp: FUTURE_EXP }],
    ["user_id is zero", { username: "alice", user_id: 0, exp: FUTURE_EXP }],
    [
      "user_id is negative",
      { username: "alice", user_id: -7, exp: FUTURE_EXP },
    ],
    [
      "user_id is a numeric string",
      { username: "alice", user_id: "7", exp: FUTURE_EXP },
    ],
    [
      "user_id is fractional",
      { username: "alice", user_id: 7.5, exp: FUTURE_EXP },
    ],
  ])("returns null when %s", (_label, payload) => {
    expect(decodeJwtPayload(tokenFor(payload))).toBeNull()
  })
})

describe("getTokenExpiry", () => {
  it("converts exp seconds to epoch milliseconds", () => {
    expect(getTokenExpiry(tokenFor(VALID_PAYLOAD))).toBe(FUTURE_EXP * 1000)
  })

  it("accepts a fractional exp", () => {
    expect(
      getTokenExpiry(
        tokenFor({ username: "alice", user_id: 7, exp: 1_800_000_000.5 })
      )
    ).toBe(1_800_000_000_500)
  })

  it.each([
    ["malformed token", "not-a-token"],
    ["missing exp", tokenFor({ username: "alice", user_id: 7 })],
    [
      "string exp",
      tokenFor({ username: "alice", user_id: 7, exp: "1800000000" }),
    ],
    ["zero exp", tokenFor({ username: "alice", user_id: 7, exp: 0 })],
    ["negative exp", tokenFor({ username: "alice", user_id: 7, exp: -5 })],
    ["null exp", tokenFor({ username: "alice", user_id: 7, exp: null })],
    [
      "overflowing exp",
      tokenFor({ username: "alice", user_id: 7, exp: 1e306 }),
    ],
  ])("returns null for %s", (_label, token) => {
    expect(getTokenExpiry(token)).toBeNull()
  })

  it("only depends on exp, not on the other claims", () => {
    const token = tokenFor({ user_id: 7, exp: FUTURE_EXP })

    expect(getTokenExpiry(token)).toBe(FUTURE_EXP * 1000)
    expect(decodeJwtPayload(token)).toBeNull()
  })
})

describe("isTokenExpired", () => {
  const token = tokenFor(VALID_PAYLOAD)
  const expMs = FUTURE_EXP * 1000

  it("is false before expiry", () => {
    expect(isTokenExpired(token, expMs - 1)).toBe(false)
  })

  it("is true at the exact expiry boundary", () => {
    expect(isTokenExpired(token, expMs)).toBe(true)
  })

  it("is true after expiry", () => {
    expect(isTokenExpired(token, expMs + 1)).toBe(true)
  })

  it("defaults to Date.now()", () => {
    vi.useFakeTimers()

    vi.setSystemTime(expMs - 1)
    expect(isTokenExpired(token)).toBe(false)

    vi.setSystemTime(expMs)
    expect(isTokenExpired(token)).toBe(true)
  })

  it.each([
    ["a malformed token", "garbage"],
    ["a null token", null],
    ["a token without exp", tokenFor({ username: "alice", user_id: 7 })],
    [
      "a token with a string exp",
      tokenFor({ username: "alice", user_id: 7, exp: "1800000000" }),
    ],
  ])("treats %s as expired", (_label, badToken) => {
    expect(isTokenExpired(badToken, 0)).toBe(true)
  })
})

describe("msUntilExpiry", () => {
  const token = tokenFor(VALID_PAYLOAD)
  const expMs = FUTURE_EXP * 1000

  it("returns the remaining milliseconds", () => {
    expect(msUntilExpiry(token, expMs - 60_000)).toBe(60_000)
  })

  it("clamps to zero at and after expiry", () => {
    expect(msUntilExpiry(token, expMs)).toBe(0)
    expect(msUntilExpiry(token, expMs + 60_000)).toBe(0)
  })

  it("returns zero for malformed tokens", () => {
    expect(msUntilExpiry("garbage", 0)).toBe(0)
    expect(msUntilExpiry(null, 0)).toBe(0)
  })

  it("defaults to Date.now()", () => {
    vi.useFakeTimers()
    vi.setSystemTime(expMs - 5_000)

    expect(msUntilExpiry(token)).toBe(5_000)
  })
})

describe("timeoutDelay", () => {
  it("passes through a short remaining delay", () => {
    expect(timeoutDelay(250)).toBe(250)
  })

  it("chunks long delays at the setTimeout ceiling", () => {
    expect(timeoutDelay(MAX_TIMEOUT_MS + 1)).toBe(MAX_TIMEOUT_MS)
    expect(timeoutDelay(10 * 365 * 24 * 60 * 60 * 1000)).toBe(MAX_TIMEOUT_MS)
  })

  it("uses the ceiling itself as-is", () => {
    expect(timeoutDelay(MAX_TIMEOUT_MS)).toBe(MAX_TIMEOUT_MS)
  })

  it("honours a custom ceiling", () => {
    expect(timeoutDelay(5_000, 1_000)).toBe(1_000)
  })

  it.each([
    0,
    -1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
  ])("returns zero for %s", (remaining) => {
    expect(timeoutDelay(remaining)).toBe(0)
  })
})
