import * as React from "react"
import { cn } from "cn"
import {
  CircleAlertIcon,
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"

export type AlertTone = "error" | "warning" | "info" | "success"

/**
 * Tone styling for parchment surfaces. Every tone pairs colour with a distinct
 * icon shape and text; text contrast on its tinted parchment background:
 * error 5.46:1 · warning 11.5:1 · info 13.0:1 · success 10.9:1.
 */
const TONE_STYLES: Record<
  AlertTone,
  { root: string; icon: React.ReactNode; role: "alert" | "status" }
> = {
  error: {
    root: "border-cf-alert bg-cf-alert/10 text-cf-alert",
    icon: <CircleAlertIcon data-icon="inline-start" aria-hidden="true" />,
    role: "alert",
  },
  warning: {
    root: "border-cf-amber bg-cf-amber/20 text-foreground",
    icon: <TriangleAlertIcon data-icon="inline-start" aria-hidden="true" />,
    role: "alert",
  },
  info: {
    root: "border-cf-potion bg-cf-glass/60 text-foreground",
    icon: <InfoIcon data-icon="inline-start" aria-hidden="true" />,
    role: "status",
  },
  success: {
    root: "border-cf-moss bg-cf-leaf/40 text-foreground",
    icon: <CircleCheckIcon data-icon="inline-start" aria-hidden="true" />,
    role: "status",
  },
}

export type AlertBannerProps = Omit<React.ComponentProps<"div">, "title"> & {
  /** Tone drives border, tinted background, icon and live-region role. Default `"info"`. */
  tone?: AlertTone
  /** Short bold heading; omit for a single-line notice that only uses `children`. */
  title?: React.ReactNode
  /** Notice body copy. */
  children?: React.ReactNode
  /** Optional follow-up controls (e.g. Retry, Open chest), rendered under the body. */
  action?: React.ReactNode
}

/**
 * Inline Alerts-based notice for parchment panels. `error` and `warning` use
 * `role="alert"`; `info` and `success` use the polite `role="status"`.
 * Errors must stay inline next to the affected control — a toast alone is
 * never the error surface.
 */
function AlertBanner({
  tone = "info",
  title,
  children,
  action,
  className,
  ...props
}: AlertBannerProps) {
  const style = TONE_STYLES[tone]

  return (
    <Alert
      data-slot="alert-banner"
      data-tone={tone}
      role={style.role}
      className={cn(
        "items-start gap-x-3 rounded-xl border-2 px-3 py-2.5 text-sm",
        style.root,
        className
      )}
      {...props}
    >
      {style.icon}
      {title != null ? (
        <AlertTitle className="font-pixel text-sm leading-snug font-bold text-current">
          {title}
        </AlertTitle>
      ) : null}
      {children != null ? (
        <AlertDescription className="text-sm leading-relaxed text-current">
          {children}
        </AlertDescription>
      ) : null}
      {action != null ? (
        <div
          data-slot="alert-banner-action"
          className="col-start-2 mt-2 flex flex-wrap gap-2"
        >
          {action}
        </div>
      ) : null}
    </Alert>
  )
}

export { AlertBanner }
