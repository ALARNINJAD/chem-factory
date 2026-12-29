/**
 * Login page `/login` (design `04` §4.1, §6.1, §12.2, UX §1, §7, FE-1g).
 *
 * Query parameters:
 * - `next` — post-login destination, always sanitized through `safeNext()`
 *   (only `/play` with an optional query survives; anything else → `/play`).
 * - `registered=1` — success notice after creating an account.
 * - `reason=expired` — persistent info notice after a session expired.
 *
 * Behavior:
 * - An active session (`token !== null`) redirects straight to `next`
 *   (replace), so signed-in players never see the form again.
 * - Enter submits the form. Client validation runs first (username 1–50 runes
 *   and not whitespace-only, password 1–72 bytes); the first invalid field is
 *   focused. On any failure the username survives, the password is cleared and
 *   the message is shown inline (`role="alert"` for errors, `role="status"`
 *   for the notices).
 * - `useLogin` stores the session, clears the query cache and on success the
 *   page replaces to `safeNext(next)`.
 * - The footer link keeps `next` when going to `/register`.
 */

import { useRef, useState } from "react"
import type { FormEvent } from "react"
import { cn } from "cn"
import { EyeIcon, EyeOffIcon } from "lucide-react"
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom"

import { AlertBanner } from "@/components/game/AlertBanner"
import { PendingButton } from "@/components/game/PendingButton"
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  AUTH_LINK_CLASS,
  AuthCard,
  registerHref,
} from "@/features/auth/AuthCard"
import {
  AUTH_COPY,
  authErrorCopy,
  validateAuthFields,
} from "@/features/auth/authCopy"
import type { AuthField, AuthFieldErrors } from "@/features/auth/authCopy"
import { safeNext } from "@/lib/safeNext"
import { useLogin } from "@/queries/mutations/session"
import { useAuthStore } from "@/stores/auth.store"

/** Card input: 44 px tall, rounded-lg, 2 px warm oak border, soft shadow, blue focus ring. */
const INPUT_CLASS =
  "h-11 rounded-lg border-2 border-cf-oak/35 bg-card px-3 font-body text-base text-cf-walnut shadow-sm placeholder:text-muted-foreground/70 focus-visible:border-cf-oak focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion aria-invalid:border-cf-alert aria-invalid:bg-cf-alert/10 aria-invalid:ring-2 aria-invalid:ring-cf-alert/25 md:text-base"

const PASSWORD_TOGGLE_CLASS =
  "absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-r-lg px-3 text-cf-deepwood transition-colors hover:text-cf-walnut focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion"

const FIELD_LABEL_CLASS = "font-pixel text-base font-bold text-cf-walnut"

/** Login page (`/login`). Public; signed-in visitors go straight to `next`. */
export function LoginPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const login = useLogin()

  const token = useAuthStore((state) => state.token)
  const hydrated = useAuthStore((state) => state.hydrated)

  const next = safeNext(searchParams.get("next"))
  const registered = searchParams.get("registered") === "1"
  const expired = searchParams.get("reason") === "expired"

  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({})
  const [invalidFields, setInvalidFields] = useState<readonly AuthField[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  // Once a sign-in has been attempted, the "Account created" notice is stale.
  const [attempted, setAttempted] = useState(false)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  if (!hydrated) return null
  if (token !== null) return <Navigate to={next} replace />

  const pending = login.isPending
  const usernameInvalid =
    fieldErrors.username !== undefined || invalidFields.includes("username")
  const passwordInvalid =
    fieldErrors.password !== undefined || invalidFields.includes("password")

  const focusField = (field: AuthField) => {
    const input =
      field === "username" ? usernameRef.current : passwordRef.current
    input?.focus()
  }

  /** Typing clears the stale server error and that field's own message. */
  const clearFeedback = (edited: AuthField) => {
    setFormError(null)
    setInvalidFields([])
    setFieldErrors((previous) => {
      if (previous[edited] === undefined) return previous
      const nextErrors = { ...previous }
      delete nextErrors[edited]
      return nextErrors
    })
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pending) return // belt and braces: the button is disabled too
    setAttempted(true)
    setFormError(null)
    setInvalidFields([])

    const errors = validateAuthFields({ username, password })
    const firstInvalid: AuthField | null =
      errors.username !== undefined
        ? "username"
        : errors.password !== undefined
          ? "password"
          : null
    if (firstInvalid !== null) {
      setFieldErrors(errors)
      setPassword("") // passwords are never preserved after a failure
      focusField(firstInvalid)
      return
    }

    setFieldErrors({})
    try {
      await login.mutateAsync({ username, password })
      navigate(next, { replace: true })
    } catch (error) {
      const copy = authErrorCopy(error)
      setFormError(copy.message)
      setInvalidFields(copy.invalidFields)
      setPassword("")
      const target = copy.focusField ?? copy.invalidFields[0]
      if (target !== undefined) focusField(target)
    }
  }

  return (
    <AuthCard
      title={AUTH_COPY.login.title}
      subtitle={AUTH_COPY.login.subtitle}
      footer={
        <p>
          {AUTH_COPY.login.footerPrompt}{" "}
          <Link to={registerHref(next)} className={AUTH_LINK_CLASS}>
            {AUTH_COPY.login.footerLink}
          </Link>
        </p>
      }
    >
      {registered && !attempted ? (
        <AlertBanner tone="success" data-testid="login-registered">
          {AUTH_COPY.alerts.registered}
        </AlertBanner>
      ) : null}
      {expired ? (
        <AlertBanner tone="info" data-testid="login-expired">
          {AUTH_COPY.alerts.expired}
        </AlertBanner>
      ) : null}
      {formError !== null ? (
        <AlertBanner tone="error" data-testid="login-error">
          {formError}
        </AlertBanner>
      ) : null}

      <form
        noValidate
        onSubmit={handleSubmit}
        aria-label={AUTH_COPY.login.formLabel}
        className="flex flex-col gap-5"
      >
        <FieldGroup className="gap-4">
          <Field data-invalid={usernameInvalid || undefined}>
            <FieldLabel htmlFor="login-username" className={FIELD_LABEL_CLASS}>
              {AUTH_COPY.fields.username}
            </FieldLabel>
            <Input
              ref={usernameRef}
              id="login-username"
              name="username"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value)
                clearFeedback("username")
              }}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={usernameInvalid || undefined}
              aria-describedby={
                fieldErrors.username !== undefined
                  ? "login-username-error"
                  : undefined
              }
              className={INPUT_CLASS}
            />
            {fieldErrors.username !== undefined ? (
              <FieldError
                id="login-username-error"
                className="font-body font-bold"
              >
                {fieldErrors.username}
              </FieldError>
            ) : null}
          </Field>

          <Field data-invalid={passwordInvalid || undefined}>
            <FieldLabel htmlFor="login-password" className={FIELD_LABEL_CLASS}>
              {AUTH_COPY.fields.password}
            </FieldLabel>
            <div className="relative">
              <Input
                ref={passwordRef}
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  clearFeedback("password")
                }}
                autoComplete="current-password"
                aria-invalid={passwordInvalid || undefined}
                aria-describedby={
                  fieldErrors.password !== undefined
                    ? "login-password-error"
                    : undefined
                }
                className={cn(INPUT_CLASS, "pr-12")}
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={
                  showPassword
                    ? AUTH_COPY.fields.hidePassword
                    : AUTH_COPY.fields.showPassword
                }
                aria-pressed={showPassword}
                aria-controls="login-password"
                className={PASSWORD_TOGGLE_CLASS}
              >
                {showPassword ? (
                  <EyeOffIcon aria-hidden="true" className="size-5" />
                ) : (
                  <EyeIcon aria-hidden="true" className="size-5" />
                )}
              </button>
            </div>
            {fieldErrors.password !== undefined ? (
              <FieldError
                id="login-password-error"
                className="font-body font-bold"
              >
                {fieldErrors.password}
              </FieldError>
            ) : null}
          </Field>
        </FieldGroup>

        <PendingButton
          type="submit"
          pending={pending}
          pendingLabel={AUTH_COPY.login.pending}
          className="w-full"
        >
          {AUTH_COPY.login.submit}
        </PendingButton>
      </form>
    </AuthCard>
  )
}

export default LoginPage
