"use client"

import React, { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { BRANCA_LABELS, Branca } from "@/types"
import {
  formatISOToItalian,
  parseBiennioFromFileName,
  ReportRiga,
  syncBiennioSessionStorage,
  validateReportRefreshFilters,
} from "@/lib/report-prima-nota"
import {
  BIENNIO_STATO_BRANCHE_KEY,
  calcolaStatoBranche,
  RimanenzeInizioAnno,
} from "@/lib/report-stato-branche"
import { filterRigheByDateRange } from "@/lib/report-prima-nota"

interface Props {
  righe: ReportRiga[]
  branche: string[]
  rimanenze: RimanenzeInizioAnno
  bilanci: { id: string; name: string }[]
  annoAttivoId: string
  selectedId: string
  selectedName: string
}

const fmt = (n: number) =>
  n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €"

const fmtSigned = (n: number) =>
  (n > 0 ? "+" : "") +
  n.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) +
  " €"

const selectCls =
  "border border-slate-200 dark:border-slate-600 rounded-lg px-2.5 py-1.5 text-sm bg-white dark:bg-slate-700 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed"

function YForkIcon() {
  return (
    <svg viewBox="0 0 20 22" width="20" height="20" fill="none" stroke="#ea580c" strokeWidth="2.8" strokeLinecap="round">
      <line x1="10" y1="22" x2="10" y2="10" />
      <line x1="10" y1="10" x2="3" y2="2" />
      <line x1="10" y1="10" x2="17" y2="2" />
    </svg>
  )
}

function WolfPawIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="#f59e0b">
      <ellipse cx="12" cy="15" rx="4" ry="3.2" />
      <ellipse cx="6.5" cy="10.5" rx="1.8" ry="2.2" transform="rotate(-18 6.5 10.5)" />
      <ellipse cx="9.5" cy="8.8" rx="1.8" ry="2.2" transform="rotate(-6 9.5 8.8)" />
      <ellipse cx="14.5" cy="8.8" rx="1.8" ry="2.2" transform="rotate(6 14.5 8.8)" />
      <ellipse cx="17.5" cy="10.5" rx="1.8" ry="2.2" transform="rotate(18 17.5 10.5)" />
    </svg>
  )
}

function GruppoIcon() {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22">
      <circle cx="12" cy="12" r="11" fill="#2563eb" />
      <text x="12" y="17" textAnchor="middle" fontSize="14" fontWeight="bold" fill="white" fontFamily="Arial, sans-serif">
        C
      </text>
    </svg>
  )
}

const BRANCA_ICONS: Record<Branca, React.ReactNode> = {
  LC: "🐺",
  CdA: <WolfPawIcon />,
  EG: "⛺",
  Novi: "🥾",
  Clan: <YForkIcon />,
  CoCa: "⚜️",
  Gruppo: <GruppoIcon />,
}

const BRANCA_COLORS: Record<Branca, string> = {
  LC: "border-l-yellow-400",
  CdA: "border-l-yellow-400",
  EG: "border-l-emerald-400",
  Novi: "border-l-red-400",
  Clan: "border-l-red-400",
  CoCa: "border-l-blue-400",
  Gruppo: "border-l-blue-400",
}

async function fetchFreshData(targetFileId: string): Promise<{
  fileName: string
  branche: string[]
  righe: ReportRiga[]
  rimanenze?: RimanenzeInizioAnno
}> {
  const res = await fetch(`/api/report/stato-branche?fileId=${encodeURIComponent(targetFileId)}`, {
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
    rimanenze: payload.rimanenze as RimanenzeInizioAnno | undefined,
  }
}

export default function ReportStatoBranche({
  righe: initialRighe,
  branche: initialBranche,
  rimanenze: initialRimanenze,
  bilanci,
  annoAttivoId,
  selectedId,
  selectedName,
}: Props) {
  const [currentRighe, setCurrentRighe] = useState<ReportRiga[]>(initialRighe)
  const [currentBranche, setCurrentBranche] = useState<string[]>(initialBranche)
  const [currentRimanenze, setCurrentRimanenze] = useState<RimanenzeInizioAnno>(initialRimanenze)
  const [appliedFileId, setAppliedFileId] = useState(selectedId)
  const [appliedFileName, setAppliedFileName] = useState(selectedName)
  const [appliedDataDa, setAppliedDataDa] = useState("")
  const [appliedDataA, setAppliedDataA] = useState("")

  const [draftFileId, setDraftFileId] = useState(selectedId)
  const [draftDataDa, setDraftDataDa] = useState("")
  const [draftDataA, setDraftDataA] = useState("")
  const [dataDaInvalid, setDataDaInvalid] = useState(false)
  const [dataAInvalid, setDataAInvalid] = useState(false)

  const [refreshing, setRefreshing] = useState(false)
  const [syncStatus, setSyncStatus] = useState<string | null>(null)
  const [blockingError, setBlockingError] = useState<string | null>(null)

  const dataDaRef = useRef<HTMLInputElement>(null)
  const dataARef = useRef<HTMLInputElement>(null)
  const appliedFileIdRef = useRef(selectedId)

  const draftFileName = useMemo(
    () => bilanci.find(b => b.id === draftFileId)?.name ?? appliedFileName,
    [bilanci, draftFileId, appliedFileName]
  )
  const draftBiennio = useMemo(() => parseBiennioFromFileName(draftFileName), [draftFileName])
  const appliedBiennio = useMemo(() => parseBiennioFromFileName(appliedFileName), [appliedFileName])

  useEffect(() => {
    syncBiennioSessionStorage(draftBiennio, BIENNIO_STATO_BRANCHE_KEY)
  }, [draftBiennio])

  useEffect(() => {
    appliedFileIdRef.current = appliedFileId
  }, [appliedFileId])

  useEffect(() => {
    let cancelled = false

    async function syncLatest(targetId: string) {
      if (!targetId) return
      try {
        const fresh = await fetchFreshData(targetId)
        if (cancelled || appliedFileIdRef.current !== targetId) return
        setCurrentBranche(fresh.branche)
        setCurrentRighe(fresh.righe)
        if (fresh.rimanenze) setCurrentRimanenze(fresh.rimanenze)
        if (fresh.fileName) setAppliedFileName(fresh.fileName)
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

  const isDirty =
    draftFileId !== appliedFileId ||
    draftDataDa !== appliedDataDa ||
    draftDataA !== appliedDataA ||
    dataDaInvalid ||
    dataAInvalid

  function handleAnnoChange(newFileId: string) {
    const nextName = bilanci.find(b => b.id === newFileId)?.name ?? ""
    const nextBiennio = parseBiennioFromFileName(nextName)
    syncBiennioSessionStorage(nextBiennio, BIENNIO_STATO_BRANCHE_KEY)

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
      setCurrentBranche(fresh.branche)
      setCurrentRighe(fresh.righe)
      if (fresh.rimanenze) setCurrentRimanenze(fresh.rimanenze)

      appliedFileIdRef.current = draftFileId
      setAppliedFileId(draftFileId)
      setAppliedFileName(fresh.fileName || draftFileName)
      setAppliedDataDa(draftDataDa)
      setAppliedDataA(draftDataA)

      if (fileChanged && typeof window !== "undefined") {
        const nextUrl =
          draftFileId === annoAttivoId
            ? "/report/stato-branche"
            : `/report/stato-branche?fileId=${encodeURIComponent(draftFileId)}`
        window.history.replaceState(null, "", nextUrl)
      }

      setSyncStatus("Dati aggiornati ✓")
    } catch (e) {
      setBlockingError(e instanceof Error ? e.message : "Errore imprevisto durante l'aggiornamento del report.")
    } finally {
      setRefreshing(false)
    }
  }

  const righeFiltrate = useMemo(
    () => filterRigheByDateRange(currentRighe, appliedDataDa, appliedDataA, appliedBiennio),
    [currentRighe, appliedDataDa, appliedDataA, appliedBiennio]
  )

  const summary = useMemo(
    () =>
      calcolaStatoBranche({
        righe: righeFiltrate,
        branchePresenti: currentBranche,
        rimanenze: currentRimanenze,
      }),
    [righeFiltrate, currentBranche, currentRimanenze]
  )

  const hasAltroRimanenza =
    currentRimanenze.altro.carta !== 0 ||
    currentRimanenze.altro.contanti !== 0 ||
    currentRimanenze.altro.totale !== 0

  const isAppliedAnnoAttivo = appliedFileId === annoAttivoId
  const fileSuffix = isAppliedAnnoAttivo ? "" : `?fileId=${encodeURIComponent(appliedFileId)}`

  return (
    <div className="space-y-6">
      {/* Barra filtri (stessa struttura della Riga 1 di Report Prima Nota) */}
      <div className="bg-white dark:bg-slate-800 rounded-xl shadow-sm p-4">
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
            <label htmlFor="report-stato-branche-data-da" className="flex items-center gap-1.5">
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
                id="report-stato-branche-data-da"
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
            <label htmlFor="report-stato-branche-data-a" className="flex items-center gap-1.5">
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
                id="report-stato-branche-data-a"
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

          {/* Pulsante Refresh circolare sempre attivo */}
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
                <path d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 0 0-7.75 6h2.1A6 6 0 0 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35Z" />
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
              <span title={`Variabile sessione ${BIENNIO_STATO_BRANCHE_KEY}: ${draftBiennio.serialized}`}>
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
      </div>

      {/* Riepilogo dati visualizzati */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 -mt-3 text-xs text-slate-500 dark:text-slate-400">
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

      {/* 1. Dashboard Totale Complessivo */}
      <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-800 dark:bg-slate-950 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">📊</span>
            <h2 className="font-bold text-base">Totale Complessivo</h2>
          </div>
          <span className="text-xs text-slate-300">
            {summary.totaleComplessivo.numeroMovimenti} movimenti nel periodo
          </span>
        </div>

        <div className="p-4 sm:p-5 space-y-4">
          {/* 4 KPI */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                Cassa Totale
              </div>
              <div
                className={`text-xl sm:text-2xl font-bold mt-1 tabular-nums ${
                  summary.totaleComplessivo.cassa >= 0
                    ? "text-slate-900 dark:text-white"
                    : "text-red-600 dark:text-red-400"
                }`}
              >
                {fmt(summary.totaleComplessivo.cassa)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Flusso: <span className="font-medium tabular-nums">{fmtSigned(summary.totaleComplessivo.flusso)}</span>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Inizio Anno
              </div>
              <div className="text-xl sm:text-2xl font-bold mt-1 text-slate-800 dark:text-slate-100 tabular-nums">
                {fmt(summary.totaleComplessivo.inizioAnno.totale)}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                Carta {fmt(summary.totaleComplessivo.inizioAnno.carta)} · Cont.{" "}
                {fmt(summary.totaleComplessivo.inizioAnno.contanti)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/25 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                🟢 Entrate
              </div>
              <div className="text-xl sm:text-2xl font-bold mt-1 text-emerald-700 dark:text-emerald-300 tabular-nums">
                {fmt(summary.totaleComplessivo.entrate)}
              </div>
            </div>

            <div className="rounded-xl border border-red-200 dark:border-red-800/70 bg-red-50/70 dark:bg-red-950/25 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-red-700 dark:text-red-300">
                🔴 Uscite
              </div>
              <div className="text-xl sm:text-2xl font-bold mt-1 text-red-700 dark:text-red-300 tabular-nums">
                {fmt(summary.totaleComplessivo.uscite)}
              </div>
            </div>
          </div>

          {/* Specchietto metodi di pagamento complessivo */}
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700">
            <table className="w-full text-xs sm:text-sm">
              <thead className="bg-slate-50 dark:bg-slate-700/60 text-slate-600 dark:text-slate-300">
                <tr>
                  <th className="text-left font-semibold px-3 py-2">Metodo di pagamento</th>
                  <th className="text-right font-semibold px-3 py-2">Inizio anno</th>
                  <th className="text-right font-semibold px-3 py-2">Entrate</th>
                  <th className="text-right font-semibold px-3 py-2">Uscite</th>
                  <th className="text-right font-semibold px-3 py-2">Totale</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {summary.totaleComplessivo.metodi.map(m => (
                  <tr key={m.metodo} className="text-slate-700 dark:text-slate-200">
                    <td className="px-3 py-2 font-medium">{m.metodo}</td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-slate-500 dark:text-slate-400">
                      {fmt(m.inizioAnno)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                      {fmt(m.entrate)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-red-700 dark:text-red-400">
                      {fmt(m.uscite)}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap ${
                        m.totale >= 0 ? "text-slate-900 dark:text-white" : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {fmt(m.totale)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-slate-100 dark:bg-slate-900/60 font-bold text-slate-800 dark:text-slate-100">
                <tr>
                  <td className="px-3 py-2">TOTALE</td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(summary.totaleComplessivo.inizioAnno.totale)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                    {fmt(summary.totaleComplessivo.entrate)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap text-red-700 dark:text-red-400">
                    {fmt(summary.totaleComplessivo.uscite)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(summary.totaleComplessivo.cassa)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      </section>

      {/* 2. Dashboard Situazione di Inizio Anno (Rimanenze da foglio "Controllo") */}
      <section className="bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-slate-700/60 border-b border-slate-200 dark:border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">🏦</span>
            <h2 className="font-bold text-slate-800 dark:text-slate-100 text-base">
              Situazione di Inizio Anno (Rimanenze)
            </h2>
          </div>
          <span
            className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
              currentRimanenze.disponibile
                ? "bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300"
            }`}
          >
            {currentRimanenze.disponibile ? 'Da foglio "Controllo"' : 'Foglio "Controllo" assente (saldi a 0)'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs sm:text-sm">
            <thead className="bg-slate-50/70 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-700">
              <tr>
                <th className="text-left font-semibold px-4 py-2.5">Branca</th>
                <th className="text-right font-semibold px-4 py-2.5">Carta</th>
                <th className="text-right font-semibold px-4 py-2.5">Contanti</th>
                <th className="text-right font-semibold px-4 py-2.5">Totale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {summary.branche.map(b => (
                <tr
                  key={b.branca}
                  className={
                    b.presente
                      ? "text-slate-700 dark:text-slate-200"
                      : "text-slate-400 dark:text-slate-500 bg-slate-50/50 dark:bg-slate-900/20"
                  }
                >
                  <td className="px-4 py-2 font-medium flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-5 text-base flex-shrink-0">
                      {BRANCA_ICONS[b.branca]}
                    </span>
                    <span>{BRANCA_LABELS[b.branca]}</span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(b.inizioAnno.carta)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(b.inizioAnno.contanti)}
                  </td>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums whitespace-nowrap">
                    {fmt(b.inizioAnno.totale)}
                  </td>
                </tr>
              ))}
              {hasAltroRimanenza && (
                <tr className="text-slate-700 dark:text-slate-200">
                  <td className="px-4 py-2 font-medium pl-11">Altro</td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(currentRimanenze.altro.carta)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums whitespace-nowrap">
                    {fmt(currentRimanenze.altro.contanti)}
                  </td>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums whitespace-nowrap">
                    {fmt(currentRimanenze.altro.totale)}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot className="bg-slate-800 dark:bg-slate-950 text-white font-bold">
              <tr>
                <td className="px-4 py-2.5">TOTALE GRUPPO (somma saldi)</td>
                <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {fmt(currentRimanenze.totale.carta)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {fmt(currentRimanenze.totale.contanti)}
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {fmt(currentRimanenze.totale.totale)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* 3. Griglia Dashboard per singola branca */}
      <section>
        <h2 className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-3 px-1">
          Dettaglio per Branca
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {summary.branche.map(b => {
            if (!b.presente) {
              return (
                <div
                  key={b.branca}
                  className={`bg-white dark:bg-slate-800 rounded-2xl shadow-sm p-5 border-l-4 ${BRANCA_COLORS[b.branca]} opacity-50 select-none`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="text-2xl">{BRANCA_ICONS[b.branca]}</span>
                      <div>
                        <h3 className="font-bold text-slate-800 dark:text-slate-100 text-base">
                          {BRANCA_LABELS[b.branca]}
                        </h3>
                        <p className="text-xs text-slate-400 dark:text-slate-500">
                          Branca non presente nell&apos;anno
                        </p>
                      </div>
                    </div>
                    {b.inizioAnno.totale !== 0 && (
                      <div className="text-right">
                        <div className="text-[11px] text-slate-400">Inizio anno</div>
                        <div className="text-sm font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                          {fmt(b.inizioAnno.totale)}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            }

            const vol = b.entrate + b.uscite
            const entratePct = vol > 0 ? Math.round((b.entrate / vol) * 100) : 50

            return (
              <article
                key={b.branca}
                className={`bg-white dark:bg-slate-800 rounded-2xl shadow-sm border border-slate-200 dark:border-slate-700 border-l-4 ${BRANCA_COLORS[b.branca]} p-4 sm:p-5 flex flex-col gap-4`}
              >
                {/* Header branca + Cassa */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-2xl flex-shrink-0">{BRANCA_ICONS[b.branca]}</span>
                    <div className="min-w-0">
                      <Link
                        href={`/branca/${b.branca}${fileSuffix}`}
                        className="font-bold text-slate-800 dark:text-slate-100 text-base hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors block truncate"
                      >
                        {BRANCA_LABELS[b.branca]}
                      </Link>
                      <div className="text-xs text-slate-400 dark:text-slate-500">
                        {b.numeroMovimenti} {b.numeroMovimenti === 1 ? "movimento" : "movimenti"}
                        {b.inizioAnno.totale !== 0 && ` · Inizio ${fmt(b.inizioAnno.totale)}`}
                      </div>
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                      Cassa
                    </div>
                    <div
                      className={`text-xl font-bold tabular-nums whitespace-nowrap ${
                        b.cassa >= 0 ? "text-slate-900 dark:text-white" : "text-red-600 dark:text-red-400"
                      }`}
                    >
                      {fmt(b.cassa)}
                    </div>
                    <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                      Flusso {fmtSigned(b.flusso)}
                    </div>
                  </div>
                </div>

                {/* Entrate & Uscite */}
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                        🟢 Entrate
                      </div>
                      <div className="text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-300 tabular-nums mt-0.5">
                        {fmt(b.entrate)}
                      </div>
                    </div>
                    <div className="rounded-xl bg-red-50/80 dark:bg-red-950/30 border border-red-200/80 dark:border-red-800/60 px-3 py-2">
                      <div className="text-[11px] font-medium text-red-700 dark:text-red-300">
                        🔴 Uscite
                      </div>
                      <div className="text-sm sm:text-base font-bold text-red-700 dark:text-red-300 tabular-nums mt-0.5">
                        {fmt(b.uscite)}
                      </div>
                    </div>
                  </div>
                  {vol > 0 && (
                    <div className="h-1.5 w-full rounded-full overflow-hidden bg-red-400/70 dark:bg-red-800/70 flex">
                      <div
                        className="h-full bg-emerald-500 dark:bg-emerald-400 transition-all"
                        style={{ width: `${entratePct}%` }}
                      />
                    </div>
                  )}
                </div>

                {/* Metodi di pagamento */}
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700 mt-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-700/50 text-slate-500 dark:text-slate-300">
                      <tr>
                        <th className="text-left font-semibold px-2.5 py-1.5">Metodo</th>
                        <th className="text-right font-semibold px-2 py-1.5">Inizio</th>
                        <th className="text-right font-semibold px-2 py-1.5">Entrate</th>
                        <th className="text-right font-semibold px-2 py-1.5">Uscite</th>
                        <th className="text-right font-semibold px-2 py-1.5">Totale</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                      {b.metodi.map(m => (
                        <tr key={m.metodo} className="text-slate-700 dark:text-slate-200">
                          <td className="px-2.5 py-1.5 font-medium">{m.metodo}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-slate-500 dark:text-slate-400">
                            {fmt(m.inizioAnno)}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                            {fmt(m.entrate)}
                          </td>
                          <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-red-700 dark:text-red-400">
                            {fmt(m.uscite)}
                          </td>
                          <td
                            className={`px-2 py-1.5 text-right font-semibold tabular-nums whitespace-nowrap ${
                              m.totale >= 0 ? "text-slate-900 dark:text-white" : "text-red-600 dark:text-red-400"
                            }`}
                          >
                            {fmt(m.totale)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-slate-50 dark:bg-slate-900/50 font-bold text-slate-800 dark:text-slate-100 border-t border-slate-200 dark:border-slate-700">
                      <tr>
                        <td className="px-2.5 py-1.5">Totale Cassa</td>
                        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                          {fmt(b.inizioAnno.totale)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-emerald-700 dark:text-emerald-400">
                          {fmt(b.entrate)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-red-700 dark:text-red-400">
                          {fmt(b.uscite)}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                          {fmt(b.cassa)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </article>
            )
          })}
        </div>
      </section>

      {/* Modale bloccante errore filtri/refresh */}
      {blockingError && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="report-stato-branche-error-title"
            className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-md border border-red-200 dark:border-red-800 overflow-hidden"
          >
            <div className="px-5 py-3.5 bg-red-50 dark:bg-red-900/30 border-b border-red-100 dark:border-red-800 flex items-center gap-2.5">
              <span className="text-lg">⚠️</span>
              <h2
                id="report-stato-branche-error-title"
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
