"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import type { WelcomeMessageConfig } from "@/lib/welcome-message"
import { sanitizeWelcomeHtml, MAX_WELCOME_TITLE } from "@/lib/welcome-message-html"
import WelcomeMessageModal from "./WelcomeMessageModal"

interface Props {
  initialConfig: WelcomeMessageConfig
}

const FONT_OPTIONS = [
  { label: "Font predefinito", value: "" },
  { label: "Arial / Sans", value: "Arial, sans-serif" },
  { label: "Georgia / Serif", value: "Georgia, serif" },
  { label: "Courier / Mono", value: "Courier New, monospace" },
  { label: "Verdana", value: "Verdana, sans-serif" },
  { label: "Trebuchet MS", value: "Trebuchet MS, sans-serif" },
]

const SIZE_OPTIONS = [
  { label: "Dimensione", value: "" },
  { label: "Piccolo", value: "2" },
  { label: "Normale", value: "3" },
  { label: "Medio", value: "4" },
  { label: "Grande", value: "5" },
  { label: "Molto grande", value: "6" },
]

const COLOR_SWATCHES = [
  { label: "Scuro", value: "#1e293b" },
  { label: "Verde", value: "#047857" },
  { label: "Blu", value: "#1d4ed8" },
  { label: "Arancione", value: "#ea580c" },
  { label: "Rosso", value: "#b91c1c" },
]

const EMOJI_OPTIONS = [
  "📢", "✨", "🎉", "🆕", "📌",
  "✅", "⚠️", "ℹ️", "💡", "📅",
  "💶", "🔄", "📎", "📝", "🙏",
  "👍", "⚜️", "🏕️", "🔥", "❤️",
]

const toolBtnCls =
  "px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-600 transition-colors cursor-pointer"

export default function MessaggioInizialeManager({ initialConfig }: Props) {
  const router = useRouter()
  const editorRef = useRef<HTMLDivElement>(null)
  const savedRangeRef = useRef<Range | null>(null)
  const emojiMenuRef = useRef<HTMLDivElement>(null)

  const [enabled, setEnabled] = useState(initialConfig.enabled)
  const [titolo, setTitolo] = useState(initialConfig.titolo)
  const [html, setHtml] = useState(initialConfig.testo)
  const [savedTitolo, setSavedTitolo] = useState(initialConfig.titolo)
  const [savedHtml, setSavedHtml] = useState(initialConfig.testo)
  const [textColor, setTextColor] = useState("#1e293b")
  const [emojiOpen, setEmojiOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)

  useEffect(() => {
    if (editorRef.current && editorRef.current.innerHTML !== initialConfig.testo) {
      editorRef.current.innerHTML = initialConfig.testo
    }
  }, [initialConfig.testo])

  useEffect(() => {
    if (!emojiOpen) return
    function handleMouseDown(e: MouseEvent) {
      if (emojiMenuRef.current && !emojiMenuRef.current.contains(e.target as Node)) {
        setEmojiOpen(false)
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setEmojiOpen(false)
      }
    }
    document.addEventListener("mousedown", handleMouseDown)
    document.addEventListener("keydown", handleKeyDown)
    return () => {
      document.removeEventListener("mousedown", handleMouseDown)
      document.removeEventListener("keydown", handleKeyDown)
    }
  }, [emojiOpen])

  const hasUnsavedChanges = titolo !== savedTitolo || html !== savedHtml

  function saveSelection() {
    const sel = window.getSelection()
    if (!sel || sel.rangeCount === 0 || !editorRef.current) return
    const range = sel.getRangeAt(0)
    if (editorRef.current.contains(range.commonAncestorContainer)) {
      savedRangeRef.current = range.cloneRange()
    }
  }

  function restoreSelection() {
    const editor = editorRef.current
    if (!editor) return
    editor.focus()
    if (savedRangeRef.current) {
      const sel = window.getSelection()
      if (sel) {
        sel.removeAllRanges()
        sel.addRange(savedRangeRef.current)
      }
    }
  }

  function syncFromEditor() {
    if (!editorRef.current) return
    setHtml(editorRef.current.innerHTML)
    setStatusMsg(null)
  }

  function exec(command: string, value?: string) {
    restoreSelection()
    document.execCommand(command, false, value)
    saveSelection()
    syncFromEditor()
  }

  function handleInsertLink() {
    saveSelection()
    const raw = window.prompt("Inserisci URL del link (https://... o mailto:...):", "https://")
    if (!raw) return
    const trimmed = raw.trim()
    if (!/^(https?:\/\/|mailto:)/i.test(trimmed)) {
      setError("URL non valido: deve iniziare con https://, http:// o mailto:")
      return
    }
    setError(null)
    exec("createLink", trimmed)
  }

  function handleInsertEmoji(emoji: string) {
    restoreSelection()
    const ok = document.execCommand("insertText", false, emoji)
    if (!ok && editorRef.current) {
      const textNode = document.createTextNode(emoji)
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0 && editorRef.current.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        const range = sel.getRangeAt(0)
        range.deleteContents()
        range.insertNode(textNode)
        range.setStartAfter(textNode)
        range.collapse(true)
        sel.removeAllRanges()
        sel.addRange(range)
      } else {
        editorRef.current.appendChild(textNode)
      }
    }
    saveSelection()
    syncFromEditor()
    setEmojiOpen(false)
  }

  async function handleToggle() {
    const next = !enabled
    setToggling(true)
    setError(null)
    setStatusMsg(null)
    try {
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", enabled: next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Errore HTTP ${res.status}`)

      setEnabled(Boolean(data.config?.enabled))
      setStatusMsg(
        next
          ? "Messaggio iniziale ATTIVO per tutti gli utenti ✓"
          : "Messaggio iniziale DISATTIVATO per tutti gli utenti ✓"
      )
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setToggling(false)
    }
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    setStatusMsg(null)
    try {
      const currentHtml = editorRef.current ? editorRef.current.innerHTML : html
      const res = await fetch("/api/admin/messaggio-iniziale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", titolo, testo: currentHtml }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Errore HTTP ${res.status}`)

      const nextTitle = String(data.config?.titolo ?? titolo)
      const nextHtml = String(data.config?.testo ?? currentHtml)
      setTitolo(nextTitle)
      setHtml(nextHtml)
      setSavedTitolo(nextTitle)
      setSavedHtml(nextHtml)
      if (editorRef.current) editorRef.current.innerHTML = nextHtml
      setStatusMsg("Messaggio salvato ✓")
      router.refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {/* Switch ATTIVO / DISATTIVO */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/40 px-4 py-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-slate-800 dark:text-slate-100">
            Stato visualizzazione al login
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Spostando su ATTIVO tutti gli utenti ricevono il flag &quot;Messaggio Iniziale = TRUE&quot;; su DISATTIVO tutti passano a FALSE.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-shrink-0">
          <span
            className={`text-xs font-bold uppercase tracking-wide ${
              enabled ? "text-emerald-700 dark:text-emerald-400" : "text-slate-500 dark:text-slate-400"
            }`}
          >
            {enabled ? "ATTIVO" : "DISATTIVO"}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Attiva o disattiva messaggio iniziale"
            disabled={toggling || saving}
            onClick={handleToggle}
            className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 cursor-pointer ${
              enabled ? "bg-emerald-600" : "bg-slate-400 dark:bg-slate-600"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                enabled ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>
      </div>

      {/* Titolo */}
      <div>
        <label htmlFor="welcome-title-input" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
          Titolo del messaggio
        </label>
        <input
          id="welcome-title-input"
          type="text"
          maxLength={MAX_WELCOME_TITLE}
          placeholder="Es. Novità: disponibile il Giroconto tra branche!"
          value={titolo}
          onChange={e => {
            setTitolo(e.target.value)
            setStatusMsg(null)
          }}
          className="w-full border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100"
        />
      </div>

      {/* Editor rich-text */}
      <div>
        <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
          Testo del messaggio
        </label>
        <div className="border border-slate-200 dark:border-slate-600 rounded-xl bg-white dark:bg-slate-700">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-800/70 rounded-t-xl">
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("bold")}
              className={`${toolBtnCls} font-bold`}
              title="Grassetto"
            >
              B
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("italic")}
              className={`${toolBtnCls} italic`}
              title="Corsivo"
            >
              I
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("underline")}
              className={`${toolBtnCls} underline`}
              title="Sottolineato"
            >
              U
            </button>

            <span className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-0.5" />

            <select
              aria-label="Font testo"
              defaultValue=""
              onMouseDown={saveSelection}
              onChange={e => {
                if (e.target.value) exec("fontName", e.target.value)
                e.target.value = ""
              }}
              className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              {FONT_OPTIONS.map(f => (
                <option key={f.label} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Grandezza testo"
              defaultValue=""
              onMouseDown={saveSelection}
              onChange={e => {
                if (e.target.value) exec("fontSize", e.target.value)
                e.target.value = ""
              }}
              className="px-2 py-1 text-xs rounded border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200"
            >
              {SIZE_OPTIONS.map(s => (
                <option key={s.label} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 px-1" title="Colore testo">
              <input
                type="color"
                aria-label="Colore testo personalizzato"
                value={textColor}
                onMouseDown={saveSelection}
                onChange={e => {
                  setTextColor(e.target.value)
                  exec("foreColor", e.target.value)
                }}
                className="w-6 h-6 p-0 border border-slate-200 dark:border-slate-600 rounded cursor-pointer bg-transparent"
              />
              {COLOR_SWATCHES.map(c => (
                <button
                  key={c.value}
                  type="button"
                  onMouseDown={e => e.preventDefault()}
                  onClick={() => {
                    setTextColor(c.value)
                    exec("foreColor", c.value)
                  }}
                  title={`Colore ${c.label}`}
                  className="w-4 h-4 rounded-full border border-slate-300 dark:border-slate-500 cursor-pointer"
                  style={{ backgroundColor: c.value }}
                />
              ))}
            </div>

            <span className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-0.5" />

            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("insertUnorderedList")}
              className={toolBtnCls}
              title="Elenco puntato"
            >
              • Elenco
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("insertOrderedList")}
              className={toolBtnCls}
              title="Elenco numerato"
            >
              1. Elenco
            </button>

            <span className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-0.5" />

            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("justifyLeft")}
              className={toolBtnCls}
              title="Allinea a sinistra"
            >
              ⬅
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("justifyCenter")}
              className={toolBtnCls}
              title="Centra"
            >
              ↔
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("justifyRight")}
              className={toolBtnCls}
              title="Allinea a destra"
            >
              ➡
            </button>

            <span className="w-px h-5 bg-slate-200 dark:bg-slate-600 mx-0.5" />

            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={handleInsertLink}
              className={toolBtnCls}
              title="Inserisci collegamento"
            >
              🔗 Link
            </button>
            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("insertHorizontalRule")}
              className={toolBtnCls}
              title="Inserisci linea separatrice"
            >
              — Riga
            </button>

            <div ref={emojiMenuRef} className="relative">
              <button
                type="button"
                onMouseDown={e => {
                  e.preventDefault()
                  saveSelection()
                }}
                onClick={() => setEmojiOpen(o => !o)}
                className={toolBtnCls}
                title="Inserisci emoji"
                aria-expanded={emojiOpen}
                aria-haspopup="true"
              >
                😊 Emoji
              </button>
              {emojiOpen && (
                <div
                  role="menu"
                  aria-label="Seleziona emoji"
                  className="absolute right-0 top-full mt-1 z-30 w-56 p-2 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-lg grid grid-cols-5 gap-1"
                >
                  {EMOJI_OPTIONS.map(emoji => (
                    <button
                      key={emoji}
                      type="button"
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => handleInsertEmoji(emoji)}
                      title={`Inserisci ${emoji}`}
                      className="h-8 w-full flex items-center justify-center rounded-lg text-base hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onMouseDown={e => e.preventDefault()}
              onClick={() => exec("removeFormat")}
              className={toolBtnCls}
              title="Rimuovi formattazione"
            >
              ✕ Pulisci
            </button>
          </div>

          {/* Area editabile */}
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={syncFromEditor}
            onMouseUp={saveSelection}
            onKeyUp={saveSelection}
            onBlur={saveSelection}
            aria-label="Editor testo messaggio iniziale"
            className="min-h-40 max-h-80 overflow-y-auto px-4 py-3 text-sm text-slate-800 dark:text-slate-100 focus:outline-none rounded-b-xl [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-emerald-600 dark:[&_a]:text-emerald-400 [&_a]:underline [&_hr]:my-3 [&_hr]:border-slate-200 dark:[&_hr]:border-slate-600"
          />
        </div>
        <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
          L&apos;immagine verrà aggiunta in una fase successiva.
          {hasUnsavedChanges && " · Modifiche non ancora salvate"}
        </p>
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg px-3 py-2 text-sm text-red-700 dark:text-red-300">
          ⚠ {error}
        </div>
      )}

      {statusMsg && (
        <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400">{statusMsg}</p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => setPreviewOpen(true)}
          disabled={saving || toggling}
          className="px-4 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-600 disabled:opacity-50 transition-colors cursor-pointer"
        >
          👁 Anteprima
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={saving || toggling}
          className="px-5 py-2 text-sm font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors shadow-sm cursor-pointer"
        >
          {saving ? "Salvataggio…" : "Salva"}
        </button>
      </div>

      {previewOpen && (
        <WelcomeMessageModal
          previewMode
          message={{
            titolo,
            testo: sanitizeWelcomeHtml(html),
            ...(initialConfig.immagine ? { immagine: initialConfig.immagine } : {}),
          }}
          onClosePreview={() => setPreviewOpen(false)}
        />
      )}
    </div>
  )
}
