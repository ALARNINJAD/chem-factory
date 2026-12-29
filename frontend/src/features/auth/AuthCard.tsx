/**
 * Cozy Direction A auth shell (UX §1, design `04` §4.1, §13.5, FE-1g).
 *
 * A full-height espresso stage with a warm hearth glow, the flask brand
 * link back to the landing page and one warm parchment `PixelPanel` card holding
 * the flask emblem, a single `<h1>`, the lead-in copy, the page's form
 * (`children`) and a footer line of links. Every interactive target is at
 * least 44 px tall, the card is a single column down to 320 px and the focus
 * ring follows the two-tone parchment treatment (walnut edge + potion ring).
 *
 * `registerHref` / `loginHref` keep the post-login destination across the auth
 * flow and re-run `safeNext()` every time, so neither the query string nor a
 * tampered link can produce an open redirect or an auth-page loop.
 */

import type { ReactNode } from "react"
import { FlaskConical } from "lucide-react"
import { Link } from "react-router-dom"

import { PixelPanel } from "@/components/game/PixelPanel"
import { AUTH_COPY } from "@/features/auth/authCopy"
import { safeNext } from "@/lib/safeNext"

/** `/register?next=<encoded safe next>` — the destination survives the detour. */
export function registerHref(next: string): string {
  return `/register?next=${encodeURIComponent(safeNext(next))}`
}

/**
 * `/login?next=<encoded safe next>[&registered=1]` — used for the register
 * success redirect and the "back to login" link.
 */
export function loginHref(
  next: string,
  options: { registered?: boolean } = {}
): string {
  const encodedNext = encodeURIComponent(safeNext(next))
  return options.registered === true
    ? `/login?next=${encodedNext}&registered=1`
    : `/login?next=${encodedNext}`
}

/** Inline text link on parchment: 44 px tall, walnut copy, amber underline. */
export const AUTH_LINK_CLASS =
  "inline-flex min-h-11 items-center justify-center px-1 font-pixel text-base leading-snug font-bold text-cf-walnut underline decoration-2 underline-offset-4 transition-colors hover:text-cf-deepwood hover:decoration-cf-amber focus-visible:outline-offset-2"

export interface AuthCardProps {
  /** Page heading, rendered as the single `<h1>` inside the parchment card. */
  title: string
  /** Short lead-in sentence under the title. */
  subtitle?: ReactNode
  /** The form and its inline alerts. */
  children: ReactNode
  /** Footer prompt with the cross-link to the other auth page. */
  footer?: ReactNode
}

/** Shared auth page shell: dark stage, brand header, warm parchment card. */
export function AuthCard({ title, subtitle, children, footer }: AuthCardProps) {
  return (
    <div
      data-slot="auth-page"
      className="relative isolate flex min-h-svh flex-col overflow-x-hidden bg-cf-stage font-body text-cf-parchment"
    >
      <div
        aria-hidden="true"
        data-slot="auth-backdrop"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_28%,rgba(107,68,38,0.42)_0%,rgba(27,22,18,0)_60%),radial-gradient(ellipse_at_50%_110%,rgba(224,138,44,0.22)_0%,rgba(27,22,18,0)_55%)]"
      />

      <header className="relative z-10 flex items-center px-4 py-3 sm:px-8">
        <Link
          to="/"
          aria-label={AUTH_COPY.homeLabel}
          className="inline-flex min-h-11 min-w-11 items-center gap-2 px-1"
        >
          <FlaskConical
            aria-hidden="true"
            strokeWidth={2.5}
            className="size-7 shrink-0 text-cf-brass sm:size-8"
          />
          <span className="font-display text-[11px] leading-none font-semibold tracking-[0.14em] text-cf-brass uppercase sm:text-xs">
            {AUTH_COPY.brand}
          </span>
        </Link>
      </header>

      <main
        id="main"
        className="relative z-10 flex min-w-0 flex-1 flex-col items-center px-4 pt-2 pb-8 sm:px-6 sm:pt-4 sm:pb-12"
      >
        <section
          aria-labelledby="auth-title"
          className="my-auto flex w-full max-w-[27rem] flex-col"
        >
          <PixelPanel
            data-testid="auth-card"
            className="w-full"
            bodyClassName="flex flex-col gap-5 p-5 sm:p-6"
          >
            <div className="flex flex-col items-center gap-3 text-center">
              <span
                aria-hidden="true"
                data-slot="auth-emblem"
                className="inline-flex size-14 shrink-0 items-center justify-center rounded-2xl border border-cf-walnut/30 bg-cf-deepwood text-cf-brass shadow-md shadow-black/15"
              >
                <FlaskConical strokeWidth={2.5} className="size-7" />
              </span>
              <div className="flex flex-col gap-2">
                <h1
                  id="auth-title"
                  className="font-display text-lg leading-snug font-semibold tracking-wide text-cf-walnut uppercase sm:text-xl"
                >
                  {title}
                </h1>
                {subtitle != null ? (
                  <p className="font-body text-base leading-relaxed text-muted-foreground">
                    {subtitle}
                  </p>
                ) : null}
              </div>
            </div>

            {children}

            {footer != null ? (
              <footer
                data-slot="auth-footer"
                className="border-t border-cf-deepwood/10 pt-3 text-center font-body text-sm leading-relaxed text-muted-foreground"
              >
                {footer}
              </footer>
            ) : null}
          </PixelPanel>

          <p className="mt-5 text-center font-pixel text-sm font-bold tracking-[0.18em] text-cf-brass/90 uppercase">
            {AUTH_COPY.tagline}
          </p>
        </section>
      </main>
    </div>
  )
}
