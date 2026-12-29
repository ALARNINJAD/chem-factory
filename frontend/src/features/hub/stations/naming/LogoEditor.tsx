/**
 * 10×10 logo editor (design 04 §2 C5, §11.3; HVR §3; cozy UX §4.2; FE-4e).
 *
 * Controlled draft (`LogoDraft`, `null` = erased): the parent owns `value` and
 * receives every change through `onChange`. Erased cells paint with
 * `#241a14` (Night Walnut) on the tile and serialize to that hex on save
 * (`serializeLogoDraft`). Palette swatches are the 8 `PALETTE_8` colours only.
 *
 * Tools: Brush (default, `#38b6ff` Potion Blue), Eraser (`null`), Fill (all
 * 100 cells take the active colour), Clear (all cells erased), Random (new
 * mirror-symmetric seeded pattern), Undo (snapshot stack, cap 20 ≥ 10;
 * Undo also reverts Fill/Clear/Random and a whole pointer stroke at once).
 *
 * Pointer: press/drag across cells paints with pointer capture and
 * `touch-action: none`; one snapshot per stroke. Keyboard: the grid is one
 * composite widget (`role="grid"`, one tab stop, roving cursor via
 * `aria-activedescendant`): arrows move, Home/End jump to row ends,
 * Enter/Space apply the active tool, Backspace/Delete erase. A local polite
 * status announces tool/colour/Fill/Clear/Random/Undo — not each cell.
 *
 * The internal undo stack assumes the editor is remounted (React `key`) when
 * a different draft is loaded, e.g. per mix id inside `NamingDialog`.
 */

import * as React from "react"
import {
  CheckIcon,
  DicesIcon,
  EraserIcon,
  PaintBucketIcon,
  PaintbrushIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react"
import { cn } from "cn"

import { ContainerPreview } from "@/components/game/ContainerPreview"
import { PendingButton } from "@/components/game/PendingButton"
import {
  DEFAULT_LOGO_COLOR,
  ERASER_HEX,
  LOGO_SIZE,
  PALETTE_8,
  PALETTE_NAMES,
  cloneLogoDraft,
  emptyLogoDraft,
  logoCellLabel,
  randomLogoDraft,
  serializeLogoDraft,
} from "@/lib/logo"
import type { LogoCell, LogoDraft, PaletteHex } from "@/lib/logo"

/** Undo snapshots kept (design requires ≥ 10; implementation cap 20). */
export const LOGO_UNDO_LIMIT = 20

/** Paint tools; Fill/Clear/Random/Undo are immediate actions, not modes. */
export type LogoEditorTool = "brush" | "eraser"

export interface LogoEditorProps {
  /** Controlled 10×10 draft (`null` = erased). */
  value: LogoDraft
  /** Called with the next immutable draft on every change. */
  onChange: (draft: LogoDraft) => void
  /** Material type for the live container preview (`solid` | `gas` | `liquid`). */
  type?: string | null
  /** Seeds the preview container if ever needed (decorative). */
  materialId?: number | string
  /** Locks every control (e.g. while the naming request is in flight). */
  disabled?: boolean
  className?: string
}

const GRID_LABEL = "Logo, 10 rows by 10 columns"
const INSTRUCTIONS =
  "Use the arrow keys to move between cells. Press Enter or Space to paint the active tool, Backspace or Delete to erase, and Home or End to jump to the ends of a row."

const TOOL_BUTTON_CLASS =
  "min-h-11 min-w-11 gap-1.5 rounded-xl border-2 border-cf-frame/20 bg-cf-parchment px-2.5 text-foreground shadow-sm transition-all duration-150 hover:bg-muted active:scale-[0.98] aria-pressed:border-cf-amber/70 aria-pressed:bg-cf-brass/40"

const SWATCH_CLASS =
  "relative size-11 min-h-11 min-w-11 shrink-0 rounded-full border-2 border-cf-parchment/60 px-0 shadow-sm transition-all duration-150 active:scale-[0.95] aria-pressed:border-cf-walnut aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-cf-potion"

function clampCell(value: number): number {
  return Math.min(LOGO_SIZE - 1, Math.max(0, value))
}

function cellFromDraft(draft: LogoDraft, row: number, col: number): LogoCell {
  return draft[row]?.[col] ?? null
}

function replaceCell(draft: LogoDraft, row: number, col: number, cell: LogoCell): LogoDraft {
  return draft.map((cells, r) =>
    r === row ? cells.map((value, c) => (c === col ? cell : value)) : cells
  )
}

interface StrokeState {
  pointerId: number
  /** Snapshot captured before the first cell actually changes in this stroke. */
  snapshot: LogoDraft | null
  lastRow: number
  lastCol: number
}

/**
 * Cozy 10×10 logo editor with live container preview. See the file header for
 * the interaction contract.
 */
function LogoEditor({
  value,
  onChange,
  type,
  materialId,
  disabled = false,
  className,
}: LogoEditorProps) {
  const [tool, setTool] = React.useState<LogoEditorTool>("brush")
  const [color, setColor] = React.useState<PaletteHex>(DEFAULT_LOGO_COLOR)
  const [cursor, setCursor] = React.useState({ r: 0, c: 0 })
  const [undoStack, setUndoStack] = React.useState<LogoDraft[]>([])
  const [status, setStatus] = React.useState(
    `Brush · ${PALETTE_NAMES[DEFAULT_LOGO_COLOR]}`
  )

  const gridRef = React.useRef<HTMLDivElement>(null)
  const draftRef = React.useRef(value)
  const cursorRef = React.useRef(cursor)
  const strokeRef = React.useRef<StrokeState | null>(null)
  const idBase = React.useId().replace(/[^a-zA-Z0-9_-]/g, "")
  const labelId = `${idBase}-label`
  const helpId = `${idBase}-help`
  const instructionsId = `${idBase}-instructions`
  const cellId = (r: number, c: number) => `${idBase}-r${r}-c${c}`
  const activeCellId = cellId(cursor.r, cursor.c)

  // Mirror the latest committed props/state for event handlers (never read in render).
  React.useEffect(() => {
    draftRef.current = value
  }, [value])
  React.useEffect(() => {
    cursorRef.current = cursor
  }, [cursor])

  const emit = (next: LogoDraft) => {
    draftRef.current = next
    onChange(next)
  }

  const pushUndo = (snapshot: LogoDraft) => {
    setUndoStack((stack) => [...stack, snapshot].slice(-LOGO_UNDO_LIMIT))
  }

  const moveCursor = (row: number, col: number) => {
    const next = { r: clampCell(row), c: clampCell(col) }
    cursorRef.current = next
    setCursor(next)
  }

  const applyCell = (
    row: number,
    col: number,
    cell: LogoCell,
    snapshot: LogoDraft | null
  ) => {
    const current = cellFromDraft(draftRef.current, row, col)
    if (current === cell) return null
    const before = snapshot ?? cloneLogoDraft(draftRef.current)
    emit(replaceCell(draftRef.current, row, col, cell))
    return before
  }

  const toolCell = (erase = false): LogoCell =>
    erase || tool === "eraser" ? null : color

  /** Keyboard / single-cell paint: pushes one snapshot when the cell changes. */
  const paintSingle = (row: number, col: number, erase = false) => {
    if (disabled) return
    const before = applyCell(row, col, toolCell(erase), null)
    if (before !== null) pushUndo(before)
  }

  const applyWhole = (next: LogoDraft, message: string) => {
    if (disabled) return
    pushUndo(cloneLogoDraft(draftRef.current))
    emit(next)
    setStatus(message)
  }

  const handleFill = () => {
    const filled: LogoDraft = Array.from({ length: LOGO_SIZE }, () =>
      Array<LogoCell>(LOGO_SIZE).fill(color)
    )
    applyWhole(filled, `Filled with ${PALETTE_NAMES[color]}`)
  }

  const handleClear = () => applyWhole(emptyLogoDraft(), "Cleared")

  const handleRandom = () => applyWhole(randomLogoDraft(), "New random pattern")

  const handleUndo = () => {
    if (disabled || undoStack.length === 0) return
    const previous = undoStack[undoStack.length - 1]
    setUndoStack(undoStack.slice(0, -1))
    emit(cloneLogoDraft(previous))
    setStatus("Undone")
  }

  const chooseColor = (hex: PaletteHex) => {
    if (disabled) return
    setColor(hex)
    setTool("brush")
    setStatus(`Brush · ${PALETTE_NAMES[hex]}`)
  }

  const chooseTool = (next: LogoEditorTool) => {
    if (disabled) return
    setTool(next)
    setStatus(next === "eraser" ? "Eraser" : `Brush · ${PALETTE_NAMES[color]}`)
  }

  // --- Pointer painting ----------------------------------------------------

  const strokePaint = (stroke: StrokeState, row: number, col: number) => {
    const before = applyCell(row, col, toolCell(), stroke.snapshot)
    if (before !== null && stroke.snapshot === null) {
      stroke.snapshot = before
      pushUndo(before)
    }
  }

  const handleCellPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
    row: number,
    col: number
  ) => {
    if (disabled) return
    if (event.pointerType === "mouse" && event.button !== 0) return
    event.preventDefault()
    const grid = gridRef.current
    grid?.focus({ preventScroll: true })
    const pointerId = event.pointerId ?? 1
    try {
      grid?.setPointerCapture?.(pointerId)
    } catch {
      // jsdom / older browsers: painting still works while the pointer stays on the grid.
    }
    moveCursor(row, col)
    const stroke: StrokeState = { pointerId, snapshot: null, lastRow: row, lastCol: col }
    strokeRef.current = stroke
    strokePaint(stroke, row, col)
  }

  const handleGridPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const stroke = strokeRef.current
    if (stroke === null || disabled) return
    if (event.pointerId !== undefined && event.pointerId !== stroke.pointerId) return
    // Safety net if pointer capture was lost: a hovering mouse (no buttons) never paints.
    if (event.pointerType === "mouse" && event.buttons === 0) {
      strokeRef.current = null
      return
    }
    const grid = gridRef.current
    if (grid === null) return
    const rect = grid.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const col = clampCell(Math.floor(((event.clientX - rect.left) / rect.width) * LOGO_SIZE))
    const row = clampCell(Math.floor(((event.clientY - rect.top) / rect.height) * LOGO_SIZE))
    if (row === stroke.lastRow && col === stroke.lastCol) return
    stroke.lastRow = row
    stroke.lastCol = col
    moveCursor(row, col)
    strokePaint(stroke, row, col)
  }

  const endStroke = (event: React.PointerEvent<HTMLDivElement>) => {
    const stroke = strokeRef.current
    if (stroke === null) return
    if (event.pointerId !== undefined && event.pointerId !== stroke.pointerId) return
    strokeRef.current = null
    try {
      gridRef.current?.releasePointerCapture?.(stroke.pointerId)
    } catch {
      // Capture may already be gone (pointercancel).
    }
  }

  // --- Keyboard painting ---------------------------------------------------

  const handleGridKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return
    const { r, c } = cursorRef.current
    switch (event.key) {
      case "ArrowLeft":
        event.preventDefault()
        moveCursor(r, c - 1)
        break
      case "ArrowRight":
        event.preventDefault()
        moveCursor(r, c + 1)
        break
      case "ArrowUp":
        event.preventDefault()
        moveCursor(r - 1, c)
        break
      case "ArrowDown":
        event.preventDefault()
        moveCursor(r + 1, c)
        break
      case "Home":
        event.preventDefault()
        moveCursor(r, 0)
        break
      case "End":
        event.preventDefault()
        moveCursor(r, LOGO_SIZE - 1)
        break
      case "Enter":
      case " ":
        event.preventDefault()
        paintSingle(r, c)
        break
      case "Backspace":
      case "Delete":
        event.preventDefault()
        paintSingle(r, c, true)
        break
    }
  }

  // --- Render --------------------------------------------------------------

  const serialized = serializeLogoDraft(value)
  const activeLabel = tool === "eraser" ? "Eraser" : PALETTE_NAMES[color]
  const currentCell = cursor

  return (
    <div
      data-slot="logo-editor"
      data-disabled={disabled ? "true" : undefined}
      className={cn("flex min-w-0 flex-col gap-3", className)}
    >
      <div className="flex flex-col gap-0.5">
        <p id={labelId} className="font-pixel text-base font-bold text-cf-walnut">
          Logo
        </p>
        <p id={helpId} className="font-body text-sm text-muted-foreground">
          Paint a 10 × 10 label.
        </p>
      </div>

      <div
        role="group"
        aria-labelledby={labelId}
        aria-describedby={helpId}
        className="flex min-w-0 flex-col gap-3"
      >
        <div className="flex items-center gap-3">
          <ContainerPreview
            type={type}
            logo={serialized}
            materialId={materialId}
            size="lg"
            label="Live preview of your discovery"
          />
          <div className="flex flex-col items-center gap-1">
            <span className="font-pixel text-xs font-bold text-muted-foreground">
              Current
            </span>
            <span
              data-slot="logo-current-swatch"
              role="img"
              aria-label={`Current: ${activeLabel}`}
              className="inline-flex size-11 items-center justify-center rounded-full border-2 border-cf-parchment/60 shadow-sm"
              style={{ backgroundColor: tool === "eraser" ? ERASER_HEX : color }}
            >
              {tool === "eraser" ? (
                <EraserIcon aria-hidden="true" className="size-5 text-cf-parchment" />
              ) : null}
            </span>
          </div>
          <p
            role="status"
            aria-live="polite"
            data-slot="logo-status"
            className="min-w-0 flex-1 font-body text-sm text-muted-foreground"
          >
            {status}
          </p>
        </div>

        <div role="toolbar" aria-label="Logo tools" className="flex flex-wrap gap-1.5">
          <PendingButton
            variant="outline"
            disabled={disabled}
            aria-pressed={tool === "brush"}
            icon={<PaintbrushIcon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={() => chooseTool("brush")}
          >
            Brush
          </PendingButton>
          <PendingButton
            variant="outline"
            disabled={disabled}
            aria-pressed={tool === "eraser"}
            icon={<EraserIcon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={() => chooseTool("eraser")}
          >
            Eraser
          </PendingButton>
          <PendingButton
            variant="outline"
            disabled={disabled}
            icon={<PaintBucketIcon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={handleFill}
          >
            Fill
          </PendingButton>
          <PendingButton
            variant="outline"
            disabled={disabled}
            icon={<Trash2Icon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={handleClear}
          >
            Clear
          </PendingButton>
          <PendingButton
            variant="outline"
            disabled={disabled}
            icon={<DicesIcon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={handleRandom}
          >
            Random
          </PendingButton>
          <PendingButton
            variant="outline"
            disabled={disabled || undoStack.length === 0}
            icon={<Undo2Icon aria-hidden="true" />}
            className={TOOL_BUTTON_CLASS}
            onClick={handleUndo}
          >
            Undo
          </PendingButton>
        </div>

        <div role="group" aria-label="Colours" className="flex flex-wrap gap-1.5">
          {PALETTE_8.map((hex) => {
            const name = PALETTE_NAMES[hex]
            const active = tool === "brush" && color === hex
            return (
              <PendingButton
                key={hex}
                variant="outline"
                size="icon"
                disabled={disabled}
                data-swatch={hex}
                aria-label={name}
                title={name}
                aria-pressed={active}
                className={SWATCH_CLASS}
                style={{ backgroundColor: hex }}
                onClick={() => chooseColor(hex)}
              >
                {active ? (
                  <CheckIcon
                    aria-hidden="true"
                    className="absolute right-0.5 bottom-0.5 size-4 rounded-full bg-cf-parchment p-0.5 text-cf-walnut"
                  />
                ) : null}
              </PendingButton>
            )
          })}
          <PendingButton
            variant="outline"
            size="icon"
            disabled={disabled}
            data-swatch="eraser"
            aria-label="Eraser colour"
            title="Eraser"
            aria-pressed={tool === "eraser"}
            className={SWATCH_CLASS}
            style={{ backgroundColor: ERASER_HEX }}
            onClick={() => chooseTool("eraser")}
          >
            <EraserIcon aria-hidden="true" className="size-5 text-cf-parchment" />
            {tool === "eraser" ? (
              <CheckIcon
                aria-hidden="true"
                className="absolute right-0.5 bottom-0.5 size-4 rounded-full bg-cf-parchment p-0.5 text-cf-walnut"
              />
            ) : null}
          </PendingButton>
        </div>

        <div className="w-full max-w-[20rem] overflow-hidden rounded-2xl border border-cf-walnut/40 bg-cf-walnut p-1 shadow-md shadow-black/15">
          <div
            ref={gridRef}
            role="grid"
            aria-label={GRID_LABEL}
            aria-rowcount={LOGO_SIZE}
            aria-colcount={LOGO_SIZE}
            aria-activedescendant={activeCellId}
            aria-describedby={instructionsId}
            aria-disabled={disabled || undefined}
            tabIndex={disabled ? -1 : 0}
            data-slot="logo-grid"
            onKeyDown={handleGridKeyDown}
            onPointerMove={handleGridPointerMove}
            onPointerUp={endStroke}
            onPointerCancel={endStroke}
            className="grid aspect-square w-full touch-none outline-none select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cf-potion"
            style={{
              gridTemplateColumns: `repeat(${LOGO_SIZE}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${LOGO_SIZE}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: LOGO_SIZE }, (_, row) =>
              Array.from({ length: LOGO_SIZE }, (_, col) => {
                const cell = cellFromDraft(value, row, col)
                const isCursor = currentCell.r === row && currentCell.c === col
                return (
                  <div
                    key={`${row}-${col}`}
                    id={cellId(row, col)}
                    role="gridcell"
                    aria-selected={isCursor}
                    aria-label={`Row ${row + 1}, column ${col + 1}: ${logoCellLabel(cell)}. Press Enter to paint.`}
                    data-row={row}
                    data-col={col}
                    data-cell={cell ?? "empty"}
                    className="relative min-h-0 min-w-0"
                    style={{ backgroundColor: cell ?? ERASER_HEX }}
                    onPointerDown={(event) => handleCellPointerDown(event, row, col)}
                  >
                    {isCursor ? (
                      <span
                        aria-hidden="true"
                        data-part="cursor"
                        className="pointer-events-none absolute inset-0 z-10 border-2 border-cf-potion"
                      >
                        <span className="absolute top-0 left-0 size-1 bg-cf-walnut" />
                        <span className="absolute top-0 right-0 size-1 bg-cf-walnut" />
                        <span className="absolute bottom-0 left-0 size-1 bg-cf-walnut" />
                        <span className="absolute right-0 bottom-0 size-1 bg-cf-walnut" />
                      </span>
                    ) : null}
                  </div>
                )
              })
            )}
          </div>
        </div>

        <p id={instructionsId} className="sr-only">
          {INSTRUCTIONS}
        </p>
      </div>
    </div>
  )
}

export { LogoEditor }
export default LogoEditor
