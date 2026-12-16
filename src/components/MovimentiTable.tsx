"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import { Movimento, Branca, BRANCA_LABELS, ListeValori, ValoreLista } from "@/types"
import { compressImage, rotateImage, isImage } from "@/lib/imageTools"
import { parseGirocontoCodice } from "@/lib/giroconto"
import TruncatedCellPopover from "./TruncatedCellPopover"

interface PendingItem {
  file: File
  originalSize: number
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function PendingFileRow({ item, busy, onRotate, onRemove }: {
  item: PendingItem
  busy: boolean
  onRotate: (dir: 90 | -90) => void
  onRemove: () => void
}) {
  const { file, originalSize } = item
  const image = isImage(file)
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!image) return
    let cancelled = false
    const reader = new FileReader()
    reader.onload = () => { if (!cancelled) setUrl(reader.result as string) }
    reader.readAsDataURL(file)
    return () => { cancelled = true }
  }, [file, image])

  const btn = "w-6 h-6 flex items-center justify-center rounded bg-white/70 dark:bg-slate-700 text-slate-600 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-600 disabled:opacity-40"

  return (
    <li className="flex items-center gap-2 text-xs bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 rounded-lg p-1.5">
      {image && url ? (
        <button
          type="button"
          onClick={() => window.open(URL.createObjectURL(file), "_blank")}
          title="Apri a grandezza intera"
          className="flex-shrink-0"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={file.name} className="w-14 h-14 object-cover rounded border border-emerald-200 dark:border-emerald-800" />
        </button>
      ) : (
        <span className="w-14 h-14 flex-shrink-0 flex items-center justify-center text-2xl">📄</span>
      )}
      <span className="flex-1 min-w-0 text-emerald-700 dark:text-emerald-300">
        <span className="block truncate">{file.name}</span>
        <span className="text-emerald-500">
          {file.size < originalSize ? `${formatSize(originalSize)} → ${formatSize(file.size)}` : formatSize(file.size)}
        </span>
      </span>
      {image && (
        <span className="flex gap-1 flex-shrink-0">
          <button type="button" disabled={busy} onClick={() => onRotate(-90)} className={btn} title="Ruota a sinistra">↺</button>
          <button type="button" disabled={busy} onClick={() => onRotate(90)} className={btn} title="Ruota a destra">↻</button>
        </span>
      )}
      <button type="button" onClick={onRemove} className="flex-shrink-0 px-1 text-slate-400 hover:text-red-600 transition-colors" title="Rimuovi">×</button>
    </li>
  )
}

function todayISO(): string {
  return new Date().toISOString().split("T")[0]
}

function toInputDate(ddmmyyyy: string): string {
  if (!ddmmyyyy) return todayISO()
  const [d, m, y] = ddmmyyyy.split("/")
  if (!d || !m || !y) return todayISO()
  return `${y}-${m.padStart(2,"0")}-${d.padStart(2,"0")}`
}

function fromInputDate(yyyymmdd: string): string {
  if (!yyyymmdd) return ""
  const [y, m, d] = yyyymmdd.split("-")
  return `${d}/${m}/${y}`
}

async function parseError(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json()
    return data.error || fallback
  } catch {
    return `${fallback} (HTTP ${res.status})`
  }
}

interface FormData {
  data: string
  inOut: string
  modalita: string
  fondo: string
  importo: string
  codice: string
  note: string
}

const EMPTY_FORM: FormData = {
  data: fromInputDate(todayISO()),
  inOut: "",
  modalita: "",
  fondo: "",
  importo: "",
  codice: "",
  note: "",
}

function fmt(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function calculateStatus(f: FormData): string {
  if (!f.data) return "Data!"
  if (!f.inOut) return "In/Out!"
  if (!f.modalita) return "Modalità!"
  if (!f.fondo) return "Fondo!"
  if (!f.importo || parseFloat(f.importo) === 0) return "Importo!"
  if (!f.codice) return "Codice!"
  if (!f.note) return "Note!"
  return "OK!"
}

function statusFromMovimento(m: Movimento): string {
  if (!m.data) return "Data!"
  if (!m.inOut) return "In/Out!"
  if (!m.modalita) return "Modalità!"
  if (!m.fondo) return "Fondo!"
  if (!m.importo) return "Importo!"
  if (!m.codice) return "Codice!"
  if (!m.note) return "Note!"
  return "OK!"
}

function movimentoToForm(m: Movimento): FormData {
  return {
    data: m.data,
    inOut: m.inOut,
    modalita: m.modalita,
    fondo: m.fondo,
    importo: String(m.importo),
    codice: m.codice === "---" ? "" : m.codice,
    note: m.note,
  }
}

function AuditInfo({ m, className = "" }: { m: Movimento; className?: string }) {
  const rows: [string, string][] = [
    ["Creato da", m.creatoDa],
    ["Creato il", m.creatoIl],
    ["Modificato da", m.modificatoDa],
    ["Modificato il", m.modificatoIl],
  ]
  return (
    <dl className={`grid grid-cols-2 gap-x-4 gap-y-2 text-xs ${className}`}>
      {rows.map(([label, val]) => (
        <div key={label} className="min-w-0">
          <dt className="text-slate-400 dark:text-slate-500">{label}</dt>
          <dd className="text-slate-700 dark:text-slate-200 truncate">{val || "-"}</dd>
        </div>
      ))}
    </dl>
  )
}

const inputCls = "w-full min-w-0 max-w-full border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-400 bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 disabled:bg-slate-100 disabled:dark:bg-slate-600/60 disabled:text-slate-500 disabled:dark:text-slate-400 disabled:cursor-not-allowed"
const labelCls = "block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1"

const ALLOWED_TYPES = ["image/jpeg", "image/png", "application/pdf"]

interface ExistingAllegato {
  id: string
  name: string
  mimeType: string
}

interface Props {
  movimenti: Movimento[]
  branca: Branca
  otherBranche: Branca[]
  canEdit: boolean
  maxAttachmentSizeMb: number
  liste: ListeValori
}

function findValore(list: ValoreLista[], v: string): ValoreLista | undefined {
  return v ? list.find(x => x.valore.toLowerCase() === v.toLowerCase()) : undefined
}

function chipStyle(list: ValoreLista[], v: string): React.CSSProperties | undefined {
  const x = findValore(list, v)
  if (!x || (!x.textColor && !x.bgColor)) return undefined
  return { color: x.textColor || undefined, backgroundColor: x.bgColor || undefined }
}

// Opzioni del menu: valori della lista + eventuale valore già salvato non più presente
function optionsFor(list: ValoreLista[], current: string): string[] {
  const values = list.map(x => x.valore)
  return current && !findValore(list, current) ? [...values, current] : values
}

function formatBrancaOption(b: Branca): string {
  const label = BRANCA_LABELS[b]
  return label && label !== b ? `${b} — ${label}` : b
}

export default function MovimentiTable({ movimenti, branca, otherBranche, canEdit, maxAttachmentSizeMb, liste }: Props) {
  const router = useRouter()

  const [modal, setModal] = useState<"add" | "edit" | "delete" | "view" | "giroconto-step1" | "giroconto-step2" | null>(null)
  const [selected, setSelected] = useState<Movimento | null>(null)
  const [form, setForm] = useState<FormData>(EMPTY_FORM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Giroconto state
  const [giroDest, setGiroDest] = useState<Branca | "">("")
  const [giroIds, setGiroIds] = useState<{ idNotaP: string; idNotaD: string } | null>(null)
  const [giroLoadingIds, setGiroLoadingIds] = useState(false)
  const [giroConflictMsg, setGiroConflictMsg] = useState<string | null>(null)
  const [createdGiroconto, setCreatedGiroconto] = useState<{ idNotaP: string; idNotaD: string; brancaD: Branca } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Allegati state
  const [pendingFiles, setPendingFiles] = useState<PendingItem[]>([])
  const [processingFiles, setProcessingFiles] = useState(false)
  const [existingAllegati, setExistingAllegati] = useState<ExistingAllegato[]>([])
  const [pendingDeletes, setPendingDeletes] = useState<string[]>([])
  const [createdIdNota, setCreatedIdNota] = useState<string | null>(null)
  const [allegatiLoading, setAllegatiLoading] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const uscitaValue = findValore(liste.inOut, "Uscita")?.valore ?? "Uscita"
  const giroEditRef = modal === "edit" && selected ? parseGirocontoCodice(selected.codice) : null
  const giroDeleteRef = modal === "delete" && selected ? parseGirocontoCodice(selected.codice) : null
  const isGiroAdd = modal === "giroconto-step2"
  const isGiroEdit = giroEditRef !== null
  const isGiroDelete = giroDeleteRef !== null
  const isGiro = isGiroAdd || isGiroEdit

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    }
  }, [])

  function showToast(msg: string) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    setToast(msg)
    toastTimerRef.current = setTimeout(() => {
      setToast(null)
      toastTimerRef.current = null
    }, 6000)
  }

  function resetModalState() {
    setModal(null)
    setSelected(null)
    setError(null)
    setPendingFiles([])
    setPendingDeletes([])
    setCreatedIdNota(null)
    setExistingAllegati([])
    setFileError(null)
    setGiroDest("")
    setGiroIds(null)
    setGiroLoadingIds(false)
    setGiroConflictMsg(null)
    setCreatedGiroconto(null)
  }

  function openAdd() {
    setForm({ ...EMPTY_FORM, data: fromInputDate(todayISO()) })
    setSelected(null)
    setError(null)
    setPendingFiles([])
    setPendingDeletes([])
    setCreatedIdNota(null)
    setExistingAllegati([])
    setFileError(null)
    setGiroDest("")
    setGiroIds(null)
    setGiroLoadingIds(false)
    setGiroConflictMsg(null)
    setCreatedGiroconto(null)
    setModal("add")
  }

  function openGirocontoStep1() {
    setForm({ ...EMPTY_FORM, data: fromInputDate(todayISO()), inOut: uscitaValue })
    setSelected(null)
    setError(null)
    setPendingFiles([])
    setPendingDeletes([])
    setCreatedIdNota(null)
    setExistingAllegati([])
    setFileError(null)
    setGiroDest("")
    setGiroIds(null)
    setGiroLoadingIds(false)
    setGiroConflictMsg(null)
    setCreatedGiroconto(null)
    setModal("giroconto-step1")
  }

  async function handleGirocontoNext() {
    if (!giroDest) return
    setGiroLoadingIds(true)
    setError(null)
    setGiroConflictMsg(null)
    try {
      const res = await fetch(
        `/api/giroconto?brancaP=${encodeURIComponent(branca)}&brancaD=${encodeURIComponent(giroDest)}`,
        { cache: "no-store" }
      )
      if (!res.ok) throw new Error(await parseError(res, "Errore nel recupero degli ID Nota"))
      const data = await res.json()
      setGiroIds({ idNotaP: data.idNotaP, idNotaD: data.idNotaD })
      setForm(f => ({ ...f, inOut: uscitaValue, codice: data.codice }))
      setModal("giroconto-step2")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setGiroLoadingIds(false)
    }
  }

  function handleGirocontoBack() {
    if (saving || createdGiroconto) return
    setError(null)
    setGiroConflictMsg(null)
    setModal("giroconto-step1")
  }

  function openEdit(m: Movimento) {
    const f = movimentoToForm(m)
    setForm({
      ...f,
      inOut: findValore(liste.inOut, f.inOut)?.valore ?? f.inOut,
      modalita: findValore(liste.modalita, f.modalita)?.valore ?? f.modalita,
      fondo: findValore(liste.fondo, f.fondo)?.valore ?? f.fondo,
    })
    setSelected(m)
    setError(null)
    setPendingFiles([])
    setPendingDeletes([])
    setCreatedIdNota(null)
    setExistingAllegati([])
    setFileError(null)
    setGiroDest("")
    setGiroIds(null)
    setGiroLoadingIds(false)
    setGiroConflictMsg(null)
    setCreatedGiroconto(null)
    setModal("edit")
  }

  function openView(m: Movimento) {
    setSelected(m)
    setExistingAllegati([])
    setModal("view")
  }

  function openDelete(m: Movimento) {
    setSelected(m)
    setError(null)
    setModal("delete")
  }

  function closeModal() {
    const hadPartialCreate = Boolean(createdIdNota || createdGiroconto)
    resetModalState()
    if (hadPartialCreate) refresh()
  }

  function refresh() {
    router.refresh()
  }

  // Fetch existing allegati when editing or viewing a movement that has an idNota
  useEffect(() => {
    if ((modal === "edit" || modal === "view") && selected?.idNota) {
      setAllegatiLoading(true)
      fetch(`/api/allegati/${branca}/${selected.idNota}`)
        .then(r => r.json())
        .then(d => setExistingAllegati(d.allegati || []))
        .catch(() => {})
        .finally(() => setAllegatiLoading(false))
    }
  }, [modal, selected?.idNota, branca])

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    setFileError(null)
    const files = Array.from(e.target.files || [])
    if (fileInputRef.current) fileInputRef.current.value = ""
    setProcessingFiles(true)
    const valid: PendingItem[] = []
    for (const original of files) {
      if (!ALLOWED_TYPES.includes(original.type)) {
        setFileError(`"${original.name}": tipo non ammesso (solo JPG, PNG, PDF)`)
        continue
      }
      let f = original
      try {
        f = await compressImage(original)
      } catch {
        f = original
      }
      if (f.size > maxAttachmentSizeMb * 1024 * 1024) {
        setFileError(`"${original.name}": troppo grande anche dopo la compressione (max ${maxAttachmentSizeMb} MB)`)
        continue
      }
      valid.push({ file: f, originalSize: original.size })
    }
    setPendingFiles(prev => [...prev, ...valid])
    setProcessingFiles(false)
  }

  function removePending(item: PendingItem) {
    setPendingFiles(prev => prev.filter(p => p !== item))
  }

  async function rotatePending(item: PendingItem, dir: 90 | -90) {
    setFileError(null)
    setProcessingFiles(true)
    try {
      const rotated = await rotateImage(item.file, dir)
      if (rotated.size > maxAttachmentSizeMb * 1024 * 1024) {
        setFileError(`"${item.file.name}": dopo la rotazione supera il limite (max ${maxAttachmentSizeMb} MB)`)
      } else {
        setPendingFiles(prev => prev.map(p => (p === item ? { ...p, file: rotated } : p)))
      }
    } catch {
      setFileError(`"${item.file.name}": rotazione non riuscita`)
    } finally {
      setProcessingFiles(false)
    }
  }

  // L'eliminazione effettiva avviene solo al salvataggio
  function markForDelete(fileUrl: string) {
    setPendingDeletes(prev => [...prev, fileUrl])
  }

  async function deletePendingAllegati(idNota: string, isGiroconto = false) {
    for (const fileUrl of pendingDeletes) {
      const url = isGiroconto ? "/api/giroconto/allegati" : `/api/allegati/${branca}/${idNota}`
      const body = isGiroconto ? { branca, idNota, fileUrl } : { fileUrl }
      const res = await fetch(url, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(await parseError(res, "Errore eliminazione allegato"))
      setPendingDeletes(prev => prev.filter(u => u !== fileUrl))
      setExistingAllegati(prev => prev.filter(a => a.id !== fileUrl))
    }
  }

  async function uploadPendingFiles(idNota: string, isGiroconto = false) {
    for (const item of pendingFiles) {
      const file = item.file
      const fd = new FormData()
      fd.append("file", file)
      if (isGiroconto) {
        fd.append("branca", branca)
        fd.append("idNota", idNota)
      }
      const url = isGiroconto ? "/api/giroconto/allegati" : `/api/allegati/${branca}/${idNota}`
      const res = await fetch(url, { method: "POST", body: fd })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || `Errore upload "${file.name}" (HTTP ${res.status})`)
      }
      setPendingFiles(prev => prev.filter(p => p !== item))
    }
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    setGiroConflictMsg(null)
    try {
      const payload = {
        data: form.data,
        inOut: form.inOut,
        modalita: form.modalita,
        fondo: form.fondo,
        importo: parseFloat(form.importo) || 0,
        codice: form.codice,
        note: form.note,
      }
      let toastMessage: string | null = null

      if (isGiroAdd) {
        if (!giroDest || !giroIds) return
        let info = createdGiroconto
        if (!info) {
          const res = await fetch("/api/giroconto", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              brancaP: branca,
              brancaD: giroDest,
              expectedIdNotaP: giroIds.idNotaP,
              expectedIdNotaD: giroIds.idNotaD,
              data: form.data,
              modalita: form.modalita,
              fondo: form.fondo,
              importo: parseFloat(form.importo) || 0,
              note: form.note,
            }),
          })
          if (res.status === 409) {
            const conflict = await res.json().catch(() => ({}))
            if (conflict.code === "ID_CONFLICT" && conflict.idNotaP && conflict.idNotaD && conflict.codice) {
              setGiroIds({ idNotaP: conflict.idNotaP, idNotaD: conflict.idNotaD })
              setForm(f => ({ ...f, codice: conflict.codice }))
              setGiroConflictMsg(
                conflict.error ||
                  "Gli ID Nota proposti sono stati occupati nel frattempo da un altro movimento. Verifica i nuovi ID aggiornati e clicca nuovamente su Salva."
              )
              return
            }
          }
          if (!res.ok) throw new Error(await parseError(res, "Errore nel salvataggio del giroconto"))
          const data = await res.json()
          info = { idNotaP: data.idNotaP, idNotaD: data.idNotaD, brancaD: giroDest }
          setCreatedGiroconto(info)
        }
        if (pendingFiles.length > 0) {
          await uploadPendingFiles(info.idNotaP, true)
        }
        toastMessage = `Creata scrittura ${info.idNotaD} su branca ${info.brancaD}`
      } else if (isGiroEdit && selected) {
        if (!selected.idNota) throw new Error("ID Nota mancante")
        const res = await fetch("/api/giroconto", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            branca,
            rowNumber: selected.id,
            idNota: selected.idNota,
            modalita: form.modalita,
            fondo: form.fondo,
            importo: parseFloat(form.importo) || 0,
            note: form.note,
          }),
        })
        if (!res.ok) throw new Error(await parseError(res, "Errore nel salvataggio del giroconto"))
        const data = await res.json()
        await deletePendingAllegati(selected.idNota, true)
        if (pendingFiles.length > 0) await uploadPendingFiles(selected.idNota, true)
        toastMessage = `Aggiornato giroconto anche su branca ${data.otherBranca} (${data.otherIdNota})`
      } else if (modal === "add") {
        // Se la nota è già stata creata in un tentativo precedente, non la ricrea
        let idNota = createdIdNota
        if (!idNota) {
          const res = await fetch(`/api/movimenti/${branca}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
          if (!res.ok) throw new Error(await parseError(res, "Errore nel salvataggio"))
          const data = await res.json()
          idNota = data.idNota ?? null
          setCreatedIdNota(idNota ?? "__created__")
        }
        if (idNota && idNota !== "__created__" && pendingFiles.length > 0) {
          await uploadPendingFiles(idNota)
        }
      } else if (modal === "edit" && selected) {
        const res = await fetch(`/api/movimenti/${branca}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rowNumber: selected.id, ...payload }),
        })
        if (!res.ok) throw new Error(await parseError(res, "Errore nel salvataggio"))
        if (selected.idNota) {
          await deletePendingAllegati(selected.idNota)
          if (pendingFiles.length > 0) await uploadPendingFiles(selected.idNota)
        }
      }

      resetModalState()
      refresh()
      if (toastMessage) showToast(toastMessage)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setSaving(false)
    }
  }

  async function handleDelete() {
    if (!selected) return
    setSaving(true)
    setError(null)
    try {
      if (isGiroDelete && giroDeleteRef) {
        if (!selected.idNota) throw new Error("ID Nota mancante")
        const res = await fetch("/api/giroconto", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branca, rowNumber: selected.id, idNota: selected.idNota }),
        })
        if (!res.ok) throw new Error(await parseError(res, "Errore nell'eliminazione del giroconto"))
        const data = await res.json().catch(() => ({}))
        resetModalState()
        refresh()
        showToast(
          `Eliminato giroconto: ${giroDeleteRef.idNotaP} (${giroDeleteRef.brancaP}) e ${giroDeleteRef.idNotaD} (${giroDeleteRef.brancaD})`
        )
        if (data.warning) window.alert(data.warning)
        return
      }

      const res = await fetch(`/api/movimenti/${branca}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rowNumber: selected.id, idNota: selected.idNota }),
      })
      if (!res.ok) throw new Error(await parseError(res, "Errore nell'eliminazione"))
      const data = await res.json().catch(() => ({}))
      closeModal()
      refresh()
      if (data.warning) window.alert(data.warning)
    } catch (e) {
      setError(e instanceof Error ? e.message : "Errore sconosciuto")
    } finally {
      setSaving(false)
    }
  }

  const totaleEntrate = movimenti.filter(m => m.inOut === "Entrata").reduce((s, m) => s + m.importo, 0)
  const totaleUscite = movimenti.filter(m => m.inOut === "Uscita").reduce((s, m) => s + m.importo, 0)
  const saldo = totaleEntrate - totaleUscite

  return (
    <>
      {canEdit && (
        <div className="mb-4 flex justify-end gap-2 flex-wrap">
          {otherBranche.length > 0 && (
            <button
              type="button"
              onClick={openGirocontoStep1}
              className="bg-orange-500 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-orange-600 transition-colors shadow-sm"
            >
              + Effettua Giroconto
            </button>
          )}
          <button
            type="button"
            onClick={openAdd}
            className="bg-emerald-600 text-white text-sm font-medium px-4 py-2 rounded-lg hover:bg-emerald-700 transition-colors shadow-sm"
          >
            + Aggiungi movimento
          </button>
        </div>
      )}

      {movimenti.length === 0 ? (
        <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm p-16 text-center border border-slate-200 dark:border-slate-700">
          <div className="text-5xl mb-4">📋</div>
          <p className="text-slate-400">Nessun movimento registrato.</p>
        </div>
      ) : (
        <>
          <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-x-auto">
            <table className="w-full text-xs min-w-[780px]">
              <thead>
                <tr className="bg-slate-700 text-white">
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">#</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">ID Nota</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Data</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">In/Out</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Modalità</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Fondo</th>
                  <th className="px-3 py-3 text-right text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Importo</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Codice</th>
                  <th className="px-3 py-3 text-left text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Note</th>
                  <th className="px-3 py-3 text-center text-xs font-semibold uppercase tracking-wide whitespace-nowrap">Status</th>
                  <th className={`px-3 py-3 ${canEdit ? "w-20" : "w-14"}`}></th>
                </tr>
              </thead>
              <tbody>
                {movimenti.map((m, idx) => (
                  <tr key={m.id} className={`border-t border-slate-100 dark:border-slate-700 hover:bg-emerald-50/50 dark:hover:bg-emerald-900/20 transition-colors ${idx % 2 === 0 ? "bg-white dark:bg-slate-800" : "bg-slate-50/60 dark:bg-slate-700/50"}`}>
                    <td className="px-3 py-3 text-slate-400 dark:text-slate-500 font-mono whitespace-nowrap">{m.numero}</td>
                    <td className="px-3 py-3 text-slate-500 dark:text-slate-400 font-mono text-xs whitespace-nowrap">{m.idNota || <span className="text-slate-300 dark:text-slate-600">—</span>}</td>
                    <td className="px-3 py-3 text-slate-700 dark:text-slate-200 whitespace-nowrap font-medium">{m.data}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {m.inOut ? (
                        <span
                          style={chipStyle(liste.inOut, m.inOut)}
                          className={`inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold px-2 py-0.5 rounded-full ${
                            chipStyle(liste.inOut, m.inOut)
                              ? ""
                              : m.inOut === "Entrata"
                                ? "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300"
                                : "bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300"
                          }`}
                        >
                          {m.inOut === "Entrata" ? "↑" : "↓"} {m.inOut}
                        </span>
                      ) : <span className="text-slate-300 dark:text-slate-600">—</span>}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {m.modalita ? (
                        <span
                          style={chipStyle(liste.modalita, m.modalita)}
                          className={`inline-block whitespace-nowrap text-xs font-semibold px-2 py-0.5 rounded-full ${chipStyle(liste.modalita, m.modalita) ? "" : "text-slate-600 dark:text-slate-300"}`}
                        >{m.modalita}</span>
                      ) : <span className="text-slate-300 dark:text-slate-600">—</span>}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      {m.fondo ? (
                        <span
                          style={chipStyle(liste.fondo, m.fondo)}
                          className={`inline-block whitespace-nowrap px-2 py-0.5 rounded-full font-medium ${chipStyle(liste.fondo, m.fondo) ? "" : "bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300"}`}
                        >{m.fondo}</span>
                      ) : <span className="text-slate-300 dark:text-slate-600">—</span>}
                    </td>
                    <td className={`px-3 py-3 text-right font-semibold tabular-nums whitespace-nowrap ${
                      m.importo === 0 ? "text-slate-800 dark:text-slate-200" : m.inOut === "Entrata" ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"
                    }`}>
                      {m.importo === 0 ? "0.00 €" : `${m.inOut === "Uscita" ? "−" : "+"}${fmt(m.importo)} €`}
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                      <TruncatedCellPopover
                        text={m.codice === "---" ? "" : m.codice}
                        label="Codice"
                        maxWidthClass="max-w-[160px]"
                        mono
                      />
                    </td>
                    <td className="px-3 py-3 text-slate-600 dark:text-slate-300">
                      <TruncatedCellPopover
                        text={m.note}
                        label="Note"
                        maxWidthClass="max-w-[180px]"
                      />
                    </td>
                    <td className="px-3 py-3 text-center whitespace-nowrap">
                      {(() => {
                        const s = statusFromMovimento(m)
                        return s === "OK!" ? (
                          <span className="inline-block whitespace-nowrap font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">OK</span>
                        ) : (
                          <span className="inline-block whitespace-nowrap font-semibold px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300">{s}</span>
                        )
                      })()}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap">
                      <button
                        onClick={() => openView(m)}
                        className="inline-flex items-center gap-1 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors mr-2"
                        title={m.allegati ? "Presenza Allegati" : "Assenza Allegati"}
                        aria-label="Visualizza nota spesa"
                      >
                        <span className={`inline-block w-2 h-2 rounded-full ${m.allegati ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-500"}`} />
                        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                          <polyline points="14 2 14 8 20 8"/>
                          <line x1="16" y1="13" x2="8" y2="13"/>
                          <line x1="16" y1="17" x2="8" y2="17"/>
                          <polyline points="10 9 9 9 8 9"/>
                        </svg>
                      </button>
                      {canEdit && (
                        <>
                          <button
                            onClick={() => openEdit(m)}
                            className="text-slate-400 hover:text-emerald-600 transition-colors mr-1"
                            title="Modifica"
                          >
                            ✏️
                          </button>
                          <button
                            onClick={() => openDelete(m)}
                            className="text-slate-400 hover:text-red-600 transition-colors"
                            title="Elimina"
                          >
                            🗑️
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totali */}
          <div className="mt-4 bg-white dark:bg-slate-800 rounded-xl shadow-sm border border-slate-200 dark:border-slate-700 px-5 py-4 flex gap-6 justify-end items-center flex-wrap">
            <div className="text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-0.5">Entrate</div>
              <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">+{fmt(totaleEntrate)} €</div>
            </div>
            <div className="w-px h-8 bg-slate-200 dark:bg-slate-700 hidden sm:block"></div>
            <div className="text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-0.5">Uscite</div>
              <div className="text-sm font-bold text-red-700 dark:text-red-400">−{fmt(totaleUscite)} €</div>
            </div>
            <div className="w-px h-8 bg-slate-200 dark:bg-slate-700 hidden sm:block"></div>
            <div className="text-center">
              <div className="text-xs text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-0.5">Saldo</div>
              <div className={`text-base font-bold ${saldo >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`}>
                {saldo >= 0 ? "+" : "−"}{fmt(Math.abs(saldo))} €
              </div>
            </div>
          </div>
        </>
      )}

      {/* Modal Giroconto Step 1: Selezione branca destinazione */}
      {modal === "giroconto-step1" && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md border border-slate-200 dark:border-slate-700 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-700 rounded-t-2xl">
              <h2 className="font-semibold text-slate-800 dark:text-slate-100">
                ➕ Effettua Giroconto
              </h2>
              <button
                type="button"
                onClick={closeModal}
                disabled={giroLoadingIds}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xl leading-none w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors disabled:opacity-50"
              >
                ×
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Seleziona la branca di destinazione verso cui effettuare il trasferimento di fondi.
              </p>

              <div>
                <label className={labelCls}>Branca di provenienza</label>
                <input
                  type="text"
                  readOnly
                  disabled
                  value={formatBrancaOption(branca)}
                  className={inputCls}
                />
              </div>

              <div>
                <label className={labelCls}>
                  Branca di destinazione <span className="text-red-500">*</span>
                </label>
                <select
                  value={giroDest}
                  onChange={e => {
                    setGiroDest(e.target.value as Branca | "")
                    setError(null)
                  }}
                  disabled={giroLoadingIds}
                  className={inputCls}
                >
                  <option value="">— Seleziona branca —</option>
                  {otherBranche.map(b => (
                    <option key={b} value={b}>
                      {formatBrancaOption(b)}
                    </option>
                  ))}
                </select>
              </div>

              {error && (
                <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg px-3 py-2 text-sm text-red-700 dark:text-red-300">
                  ⚠ {error}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700 flex justify-end gap-3 bg-slate-50 dark:bg-slate-700 rounded-b-2xl">
              <button
                type="button"
                onClick={closeModal}
                disabled={giroLoadingIds}
                className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white disabled:opacity-50 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg transition-colors"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={handleGirocontoNext}
                disabled={!giroDest || giroLoadingIds}
                className="px-4 py-2 text-sm font-medium bg-orange-500 text-white rounded-lg hover:bg-orange-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm"
              >
                {giroLoadingIds ? "Verifica ID…" : "Avanti →"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Add / Edit / Giroconto Step 2 */}
      {(modal === "add" || modal === "edit" || modal === "giroconto-step2") && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-lg border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto overflow-x-hidden [&_.grid>div]:min-w-0">
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-700 rounded-t-2xl sticky top-0 z-10">
              <h2 className="font-semibold text-slate-800 dark:text-slate-100">
                {isGiroAdd
                  ? "➕ Effettua Giroconto"
                  : isGiroEdit
                    ? "✏️ Modifica Giroconto"
                    : modal === "add"
                      ? "➕ Aggiungi movimento"
                      : "✏️ Modifica movimento"}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xl leading-none w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors disabled:opacity-50"
              >
                ×
              </button>
            </div>

            <div className="px-4 sm:px-6 py-5 space-y-4">
              {isGiroAdd && giroIds && giroDest && (
                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-xl px-3.5 py-2.5 text-xs text-orange-800 dark:text-orange-200">
                  Trasferimento fondi <strong>Da:</strong> {branca} ({giroIds.idNotaP}) [Uscita] → <strong>A:</strong> {giroDest} ({giroIds.idNotaD}) [Entrata]
                </div>
              )}

              {isGiroEdit && giroEditRef && (
                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-xl px-3.5 py-2.5 text-xs text-orange-800 dark:text-orange-200">
                  Giroconto collegato (<strong>{giroEditRef.brancaP} - {giroEditRef.idNotaP}</strong> → <strong>{giroEditRef.brancaD} - {giroEditRef.idNotaD}</strong>). Data, In/Out e Codice non sono modificabili; le modifiche a Modalità, Fondo, Importo, Note e Allegati saranno applicate a entrambe le scritture.
                </div>
              )}

              {giroConflictMsg && (
                <div className="bg-amber-50 dark:bg-amber-900/30 border border-amber-300 dark:border-amber-700 rounded-xl px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                  ⚠ {giroConflictMsg}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                <div>
                  <label className={labelCls}>Data</label>
                  <input
                    type="date"
                    value={toInputDate(form.data)}
                    disabled={isGiroEdit || createdGiroconto !== null}
                    onChange={e => setForm(f => ({ ...f, data: fromInputDate(e.target.value) }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>In/Out <span className="text-red-500">*</span></label>
                  <select
                    value={form.inOut}
                    disabled={isGiro || createdGiroconto !== null}
                    onChange={e => setForm(f => ({ ...f, inOut: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">—</option>
                    {optionsFor(liste.inOut, form.inOut).map(v => <option key={v} value={v}>{v}</option>)}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Modalità</label>
                  <select
                    value={form.modalita}
                    disabled={createdGiroconto !== null}
                    onChange={e => setForm(f => ({ ...f, modalita: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">—</option>
                    {optionsFor(liste.modalita, form.modalita).map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Fondo</label>
                  <select
                    value={form.fondo}
                    disabled={createdGiroconto !== null}
                    onChange={e => setForm(f => ({ ...f, fondo: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">—</option>
                    {optionsFor(liste.fondo, form.fondo).map(f => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
              </div>

              {isGiro ? (
                <>
                  <div>
                    <label className={labelCls}>
                      Importo (€) <span className="text-red-500">*</span>{" "}
                      <span className="font-normal text-slate-400 dark:text-slate-500">— sempre positivo</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={form.importo}
                      disabled={createdGiroconto !== null}
                      onChange={e => {
                        const raw = e.target.value.replace(/-/g, "")
                        setForm(f => ({ ...f, importo: raw }))
                      }}
                      className={inputCls}
                    />
                  </div>

                  <div>
                    <label className={labelCls}>Codice</label>
                    <textarea
                      rows={2}
                      readOnly
                      disabled
                      value={form.codice}
                      className={`${inputCls} font-mono text-xs resize-none`}
                    />
                  </div>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className={labelCls}>
                      Importo (€) <span className="font-normal text-slate-400 dark:text-slate-500">— sempre positivo</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={form.importo}
                      onChange={e => {
                        const raw = e.target.value.replace(/-/g, "")
                        setForm(f => ({ ...f, importo: raw }))
                      }}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Codice</label>
                    <input
                      type="text"
                      placeholder="es. ---"
                      value={form.codice}
                      onChange={e => setForm(f => ({ ...f, codice: e.target.value }))}
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              <div>
                <label className={labelCls}>Note</label>
                <textarea
                  rows={2}
                  placeholder="Descrizione del movimento…"
                  value={form.note}
                  disabled={createdGiroconto !== null}
                  onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
                  className={`${inputCls} resize-none`}
                />
              </div>

              {/* ── Allegati ── */}
              <div className="border border-slate-200 dark:border-slate-600 rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-300 uppercase tracking-wide">
                    📎 Allegati
                  </span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors"
                  >
                    + Aggiungi file
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".jpg,.jpeg,.png,.pdf"
                    multiple
                    className="hidden"
                    onChange={handleFileSelect}
                  />
                </div>

                {fileError && (
                  <p className="text-xs text-red-600 dark:text-red-400">{fileError}</p>
                )}

                {/* Allegati esistenti (solo in edit) */}
                {modal === "edit" && (
                  allegatiLoading ? (
                    <p className="text-xs text-slate-400 italic">Caricamento allegati…</p>
                  ) : existingAllegati.filter(a => !pendingDeletes.includes(a.id)).length > 0 ? (
                    <ul className="space-y-1">
                      {existingAllegati.filter(a => !pendingDeletes.includes(a.id)).map(a => (
                        <li key={a.id} className="flex items-center justify-between gap-2 text-xs bg-slate-50 dark:bg-slate-700 rounded-lg px-2 py-1.5">
                          <a href={`/api/allegati/download?url=${encodeURIComponent(a.id)}&inline=1`} target="_blank" rel="noopener noreferrer" className="truncate text-slate-700 dark:text-slate-200 hover:underline">
                            {a.mimeType === "application/pdf" ? "📄" : "🖼️"} {a.name}
                          </a>
                          <button
                            type="button"
                            onClick={() => markForDelete(a.id)}
                            className="flex-shrink-0 text-red-400 hover:text-red-600 transition-colors"
                            title="Elimina allegato (alla pressione di Salva)"
                          >
                            🗑
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-slate-400 italic">Nessun allegato</p>
                  )
                )}

                {/* File in attesa di upload */}
                {pendingFiles.length > 0 && (
                  <ul className="space-y-1">
                    {pendingFiles.map(item => (
                      <PendingFileRow
                        key={item.file.name + item.originalSize}
                        item={item}
                        busy={processingFiles}
                        onRotate={dir => rotatePending(item, dir)}
                        onRemove={() => removePending(item)}
                      />
                    ))}
                  </ul>
                )}
                {processingFiles && <p className="text-xs text-slate-400 italic">Elaborazione immagini…</p>}

                <p className="text-xs text-slate-400 dark:text-slate-500">
                  JPG, PNG o PDF · max {maxAttachmentSizeMb} MB per file · le foto vengono ridotte automaticamente
                  {isGiro && " · salvati su entrambe le branche"}
                </p>
              </div>

              {modal === "edit" && selected && (
                <div className="border border-slate-200 dark:border-slate-600 rounded-xl p-3 bg-slate-50 dark:bg-slate-700/40">
                  <AuditInfo m={selected} />
                </div>
              )}

              <div className="flex items-center gap-2 text-sm bg-slate-50 dark:bg-slate-700 rounded-lg px-3 py-2">
                <span className="text-slate-500 dark:text-slate-400">Status:</span>
                {(() => {
                  const s = calculateStatus(form)
                  return s === "OK!" ? (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">OK</span>
                  ) : (
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300">{s}</span>
                  )
                })()}
              </div>

              {error && (
                <div className="bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg px-3 py-2 text-sm text-red-700 dark:text-red-300">
                  ⚠ {error}
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700 flex items-center justify-between gap-3 bg-slate-50 dark:bg-slate-700 rounded-b-2xl sticky bottom-0 z-10">
              <div>
                {isGiroAdd && (
                  <button
                    type="button"
                    onClick={handleGirocontoBack}
                    disabled={saving || createdGiroconto !== null}
                    className="px-3 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white disabled:opacity-50 disabled:cursor-not-allowed hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg transition-colors"
                  >
                    ← Indietro
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={closeModal}
                  disabled={saving}
                  className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white disabled:opacity-50 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg transition-colors"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  onClick={handleSave}
                  disabled={
                    saving ||
                    processingFiles ||
                    (isGiroAdd
                      ? !form.data || !(parseFloat(form.importo) > 0)
                      : isGiroEdit
                        ? !(parseFloat(form.importo) > 0)
                        : !form.data || !findValore(liste.inOut, form.inOut))
                  }
                  className={`px-4 py-2 text-sm font-medium text-white rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-sm ${
                    isGiro ? "bg-orange-500 hover:bg-orange-600" : "bg-emerald-600 hover:bg-emerald-700"
                  }`}
                >
                  {saving ? "Salvataggio…" : "Salva"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal View */}
      {modal === "view" && selected && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-lg border border-slate-200 dark:border-slate-700 max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="px-6 py-4 border-b border-slate-100 dark:border-slate-700 flex items-center justify-between bg-slate-50 dark:bg-slate-700 rounded-t-2xl sticky top-0 z-10">
              <div className="flex items-center gap-2">
                <svg viewBox="0 0 24 24" className="w-5 h-5 text-blue-600" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                  <polyline points="14 2 14 8 20 8"/>
                  <line x1="16" y1="13" x2="8" y2="13"/>
                  <line x1="16" y1="17" x2="8" y2="17"/>
                  <polyline points="10 9 9 9 8 9"/>
                </svg>
                <span className="font-semibold text-slate-800 dark:text-slate-100">Dettaglio Nota Spesa</span>
                {selected.idNota && (
                  <span className="text-xs font-mono bg-slate-200 dark:bg-slate-600 text-slate-600 dark:text-slate-200 px-2 py-0.5 rounded-full">{selected.idNota}</span>
                )}
              </div>
              <button onClick={closeModal} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xl leading-none w-7 h-7 flex items-center justify-center rounded-lg hover:bg-slate-200 dark:hover:bg-slate-600 transition-colors">×</button>
            </div>

            {/* Campi */}
            <div className="px-6 py-4">
              <dl className="divide-y divide-slate-100 dark:divide-slate-700 text-sm">
                {([
                  ["N°", String(selected.numero)],
                  ["Data", selected.data],
                  ["Entrata / Uscita", selected.inOut],
                  ["Modalità", selected.modalita],
                  ["Fondo", selected.fondo],
                  ["Importo", null],
                  ["Codice", selected.codice],
                  ["Descrizione", selected.note],
                  ["Status", null],
                ] as [string, string | null][]).map(([label, val]) => (
                  <div key={label} className="py-2.5 flex gap-4 items-start">
                    <dt className="w-36 flex-shrink-0 text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className="text-slate-800 dark:text-slate-100 flex-1 whitespace-pre-line">
                      {label === "Importo" ? (
                        <span className={`font-semibold ${selected.inOut === "Entrata" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"}`}>
                          {selected.inOut === "Entrata" ? "+" : "−"} €{Number(selected.importo).toLocaleString("it-IT", { minimumFractionDigits: 2 })}
                        </span>
                      ) : label === "Status" ? (
                        selected.status === "OK!" ? (
                          <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">OK!</span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-orange-100 dark:bg-orange-900/40 text-orange-700 dark:text-orange-300">{selected.status}</span>
                        )
                      ) : val}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            {/* Allegati */}
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700">
              <div className="flex items-center gap-2 mb-3">
                <span className="text-base">📎</span>
                <span className="text-sm font-semibold text-slate-700 dark:text-slate-200">Allegati</span>
                {existingAllegati.length > 0 && (
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">{existingAllegati.length}</span>
                )}
              </div>
              {allegatiLoading ? (
                <p className="text-xs text-slate-400 italic">Caricamento allegati…</p>
              ) : existingAllegati.length === 0 ? (
                <p className="text-xs text-slate-400 dark:text-slate-500 italic">Nessun allegato.</p>
              ) : (
                <ul className="space-y-2">
                  {existingAllegati.map(a => (
                    <li key={a.id} className="flex items-center gap-3 bg-slate-50 dark:bg-slate-700/50 border border-slate-200 dark:border-slate-600 rounded-lg px-3 py-2.5">
                      {/* Download */}
                      <a
                        href={`/api/allegati/download?url=${encodeURIComponent(a.id)}`}
                        download={a.name}
                        title="Scarica"
                        className="flex-shrink-0 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                      >
                        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                          <polyline points="7 10 12 15 17 10"/>
                          <line x1="12" y1="15" x2="12" y2="3"/>
                        </svg>
                      </a>
                      {/* Nome */}
                      <a href={`/api/allegati/download?url=${encodeURIComponent(a.id)}&inline=1`} target="_blank" rel="noopener noreferrer" className="flex-1 text-sm text-slate-700 dark:text-slate-200 hover:underline truncate">
                        {a.mimeType === "application/pdf" ? "📄" : "🖼️"} {a.name}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              <AuditInfo m={selected} className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-700" />
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700 flex justify-end bg-slate-50 dark:bg-slate-700 rounded-b-2xl sticky bottom-0 z-10">
              <button onClick={closeModal} className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg transition-colors">
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Delete */}
      {modal === "delete" && selected && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div className={`bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full ${isGiroDelete ? "max-w-md" : "max-w-sm"} border border-slate-200 dark:border-slate-700`}>
            <div className="px-6 py-5">
              <div className="w-12 h-12 bg-red-100 dark:bg-red-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
                <span className="text-xl">🗑</span>
              </div>
              {isGiroDelete && giroDeleteRef ? (
                <>
                  <h2 className="font-semibold text-slate-800 dark:text-slate-100 mb-2 text-center">Elimina giroconto</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 text-center">
                    Sei sicuro di voler eliminare questo giroconto? Verranno cancellate <strong>entrambe</strong> le scritture collegate:
                  </p>
                  <div className="mt-3 rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-slate-700/50 p-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-200">
                        <strong>{giroDeleteRef.brancaP}</strong> · <span className="font-mono">{giroDeleteRef.idNotaP}</span>{" "}
                        <span className="text-slate-400">(Uscita)</span>
                      </span>
                      <span className="font-semibold text-red-600 dark:text-red-400 tabular-nums whitespace-nowrap">
                        −{fmt(selected.importo)} €
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-700 dark:text-slate-200">
                        <strong>{giroDeleteRef.brancaD}</strong> · <span className="font-mono">{giroDeleteRef.idNotaD}</span>{" "}
                        <span className="text-slate-400">(Entrata)</span>
                      </span>
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums whitespace-nowrap">
                        +{fmt(selected.importo)} €
                      </span>
                    </div>
                    {(selected.data || selected.note) && (
                      <div className="pt-1.5 border-t border-slate-200 dark:border-slate-600 text-slate-500 dark:text-slate-400 truncate">
                        {selected.data}{selected.note ? ` · "${selected.note}"` : ""}
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-orange-600 dark:text-orange-400 text-center mt-3">
                    Gli eventuali allegati di entrambe le scritture verranno spostati nell&apos;archivio delle cancellazioni.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-1.5">
                    Entrambe le note verranno salvate nello storico cancellazioni.
                  </p>
                </>
              ) : (
                <>
                  <h2 className="font-semibold text-slate-800 dark:text-slate-100 mb-2 text-center">Elimina movimento</h2>
                  <p className="text-sm text-slate-600 dark:text-slate-300 text-center">
                    Sei sicuro di voler eliminare il movimento <strong>#{selected.numero}</strong>
                    {selected.note ? ` — "${selected.note}"` : ""}?
                  </p>
                  {selected.idNota && (
                    <p className="text-xs text-orange-600 dark:text-orange-400 text-center mt-1">
                      Gli allegati verranno spostati nell&apos;archivio delle cancellazioni.
                    </p>
                  )}
                  <p className="text-xs text-slate-500 dark:text-slate-400 text-center mt-2">La nota verrà salvata nello storico cancellazioni.</p>
                </>
              )}

              {error && (
                <div className="mt-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-700 rounded-lg px-3 py-2 text-sm text-red-700 dark:text-red-300">
                  ⚠ {error}
                </div>
              )}
            </div>
            <div className="px-6 py-4 border-t border-slate-100 dark:border-slate-700 flex justify-end gap-3 bg-slate-50 dark:bg-slate-700 rounded-b-2xl">
              <button
                onClick={closeModal}
                disabled={saving}
                className="px-4 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-800 dark:hover:text-white disabled:opacity-50 hover:bg-slate-200 dark:hover:bg-slate-600 rounded-lg transition-colors"
              >
                Annulla
              </button>
              <button
                onClick={handleDelete}
                disabled={saving}
                className="px-4 py-2 text-sm font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors shadow-sm"
              >
                {saving ? "Eliminazione…" : isGiroDelete ? "Elimina entrambe" : "Elimina"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast notifica temporanea */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 max-w-md flex items-center gap-3 bg-emerald-600 text-white px-4 py-3 rounded-xl shadow-lg border border-emerald-500 text-sm font-medium"
        >
          <span>✓ {toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-emerald-100 hover:text-white text-lg leading-none px-1"
            aria-label="Chiudi notifica"
          >
            ×
          </button>
        </div>
      )}
    </>
  )
}
