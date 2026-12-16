"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

interface Props {
  text: string
  label?: string
  maxWidthClass?: string
  mono?: boolean
}

interface PopoverState {
  mode: "hover" | "touch"
  left: number
  top?: number
  bottom?: number
  width: number
}

export default function TruncatedCellPopover({
  text,
  label,
  maxWidthClass = "max-w-[180px]",
  mono = false,
}: Props) {
  const cleanText = (text || "").trim()
  const [popover, setPopover] = useState<PopoverState | null>(null)

  const triggerRef = useRef<HTMLDivElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)

  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartPosRef = useRef<{ x: number; y: number } | null>(null)
  const lastTouchTimeRef = useRef<number>(0)
  const longPressFiredRef = useRef<boolean>(false)

  const clearOpenTimer = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current)
      openTimerRef.current = null
    }
  }, [])

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }, [])

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      clearOpenTimer()
      clearCloseTimer()
      clearLongPressTimer()
    }
  }, [clearCloseTimer, clearLongPressTimer, clearOpenTimer])

  const isOverflowing = useCallback(() => {
    const el = triggerRef.current
    if (!el || !cleanText) return false
    return el.scrollWidth > el.clientWidth + 1 || cleanText.includes("\n")
  }, [cleanText])

  const openPopover = useCallback(
    (mode: "hover" | "touch") => {
      const el = triggerRef.current
      if (!el || !cleanText) return
      const rect = el.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const width = Math.min(340, Math.max(200, vw - 24))
      const left = Math.max(12, Math.min(rect.left, vw - width - 12))

      const spaceBelow = vh - rect.bottom
      const spaceAbove = rect.top
      const placeBelow = spaceBelow >= 160 || spaceBelow >= spaceAbove

      setPopover({
        mode,
        left,
        width,
        ...(placeBelow ? { top: rect.bottom + 6 } : { bottom: vh - rect.top + 6 }),
      })
    },
    [cleanText]
  )

  const activeMode = popover?.mode ?? null

  useEffect(() => {
    if (!activeMode) return

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPopover(null)
      }
    }
    window.addEventListener("keydown", onKeyDown)

    if (activeMode === "hover") {
      const onScroll = (e: Event) => {
        if (popoverRef.current?.contains(e.target as Node)) return
        setPopover(null)
      }
      window.addEventListener("scroll", onScroll, true)
      return () => {
        window.removeEventListener("keydown", onKeyDown)
        window.removeEventListener("scroll", onScroll, true)
      }
    }

    const onOutsidePointer = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) return
      setPopover(null)
    }
    document.addEventListener("touchstart", onOutsidePointer, true)
    document.addEventListener("mousedown", onOutsidePointer, true)
    return () => {
      window.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("touchstart", onOutsidePointer, true)
      document.removeEventListener("mousedown", onOutsidePointer, true)
    }
  }, [activeMode])

  if (!cleanText) return null

  const singleLineText = cleanText.replace(/\r?\n+/g, " ")

  return (
    <>
      <div
        ref={triggerRef}
        style={{ WebkitTouchCallout: "none" }}
        className={`block ${maxWidthClass} truncate select-none md:select-auto ${
          mono ? "font-mono" : ""
        }`}
        onMouseEnter={() => {
          if (Date.now() - lastTouchTimeRef.current < 700) return
          clearCloseTimer()
          if (!isOverflowing()) return
          clearOpenTimer()
          openTimerRef.current = setTimeout(() => {
            openPopover("hover")
          }, 120)
        }}
        onMouseLeave={() => {
          clearOpenTimer()
          if (popover?.mode === "hover") {
            clearCloseTimer()
            closeTimerRef.current = setTimeout(() => {
              setPopover(curr => (curr?.mode === "hover" ? null : curr))
            }, 120)
          }
        }}
        onTouchStart={e => {
          lastTouchTimeRef.current = Date.now()
          longPressFiredRef.current = false
          clearLongPressTimer()
          clearOpenTimer()
          if (!isOverflowing()) return
          const t = e.touches[0]
          if (!t) return
          touchStartPosRef.current = { x: t.clientX, y: t.clientY }
          longPressTimerRef.current = setTimeout(() => {
            longPressFiredRef.current = true
            openPopover("touch")
          }, 350)
        }}
        onTouchMove={e => {
          if (!longPressTimerRef.current || !touchStartPosRef.current) return
          const t = e.touches[0]
          if (!t) return
          const dx = t.clientX - touchStartPosRef.current.x
          const dy = t.clientY - touchStartPosRef.current.y
          if (Math.hypot(dx, dy) > 10) {
            clearLongPressTimer()
          }
        }}
        onTouchEnd={e => {
          lastTouchTimeRef.current = Date.now()
          clearLongPressTimer()
          if (longPressFiredRef.current) {
            e.preventDefault()
          }
        }}
        onTouchCancel={() => {
          clearLongPressTimer()
        }}
        onContextMenu={e => {
          if (longPressFiredRef.current || popover?.mode === "touch") {
            e.preventDefault()
          }
        }}
      >
        {singleLineText}
      </div>

      {popover &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="tooltip"
            style={{
              left: `${popover.left}px`,
              width: `${popover.width}px`,
              ...(popover.top !== undefined
                ? { top: `${popover.top}px` }
                : { bottom: `${popover.bottom}px` }),
            }}
            onMouseEnter={() => {
              if (popover.mode === "hover") {
                clearCloseTimer()
              }
            }}
            onMouseLeave={() => {
              if (popover.mode === "hover") {
                clearCloseTimer()
                closeTimerRef.current = setTimeout(() => {
                  setPopover(curr => (curr?.mode === "hover" ? null : curr))
                }, 120)
              }
            }}
            className="fixed z-[70] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 text-xs text-slate-800 dark:text-slate-100"
          >
            {(label || popover.mode === "touch") && (
              <div className="flex items-center justify-between gap-2 pb-1.5 mb-1.5 border-b border-slate-100 dark:border-slate-800">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                  {label || "Dettaglio"}
                </span>
                {popover.mode === "touch" && (
                  <button
                    type="button"
                    onClick={() => setPopover(null)}
                    aria-label="Chiudi dettaglio"
                    className="w-5 h-5 rounded flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            )}
            <div
              className={`max-h-[min(240px,45vh)] overflow-y-auto whitespace-pre-wrap break-words leading-relaxed select-text ${
                mono ? "font-mono" : ""
              }`}
            >
              {cleanText}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
