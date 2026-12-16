"use client"

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import {
  sanitizeWelcomeHtml,
  WELCOME_DISMISS_PREFIX,
  type WelcomeMessageItem,
} from "@/lib/welcome-message-html"

interface Props {
  messages: WelcomeMessageItem[]
  userEmail: string
  previewMode?: boolean
  onClosePreview?: () => void
}

const DISMISS_EVENT = "welcome-msg-dismissed"

export default function WelcomeMessageModal({
  messages,
  userEmail,
  previewMode = false,
  onClosePreview,
}: Props) {
  const [index, setIndex] = useState(0)
  const [neverShowAgain, setNeverShowAgain] = useState(false)
  const [saving, setSaving] = useState(false)
  const touchStartX = useRef<number | null>(null)

  const dismissKey = `${WELCOME_DISMISS_PREFIX}${userEmail.trim().toLowerCase()}`

  const dismissed = useSyncExternalStore(
    callback => {
      if (typeof window === "undefined") return () => {}
      window.addEventListener(DISMISS_EVENT, callback)
      return () => window.removeEventListener(DISMISS_EVENT, callback)
    },
    () => {
      if (previewMode) return false
      try {
        return window.sessionStorage.getItem(dismissKey) === "1"
      } catch {
        return false
      }
    },
    () => !previewMode
  )

  const sanitizedMessages = useMemo(
    () =>
      (messages || []).map(m => ({
        ...m,
        titolo: m.titolo.trim(),
        html: m.testo ? sanitizeWelcomeHtml(m.testo) : "",
        immagineUrl: m.immagineUrl.trim(),
      })),
    [messages]
  )

  const total = sanitizedMessages.length
  const safeIndex = total > 0 ? Math.min(index, total - 1) : 0
  const current = total > 0 ? sanitizedMessages[safeIndex] : null
  const isVisible = Boolean(current) && !dismissed
  const hasMultiple = total > 1

  const goPrev = useCallback(() => {
    setIndex(prev => Math.max(0, Math.min(prev, total - 1) - 1))
  }, [total])

  const goNext = useCallback(() => {
    setIndex(prev => Math.min(Math.max(0, total - 1), prev + 1))
  }, [total])

  const handleClose = useCallback(async () => {
    if (previewMode) {
      onClosePreview?.()
      return
    }
    if (saving) return
    setSaving(true)

    try {
      window.sessionStorage.setItem(dismissKey, "1")
      window.dispatchEvent(new Event(DISMISS_EVENT))
    } catch {
      // sessionStorage potrebbe essere bloccato dal browser
    }

    if (neverShowAgain) {
      try {
        await fetch("/api/messaggio-iniziale", {
          method: "POST",
          keepalive: true,
        })
      } catch {
        // il fallback evita di bloccare la chiusura dell'utente
      }
    }

    setSaving(false)
  }, [dismissKey, neverShowAgain, onClosePreview, previewMode, saving])

  useEffect(() => {
    if (!isVisible) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault()
        void handleClose()
      } else if (hasMultiple && e.key === "ArrowLeft") {
        e.preventDefault()
        goPrev()
      } else if (hasMultiple && e.key === "ArrowRight") {
        e.preventDefault()
        goNext()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [goNext, goPrev, handleClose, hasMultiple, isVisible])

  if (!isVisible || !current) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="welcome-modal-title"
    >
      <div
        className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-xl max-h-[88vh] flex flex-col overflow-hidden"
        onTouchStart={e => {
          touchStartX.current = e.touches[0]?.clientX ?? null
        }}
        onTouchEnd={e => {
          if (!hasMultiple || touchStartX.current === null) return
          const endX = e.changedTouches[0]?.clientX ?? touchStartX.current
          const deltaX = endX - touchStartX.current
          touchStartX.current = null
          if (Math.abs(deltaX) >= 45) {
            if (deltaX < 0) goNext()
            else goPrev()
          }
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xl shrink-0" aria-hidden="true">
              📢
            </span>
            <h2
              id="welcome-modal-title"
              className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate"
            >
              {current.titolo || "Avviso"}
            </h2>
            {previewMode && (
              <span className="shrink-0 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                Anteprima
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {hasMultiple && (
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 tabular-nums">
                {safeIndex + 1} / {total}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleClose()}
              disabled={saving}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/60 transition-colors cursor-pointer disabled:opacity-50"
              aria-label="Chiudi finestra"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Corpo */}
        <div className="px-6 py-5 overflow-y-auto space-y-4">
          {current.immagineUrl && (
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={current.immagineUrl}
                alt={current.titolo || "Immagine avviso"}
                className="max-h-72 max-w-full rounded-xl border border-slate-200 dark:border-slate-700 object-contain"
              />
            </div>
          )}

          {current.html && (
            <div
              className="text-sm text-slate-800 dark:text-slate-100 leading-relaxed break-words [&_a]:text-blue-600 dark:[&_a]:text-blue-400 [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_hr]:my-3 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-700"
              dangerouslySetInnerHTML={{ __html: current.html }}
            />
          )}
        </div>

        {/* Barra navigazione carosello (solo con 2+ messaggi) */}
        {hasMultiple && (
          <div className="flex items-center justify-between gap-3 px-6 py-2.5 border-t border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
            <button
              type="button"
              onClick={goPrev}
              disabled={safeIndex === 0}
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              ‹ Precedente
            </button>

            <div className="flex items-center gap-1.5" role="tablist" aria-label="Messaggi">
              {sanitizedMessages.map((msg, i) => {
                const active = i === safeIndex
                return (
                  <button
                    key={msg.slot}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-label={`Vai al messaggio ${i + 1}`}
                    onClick={() => setIndex(i)}
                    className={`h-2 rounded-full transition-all cursor-pointer ${
                      active
                        ? "w-5 bg-blue-600 dark:bg-blue-400"
                        : "w-2 bg-slate-300 dark:bg-slate-600 hover:bg-slate-400"
                    }`}
                  />
                )
              })}
            </div>

            <button
              type="button"
              onClick={goNext}
              disabled={safeIndex >= total - 1}
              className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              Successivo ›
            </button>
          </div>
        )}

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40">
          {previewMode ? (
            <>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Anteprima esatta di ciò che vedranno gli utenti al login
              </span>
              <button
                type="button"
                onClick={() => onClosePreview?.()}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-slate-800 hover:bg-slate-900 dark:bg-slate-700 dark:hover:bg-slate-600 text-white transition-colors cursor-pointer"
              >
                Chiudi anteprima
              </button>
            </>
          ) : (
            <>
              <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300 select-none cursor-pointer">
                <input
                  type="checkbox"
                  checked={neverShowAgain}
                  onChange={e => setNeverShowAgain(e.target.checked)}
                  className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
                />
                <span>Non mostrare più</span>
              </label>

              <button
                type="button"
                onClick={() => void handleClose()}
                disabled={saving}
                className="px-5 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {saving ? "Chiusura..." : "Esci"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
