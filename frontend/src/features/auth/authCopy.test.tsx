import { describe, expect, it } from "vitest"

import { ApiError, NetworkError } from "@/api/errors"
import {
  AUTH_COPY,
  authErrorCopy,
  validateAuthFields,
  validatePassword,
  validateUsername,
} from "@/features/auth/authCopy"
import type { AuthField } from "@/features/auth/authCopy"

describe("client validation (mirrors backend bounds)", () => {
  it("accepts names with inner spaces and values at the exact limits", () => {
    expect(
      validateAuthFields({ username: "wren the alchemist", password: "x" })
    ).toEqual({})
    expect(validateUsername("w".repeat(50))).toBeUndefined()
    expect(validateUsername("é".repeat(50))).toBeUndefined() // 50 runes, 100 bytes
    expect(validateUsername(" wren ")).toBeUndefined() // never trimmed for sending
    expect(validatePassword("a".repeat(72))).toBeUndefined()
    expect(validatePassword("é".repeat(36))).toBeUndefined() // 72 bytes
  })

  it("rejects empty or whitespace-only usernames", () => {
    expect(validateUsername("")).toBe(AUTH_COPY.errors.usernameEmpty)
    expect(validateUsername("   \t ")).toBe(AUTH_COPY.errors.usernameEmpty)
  })

  it("rejects usernames over 50 runes and passwords over 72 bytes", () => {
    expect(validateUsername("w".repeat(51))).toBe(
      AUTH_COPY.errors.usernameTooLong
    )
    expect(validateUsername("é".repeat(51))).toBe(
      AUTH_COPY.errors.usernameTooLong
    )
    expect(validatePassword("")).toBe(AUTH_COPY.errors.passwordEmpty)
    expect(validatePassword("a".repeat(73))).toBe(
      AUTH_COPY.errors.passwordTooLong
    )
    // 37 runes but 74 UTF-8 bytes: the byte cap is what counts.
    expect(validatePassword("é".repeat(37))).toBe(
      AUTH_COPY.errors.passwordTooLong
    )
  })

  it("reports both invalid fields together", () => {
    expect(validateAuthFields({ username: "  ", password: "" })).toEqual({
      username: AUTH_COPY.errors.usernameEmpty,
      password: AUTH_COPY.errors.passwordEmpty,
    })
  })
})

type CopyRow = {
  name: string
  error: unknown
  message: string
  fields: AuthField[]
  focus?: AuthField
}

const ROWS: CopyRow[] = [
  {
    name: "401 invalid credentials",
    error: new ApiError(401, "invalid credentials", "invalid credentials"),
    message: AUTH_COPY.errors.invalidCredentials,
    fields: ["username", "password"],
    focus: "username",
  },
  {
    name: "403 user already exists",
    error: new ApiError(403, "user already exists", "this username is already taken"),
    message: AUTH_COPY.errors.userTaken,
    fields: ["username"],
    focus: "username",
  },
  {
    name: "400 username is empty",
    error: new ApiError(400, "username is empty"),
    message: AUTH_COPY.errors.usernameEmpty,
    fields: ["username"],
    focus: "username",
  },
  {
    name: "400 username is too long",
    error: new ApiError(400, "username is too long"),
    message: AUTH_COPY.errors.usernameTooLong,
    fields: ["username"],
    focus: "username",
  },
  {
    name: "400 password is empty",
    error: new ApiError(400, "password is empty"),
    message: AUTH_COPY.errors.passwordEmpty,
    fields: ["password"],
    focus: "password",
  },
  {
    name: "400 password is too long",
    error: new ApiError(400, "password is too long"),
    message: AUTH_COPY.errors.passwordTooLong,
    fields: ["password"],
    focus: "password",
  },
  {
    name: "400 invalid request body",
    error: new ApiError(400, "invalid request body", "request body is missing or malformed"),
    message: AUTH_COPY.errors.invalidBody,
    fields: [],
  },
  {
    name: "403 forbidden (other)",
    error: new ApiError(403, "forbidden", "you do not have access to this resource"),
    message: AUTH_COPY.errors.forbidden,
    fields: [],
  },
  {
    name: "409 other conflict",
    error: new ApiError(409, "something changed", "state moved on"),
    message: AUTH_COPY.errors.conflict,
    fields: [],
  },
  {
    name: "429 rate limited",
    error: new ApiError(429, "too many requests", "slow down"),
    message: AUTH_COPY.errors.tooMany,
    fields: [],
  },
  {
    name: "400 unmapped code",
    error: new ApiError(400, "unexpected error", "The request could not be processed."),
    message: AUTH_COPY.errors.invalidForm,
    fields: [],
  },
  {
    name: "500 unexpected error",
    error: new ApiError(500, "unexpected error", "an unexpected error occurred"),
    message: AUTH_COPY.errors.flickered,
    fields: [],
  },
  {
    name: "503 empty code",
    error: new ApiError(503, "", "service unavailable"),
    message: AUTH_COPY.errors.flickered,
    fields: [],
  },
  {
    name: "404 unexpected",
    error: new ApiError(404, "not found", "No fetch stub route"),
    message: AUTH_COPY.errors.generic,
    fields: [],
  },
  {
    name: "network failure",
    error: new NetworkError("network"),
    message: AUTH_COPY.errors.offline,
    fields: [],
  },
  {
    name: "timeout",
    error: new NetworkError("timeout"),
    message: AUTH_COPY.errors.timeout,
    fields: [],
  },
  {
    name: "aborted request",
    error: new NetworkError("aborted"),
    message: AUTH_COPY.errors.offline,
    fields: [],
  },
  {
    name: "unknown Error",
    error: new Error("boom"),
    message: AUTH_COPY.errors.generic,
    fields: [],
  },
  {
    name: "non-Error value",
    error: "nope",
    message: AUTH_COPY.errors.generic,
    fields: [],
  },
]

describe("authErrorCopy", () => {
  it.each(ROWS)("maps $name to friendly copy and fields", (row) => {
    expect(authErrorCopy(row.error)).toEqual({
      message: row.message,
      invalidFields: row.fields,
      ...(row.focus !== undefined ? { focusField: row.focus } : {}),
    })
  })

  it("matches backend codes case-insensitively and ignores surrounding spaces", () => {
    const error = new ApiError(400, "  Password Is Too Long ", "raw")
    expect(authErrorCopy(error)).toEqual({
      message: AUTH_COPY.errors.passwordTooLong,
      invalidFields: ["password"],
      focusField: "password",
    })
  })

  it("never leaks raw backend codes, server messages or HTTP status numbers", () => {
    for (const row of ROWS) {
      const copy = authErrorCopy(row.error)
      expect(copy.message.length).toBeGreaterThan(0)
      if (row.error instanceof ApiError) {
        // The copy is never the raw code/server message verbatim and carries
        // no HTTP status number (e.g. "username is too long" appears only
        // inside a full friendly sentence, never as the bare code).
        const message = copy.message.toLowerCase()
        expect(message).not.toBe(row.error.code.trim().toLowerCase())
        expect(message).not.toBe(row.error.serverMessage.trim().toLowerCase())
        expect(copy.message).not.toContain(String(row.error.status))
      }
    }
    const rawErrors = [
      new ApiError(401, "invalid credentials", "invalid credentials"),
      new ApiError(403, "user already exists", "this username is already taken"),
      new ApiError(
        400,
        "invalid request body",
        "request body is missing or malformed"
      ),
    ]
    for (const error of rawErrors) {
      const message = authErrorCopy(error).message.toLowerCase()
      expect(message).not.toContain(error.code)
      expect(message).not.toContain(error.serverMessage)
    }
  })
})
