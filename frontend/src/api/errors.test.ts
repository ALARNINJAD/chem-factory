import { describe, expect, it } from "vitest"
import {
  ApiError,
  FALLBACK_ERROR_CODE,
  INVALID_RESPONSE_CODE,
  NetworkError,
  isAbortError,
  isApiError,
  isNetworkError,
  parseApiError,
} from "./errors"

describe("ApiError", () => {
  it("exposes status, code, serverMessage and details", () => {
    const error = new ApiError(
      409,
      "insufficient balance",
      "not enough coins",
      {
        needed: 120,
      }
    )
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(ApiError)
    expect(error.name).toBe("ApiError")
    expect(error.status).toBe(409)
    expect(error.code).toBe("insufficient balance")
    expect(error.serverMessage).toBe("not enough coins")
    expect(error.message).toBe("not enough coins")
    expect(error.details).toEqual({ needed: 120 })
  })

  it("defaults serverMessage and details", () => {
    const error = new ApiError(500, "internal error")
    expect(error.serverMessage).toBe("")
    expect(error.details).toBeUndefined()
    expect(error.message).toBe("internal error")
  })

  it("uses a status message when code and serverMessage are empty", () => {
    expect(new ApiError(418, "").message).toBe("Request failed with status 418")
  })

  it("keeps details when provided, including null", () => {
    expect(new ApiError(400, "bad").details).toBeUndefined()
    expect(new ApiError(400, "bad", "", null).details).toBeNull()
    expect(new ApiError(400, "bad", "", { field: "name" }).details).toEqual({
      field: "name",
    })
  })
})

describe("NetworkError", () => {
  it("defaults to kind 'network' with status 0", () => {
    const error = new NetworkError()
    expect(error).toBeInstanceOf(Error)
    expect(error).toBeInstanceOf(NetworkError)
    expect(error.name).toBe("NetworkError")
    expect(error.kind).toBe("network")
    expect(error.status).toBe(0)
    expect(error.message).toBe("Network request failed")
    expect(error.cause).toBeUndefined()
  })

  it("has distinct messages per kind", () => {
    expect(new NetworkError("timeout").message).toBe("Request timed out")
    expect(new NetworkError("aborted").message).toBe("Request was aborted")
  })

  it("accepts a custom message and keeps the cause", () => {
    const cause = new TypeError("Failed to fetch")
    const error = new NetworkError("network", "custom", cause)
    expect(error.message).toBe("custom")
    expect(error.cause).toBe(cause)
    expect(error.kind).toBe("network")
  })
})

describe("isApiError", () => {
  it("accepts ApiError instances", () => {
    expect(isApiError(new ApiError(400, "bad"))).toBe(true)
  })

  it("accepts structural ApiError lookalikes", () => {
    const lookalike = Object.assign(new Error("x"), {
      name: "ApiError",
      status: 409,
      code: "conflict",
      serverMessage: "",
    })
    expect(isApiError(lookalike)).toBe(true)
  })

  it("rejects everything else", () => {
    const wrongStatus = Object.assign(new Error("x"), {
      name: "ApiError",
      status: "409",
      code: "conflict",
      serverMessage: "",
    })
    const missingCode = Object.assign(new Error("x"), {
      name: "ApiError",
      status: 409,
      serverMessage: "",
    })
    expect(isApiError(wrongStatus)).toBe(false)
    expect(isApiError(missingCode)).toBe(false)
    expect(isApiError(new Error("x"))).toBe(false)
    expect(isApiError(new NetworkError())).toBe(false)
    expect(isApiError(null)).toBe(false)
    expect(isApiError(undefined)).toBe(false)
    expect(isApiError("ApiError")).toBe(false)
    expect(isApiError({ status: 400, code: "bad" })).toBe(false)
  })
})

describe("isNetworkError", () => {
  it("accepts NetworkError instances for every kind", () => {
    expect(isNetworkError(new NetworkError())).toBe(true)
    expect(isNetworkError(new NetworkError("timeout"))).toBe(true)
    expect(isNetworkError(new NetworkError("aborted"))).toBe(true)
  })

  it("accepts structural NetworkError lookalikes", () => {
    const lookalike = Object.assign(new Error("x"), {
      name: "NetworkError",
      status: 0,
      kind: "timeout",
    })
    expect(isNetworkError(lookalike)).toBe(true)
  })

  it("rejects everything else", () => {
    const wrongKind = Object.assign(new Error("x"), {
      name: "NetworkError",
      status: 0,
      kind: "other",
    })
    const wrongStatus = Object.assign(new Error("x"), {
      name: "NetworkError",
      status: 500,
      kind: "network",
    })
    expect(isNetworkError(wrongKind)).toBe(false)
    expect(isNetworkError(wrongStatus)).toBe(false)
    expect(isNetworkError(new Error("x"))).toBe(false)
    expect(isNetworkError(new ApiError(500, "internal error"))).toBe(false)
    expect(isNetworkError(null)).toBe(false)
    expect(isNetworkError("NetworkError")).toBe(false)
  })
})

describe("isAbortError", () => {
  it("detects DOMException and Error aborts", () => {
    expect(isAbortError(new DOMException("Aborted", "AbortError"))).toBe(true)
    const abort = new Error("aborted")
    abort.name = "AbortError"
    expect(isAbortError(abort)).toBe(true)
    expect(isAbortError({ name: "AbortError" })).toBe(true)
  })

  it("rejects other values", () => {
    expect(isAbortError(new DOMException("Timed out", "TimeoutError"))).toBe(
      false
    )
    expect(isAbortError(new TypeError("Failed to fetch"))).toBe(false)
    expect(isAbortError(null)).toBe(false)
    expect(isAbortError(undefined)).toBe(false)
    expect(isAbortError("AbortError")).toBe(false)
  })
})

describe("parseApiError", () => {
  it("parses a backend error envelope", () => {
    expect(
      parseApiError(409, '{"error":"insufficient balance","message":"oops"}')
    ).toEqual({ code: "insufficient balance", message: "oops" })
  })

  it("accepts an envelope without message", () => {
    expect(parseApiError(400, '{"error":"invalid mix id"}')).toEqual({
      code: "invalid mix id",
      message: "",
    })
  })

  it("collapses whitespace and trims the code", () => {
    expect(
      parseApiError(400, '{"error":"  bad input ","message":"  a\\n  b  "}')
    ).toEqual({ code: "bad input", message: "a b" })
  })

  it("collects extra envelope fields as details", () => {
    expect(
      parseApiError(
        400,
        '{"error":"invalid material name","message":"bad","field":"name","limit":50}'
      )
    ).toEqual({
      code: "invalid material name",
      message: "bad",
      details: { field: "name", limit: 50 },
    })
  })

  it("ignores non-string error/message values", () => {
    expect(parseApiError(400, '{"error":42,"message":["x"]}')).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The request could not be processed.",
    })
    expect(parseApiError(400, '{"error":"bad","message":7}')).toEqual({
      code: "bad",
      message: "",
    })
  })

  it("drops HTML inside an envelope message", () => {
    expect(
      parseApiError(
        400,
        '{"error":"bad gateway","message":"<html><body>502</body></html>"}'
      )
    ).toEqual({ code: "bad gateway", message: "" })
  })

  it.each([
    [400, "The request could not be processed."],
    [401, "Your session has expired. Please sign in again."],
    [403, "You do not have access to that."],
    [404, "That could not be found."],
    [409, "That action conflicts with the current state."],
    [429, "Too many requests. Please try again shortly."],
    [500, "The server ran into a problem. Please try again."],
    [503, "The server ran into a problem. Please try again."],
    [418, "The request failed."],
  ])("uses a status fallback for status %i", (status, message) => {
    expect(parseApiError(status, "")).toEqual({
      code: FALLBACK_ERROR_CODE,
      message,
    })
  })

  it("uses plain text bodies as the message", () => {
    expect(parseApiError(404, "  mix   not\nfound  ")).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "mix not found",
    })
  })

  it("caps plain text messages at 200 characters", () => {
    const parsed = parseApiError(500, "x".repeat(300))
    expect(parsed.code).toBe(FALLBACK_ERROR_CODE)
    expect(parsed.message).toHaveLength(200)
    expect(parsed.message).toBe("x".repeat(200))
  })

  it.each([
    "<html><body><h1>502 Bad Gateway</h1></body></html>",
    "<!DOCTYPE html><p>proxy error</p>",
    "<HTML>UPPERCASE</HTML>",
    "  <div>nginx</div> ",
  ])("never echoes raw HTML: %s", (body) => {
    const parsed = parseApiError(502, body)
    expect(parsed).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
    expect(parsed.message).not.toContain("<")
  })

  it("falls back for JSON that is not an error envelope", () => {
    expect(parseApiError(500, "[]")).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
    expect(parseApiError(500, '"just a string"')).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
    expect(parseApiError(500, "null")).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
    expect(parseApiError(500, '{"message":"no code"}')).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
    expect(parseApiError(500, '{"error":"   "}')).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "The server ran into a problem. Please try again.",
    })
  })

  it("treats whitespace-only bodies as empty", () => {
    expect(parseApiError(404, " \n\t ")).toEqual({
      code: FALLBACK_ERROR_CODE,
      message: "That could not be found.",
    })
  })

  it("keeps a local constant for invalid 2xx bodies", () => {
    expect(INVALID_RESPONSE_CODE).toBe("invalid response")
  })
})
