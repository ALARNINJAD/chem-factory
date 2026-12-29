/**
 * Register page `/register` (design `04` §4.1, §12.2, UX §1, §7, FE-1g).
 *
 * - `next` is sanitized through `safeNext()`; an active session redirects
 *   straight to it (replace).
 * - Client validation mirrors the backend before the request is sent:
 *   username is 1–50 runes and not whitespace-only (inner spaces allowed),
 *   password is 1–72 UTF-8 bytes. The first invalid field receives focus.
 * - `useRegister` creates the account only — it returns no token. Success
 *   replaces to `/login?next=<encoded safe next>&registered=1`, where the
 *   login page shows the "Account created" notice and continues to `next`.
 * - Server failures (403 duplicate name, 400 field rules, network, 5xx) are
 *   mapped by `authErrorCopy` to inline copy; the username survives, the
 *   password is cleared and the implicated field is marked invalid + focused.
 * - The footer link back to `/login` keeps `next`.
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
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { AUTH_LINK_CLASS, AuthCard, loginHref } from "@/features/auth/AuthCard"
import {
  AUTH_COPY,
  authErrorCopy,
  validateAuthFields,
} from "@/features/auth/authCopy"
import type { AuthField, AuthFieldErrors } from "@/features/auth/authCopy"
import { safeNext } from "@/lib/safeNext"
import { useRegister } from "@/queries/mutations/session"
import { useAuthStore } from "@/stores/auth.store"

/** Card input: 44 px tall, rounded-lg, 2 px warm oak border, soft shadow, blue focus ring. */
const INPUT_CLASS =
  "h-11 rounded-lg border-2 border-cf-oak/35 bg-card px-3 font-body text-base text-cf-walnut shadow-sm placeholder:text-muted-foreground/70 focus-visible:border-cf-oak focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion aria-invalid:border-cf-alert aria-invalid:bg-cf-alert/10 aria-invalid:ring-2 aria-invalid:ring-cf-alert/25 md:text-base"

const PASSWORD_TOGGLE_CLASS =
  "absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 items-center justify-center rounded-r-lg px-3 text-cf-deepwood transition-colors hover:text-cf-walnut focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-cf-potion"

const FIELD_LABEL_CLASS = "font-pixel text-base font-bold text-cf-walnut"
const FIELD_HELPER_CLASS = "font-body text-[0.8125rem] text-muted-foreground"

/** Register page (`/register`). Public; signed-in visitors go straight to `next`. */
export function RegisterPage() {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const registerAccount = useRegister()

  const token = useAuthStore((state) => state.token)
  const hydrated = useAuthStore((state) => state.hydrated)

  const next = safeNext(searchParams.get("next"))

  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({})
  const [invalidFields, setInvalidFields] = useState<readonly AuthField[]>([])
  const [formError, setFormError] = useState<string | null>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  if (!hydrated) return null
  if (token !== null) return <Navigate to={next} replace />

  const pending = registerAccount.isPending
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
      await registerAccount.mutateAsync({ username, password })
      // Registration returns no token: sign in next, keeping the destination.
      navigate(loginHref(next, { registered: true }), { replace: true })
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
      title={AUTH_COPY.register.title}
      subtitle={AUTH_COPY.register.subtitle}
      footer={
        <p>
          {AUTH_COPY.register.footerPrompt}{" "}
          <Link to={loginHref(next)} className={AUTH_LINK_CLASS}>
            {AUTH_COPY.register.footerLink}
          </Link>
        </p>
      }
    >
      {formError !== null ? (
        <AlertBanner tone="error" data-testid="register-error">
          {formError}
        </AlertBanner>
      ) : null}

      <form
        noValidate
        onSubmit={handleSubmit}
        aria-label={AUTH_COPY.register.formLabel}
        className="flex flex-col gap-5"
      >
        <FieldGroup className="gap-4">
          <Field data-invalid={usernameInvalid || undefined}>
            <FieldLabel
              htmlFor="register-username"
              className={FIELD_LABEL_CLASS}
            >
              {AUTH_COPY.fields.username}
            </FieldLabel>
            <Input
              ref={usernameRef}
              id="register-username"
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
                  ? "register-username-helper register-username-error"
                  : "register-username-helper"
              }
              className={INPUT_CLASS}
            />
            <FieldDescription
              id="register-username-helper"
              className={FIELD_HELPER_CLASS}
            >
              {AUTH_COPY.fields.usernameHelper}
            </FieldDescription>
            {fieldErrors.username !== undefined ? (
              <FieldError
                id="register-username-error"
                className="font-body font-bold"
              >
                {fieldErrors.username}
              </FieldError>
            ) : null}
          </Field>

          <Field data-invalid={passwordInvalid || undefined}>
            <FieldLabel
              htmlFor="register-password"
              className={FIELD_LABEL_CLASS}
            >
              {AUTH_COPY.fields.password}
            </FieldLabel>
            <div className="relative">
              <Input
                ref={passwordRef}
                id="register-password"
                name="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  clearFeedback("password")
                }}
                autoComplete="new-password"
                aria-invalid={passwordInvalid || undefined}
                aria-describedby={
                  fieldErrors.password !== undefined
                    ? "register-password-helper register-password-error"
                    : "register-password-helper"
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
                aria-controls="register-password"
                className={PASSWORD_TOGGLE_CLASS}
              >
                {showPassword ? (
                  <EyeOffIcon aria-hidden="true" className="size-5" />
                ) : (
                  <EyeIcon aria-hidden="true" className="size-5" />
                )}
              </button>
            </div>
            <FieldDescription
              id="register-password-helper"
              className={FIELD_HELPER_CLASS}
            >
              {AUTH_COPY.fields.passwordHelper}
            </FieldDescription>
            {fieldErrors.password !== undefined ? (
              <FieldError
                id="register-password-error"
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
          pendingLabel={AUTH_COPY.register.pending}
          className="w-full"
        >
          {AUTH_COPY.register.submit}
        </PendingButton>
      </form>
    </AuthCard>
  )
}

export default RegisterPage
