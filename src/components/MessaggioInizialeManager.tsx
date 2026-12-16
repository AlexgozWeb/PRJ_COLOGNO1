"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import type {
  WelcomeMessageConfig,
  WelcomeMessageItem,
  WelcomeMessageSlot,
  WelcomeSlotId,
} from "@/lib/welcome-message"
import {
  extractWelcomePlainPreview,
  isSlotConfigured,
  MAX_WELCOME_TITLE,
  sanitizeWelcomeHtml,
} from "@/lib/welcome-message-html"
import WelcomeMessageModal from "./WelcomeMessageModal"

interface Props {
  initialConfig: WelcomeMessageConfig
  adminEmail?: string
}

const FONT_OPTIONS = [
  { label: "Predefinito", value: "" },
  { label: "Sans-Serif", value: "Arial, sans-serif" },
  { label: "Serif", value: "Georgia, serif" },
  { label: "Monospace", value: "Courier New, monospace" },
  { label: "Trebuchet", value: "Trebuchet MS, sans-serif" },
]

const SIZE_OPTIONS = [
  { label: "Molto piccolo", value: "1" },
  { label: "Piccolo", value: "2" },
  { label: "Normale", value: "3" },
  { label: "Medio", value: "4" },
  { label: "Grande", value: "5" },
  { label: "Molto grande", value: "6" },
]

const COLOR_SWATCHES = [
  "#0f172a",
  "#1d4ed8",
  "#047857",
  "#b45309",
  "#b91c1c",
  "#7c3aed",
  "#475569",
]

const EMOJI_OPTIONS = [
  "📢",
  "✨",
  "🎉",
  "🆕",
  "📌",
  "✅",
  "⚠️",
  "ℹ️",
  "💡",
  "📅",
  "💶",
  "🔄",
  "📎",
  "📝",
  "🙏",
  "👍",
  "⚜️",
  "🏕️",
  "🔥",
  "❤️",
]

export default function MessaggioInizialeManager({ initialConfig, adminEmail }: Props) {
  const router = useRouter()
  const [config, setConfig] = useState<WelcomeMessageConfig>(initialConfig)
  const [draftSlots, setDraftSlots] = useState<WelcomeMessageSlot[]>(initialConfig.slots)
  const [toggling, setToggling] = useState(false)
  const [savingLayout, setSavingLayout] = useState(false)
  const [savingSlot, setSavingSlot] = useState(false)
  const [deletingSlot, setDeletingSlot] = useState(false)
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null)

  const [editingSlot, setEditingSlot] = useState<{
    slot: WelcomeSlotId
    titolo: string
    testo: string
    attivo: boolean
    aggiornatoDa: string
    aggiornatoIl: string
  } | null>(null)
  const [confirmDeleteSlot, setConfirmDeleteSlot] = useState<WelcomeMessageSlot | null>(null)
  const [previewMessages, setPreviewMessages] = useState<WelcomeMessageItem[] | null>(null)

  const [linkMenuOpen, setLinkMenuOpen] = useState(false)
  const [linkUrl, setLinkUrl] = useState("https://")
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false)
  const [editorColor, setEditorColor] = useState("#0f172a")

  const editorRef = useRef<HTMLDivElement | null>(null)
  const savedSelectionRef = useRef<Range | null>(null)
  const emojiMenuRef = useRef<HTMLDivElement | null>(null)
  const linkMenuRef = useRef<HTMLDivElement | null>(null)

  const editingSlotId = editingSlot?.slot ?? null

  useEffect(() => {
    if (!editingSlotId || !editorRef.current) return
    editorRef.current.innerHTML = editingSlot?.testo || ""
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingSlotId])

  useEffect(() => {
    if (!emojiMenuOpen && !linkMenuOpen) return
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (emojiMenuOpen && emojiMenuRef.current && !emojiMenuRef.current.contains(target)) {
        setEmojiMenuOpen(false)
      }
      if (linkMenuOpen && linkMenuRef.current && !linkMenuRef.current.contains(target)) {
        setLinkMenuOpen(false)
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEmojiMenuOpen(false)
        setLinkMenuOpen(false)
      }
    }
    document.addEventListener("mousedown", handlePointerDown)
    document.addEventListener("keydown", handleKey)
    return () => {
      document.removeEventListener("mousedown", handlePointerDown)
      document.removeEventListener("keydown", handleKey)
    }
  }, [emojiMenuOpen, linkMenuOpen])

  const hasPendingLayoutChanges = useMemo(() => {
    if (draftSlots.length !== config.slots.length) return true
    return draftSlots.some((d, i) => {
      const s = config.slots[i]
      return !s || d.slot !== s.slot || d.attivo !== s.attivo
    })
  }, [config.slots, draftSlots])

  const activeDraftItems = useMemo<WelcomeMessageItem[]>(() => {
    return draftSlots
      .filter(s => s.attivo && isSlotConfigured(s))
      .map((s, idx) => ({
        slot: s.slot,
        posizione: idx + 1,
        titolo: s.titolo,
        testo: s.testo,
        immagineUrl: s.immagineUrl,
      }))
  }, [draftSlots])

  const configuredCount = useMemo(
    () => draftSlots.filter(s => isSlotConfigured(s)).length,
    [draftSlots]
  )

  const busy = toggling || savingLayout || savingSlot || deletingSlot

  const applyServerConfig = (next: WelcomeMessageConfig) => {
    setConfig(next)
    setDraftSlots(next.slots)
  }

  const openEditor = (slotItem: WelcomeMessageSlot) => {
    setFeedback(null)
    setEmojiMenuOpen(false)
    setLinkMenuOpen(false)
    setEditingSlot({
      slot: slotItem.slot,
      titolo: slotItem.titolo,
      testo: slotItem.testo,
      attivo: isSlotConfigured(slotItem) ? slotItem.attivo : true,
      aggiornatoDa: slotItem.aggiornatoDa,
      aggiornatoIl: slotItem.aggiornatoIl,
    })
  }

  const closeEditor = () => {
    setEditingSlot(null)
    setEmojiMenuOpen(false)
    setLinkMenuOpen(false)
    savedSelectionRef.current = null
  }

  const saveSelection = () => {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0) return
    const range = sel.getRangeAt(0)
    if (editorRef.current?.contains(range.commonAncestorContainer)) {
      savedSelectionRef.current = range.cloneRange()
    }
  }

  const restoreSelection = () => {
    const sel = window.getSelection()
    if (!sel || !savedSelectionRef.current) return
    sel.removeAllRanges()
    sel.addRange(savedSelectionRef.current)
  }

  const exec = (command: string, value?: string) => {
    editorRef.current?.focus()
    restoreSelection()
    document.execCommand("styleWithCSS", false, "false")
    document.execCommand(command, false, value)
    saveSelection()
    if (editorRef.current) {
      const nextHtml = editorRef.current.innerHTML
      setEditingSlot(prev => (prev ? { ...prev, testo: nextHtml } : prev))
    }
  }

  const handleInsertEmoji = (emoji: string) => {
    if (!editorRef.current) return
    editorRef.current.focus()
    restoreSelection()
    const inserted = document.execCommand("insertText", false, emoji)
    if (!inserted) {
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0)
        range.deleteContents()
        const node = document.createTextNode(emoji)
        range.insertNode(node)
        range.setStartAfter(node)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
      } else {
        editorRef.current.appendChild(document.createTextNode(emoji))
      }
    }
    saveSelection()
    const nextHtml = editorRef.current.innerHTML
    setEditingSlot(prev => (prev ? { ...prev, testo: nextHtml } : prev))
    setEmojiMenuOpen(false)
  }

  const handleApplyLink = () => {
    const trimmed = linkUrl.trim()
    if (!trimmed || trimmed === "https://") {
      setLinkMenuOpen(false)
      return
    }
    const href = /^https?:\/\//i.test(trimmed) || /^mailto:/i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`
    exec("createLink", href)
    setLinkMenuOpen(false)
    setLinkUrl("https://")
  }

  const handleToggleGlobal = async () => {
    if (busy) return
    const targetEnabled = !config.enabled
    if (targetEnabled) {
      const hasSavedActive = config.slots.some(s => s.attivo && isSlotConfigured(s))
      if (!hasSavedActive) {
        setFeedback({
          type: "err",
          text: "Configura e attiva (e salva se modificato) almeno uno slot prima di abilitare la visualizzazione al login.",
        })
        return
      }
    }

    setToggling(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", enabled: targetEnabled }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Errore durante l'aggiornamento dello stato")
      }
      applyServerConfig(data as WelcomeMessageConfig)
      setFeedback({
        type: "ok",
        text: targetEnabled
          ? 'Messaggio iniziale ATTIVATO: colonna "Messaggio Iniziale" impostata a TRUE per tutti gli utenti.'
          : 'Messaggio iniziale DISATTIVATO: colonna "Messaggio Iniziale" impostata a FALSE per tutti gli utenti.',
      })
      router.refresh()
    } catch (e) {
      setFeedback({
        type: "err",
        text: e instanceof Error ? e.message : "Errore di rete",
      })
    } finally {
      setToggling(false)
    }
  }

  const moveSlot = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta
    if (targetIdx < 0 || targetIdx >= draftSlots.length || busy) return
    setFeedback(null)
    setDraftSlots(prev => {
      const copy = [...prev]
      const temp = copy[index]
      copy[index] = copy[targetIdx]
      copy[targetIdx] = temp
      return copy.map((item, i) => ({ ...item, posizione: i + 1 }))
    })
  }

  const toggleDraftSlotActive = (slotId: WelcomeSlotId) => {
    if (busy) return
    setFeedback(null)
    setDraftSlots(prev =>
      prev.map(item =>
        item.slot === slotId ? { ...item, attivo: !item.attivo } : item
      )
    )
  }

  const handleSaveLayout = async () => {
    if (busy || !hasPendingLayoutChanges) return
    setSavingLayout(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_layout",
          items: draftSlots.map(s => ({ slot: s.slot, attivo: s.attivo })),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Errore durante il salvataggio della sequenza")
      }
      applyServerConfig(data as WelcomeMessageConfig)
      setFeedback({
        type: "ok",
        text: 'Ordine e stati salvati nel tab "Messaggi Iniziali" con aggiornamento della sezione.',
      })
      router.refresh()
    } catch (e) {
      setFeedback({
        type: "err",
        text: e instanceof Error ? e.message : "Errore durante il salvataggio",
      })
    } finally {
      setSavingLayout(false)
    }
  }

  const handleSaveSlot = async () => {
    if (!editingSlot || busy) return
    const rawHtml = editorRef.current?.innerHTML ?? editingSlot.testo
    const cleanHtml = sanitizeWelcomeHtml(rawHtml)

    setSavingSlot(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save_slot",
          slot: editingSlot.slot,
          titolo: editingSlot.titolo,
          testo: cleanHtml,
          attivo: editingSlot.attivo,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Errore durante il salvataggio dello slot")
      }
      const next = data as WelcomeMessageConfig
      // Preserva l'eventuale ordine in bozza locale se modificato, aggiornando i dati salvati dello slot
      const byId = new Map(next.slots.map(s => [s.slot, s]))
      setConfig(next)
      setDraftSlots(prev =>
        prev.map((item, idx) => {
          const fresh = byId.get(item.slot)
          return fresh ? { ...fresh, posizione: idx + 1 } : item
        })
      )
      closeEditor()
      setFeedback({
        type: "ok",
        text: `Messaggio ${editingSlot.slot} salvato correttamente.`,
      })
      router.refresh()
    } catch (e) {
      setFeedback({
        type: "err",
        text: e instanceof Error ? e.message : "Errore durante il salvataggio",
      })
    } finally {
      setSavingSlot(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!confirmDeleteSlot || busy) return
    const targetSlot = confirmDeleteSlot.slot
    setDeletingSlot(true)
    setFeedback(null)
    try {
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_slot", slot: targetSlot }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data.error || "Errore durante l'eliminazione dello slot")
      }
      const next = data as WelcomeMessageConfig
      const byId = new Map(next.slots.map(s => [s.slot, s]))
      setConfig(next)
      setDraftSlots(prev =>
        prev.map((item, idx) => {
          const fresh = byId.get(item.slot)
          return fresh ? { ...fresh, posizione: idx + 1 } : item
        })
      )
      setConfirmDeleteSlot(null)
      setFeedback({
        type: "ok",
        text: `Messaggio ${targetSlot} eliminato.`,
      })
      router.refresh()
    } catch (e) {
      setFeedback({
        type: "err",
        text: e instanceof Error ? e.message : "Errore durante l'eliminazione",
      })
    } finally {
      setDeletingSlot(false)
    }
  }

  const openSinglePreview = () => {
    if (!editingSlot) return
    const currentHtml = sanitizeWelcomeHtml(editorRef.current?.innerHTML ?? editingSlot.testo)
    setPreviewMessages([
      {
        slot: editingSlot.slot,
        posizione: 1,
        titolo: editingSlot.titolo.trim() || "Avviso",
        testo: currentHtml,
        immagineUrl: "",
      },
    ])
  }

  return (
    <div className="space-y-5">
      {/* Switch globale Stato visualizzazione al login */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/40">
        <div>
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            Stato visualizzazione al login
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Spostando su ATTIVO tutti gli utenti ricevono il flag &quot;Messaggio Iniziale = TRUE&quot;; su DISATTIVO tutti passano a FALSE.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span
            className={`text-xs font-semibold tracking-wide ${
              config.enabled
                ? "text-emerald-700 dark:text-emerald-400"
                : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {config.enabled ? "ATTIVO" : "DISATTIVO"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={config.enabled}
            aria-label="Attiva o disattiva messaggio iniziale"
            disabled={busy}
            onClick={() => void handleToggleGlobal()}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50 cursor-pointer ${
              config.enabled
                ? "bg-emerald-600 dark:bg-emerald-500"
                : "bg-slate-300 dark:bg-slate-600"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                config.enabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Griglia 2x3 dei 6 slot */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
            Galleria messaggi ({configuredCount}/6 configurati · {activeDraftItems.length} attivi)
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Usa ← / → per riordinare la sequenza e lo switch sotto ogni riquadro per attivarlo o disattivarlo.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {draftSlots.map((slotItem, idx) => {
            const configured = isSlotConfigured(slotItem)
            if (!configured) {
              return (
                <div key={slotItem.slot} className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => openEditor(slotItem)}
                    className="min-h-[156px] rounded-xl border-2 border-dashed border-slate-300 dark:border-slate-600 bg-slate-50/40 dark:bg-slate-800/20 hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/20 p-4 flex flex-col items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <span className="w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center text-xl font-semibold">
                      +
                    </span>
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                      Aggiungi messaggio
                    </span>
                    <span className="text-[11px] text-slate-400 dark:text-slate-500">
                      Pos. {slotItem.posizione} · {slotItem.slot}
                    </span>
                  </button>
                  <div className="h-7" aria-hidden="true" />
                </div>
              )
            }

            const excerpt = extractWelcomePlainPreview(slotItem.testo, 95)

            return (
              <div key={slotItem.slot} className="flex flex-col gap-1.5">
                <div
                  className={`min-h-[156px] rounded-xl border p-3.5 flex flex-col justify-between transition-colors ${
                    slotItem.attivo
                      ? "border-emerald-200 dark:border-emerald-800/70 bg-white dark:bg-slate-900 shadow-xs"
                      : "border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 opacity-85"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            slotItem.attivo ? "bg-emerald-500" : "bg-slate-400"
                          }`}
                        />
                        #{slotItem.posizione} · {slotItem.slot}
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => openEditor(slotItem)}
                          title="Modifica messaggio"
                          aria-label={`Modifica ${slotItem.slot}`}
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          ✏️
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmDeleteSlot(slotItem)}
                          title="Elimina messaggio"
                          aria-label={`Elimina ${slotItem.slot}`}
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-xs hover:bg-red-50 dark:hover:bg-red-950/40 text-red-600 dark:text-red-400 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          🗑️
                        </button>
                      </div>
                    </div>

                    <h3 className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {slotItem.titolo || "(Senza titolo)"}
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 line-clamp-2 leading-relaxed">
                      {excerpt || (slotItem.immagineUrl ? "Contiene immagine" : "Messaggio vuoto")}
                    </p>
                  </div>

                  <div className="pt-2 mt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-400 dark:text-slate-500 truncate">
                    {slotItem.aggiornatoIl ? `Aggiornato: ${slotItem.aggiornatoIl}` : "Salvato"}
                  </div>
                </div>

                {/* Sotto-barra slot: [ ← ]  [mini-switch senza testo]  [ → ] */}
                <div className="h-7 flex items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={idx === 0 || busy}
                    onClick={() => moveSlot(idx, -1)}
                    title="Sposta a sinistra"
                    aria-label={`Sposta ${slotItem.slot} a sinistra`}
                    className="w-7 h-6 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    ←
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={slotItem.attivo}
                    aria-label={`Attiva o disattiva ${slotItem.slot}`}
                    disabled={busy}
                    onClick={() => toggleDraftSlotActive(slotItem.slot)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50 cursor-pointer ${
                      slotItem.attivo
                        ? "bg-emerald-600 dark:bg-emerald-500"
                        : "bg-slate-400 dark:bg-slate-600"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        slotItem.attivo ? "translate-x-4.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    disabled={idx === draftSlots.length - 1 || busy}
                    onClick={() => moveSlot(idx, 1)}
                    title="Sposta a destra"
                    aria-label={`Sposta ${slotItem.slot} a destra`}
                    className="w-7 h-6 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    →
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      </div>

      {/* Feedback */}
      {feedback && (
        <div
          className={`text-sm px-3.5 py-2.5 rounded-lg border ${
            feedback.type === "ok"
              ? "bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200"
              : "bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Footer generico della sezione: Anteprima galleria + Salva ordine/stati */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          {hasPendingLayoutChanges ? (
            <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1 rounded-full border border-amber-200 dark:border-amber-800">
              Modifiche di ordine o stato da salvare
            </span>
          ) : (
            <span>Sequenza e stati sincronizzati con il foglio &quot;Messaggi Iniziali&quot;</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={activeDraftItems.length === 0 || busy}
            onClick={() => setPreviewMessages(activeDraftItems)}
            className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            👁 Anteprima galleria
          </button>

          <button
            type="button"
            disabled={!hasPendingLayoutChanges || busy}
            onClick={() => void handleSaveLayout()}
            className="px-5 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {savingLayout ? "Salvataggio..." : "Salva"}
          </button>
        </div>
      </div>

      {/* Modale Editor Singolo Slot */}
      {editingSlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-editor-title"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="text-lg" aria-hidden="true">
                  📝
                </span>
                <h3
                  id="slot-editor-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
                >
                  Modifica messaggio · {editingSlot.slot}
                </h3>
              </div>

              <button
                type="button"
                onClick={closeEditor}
                disabled={savingSlot}
                aria-label="Chiudi senza salvare"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            <div className="px-6 py-5 overflow-y-auto space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="welcome-slot-title-input"
                    className="block text-sm font-medium text-slate-800 dark:text-slate-200"
                  >
                    Titolo del messaggio
                  </label>
                  <span className="text-xs text-slate-400">
                    {editingSlot.titolo.length}/{MAX_WELCOME_TITLE}
                  </span>
                </div>
                <input
                  id="welcome-slot-title-input"
                  type="text"
                  maxLength={MAX_WELCOME_TITLE}
                  value={editingSlot.titolo}
                  onChange={e =>
                    setEditingSlot(prev =>
                      prev ? { ...prev, titolo: e.target.value } : prev
                    )
                  }
                  placeholder="Es. Novità: disponibile il Giroconto tra branche!"
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 dark:text-slate-200 mb-1.5">
                  Testo del messaggio
                </label>

                <div className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 focus-within:ring-2 focus-within:ring-blue-500">
                  {/* Toolbar */}
                  <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-t-lg border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70">
                    <select
                      aria-label="Font testo"
                      defaultValue=""
                      onMouseDown={saveSelection}
                      onChange={e => {
                        if (e.target.value) exec("fontName", e.target.value)
                        else exec("removeFormat")
                      }}
                      className="text-xs rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      {FONT_OPTIONS.map(f => (
                        <option key={f.label} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>

                    <select
                      aria-label="Grandezza testo"
                      defaultValue="3"
                      onMouseDown={saveSelection}
                      onChange={e => exec("fontSize", e.target.value)}
                      className="text-xs rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      {SIZE_OPTIONS.map(s => (
                        <option key={s.value} value={s.value}>
                          {s.label}
                        </option>
                      ))}
                    </select>

                    <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5" />

                    <button
                      type="button"
                      title="Grassetto"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("bold")
                      }}
                      className="px-2 py-1 text-xs font-bold rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      B
                    </button>
                    <button
                      type="button"
                      title="Corsivo"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("italic")
                      }}
                      className="px-2 py-1 text-xs italic font-serif rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      I
                    </button>
                    <button
                      type="button"
                      title="Sottolineato"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("underline")
                      }}
                      className="px-2 py-1 text-xs underline rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      U
                    </button>

                    <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5" />

                    <label
                      title="Colore testo"
                      onMouseDown={saveSelection}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded hover:bg-slate-200 dark:hover:bg-slate-700 cursor-pointer text-xs text-slate-700 dark:text-slate-200"
                    >
                      <span className="font-semibold">A</span>
                      <input
                        type="color"
                        value={editorColor}
                        onChange={e => {
                          setEditorColor(e.target.value)
                          exec("foreColor", e.target.value)
                        }}
                        className="w-5 h-5 border-0 p-0 bg-transparent cursor-pointer"
                      />
                    </label>

                    <div className="hidden sm:flex items-center gap-1">
                      {COLOR_SWATCHES.map(hex => (
                        <button
                          key={hex}
                          type="button"
                          title={`Colore ${hex}`}
                          onMouseDown={e => {
                            e.preventDefault()
                            setEditorColor(hex)
                            exec("foreColor", hex)
                          }}
                          className="w-4 h-4 rounded-full border border-slate-300 dark:border-slate-600 cursor-pointer"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>

                    <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5" />

                    <button
                      type="button"
                      title="Elenco puntato"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("insertUnorderedList")
                      }}
                      className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      • Lista
                    </button>
                    <button
                      type="button"
                      title="Elenco numerato"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("insertOrderedList")
                      }}
                      className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      1. Lista
                    </button>

                    <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5" />

                    <button
                      type="button"
                      title="Allinea a sinistra"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("justifyLeft")
                      }}
                      className="px-1.5 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      ⟸
                    </button>
                    <button
                      type="button"
                      title="Centra"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("justifyCenter")
                      }}
                      className="px-1.5 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      ⇔
                    </button>
                    <button
                      type="button"
                      title="Allinea a destra"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("justifyRight")
                      }}
                      className="px-1.5 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                    >
                      ⟹
                    </button>

                    <div className="h-5 w-px bg-slate-300 dark:bg-slate-600 mx-0.5" />

                    <div className="relative" ref={linkMenuRef}>
                      <button
                        type="button"
                        title="Inserisci collegamento"
                        onMouseDown={e => {
                          e.preventDefault()
                          saveSelection()
                          setEmojiMenuOpen(false)
                          setLinkMenuOpen(v => !v)
                        }}
                        className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                      >
                        🔗 Link
                      </button>

                      {linkMenuOpen && (
                        <div className="absolute left-0 top-full mt-1 z-30 w-64 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-2.5 space-y-2">
                          <input
                            type="url"
                            value={linkUrl}
                            onChange={e => setLinkUrl(e.target.value)}
                            placeholder="https://..."
                            className="w-full rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                exec("unlink")
                                setLinkMenuOpen(false)
                              }}
                              className="px-2 py-1 text-[11px] rounded border border-slate-300 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              Rimuovi
                            </button>
                            <button
                              type="button"
                              onClick={handleApplyLink}
                              className="px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 text-white hover:bg-blue-700 cursor-pointer"
                            >
                              Applica
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      title="Inserisci linea separatrice"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("insertHorizontalRule")
                      }}
                      className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                    >
                      ― Linea
                    </button>

                    <div className="relative" ref={emojiMenuRef}>
                      <button
                        type="button"
                        title="Inserisci emoji"
                        onMouseDown={e => {
                          e.preventDefault()
                          saveSelection()
                          setLinkMenuOpen(false)
                          setEmojiMenuOpen(v => !v)
                        }}
                        className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 cursor-pointer"
                      >
                        😊 Emoji
                      </button>

                      {emojiMenuOpen && (
                        <div className="absolute right-0 top-full mt-1 z-30 w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-2 grid grid-cols-5 gap-1">
                          {EMOJI_OPTIONS.map(emoji => (
                            <button
                              key={emoji}
                              type="button"
                              onMouseDown={e => {
                                e.preventDefault()
                                handleInsertEmoji(emoji)
                              }}
                              className="h-8 w-9 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-base cursor-pointer"
                            >
                              {emoji}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      title="Rimuovi formattazione"
                      onMouseDown={e => {
                        e.preventDefault()
                        exec("removeFormat")
                      }}
                      className="px-2 py-1 text-xs rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      🧹 Pulisci
                    </button>
                  </div>

                  {/* Area editabile */}
                  <div
                    ref={editorRef}
                    contentEditable
                    suppressContentEditableWarning
                    onInput={() => {
                      if (!editorRef.current) return
                      const html = editorRef.current.innerHTML
                      setEditingSlot(prev => (prev ? { ...prev, testo: html } : prev))
                    }}
                    onKeyUp={saveSelection}
                    onMouseUp={saveSelection}
                    className="min-h-[190px] max-h-[320px] overflow-y-auto p-4 rounded-b-lg text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none [&_a]:text-blue-600 dark:[&_a]:text-blue-400 [&_a]:underline [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_hr]:my-3 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-700"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {editingSlot.aggiornatoIl
                  ? `Ultimo aggiornamento: ${editingSlot.aggiornatoIl}${
                      editingSlot.aggiornatoDa ? ` · ${editingSlot.aggiornatoDa}` : ""
                    }`
                  : "Nuovo messaggio (verrà attivato nello slot al salvataggio)"}
              </span>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={openSinglePreview}
                  className="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  👁 Anteprima
                </button>
                <button
                  type="button"
                  disabled={savingSlot}
                  onClick={closeEditor}
                  className="px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={savingSlot}
                  onClick={() => void handleSaveSlot()}
                  className="px-5 py-2 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white transition-colors cursor-pointer disabled:opacity-50"
                >
                  {savingSlot ? "Salvataggio..." : "Salva"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modale conferma eliminazione slot */}
      {confirmDeleteSlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="slot-delete-title"
        >
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-700 shadow-2xl w-full max-w-md p-6 space-y-4">
            <h3
              id="slot-delete-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              Elimina messaggio {confirmDeleteSlot.slot}
            </h3>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Vuoi svuotare lo slot{" "}
              <span className="font-semibold">{confirmDeleteSlot.slot}</span>
              {confirmDeleteSlot.titolo ? ` (“${confirmDeleteSlot.titolo}”)` : ""}?
              L&apos;operazione rimuoverà titolo e testo dal foglio.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={deletingSlot}
                onClick={() => setConfirmDeleteSlot(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-600 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={deletingSlot}
                onClick={() => void handleConfirmDelete()}
                className="px-4 py-2 text-sm font-medium rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                {deletingSlot ? "Eliminazione..." : "Elimina"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Anteprima modale (singolo slot o galleria completa) */}
      {previewMessages && previewMessages.length > 0 && (
        <div className="relative z-[60]">
          <WelcomeMessageModal
            messages={previewMessages}
            userEmail={adminEmail || "admin-preview"}
            previewMode
            onClosePreview={() => setPreviewMessages(null)}
          />
        </div>
      )}
    </div>
  )
}
