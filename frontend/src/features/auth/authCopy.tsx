/**
 * Auth copy, client validation and the auth error adapter (design `04` §12.2,
 * UX §1, §6.3, §7, FE-1g).
 *
 * - `AUTH_COPY` is the single home for every player-facing string on the login
 *   and register pages (canonical wording from the UX spec).
 * - `validateAuthFields` mirrors the backend input checks (03 §2.1–2.2):
 *   username is non-blank after trimming and at most 50 runes; password is
 *   non-empty and at most 72 UTF-8 bytes. Values are never trimmed or
 *   normalized for sending — the backend stores them verbatim.
 * - `authErrorCopy` maps `ApiError` codes/statuses and `NetworkError` kinds to
 *   friendly copy plus the fields to mark invalid. Raw backend codes, HTTP
 *   statuses and server messages never reach the UI.
 */

import { isApiError, isNetworkError } from "@/api/errors"

/** Backend username limit: 1–50 Unicode code points (runes). */
export const USERNAME_MAX_RUNES = 50
/** Backend password limit: 1–72 UTF-8 bytes (bcrypt). */
export const PASSWORD_MAX_BYTES = 72

export const AUTH_COPY = {
  brand: "Chem Factory",
  homeLabel: "Chem Factory home",
  tagline: "A cozy alchemy workshop",
  login: {
    title: "Welcome back, alchemist",
    subtitle: "Your cauldrons are waiting. Sign in to open your workshop.",
    formLabel: "Log in",
    submit: "Enter workshop",
    pending: "Entering workshop…",
    footerPrompt: "New here?",
    footerLink: "Create an account",
  },
  register: {
    title: "Open your workshop",
    subtitle:
      "Choose an alchemist name and a password. Your first cauldron is already waiting.",
    formLabel: "Create account",
    submit: "Create workshop",
    pending: "Creating workshop…",
    footerPrompt: "Already have a workshop?",
    footerLink: "Log in",
  },
  fields: {
    username: "Username",
    password: "Password",
    showPassword: "Show password",
    hidePassword: "Hide password",
    usernameHelper: "1–50 characters, spaces allowed.",
    passwordHelper: "At least 1 character.",
  },
  alerts: {
    registered: "Account created — sign in to open your workshop.",
    expired: "Your session expired. Sign in again to continue.",
  },
  errors: {
    invalidCredentials: "That username or password didn’t match. Try again.",
    userTaken: "That name is already taken in the workshop.",
    usernameEmpty: "Enter your username first.",
    usernameTooLong:
      "That username is too long — keep it to 50 characters or fewer.",
    passwordEmpty: "Enter your password first.",
    passwordTooLong: "That password is too long — try a shorter one.",
    invalidBody:
      "We couldn’t read that form. Check your details and try again.",
    forbidden: "That belongs to another alchemist’s workshop.",
    conflict: "That couldn’t be completed just now. Try again.",
    tooMany: "Too many tries just now. Wait a moment and try again.",
    flickered: "The workshop lamp flickered. Nothing was lost — try again.",
    invalidForm:
      "Something in the form didn’t look right. Check your details and try again.",
    generic: "Something went wrong. Check your details and try again.",
    offline: "The workshop is offline. Your name is still here — try again.",
    timeout:
      "The workshop is taking too long to answer. Check your connection and try again.",
  },
} as const

/** The two fields of both auth forms. */
export type AuthField = "username" | "password"

/** Client-side (or mapped server-side) messages keyed by field. */
export interface AuthFieldErrors {
  username?: string
  password?: string
}

/** Human copy for a failed auth request plus the fields it implicates. */
export interface AuthErrorCopy {
  /** Friendly, blame-free sentence shown inline in a `role="alert"` banner. */
  message: string
  /** Fields flagged with `aria-invalid` / `data-invalid` for this error. */
  invalidFields: readonly AuthField[]
  /** Field that receives focus, when the error points at one. */
  focusField?: AuthField
}

/** Trims only for the emptiness check; the raw value is what gets sent. */
export function validateUsername(username: string): string | undefined {
  if (username.trim() === "") return AUTH_COPY.errors.usernameEmpty
  if ([...username].length > USERNAME_MAX_RUNES) {
    return AUTH_COPY.errors.usernameTooLong
  }
  return undefined
}

/** Byte length matters (bcrypt's 72-byte cap), not code-point count. */
export function validatePassword(password: string): string | undefined {
  if (password === "") return AUTH_COPY.errors.passwordEmpty
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) {
    return AUTH_COPY.errors.passwordTooLong
  }
  return undefined
}

/** Client-side validation for both auth forms; the API is only called when empty. */
export function validateAuthFields(values: {
  username: string
  password: string
}): AuthFieldErrors {
  const errors: AuthFieldErrors = {}
  const username = validateUsername(values.username)
  const password = validatePassword(values.password)
  if (username !== undefined) errors.username = username
  if (password !== undefined) errors.password = password
  return errors
}

function fieldError(message: string, field: AuthField): AuthErrorCopy {
  return { message, invalidFields: [field], focusField: field }
}

const INVALID_CREDENTIALS: AuthErrorCopy = {
  message: AUTH_COPY.errors.invalidCredentials,
  invalidFields: ["username", "password"],
  focusField: "username",
}

function messageOnly(message: string): AuthErrorCopy {
  return { message, invalidFields: [] }
}

/**
 * Maps any thrown login/register failure to player-facing copy. Backend
 * error names (03 §1–2) are matched first so field-specific 400s point at the
 * right input; status codes are the fallback; everything unknown gets the
 * generic "try again" sentence.
 */
export function authErrorCopy(error: unknown): AuthErrorCopy {
  if (isNetworkError(error)) {
    return messageOnly(
      error.kind === "timeout"
        ? AUTH_COPY.errors.timeout
        : AUTH_COPY.errors.offline
    )
  }
  if (!isApiError(error)) return messageOnly(AUTH_COPY.errors.generic)

  switch (error.code.trim().toLowerCase()) {
    case "invalid credentials":
      return INVALID_CREDENTIALS
    case "user already exists":
      return fieldError(AUTH_COPY.errors.userTaken, "username")
    case "username is empty":
      return fieldError(AUTH_COPY.errors.usernameEmpty, "username")
    case "username is too long":
      return fieldError(AUTH_COPY.errors.usernameTooLong, "username")
    case "password is empty":
      return fieldError(AUTH_COPY.errors.passwordEmpty, "password")
    case "password is too long":
      return fieldError(AUTH_COPY.errors.passwordTooLong, "password")
    case "invalid request body":
      return messageOnly(AUTH_COPY.errors.invalidBody)
    default:
      break
  }

  switch (error.status) {
    case 401:
      return INVALID_CREDENTIALS
    case 403:
      return messageOnly(AUTH_COPY.errors.forbidden)
    case 409:
      return messageOnly(AUTH_COPY.errors.conflict)
    case 429:
      return messageOnly(AUTH_COPY.errors.tooMany)
    case 400:
      return messageOnly(AUTH_COPY.errors.invalidForm)
    default:
      return messageOnly(
        error.status >= 500
          ? AUTH_COPY.errors.flickered
          : AUTH_COPY.errors.generic
      )
  }
}
