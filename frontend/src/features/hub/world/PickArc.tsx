/**
 * PickArc — decorative DOM overlay that flies a picked result's container
 * from the mixer's ready-result anchor toward the first owned shelf bay
 * (~450 ms ease-out along a shallow quadratic arc), lands with a 2 px
 * squash and unmounts. Reduced motion: nothing renders.
 *
 * Purely presentational (`aria-hidden`); ONLY button/naming-driven picks
 * emit (`pickArcBus`), drag-driven picks already have the pointer ghost.
 */
import { useEffect, useMemo, useRef, useState } from "react"

import { ContainerPreview } from "@/components/game/ContainerPreview"
import {
  RESULT_ARC_MS,
  easeOutCubic,
  quadraticBezier,
  type Point2D,
} from "@/lib/motion"
import { prefersReducedMotion } from "@/lib/motion"
import { useReducedMotion } from "@/lib/useReducedMotion"
import { ANCHORS, type Vec3 } from "@/three/anchors"
import { mixerResultAnchor } from "@/three/hearthLayout"
import { subscribePickArc, type PickArcEvent } from "./pickArcBus"
import { useWorldAnchors } from "./useWorldAnchors"

/** Size of the flying container box (px). */
export const PICK_ARC_BOX = 48
/** How long the landed container holds its squash before unmounting (ms). */
export const PICK_ARC_HOLD_MS = 100
const ARC_LIFT = 0.18
const ARC_STYLE = { transform: "translate3d(-9999px, -9999px, 0)" } as const

function clamp01(t: number): number {
  return t < 0 ? 0 : t > 1 ? 1 : t
}

/**
 * Point on the pickup arc at raw `progress` (0..1). Control point sits above
 * the straight midpoint by 18 % of the distance; eased with `easeOutCubic`.
 */
export function pickArcPoint(
  start: Point2D,
  end: Point2D,
  progress: number
): Point2D {
  const dist = Math.hypot(end.x - start.x, end.y - start.y)
  const control: Point2D = {
    x: (start.x + end.x) / 2,
    y: (start.y + end.y) / 2 - ARC_LIFT * dist,
  }
  return quadraticBezier(start, control, end, easeOutCubic(progress))
}

export function PickArc() {
  const reduced = useReducedMotion()
  const [active, setActive] = useState<PickArcEvent | null>(null)
  const layerRef = useRef<HTMLDivElement>(null)
  const arcRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (reduced) return undefined
    return subscribePickArc((event) => {
      if (!prefersReducedMotion()) setActive(event)
    })
  }, [reduced])

  const points = useMemo<Readonly<Record<string, Vec3>>>(() => {
    if (active === null) return {}
    const next: Record<string, Vec3> = {
      start: mixerResultAnchor(active.slot),
      end: ANCHORS[active.to],
    }
    return next
  }, [active])
  const anchors = useWorldAnchors(points, { enabled: active !== null })

  useEffect(() => {
    if (reduced || active === null) return undefined
    const startPoint = anchors.get("start")
    const rawEnd = anchors.get("end")
    if (!startPoint?.visible) {
      const clear = setTimeout(() => {
        setActive((current) =>
          current && current.nonce === active.nonce ? null : current
        )
      }, 0)
      return () => clearTimeout(clear)
    }
    const start: Point2D = { x: startPoint.x, y: startPoint.y }
    let end: Point2D
    let offscreen: boolean
    if (!rawEnd?.visible) {
      offscreen = true
      end = {
        x: (layerRef.current?.clientWidth || 1024) + 40,
        y: start.y,
      }
    } else {
      end = { x: rawEnd.x, y: rawEnd.y }
      offscreen = !rawEnd.onScreen
    }

    let raf: number | null = null
    let holdTimer: ReturnType<typeof setTimeout> | null = null
    let t0: number | null = null
    const write = (x: number, y: number, extra = "") => {
      const el = arcRef.current
      if (el) {
        el.style.transform = `translate3d(${x - PICK_ARC_BOX / 2}px, ${y - PICK_ARC_BOX / 2}px, 0)${extra}`
      }
    }
    const step = (timestamp: number) => {
      if (t0 === null) t0 = timestamp
      const progress = Math.min(1, (timestamp - t0) / RESULT_ARC_MS)
      const point = pickArcPoint(start, end, progress)
      write(point.x, point.y)
      const el = arcRef.current
      if (el && offscreen) {
        el.style.opacity = String(1 - clamp01((progress - 0.7) / 0.3))
      }
      if (progress < 1) {
        raf = requestAnimationFrame(step)
        return
      }
      write(end.x, end.y, " scaleY(0.96)")
      holdTimer = setTimeout(() => setActive(null), PICK_ARC_HOLD_MS)
    }
    raf = requestAnimationFrame(step)

    return () => {
      if (raf !== null) cancelAnimationFrame(raf)
      if (holdTimer !== null) clearTimeout(holdTimer)
    }
  }, [active, anchors, reduced])

  if (reduced || active === null) return null

  return (
    <div
      ref={layerRef}
      data-slot="pick-arc-layer"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden"
    >
      <div
        ref={arcRef}
        data-slot="pick-arc"
        data-mix-id={active.mixId}
        data-mixer-slot={active.slot}
        style={ARC_STYLE}
        className="absolute top-0 left-0 flex size-12 items-center justify-center will-change-transform"
      >
        <ContainerPreview
          type={active.type}
          logo={active.logo}
          materialId={active.materialId}
          size="sm"
          decorative
        />
      </div>
    </div>
  )
}

export default PickArc
