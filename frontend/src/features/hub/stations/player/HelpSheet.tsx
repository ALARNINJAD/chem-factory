/**
 * "How to play" help sheet (design 04 §10.1, UX §3.1 Help, §5 keyboard map;
 * FE-4k).
 *
 * Controlled cozy Sheet (Base UI Dialog under the hood — focus trap, Esc,
 * focus restore, `SheetTitle`/`SheetDescription` wiring): a quick tour of the
 * workshop loop, the seller pickup notices, upgrades, keyboard shortcuts and
 * the 2D fallback. Opened from the top-bar Help utility or the Player menu.
 */

import * as React from "react"
import { cn } from "cn"
import {
  CircleHelpIcon,
  KeyboardIcon,
  MonitorIcon,
  PackageCheckIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react"

import { PendingButton } from "@/components/game/PendingButton"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetTitle,
} from "@/components/ui/sheet"
import type { GameMode } from "@/stores/game.store"

export interface HelpSheetProps {
  /** Controlled open state. */
  open: boolean
  /** Called with `false` on Esc, the ✕ button, the Close button or a backdrop click. */
  onOpenChange: (open: boolean) => void
  /** Current hub mode — tailors the 2D fallback note. Default `"3d"`. */
  mode?: GameMode
  /** Extra classes for the sheet panel. */
  className?: string
}

const SECTION_TITLE_CLASS =
  "flex items-center gap-2 font-pixel text-lg leading-tight font-bold text-foreground"

const STEP_LIST_CLASS =
  "flex list-decimal flex-col gap-2 pl-5 font-body text-base leading-relaxed text-foreground marker:font-pixel marker:font-bold marker:text-cf-oak"

const SHORTCUTS: ReadonlyArray<{ keys: string[]; action: string }> = [
  { keys: ["Tab"], action: "Move to the next control; Shift+Tab moves back." },
  { keys: ["Enter", "Space"], action: "Activate the focused button or station." },
  { keys: ["Esc"], action: "Close the top panel, menu or dialog." },
  {
    keys: ["Arrow keys"],
    action: "Move between stations, switch tabs and adjust amounts.",
  },
]

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex min-h-7 min-w-7 items-center justify-center rounded-lg border border-cf-frame/20 bg-cf-parchment px-1.5 py-0.5 font-pixel text-sm leading-none font-bold text-foreground shadow-sm">
      {children}
    </kbd>
  )
}

/**
 * How-to-play help sheet. Render once under a Router-free tree (it portals to
 * `document.body`); drive it with `{ open, onOpenChange }`.
 */
export function HelpSheet({
  open,
  onOpenChange,
  mode = "3d",
  className,
}: HelpSheetProps) {
  const is2d = mode === "2d"
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        data-slot="help-sheet"
        data-mode={mode}
        className={cn(
          "w-full max-w-full gap-0 overflow-hidden border-l border-cf-walnut/15 bg-cf-parchment p-0 text-foreground shadow-hard sm:max-w-md",
          className
        )}
      >
        <div className="flex items-stretch justify-between gap-1 border-b border-cf-walnut/60 bg-linear-to-b from-cf-oak to-cf-deepwood text-cf-parchment">
          <SheetTitle className="flex min-h-11 min-w-0 flex-1 items-center gap-2 px-3 py-2.5 font-display text-xs leading-[1.6] font-semibold tracking-[0.12em] break-words text-cf-parchment uppercase">
            <CircleHelpIcon
              data-icon="inline-start"
              aria-hidden="true"
              className="size-4 shrink-0"
            />
            <span className="min-w-0">How to play</span>
          </SheetTitle>
          <SheetClose
            aria-label="Close help"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center border-l border-cf-parchment/15 px-3 text-cf-parchment transition-colors hover:bg-cf-walnut/30"
          >
            <XIcon aria-hidden="true" className="size-4" />
          </SheetClose>
        </div>

        <div
          data-slot="help-sheet-body"
          className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-4 sm:p-5"
        >
          <SheetDescription className="font-body text-base leading-relaxed text-foreground">
            A quick tour of your cozy alchemy workshop — mix, name, sell, and
            count your coins.
          </SheetDescription>

          <section
            aria-labelledby="help-mix-title"
            className="flex flex-col gap-2"
          >
            <h3 id="help-mix-title" className={SECTION_TITLE_CLASS}>
              <SparklesIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-cf-oak"
              />
              Mix and discover
            </h3>
            <ol className={STEP_LIST_CLASS}>
              <li>
                Drag an ingredient from your shelves into a mixer — or tap the
                ingredient, then tap the mixer. In the mixer card, add a second
                ingredient and choose an amount from 1 to 10.
              </li>
              <li>
                Press <strong>Start mix</strong> and wait for the brew. The
                timer comes from the workshop, so it stays right if you refresh.
              </li>
              <li>
                When the brew is ready, pick it up or name your discovery. A
                new discovery gets a name, price, brew time, container type and
                a 10 × 10 logo — then it lands on your shelves.
              </li>
            </ol>
          </section>

          <section
            aria-labelledby="help-market-title"
            className="flex flex-col gap-2"
          >
            <h3 id="help-market-title" className={SECTION_TITLE_CLASS}>
              <PackageCheckIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-cf-oak"
              />
              Sell, notices and coins
            </h3>
            <ul className="flex list-disc flex-col gap-2 pl-5 font-body text-base leading-relaxed text-foreground marker:text-cf-oak">
              <li>
                Drag a container onto the market stall, or open{" "}
                <strong>Market</strong> and choose <strong>Sell</strong>, to
                list it. Each stall space holds one listing of up to 10 units.
              </li>
              <li>
                When one of your listings sells out, a little robot hauls the
                empty crate away. Open <strong>Pickup notices</strong> and press{" "}
                <strong>Got it</strong> — the sale coins are already waiting in
                your chest.
              </li>
              <li>
                Open the chest to count your coins. Spend them on upgrades:
                unlock Mixer 2–4 and Shelves 2–3, expand your stall, grow a
                slot from 10 to 20, or upgrade a mixer&apos;s tier for faster
                brews.
              </li>
            </ul>
          </section>

          <section
            aria-labelledby="help-keys-title"
            className="flex flex-col gap-2"
          >
            <h3 id="help-keys-title" className={SECTION_TITLE_CLASS}>
              <KeyboardIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-cf-oak"
              />
              Keyboard shortcuts
            </h3>
            <dl className="flex flex-col gap-2 rounded-xl border border-cf-oak/25 bg-muted/60 px-3 py-2.5">
              {SHORTCUTS.map(({ keys, action }) => (
                <div
                  key={action}
                  className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-3"
                >
                  <dt className="flex shrink-0 flex-wrap items-center gap-1.5">
                    {keys.map((key, index) => (
                      <React.Fragment key={key}>
                        {index > 0 ? (
                          <span
                            aria-hidden="true"
                            className="font-body text-xs font-bold text-muted-foreground"
                          >
                            /
                          </span>
                        ) : null}
                        <Kbd>{key}</Kbd>
                      </React.Fragment>
                    ))}
                  </dt>
                  <dd className="font-body text-sm leading-relaxed text-foreground">
                    {action}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section
            aria-labelledby="help-2d-title"
            data-slot="help-2d-note"
            className="flex flex-col gap-2 rounded-xl border border-cf-oak/25 bg-muted/60 px-3 py-2.5"
          >
            <h3 id="help-2d-title" className={SECTION_TITLE_CLASS}>
              <MonitorIcon
                aria-hidden="true"
                className="size-4 shrink-0 text-cf-oak"
              />
              {is2d ? "You’re in the 2D workbench" : "2D fallback"}
            </h3>
            <p className="font-body text-sm leading-relaxed text-foreground">
              {is2d
                ? "Every station and action works the same here. Open the player menu and choose Try 3D when your browser supports it."
                : "No 3D? Open the player menu and choose 2D view. The 2D workbench has the same stations, dialogs and pickup notices — no drag needed."}
            </p>
          </section>
        </div>

        <SheetFooter className="sticky bottom-0 mt-0 flex-row justify-end border-t border-cf-deepwood/15 bg-cf-parchment px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <SheetClose
            render={
              <PendingButton
                variant="outline"
                className="border-2 border-cf-frame/20 bg-cf-parchment text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98]"
              />
            }
          >
            Close
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

export default HelpSheet
