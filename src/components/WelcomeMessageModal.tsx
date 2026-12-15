"use client"

import { useState, useSyncExternalStore } from "react"
import { useRouter } from "next/navigation"
import { sanitizeWelcomeHtml, WELCOME_DISMISS_PREFIX } from "@/lib/welcome-message-html"

export interface WelcomeMessageData {
  titolo: string
  testo: string
  immagine?: string
}

interface Props {
  message: WelcomeMessageData | null
  userEmail?: string
  previewMode?: boolean
  onClosePreview?: () => void
}

const DISMISS_EVENT = "nsc1-welcome-dismiss-change"

function subscribeDismiss(cb: () => void) {
  window.addEventListener(DISMISS_EVENT, cb)
  return () => window.removeEventListener(DISMISS_EVENT, cb)
}

function markDismissedInSession(storageKey: string) {
  try {
    window.sessionStorage.setItem(storageKey, "1")
    window.dispatchEvent(new Event(DISMISS_EVENT))
  } catch {
    // sessionStorage non disponibile
  }
}

export default function WelcomeMessageModal({
  message,
  userEmail,
  previewMode = false,
  onClosePreview,
}: Props) {
  const router = useRouter()
  const [dontShowAgain, setDontShowAgain] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const storageKey = userEmail ? `${WELCOME_DISMISS_PREFIX}${userEmail.trim().toLowerCase()}` : ""

  const dismissedInSession = useSyncExternalStore(
    subscribeDismiss,
    () => {
      if (!storageKey) return false
      try {
        return window.sessionStorage.getItem(storageKey) === "1"
      } catch {
        return false
      }
    },
    () => true
  )

  if (!message) return null
  if (!previewMode && dismissedInSession) return null

  const safeHtml = sanitizeWelcomeHtml(message.testo)

  async function handleExit() {
    if (previewMode) {
      onClosePreview?.()
      return
    }

    if (!dontShowAgain) {
      if (storageKey) markDismissedInSession(storageKey)
      return
    }

    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/messaggio-iniziale", { method: "POST" })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || `Errore nel salvataggio (HTTP ${res.status})`)
      }
      if (storageKey) markDismissedInSession(storageKey)
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-modal-title"
        className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-xl border border-slate-200 dark:border-slate-700 overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-700 rounded-t-2xl">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-xl flex-shrink-0">📢</span>
            <h2
              id="welcome-modal-title"
              className="font-semibold text-slate-800 dark:text-slate-100 text-base sm:text-lg truncate"
            >
              {message.titolo || "Avviso"}
            </h2>
          </div>
          {previewMode && (
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 flex-shrink-0">
              Anteprima
            </span>
          )}
        </div>

        <div className="px-6 py-5 overflow-y-auto space-y-4">
          {safeHtml && (
            <div
              className="text-sm sm:text-base text-slate-700 dark:text-slate-200 leading-relaxed break-words [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:my-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:my-2 [&_a]:text-emerald-600 dark:[&_a]:text-emerald-400 [&_a]:underline [&_blockquote]:border-l-4 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:italic [&_hr]:my-3 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-600 [&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-bold [&_h3]:text-base [&_h3]:font-semibold"
              dangerouslySetInnerHTML={{ __html: safeHtml }}
            />
          )}

          {message.immagine && (
            <div className="flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={message.immagine}
                alt={message.titolo || "Immagine messaggio iniziale"}
                className="max-w-full max-h-80 object-contain rounded-xl border border-slate-200 dark:border-slate-600"
              />
            </div>
          )}

          {error && (
            <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg px-3 py-2 text-sm text-red-700 dark:text-red-300">
              ⚠ {error}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700 bg-slate-50 dark:bg-slate-700 rounded-b-2xl flex items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={e => setDontShowAgain(e.target.checked)}
              disabled={saving || previewMode}
              className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
            />
            <span>Non mostrare più</span>
          </label>

          <button
            type="button"
            onClick={handleExit}
            disabled={saving}
            className="px-5 py-2 text-sm font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm cursor-pointer"
          >
            {saving ? "Salvataggio…" : "Esci"}
          </button>
        </div>
      </div>
    </div>
  )
}
