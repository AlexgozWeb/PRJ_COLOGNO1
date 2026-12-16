"use client"

import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import {
  ALL_REPORT_DIMS,
  BIENNIO_SESSION_KEY,
  DIM_LABELS,
  filterRigheByDateRange,
  formatISOToItalian,
  parseBiennioFromFileName,
  raggruppaPerDimensione,
  ReportDettaglioDim,
  ReportDettaglioRiga,
  sommaImporti,
  syncBiennioSessionStorage,
  validateReportRefreshFilters,
} from "@/lib/report-dettaglio"

export type { ReportDettaglioRiga }

interface Props {
  righe: ReportDettaglioRiga[]
  branche: string[]
  bilanci: { id: string; name: string }[]
  annoAttivoId: string
  selectedId: string
  selectedName: string
}

const fmt = (n: number) =>
  n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"

const selectCls =
  "border border-slate-200 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed"

const DEPTH_PADDING_PX = [28, 52, 76, 100]

async function fetchFreshData(targetFileId: string): Promise<{
  fileName: string
  branche: string[]
  righe: ReportDettaglioRiga[]
}> {
  const res = await fetch(`/api/report/dettaglio?fileId=${encodeURIComponent(targetFileId)}`, {
    cache: "no-store",
  })
  const payload = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error(payload.error || `Errore nel caricamento del file (HTTP ${res.status})`)
  }
  return {
    fileName: typeof payload.fileName === "string" ? payload.fileName : "",
    branche: Array.isArray(payload.branche) ? payload.branche : [],
    righe: Array.isArray(payload.righe) ? payload.righe : [],
  }
}

export default function ReportDettaglio({
  righe: initialRighe,
  branche: initialBranche,
  bilanci,
  annoAttivoId,
  selectedId,
  selectedName,
}: Props) {
  // Dati correntemente mostrati nel report (aggiornati da Refresh per Anno/Date o refresh manuale)
  const [currentRighe, setCurrentRighe] = useState<ReportDettaglioRiga[]>(initialRighe)
  const [currentBranche, setCurrentBranche] = useState<string[]>(initialBranche)
  const [appliedFileId, setAppliedFileId] = useState(selectedId)
  const [appliedFileName, setAppliedFileName] = useState(selectedName)
  const [appliedDataDa, setAppliedDataDa] = useState("")
  const [appliedDataA, setAppliedDataA] = useState("")

  // Stati bozza della riga 1 (Anno, Data da, Data a): richiedono il click su Refresh
  const [draftFileId, setDraftFileId] = useState(selectedId)
  const [draftDataDa, setDraftDataDa] = useState("")
  const [draftDataA, setDraftDataA] = useState("")
  const [dataDaInvalid, setDataDaInvalid] = useState(false)
  const [dataAInvalid, setDataAInvalid] = useState(false)

  // Controlli della riga 2 (Branche multi-selezione + 4 Livelli): aggiornamento immediato
  const [selectedBranche, setSelectedBranche] = useState<string[]>(initialBranche)
  const [brancaMenuOpen, setBrancaMenuOpen] = useState(false)
  const [livelli, setLivelli] = useState<[ReportDettaglioDim, ReportDettaglioDim, ReportDettaglioDim, ReportDettaglioDim]>([
    "-",
    "-",
    "-",
    "-",
  ])
  const [chiusi, setChiusi] = useState<Set<string>>(new Set())

  // Stato Refresh manuale e modale di errore bloccante
  const [refreshing, setRefreshing] = useState(false)
  const [syncStatus, setSyncStatus] = useState<string | null>(null)
  const [blockingError, setBlockingError] = useState<string | null>(null)

  const dataDaRef = useRef<HTMLInputElement>(null)
  const dataARef = useRef<HTMLInputElement>(null)
  const brancaMenuRef = useRef<HTMLDivElement>(null)
  const tutteCheckboxRef = useRef<HTMLInputElement>(null)
  const appliedFileIdRef = useRef(selectedId)
  const currentBrancheRef = useRef<string[]>(initialBranche)

  const draftFileName = useMemo(
    () => bilanci.find(b => b.id === draftFileId)?.name ?? appliedFileName,
    [bilanci, draftFileId, appliedFileName]
  )
  const draftBiennio = useMemo(() => parseBiennioFromFileName(draftFileName), [draftFileName])
  const appliedBiennio = useMemo(() => parseBiennioFromFileName(appliedFileName), [appliedFileName])

  // Alimenta la variabile di sessione biennio_report_dettaglio appena viene scelto il file (e all'avvio)
  useEffect(() => {
    syncBiennioSessionStorage(draftBiennio)
  }, [draftBiennio])

  useEffect(() => {
    appliedFileIdRef.current = appliedFileId
  }, [appliedFileId])

  // Ricarica sempre dati freschi da Google Sheets all'ingresso/rientro (anche con Indietro/Client Cache)
  useEffect(() => {
    let cancelled = false

    async function syncLatest(targetId: string) {
      if (!targetId) return
      try {
        const fresh = await fetchFreshData(targetId)
        if (cancelled || appliedFileIdRef.current !== targetId) return
        const prevBranche = currentBrancheRef.current
        currentBrancheRef.current = fresh.branche
        setCurrentBranche(fresh.branche)
        setCurrentRighe(fresh.righe)
        if (fresh.fileName) setAppliedFileName(fresh.fileName)
        setSelectedBranche(prev => {
          const wereAll = prevBranche.length > 0 && prev.length === prevBranche.length
          if (wereAll) return fresh.branche
          const nextSet = new Set(fresh.branche)
          const kept = prev.filter(b => nextSet.has(b))
          return kept.length > 0 ? kept : fresh.branche
        })
      } catch {
        // Il sync silenzioso all'ingresso non blocca la UI iniziale
      }
    }

    void syncLatest(selectedId)

    function handlePageShow(e: PageTransitionEvent) {
      if (e.persisted && appliedFileIdRef.current) {
        void syncLatest(appliedFileIdRef.current)
      }
    }

    window.addEventListener("pageshow", handlePageShow)
    return () => {
      cancelled = true
      window.removeEventListener("pageshow", handlePageShow)
    }
  }, [selectedId])

  // Chiusura menu Branche su click esterno o Escape
  useEffect(() => {
    if (!brancaMenuOpen) return
    function onMouseDown(e: MouseEvent) {
      if (brancaMenuRef.current && !brancaMenuRef.current.contains(e.target as Node)) {
        setBrancaMenuOpen(false)
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setBrancaMenuOpen(false)
    }
    document.addEventListener("mousedown", onMouseDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("mousedown", onMouseDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [brancaMenuOpen])

  const allBrancheSelected =
    currentBranche.length > 0 && selectedBranche.length === currentBranche.length
  const someBrancheSelected =
    selectedBranche.length > 0 && selectedBranche.length < currentBranche.length

  useEffect(() => {
    if (tutteCheckboxRef.current) {
      tutteCheckboxRef.current.indeterminate = someBrancheSelected
    }
  }, [someBrancheSelected])

  const isDirty =
    draftFileId !== appliedFileId ||
    draftDataDa !== appliedDataDa ||
    draftDataA !== appliedDataA ||
    dataDaInvalid ||
    dataAInvalid

  function handleAnnoChange(newFileId: string) {
    const nextName = bilanci.find(b => b.id === newFileId)?.name ?? ""
    const nextBiennio = parseBiennioFromFileName(nextName)
    syncBiennioSessionStorage(nextBiennio)

    setDraftFileId(newFileId)
    setDraftDataDa("")
    setDraftDataA("")
    setDataDaInvalid(false)
    setDataAInvalid(false)
    setSyncStatus(null)
    if (dataDaRef.current) dataDaRef.current.value = ""
    if (dataARef.current) dataARef.current.value = ""
  }

  function handleDateChange(which: "da" | "a", el: HTMLInputElement) {
    const val = el.value
    const bad = Boolean(el.validity?.badInput)
    setSyncStatus(null)
    if (which === "da") {
      setDraftDataDa(val)
      setDataDaInvalid(bad)
    } else {
      setDraftDataA(val)
      setDataAInvalid(bad)
    }
  }

  function clearDate(which: "da" | "a") {
    setSyncStatus(null)
    if (which === "da") {
      setDraftDataDa("")
      setDataDaInvalid(false)
      if (dataDaRef.current) dataDaRef.current.value = ""
    } else {
      setDraftDataA("")
      setDataAInvalid(false)
      if (dataARef.current) dataARef.current.value = ""
    }
  }

  async function handleRefresh() {
    if (refreshing) return

    const badDa = Boolean(dataDaRef.current?.validity?.badInput) || dataDaInvalid
    const badA = Boolean(dataARef.current?.validity?.badInput) || dataAInvalid

    const validation = validateReportRefreshFilters({
      fileName: draftFileName,
      biennio: draftBiennio,
      dataDa: draftDataDa,
      dataA: draftDataA,
      dataDaInvalid: badDa,
      dataAInvalid: badA,
    })

    if (!validation.ok) {
      setBlockingError(validation.error)
      return
    }

    const fileChanged = draftFileId !== appliedFileId
    setRefreshing(true)
    setSyncStatus(null)
    try {
      const fresh = await fetchFreshData(draftFileId)
      const prevBranche = currentBrancheRef.current
      currentBrancheRef.current = fresh.branche

      setCurrentBranche(fresh.branche)
      setCurrentRighe(fresh.righe)
      setSelectedBranche(prev => {
        const wereAll = prevBranche.length > 0 && prev.length === prevBranche.length
        if (wereAll) return fresh.branche
        const nextSet = new Set(fresh.branche)
        const kept = prev.filter(b => nextSet.has(b))
        return kept.length > 0 ? kept : fresh.branche
      })

      appliedFileIdRef.current = draftFileId
      setAppliedFileId(draftFileId)
      setAppliedFileName(fresh.fileName || draftFileName)
      setAppliedDataDa(draftDataDa)
      setAppliedDataA(draftDataA)
      if (fileChanged) {
        setChiusi(new Set())
      }

      if (fileChanged && typeof window !== "undefined") {
        const nextUrl =
          draftFileId === annoAttivoId
            ? "/report/dettaglio"
            : `/report/dettaglio?fileId=${encodeURIComponent(draftFileId)}`
        window.history.replaceState(null, "", nextUrl)
      }

      setSyncStatus("Dati aggiornati ✓")
    } catch (e) {
      setBlockingError(e instanceof Error ? e.message : "Errore imprevisto durante l'aggiornamento del report.")
    } finally {
      setRefreshing(false)
    }
  }

  function toggleAllBranche() {
    setSelectedBranche(allBrancheSelected ? [] : [...currentBranche])
    setChiusi(new Set())
  }

  function toggleBranca(b: string) {
    setSelectedBranche(prev => {
      const next = prev.includes(b) ? prev.filter(x => x !== b) : [...prev, b]
      // Mantiene l'ordine ufficiale delle branche
      return currentBranche.filter(item => next.includes(item))
    })
    setChiusi(new Set())
  }

  function cambiaLivello(idx: 0 | 1 | 2 | 3, value: ReportDettaglioDim) {
    setLivelli(prev => {
      const next: [ReportDettaglioDim, ReportDettaglioDim, ReportDettaglioDim, ReportDettaglioDim] = [...prev]
      next[idx] = value
      for (let i = idx + 1; i < 4; i++) {
        next[i] = "-"
      }
      return next
    })
    setChiusi(new Set())
  }

  function toggleNodo(key: string) {
    setChiusi(prev => {
      const n = new Set(prev)
      if (n.has(key)) n.delete(key)
      else n.add(key)
      return n
    })
  }

  const brancaLabel = useMemo(() => {
    if (currentBranche.length === 0 || selectedBranche.length === 0) return "Nessuna"
    if (selectedBranche.length === currentBranche.length) return "TUTTE"
    if (selectedBranche.length <= 3) return selectedBranche.join(", ")
    return `${selectedBranche.length} branche`
  }, [currentBranche.length, selectedBranche])

  const righeFiltrate = useMemo(() => {
    const byDate = filterRigheByDateRange(currentRighe, appliedDataDa, appliedDataA, appliedBiennio)
    const set = new Set(selectedBranche)
    return byDate.filter(r => set.has(r.branca))
  }, [currentRighe, appliedDataDa, appliedDataA, appliedBiennio, selectedBranche])

  const activeLevels = useMemo(
    () => livelli.filter((d): d is Exclude<ReportDettaglioDim, "-"> => d !== "-"),
    [livelli]
  )

  const sezioni = useMemo(() => {
    return [
      {
        key: "Uscita",
        titolo: "🔴 USCITE (Costi della gestione per cassa)",
        cls: "bg-red-100 dark:bg-red-900/30 text-red-800 dark:text-red-200",
      },
      {
        key: "Entrata",
        titolo: "🟢 ENTRATE (Ricavi e proventi della gestione per cassa)",
        cls: "bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200",
      },
    ].map(s => {
      const rs = righeFiltrate.filter(r => r.inOut.trim().toLowerCase() === s.key.toLowerCase())
      return { ...s, rs, tot: sommaImporti(rs) }
    })
  }, [righeFiltrate])

  const totale = sezioni[1].tot - sezioni[0].tot

  function renderLivelli(rs: ReportDettaglioRiga[], depth: number, parentKey: string) {
    const dim = activeLevels[depth]
    if (!dim) return null
    const gruppi = raggruppaPerDimensione(rs, dim)
    const hasChildren = depth + 1 < activeLevels.length
    const padLeft = DEPTH_PADDING_PX[depth] ?? 100

    return gruppi.map(g => {
      const nodeKey = `${parentKey}|${depth}:${g.key}`
      const isClosed = chiusi.has(nodeKey)
      const isTopGroup = depth === 0
      const isLeaf = !hasChildren

      return (
        <Fragment key={nodeKey}>
          {hasChildren ? (
            <button
              type="button"
              onClick={() => toggleNodo(nodeKey)}
              style={{ paddingLeft: `${padLeft}px` }}
              className={`w-full flex items-center justify-between gap-3 pr-4 py-2 border-b border-slate-100 dark:border-slate-700 text-left hover:bg-slate-50 dark:hover:bg-slate-700/40 transition-colors cursor-pointer ${
                isTopGroup
                  ? "font-semibold text-slate-800 dark:text-slate-100"
                  : depth === 1
                    ? "font-medium text-slate-700 dark:text-slate-200"
                    : "text-slate-600 dark:text-slate-300"
              }`}
            >
              <span className="min-w-0 break-words">
                <span className="inline-block w-4">{isClosed ? "▸" : "▾"}</span>
                {g.label}
              </span>
              <span className="whitespace-nowrap">{fmt(g.tot)}</span>
            </button>
          ) : (
            <div
              style={{ paddingLeft: `${padLeft}px` }}
              className={`flex items-center justify-between gap-3 pr-4 border-b border-slate-100 dark:border-slate-700 ${
                isTopGroup
                  ? "py-2 font-semibold text-slate-800 dark:text-slate-100"
                  : isLeaf && depth >= 2
                    ? "py-1.5 text-slate-600 dark:text-slate-300"
                    : "py-1.5 font-medium text-slate-700 dark:text-slate-200"
              }`}
            >
              <span className="min-w-0 break-words">{g.label}</span>
              <span className="whitespace-nowrap">{fmt(g.tot)}</span>
            </div>
          )}
          {hasChildren && !isClosed && renderLivelli(g.rs, depth + 1, nodeKey)}
        </Fragment>
      )
    })
  }

  return (
    <div>
      {/* Pannello filtri a 2 righe */}
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm p-4 mb-5 space-y-3.5">
        {/* Riga 1: Anno, Data da, Data a, pulsante Refresh */}
        <div className="flex flex-wrap items-end gap-4">
          <label className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Anno</span>
            <select
              aria-label="Anno"
              className={selectCls}
              value={draftFileId}
              disabled={refreshing}
              onChange={e => handleAnnoChange(e.target.value)}
            >
              {bilanci.map(b => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.id === annoAttivoId ? " (attivo)" : ""}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
            <label htmlFor="report-dettaglio-data-da" className="flex items-center gap-1.5">
              <span>Data da</span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {draftDataDa === ""
                  ? `(- = ${draftBiennio ? formatISOToItalian(draftBiennio.minDate) : "inizio"})`
                  : ""}
              </span>
            </label>
            <div className="flex items-center gap-1">
              <input
                ref={dataDaRef}
                id="report-dettaglio-data-da"
                type="date"
                aria-label="Data da"
                disabled={refreshing}
                min={draftBiennio?.minDate}
                max={
                  draftDataA && draftBiennio
                    ? draftDataA <= draftBiennio.maxDate
                      ? draftDataA
                      : draftBiennio.maxDate
                    : draftBiennio?.maxDate
                }
                value={draftDataDa}
                onChange={e => handleDateChange("da", e.currentTarget)}
                onInput={e => handleDateChange("da", e.currentTarget)}
                className={selectCls}
              />
              {(draftDataDa !== "" || dataDaInvalid) && (
                <button
                  type="button"
                  onClick={() => clearDate("da")}
                  disabled={refreshing}
                  title='Imposta Data da su "-"'
                  aria-label='Svuota Data da a "-"'
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-600 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
            <label htmlFor="report-dettaglio-data-a" className="flex items-center gap-1.5">
              <span>Data a</span>
              <span className="text-[11px] text-slate-400 dark:text-slate-500">
                {draftDataA === ""
                  ? `(- = ${draftBiennio ? formatISOToItalian(draftBiennio.maxDate) : "fine"})`
                  : ""}
              </span>
            </label>
            <div className="flex items-center gap-1">
              <input
                ref={dataARef}
                id="report-dettaglio-data-a"
                type="date"
                aria-label="Data a"
                disabled={refreshing}
                min={
                  draftDataDa && draftBiennio
                    ? draftDataDa >= draftBiennio.minDate
                      ? draftDataDa
                      : draftBiennio.minDate
                    : draftBiennio?.minDate
                }
                max={draftBiennio?.maxDate}
                value={draftDataA}
                onChange={e => handleDateChange("a", e.currentTarget)}
                onInput={e => handleDateChange("a", e.currentTarget)}
                className={selectCls}
              />
              {(draftDataA !== "" || dataAInvalid) && (
                <button
                  type="button"
                  onClick={() => clearDate("a")}
                  disabled={refreshing}
                  title='Imposta Data a su "-"'
                  aria-label='Svuota Data a a "-"'
                  className="px-2 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-600 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Pulsante Refresh circolare sempre attivo accanto alle date */}
          <div className="flex items-center gap-2 pb-0.5">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              aria-label="Aggiorna dati e filtri del report"
              title={
                refreshing
                  ? "Aggiornamento in corso..."
                  : isDirty
                    ? "Applica filtri Anno/Date e aggiorna i dati"
                    : "Aggiorna i dati da Google Sheets"
              }
              className={`relative w-10 h-10 rounded-full flex items-center justify-center transition-all ${
                refreshing
                  ? "bg-sky-400 text-white shadow cursor-wait"
                  : isDirty
                    ? "bg-sky-400 hover:bg-sky-500 active:scale-95 text-white border-b-2 border-l-2 border-sky-600/70 shadow-md ring-2 ring-amber-400 ring-offset-2 dark:ring-offset-slate-800 cursor-pointer"
                    : "bg-sky-400 hover:bg-sky-500 active:scale-95 text-white border-b-2 border-l-2 border-sky-600/70 shadow-md cursor-pointer"
              }`}
            >
              <svg
                viewBox="0 0 24 24"
                width="22"
                height="22"
                fill="currentColor"
                aria-hidden="true"
                className={refreshing ? "animate-spin" : ""}
              >
                {/* Freccia superiore verso sinistra */}
                <path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 0 0-7.75 6h2.1A6 6 0 0 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z" />
                {/* Freccia inferiore verso destra */}
                <path d="M17.65 14A6 6 0 0 1 12 18c-1.66 0-3.14-.69-4.22-1.78L11 13H4v7l2.35-2.35A7.96 7.96 0 0 0 12 20a8 8 0 0 0 7.75-6h-2.1Z" />
              </svg>
              {isDirty && !refreshing && (
                <span
                  aria-hidden="true"
                  className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-amber-400 border-2 border-white dark:border-slate-800"
                />
              )}
            </button>
          </div>

          <div className="ml-auto text-right text-[11px] text-slate-400 dark:text-slate-500 self-center">
            {draftBiennio ? (
              <span title={`Variabile sessione ${BIENNIO_SESSION_KEY}: ${draftBiennio.serialized}`}>
                Biennio competenza:{" "}
                <strong className="text-slate-600 dark:text-slate-300">
                  {draftBiennio.anno1}–{draftBiennio.anno2}
                </strong>
              </span>
            ) : (
              <span className="text-amber-600 dark:text-amber-400 font-medium">
                ⚠ Biennio non rilevabile dal nome file
              </span>
            )}
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-700" />

        {/* Riga 2: Branche multi-selezione + 4 Livelli a cascata */}
        <div className="flex flex-wrap items-end gap-4">
          {/* Branche multi-selezione */}
          <div ref={brancaMenuRef} className="relative flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
            <span>Branche</span>
            <button
              type="button"
              onClick={() => setBrancaMenuOpen(o => !o)}
              aria-expanded={brancaMenuOpen}
              aria-haspopup="true"
              className={`${selectCls} min-w-36 flex items-center justify-between gap-2 cursor-pointer`}
            >
              <span className="truncate">{brancaLabel}</span>
              <span className="text-xs text-slate-400">{brancaMenuOpen ? "▴" : "▾"}</span>
            </button>

            {brancaMenuOpen && (
              <div
                role="menu"
                aria-label="Seleziona branche"
                className="absolute left-0 top-full mt-1 z-30 w-52 rounded-xl border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-xl py-1.5 text-sm"
              >
                <label className="flex items-center gap-2.5 px-3 py-1.5 border-b border-slate-100 dark:border-slate-700 font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700/50 cursor-pointer select-none">
                  <input
                    ref={tutteCheckboxRef}
                    type="checkbox"
                    checked={allBrancheSelected}
                    onChange={toggleAllBranche}
                    className="h-4 w-4 rounded accent-emerald-600 cursor-pointer"
                  />
                  <span>TUTTE</span>
                </label>
                <div className="max-h-56 overflow-y-auto py-1">
                  {currentBranche.map(b => (
                    <label
                      key={b}
                      className="flex items-center gap-2.5 px-3 py-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/50 cursor-pointer select-none"
                    >
                      <input
                        type="checkbox"
                        checked={selectedBranche.includes(b)}
                        onChange={() => toggleBranca(b)}
                        className="h-4 w-4 rounded accent-emerald-600 cursor-pointer"
                      />
                      <span>{b}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 4 Livelli di aggregazione con esclusione progressiva */}
          {([0, 1, 2, 3] as const).map(idx => {
            const disabled = idx > 0 && livelli[idx - 1] === "-"
            const usedBefore = new Set(livelli.slice(0, idx))
            const available = disabled ? [] : ALL_REPORT_DIMS.filter(d => !usedBefore.has(d))

            return (
              <label key={idx} className="flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400">
                <span>Livello {idx + 1}</span>
                <select
                  aria-label={`Livello ${idx + 1}`}
                  className={selectCls}
                  value={livelli[idx]}
                  disabled={disabled}
                  onChange={e => cambiaLivello(idx, e.target.value as ReportDettaglioDim)}
                >
                  <option value="-">-</option>
                  {available.map(dim => (
                    <option key={dim} value={dim}>
                      {DIM_LABELS[dim]}
                    </option>
                  ))}
                </select>
              </label>
            )
          })}
        </div>
      </div>

      {/* Riepilogo dati visualizzati */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 mb-2 text-xs text-slate-500 dark:text-slate-400">
        <span>
          Dati visualizzati: <strong className="text-slate-700 dark:text-slate-200">{appliedFileName || "—"}</strong>
          {" · "}
          Periodo:{" "}
          <strong className="text-slate-700 dark:text-slate-200">
            {appliedDataDa || appliedDataA
              ? `${appliedDataDa ? formatISOToItalian(appliedDataDa) : appliedBiennio ? formatISOToItalian(appliedBiennio.minDate) : "inizio"} – ${appliedDataA ? formatISOToItalian(appliedDataA) : appliedBiennio ? formatISOToItalian(appliedBiennio.maxDate) : "fine"}`
              : appliedBiennio
                ? `Intero biennio (${formatISOToItalian(appliedBiennio.minDate)} – ${formatISOToItalian(appliedBiennio.maxDate)})`
                : "Tutte le date"}
          </strong>
        </span>
        {isDirty ? (
          <span className="text-sky-600 dark:text-sky-400 font-medium">
            Filtri Anno/Date modificati: premi ↻ per aggiornare
          </span>
        ) : (
          syncStatus && (
            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
              {syncStatus}
            </span>
          )
        )}
      </div>

      {/* Tabella gerarchica del report */}
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm overflow-hidden text-sm">
        {selectedBranche.length === 0 ? (
          <div className="px-4 py-8 text-center text-slate-500 dark:text-slate-400">
            Seleziona almeno una branca per visualizzare i dati del report.
          </div>
        ) : (
          sezioni.map(s => {
            const hasChildren = activeLevels.length > 0
            const chiusa = chiusi.has(s.key)
            return (
              <Fragment key={s.key}>
                <button
                  type="button"
                  onClick={() => hasChildren && toggleNodo(s.key)}
                  className={`w-full flex items-center justify-between gap-3 px-4 py-3 font-bold text-left ${s.cls} ${
                    hasChildren ? "cursor-pointer" : "cursor-default"
                  }`}
                >
                  <span>
                    {hasChildren && <span className="inline-block w-4">{chiusa ? "▸" : "▾"}</span>}
                    {s.titolo}
                  </span>
                  <span className="whitespace-nowrap">{fmt(s.tot)}</span>
                </button>
                {hasChildren && !chiusa && renderLivelli(s.rs, 0, s.key)}
              </Fragment>
            )
          })
        )}

        <div className="flex items-center justify-between gap-3 px-4 py-3 bg-slate-800 dark:bg-slate-950 text-white font-bold text-base">
          <span>TOTALE (Entrate − Uscite)</span>
          <span className="whitespace-nowrap">{fmt(totale)}</span>
        </div>
      </div>

      {/* Modale bloccante errore filtri/refresh */}
      {blockingError && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="report-dettaglio-error-title"
            className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md border border-red-200 dark:border-red-800 overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-red-50 dark:bg-red-900/30 border-b border-red-100 dark:border-red-800 flex items-center gap-2.5">
              <span className="text-lg">⚠️</span>
              <h2
                id="report-dettaglio-error-title"
                className="font-semibold text-red-800 dark:text-red-200 text-base"
              >
                Impossibile aggiornare il report
              </h2>
            </div>
            <div className="px-5 py-4 text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {blockingError}
            </div>
            <div className="px-5 py-3 bg-slate-50 dark:bg-slate-700/50 border-t border-slate-100 dark:border-slate-700 flex justify-end">
              <button
                type="button"
                onClick={() => setBlockingError(null)}
                className="px-4 py-2 text-sm font-medium bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors cursor-pointer"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
