export const BIENNIO_SESSION_KEY = "biennio_report_dettaglio"

export type ReportDettaglioDim = "-" | "DATA" | "DESCRIZIONE" | "FONDO" | "MODALITA"

export const ALL_REPORT_DIMS: Exclude<ReportDettaglioDim, "-">[] = [
  "DATA",
  "DESCRIZIONE",
  "FONDO",
  "MODALITA",
]

export const DIM_LABELS: Record<Exclude<ReportDettaglioDim, "-">, string> = {
  DATA: "DATA",
  DESCRIZIONE: "DESCRIZIONE",
  FONDO: "FONDO",
  MODALITA: "MODALITA'",
}

export const SENZA_VALORE = "(non specificato)"

export interface ReportDettaglioRiga {
  branca: string
  data: string
  inOut: string
  modalita: string
  fondo: string
  note: string
  importo: number
}

export interface Biennio {
  anno1: number
  anno2: number
  minDate: string
  maxDate: string
  serialized: string
}

function buildBiennio(anno1: number, anno2: number): Biennio | null {
  if (!Number.isInteger(anno1) || !Number.isInteger(anno2)) return null
  if (anno1 < 1900 || anno2 > 2099) return null
  if (anno2 < anno1 || anno2 - anno1 > 5) return null
  return {
    anno1,
    anno2,
    minDate: `${anno1}-01-01`,
    maxDate: `${anno2}-12-31`,
    serialized: `${anno1}-${anno2}`,
  }
}

/** Estrae il biennio (es. 2026-2027) dal nome del file bilancio; restituisce null se non ricavabile o invalido. */
export function parseBiennioFromFileName(fileName: string): Biennio | null {
  if (!fileName || typeof fileName !== "string") return null
  const text = fileName.trim()
  if (!text) return null

  // 1. Coppia esplicita a 4 cifre: "2026-2027", "2026/2027", "2026 2027", "2026_2027"
  const pair4 = /(?<!\d)((?:19|20)\d{2})\s*[-/_\s]\s*((?:19|20)\d{2})(?!\d)/.exec(text)
  if (pair4) {
    return buildBiennio(Number(pair4[1]), Number(pair4[2]))
  }

  // 2. Coppia compatta 4+2 cifre: "2026-27", "2026/27"
  const pair2 = /(?<!\d)((?:19|20)\d{2})\s*[-/_]\s*(\d{2})(?!\d)/.exec(text)
  if (pair2) {
    const a1 = Number(pair2[1])
    const a2 = Math.floor(a1 / 100) * 100 + Number(pair2[2])
    return buildBiennio(a1, a2)
  }

  // 3. Fallback su almeno due anni a 4 cifre separati da testo (es. "Bilancio 2026 e 2027")
  const years = [...text.matchAll(/(?<!\d)((?:19|20)\d{2})(?!\d)/g)].map(m => Number(m[1]))
  for (let i = 0; i < years.length - 1; i++) {
    const candidate = buildBiennio(years[i], years[i + 1])
    if (candidate) return candidate
  }

  return null
}

/** Aggiorna la variabile temporanea di sessione `biennio_report_dettaglio`. */
export function syncBiennioSessionStorage(biennio: Biennio | null): void {
  if (typeof window === "undefined") return
  try {
    if (biennio) {
      window.sessionStorage.setItem(BIENNIO_SESSION_KEY, biennio.serialized)
    } else {
      window.sessionStorage.removeItem(BIENNIO_SESSION_KEY)
    }
  } catch {
    // sessionStorage può non essere disponibile
  }
}

function buildValidISO(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const dt = new Date(Date.UTC(year, month - 1, day))
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

export function isValidISODate(iso: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || "").trim())
  if (!m) return false
  return buildValidISO(Number(m[1]), Number(m[2]), Number(m[3])) !== null
}

/** Converte una data da foglio Google Sheets (YYYY-MM-DD, DD/MM/YYYY, D/M/YYYY) in ISO YYYY-MM-DD. */
export function parseMovimentoDateISO(raw: string): string | null {
  const text = (raw || "").trim()
  if (!text) return null

  const isoLike = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(text)
  if (isoLike) {
    return buildValidISO(Number(isoLike[1]), Number(isoLike[2]), Number(isoLike[3]))
  }

  const itLike = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(text)
  if (itLike) {
    return buildValidISO(Number(itLike[3]), Number(itLike[2]), Number(itLike[1]))
  }

  return null
}

export function formatISOToItalian(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((iso || "").trim())
  if (!m) return iso
  return `${m[3]}/${m[2]}/${m[1]}`
}

export function validateReportRefreshFilters(input: {
  fileName: string
  biennio: Biennio | null
  dataDa: string
  dataA: string
  dataDaInvalid?: boolean
  dataAInvalid?: boolean
}):
  | { ok: true; effectiveFrom: string; effectiveTo: string }
  | { ok: false; error: string } {
  const { fileName, biennio, dataDa, dataA, dataDaInvalid, dataAInvalid } = input

  if (!biennio) {
    return {
      ok: false,
      error: `Impossibile ricavare il biennio di competenza dal nome del file "${fileName || "(sconosciuto)"}". Verifica che il file contenga i due anni (es. 2026-2027).`,
    }
  }

  if (dataDaInvalid || (dataDa !== "" && !isValidISODate(dataDa))) {
    return {
      ok: false,
      error: "La data inserita in \"Data da\" non è valida.",
    }
  }

  if (dataAInvalid || (dataA !== "" && !isValidISODate(dataA))) {
    return {
      ok: false,
      error: "La data inserita in \"Data a\" non è valida.",
    }
  }

  const rangeLabel = `${formatISOToItalian(biennio.minDate)} – ${formatISOToItalian(biennio.maxDate)}`

  if (dataDa !== "" && (dataDa < biennio.minDate || dataDa > biennio.maxDate)) {
    return {
      ok: false,
      error: `"Data da" (${formatISOToItalian(dataDa)}) è fuori dal biennio di competenza del file (${rangeLabel}).`,
    }
  }

  if (dataA !== "" && (dataA < biennio.minDate || dataA > biennio.maxDate)) {
    return {
      ok: false,
      error: `"Data a" (${formatISOToItalian(dataA)}) è fuori dal biennio di competenza del file (${rangeLabel}).`,
    }
  }

  const effectiveFrom = dataDa || biennio.minDate
  const effectiveTo = dataA || biennio.maxDate

  if (effectiveFrom > effectiveTo) {
    return {
      ok: false,
      error: `Intervallo date non valido: "Data da" (${formatISOToItalian(effectiveFrom)}) non può essere successiva a "Data a" (${formatISOToItalian(effectiveTo)}).`,
    }
  }

  return { ok: true, effectiveFrom, effectiveTo }
}

export function filterRigheByDateRange(
  righe: ReportDettaglioRiga[],
  appliedDataDa: string,
  appliedDataA: string,
  appliedBiennio: Biennio | null
): ReportDettaglioRiga[] {
  const effectiveFrom = appliedDataDa || appliedBiennio?.minDate || ""
  const effectiveTo = appliedDataA || appliedBiennio?.maxDate || ""
  const hasExplicitFilter = appliedDataDa !== "" || appliedDataA !== ""

  return righe.filter(r => {
    const iso = parseMovimentoDateISO(r.data)
    if (!iso) return !hasExplicitFilter
    if (effectiveFrom && iso < effectiveFrom) return false
    if (effectiveTo && iso > effectiveTo) return false
    return true
  })
}

export interface GruppoDimensione {
  key: string
  label: string
  sortKey: string
  rs: ReportDettaglioRiga[]
  tot: number
}

export function sommaImporti(rs: ReportDettaglioRiga[]): number {
  return rs.reduce((s, r) => s + r.importo, 0)
}

export function raggruppaPerDimensione(
  righe: ReportDettaglioRiga[],
  dim: Exclude<ReportDettaglioDim, "-">
): GruppoDimensione[] {
  const groups = new Map<string, { label: string; sortKey: string; isEmpty: boolean; rs: ReportDettaglioRiga[] }>()

  for (const r of righe) {
    let key: string
    let label: string
    let sortKey: string
    let isEmpty = false

    if (dim === "DATA") {
      const iso = parseMovimentoDateISO(r.data)
      if (iso) {
        key = iso
        label = formatISOToItalian(iso)
        sortKey = iso
      } else {
        key = "__SENZA_DATA__"
        label = SENZA_VALORE
        sortKey = "9999-99-99"
        isEmpty = true
      }
    } else {
      const raw = dim === "FONDO" ? r.fondo : dim === "MODALITA" ? r.modalita : r.note
      const trimmed = (raw || "").trim()
      if (!trimmed) {
        key = "__SENZA_VALORE__"
        label = SENZA_VALORE
        sortKey = SENZA_VALORE
        isEmpty = true
      } else {
        key = trimmed
        label = trimmed
        sortKey = trimmed
      }
    }

    const existing = groups.get(key)
    if (existing) {
      existing.rs.push(r)
    } else {
      groups.set(key, { label, sortKey, isEmpty, rs: [r] })
    }
  }

  return [...groups.entries()]
    .map(([key, g]) => ({
      key,
      label: g.label,
      sortKey: g.sortKey,
      isEmpty: g.isEmpty,
      rs: g.rs,
      tot: sommaImporti(g.rs),
    }))
    .sort((a, b) => {
      if (a.isEmpty !== b.isEmpty) return a.isEmpty ? 1 : -1
      if (dim === "DATA") return a.sortKey.localeCompare(b.sortKey)
      return a.label.localeCompare(b.label, "it", { sensitivity: "base" })
    })
    .map(({ key, label, sortKey, rs, tot }) => ({ key, label, sortKey, rs, tot }))
}
