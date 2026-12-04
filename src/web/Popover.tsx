import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"

/** Where a popover anchors: an element's box, or a point (right click). */
export interface Anchor {
  readonly left: number
  readonly top: number
  readonly bottom: number
}

export const anchorOf = (element: Element): Anchor => {
  const box = element.getBoundingClientRect()
  return { left: box.left, top: box.top, bottom: box.bottom }
}

export const pointAnchor = (event: { clientX: number; clientY: number }): Anchor => ({
  left: event.clientX,
  top: event.clientY,
  bottom: event.clientY
})

interface Props {
  readonly anchor: Anchor
  /** Open above the anchor instead of below. */
  readonly up?: boolean
  readonly onClose: () => void
  readonly children: ReactNode
  readonly className?: string
  readonly label?: string
}

/** A menu floating at an anchor. Closes on Esc, on a click elsewhere and when focus leaves the window. */
export function Popover({ anchor, up = false, onClose, children, className, label }: Props) {
  const box = useRef<HTMLDivElement>(null)
  // A modal dialog sits in the top layer, above everything outside it, so a menu opened from inside one must live inside it.
  const [host] = useState(() => [...document.querySelectorAll("dialog[open]")].at(-1) ?? document.body)
  const [place, setPlace] = useState<{ left: number; top: number }>()

  useLayoutEffect(() => {
    const node = box.current
    if (!node) return
    const { height, width } = node.getBoundingClientRect()
    const top = up ? anchor.top - height - 6 : anchor.bottom + 6
    setPlace({
      left: Math.max(8, Math.min(anchor.left, innerWidth - width - 8)),
      top: Math.max(8, Math.min(top, innerHeight - height - 8))
    })
  }, [anchor, up])

  useEffect(() => {
    const away = (event: MouseEvent) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) onClose()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.stopPropagation()
      onClose()
    }
    document.addEventListener("mousedown", away)
    // Capture, so Esc closes the menu before it reaches the Esc that interrupts a running answer.
    document.addEventListener("keydown", key, true)
    window.addEventListener("blur", onClose)
    window.addEventListener("resize", onClose)
    return () => {
      document.removeEventListener("mousedown", away)
      document.removeEventListener("keydown", key, true)
      window.removeEventListener("blur", onClose)
      window.removeEventListener("resize", onClose)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={box}
      className={["pop", className].filter(Boolean).join(" ")}
      role="menu"
      aria-label={label}
      style={place ? { left: place.left, top: place.top } : { left: -9999, top: -9999 }}
    >
      {children}
    </div>,
    host
  )
}
