import { BRANCHE, Branca } from "@/types"
import { ReportRiga, SENZA_VALORE } from "./report-prima-nota"

export const BIENNIO_STATO_BRANCHE_KEY = "biennio_report_stato_branche"

export interface SaldoInizioBranca {
  carta: number
  contanti: number
  totale: number
}

export interface RimanenzeInizioAnno {
  disponibile: boolean
  perBranca: Record<Branca, SaldoInizioBranca>
  altro: SaldoInizioBranca
  totale: SaldoInizioBranca
}

export interface RigaMetodoPagamento {
  metodo: string
  inizioAnno: number
  entrate: number
  uscite: number
  totale: number
}

export interface RiepilogoBranca {
  branca: Branca
  presente: boolean
  numeroMovimenti: number
  inizioAnno: SaldoInizioBranca
  entrate: number
  uscite: number
  flusso: number
  cassa: number
  metodi: RigaMetodoPagamento[]
}

export interface StatoBrancheSummary {
  totaleComplessivo: {
    numeroMovimenti: number
    inizioAnno: SaldoInizioBranca
    entrate: number
    uscite: number
    flusso: number
    cassa: number
    metodi: RigaMetodoPagamento[]
  }
  branche: RiepilogoBranca[]
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}

function emptySaldo(): SaldoInizioBranca {
  return { carta: 0, contanti: 0, totale: 0 }
}

export function createEmptyRimanenze(disponibile = false): RimanenzeInizioAnno {
  const perBranca = {} as Record<Branca, SaldoInizioBranca>
  for (const b of BRANCHE) {
    perBranca[b] = emptySaldo()
  }
  return {
    disponibile,
    perBranca,
    altro: emptySaldo(),
    totale: emptySaldo(),
  }
}

export function parseImportoSheet(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? round2(raw) : 0
  }
  if (typeof raw !== "string") return 0
  let s = raw.replace(/[€$\s]/g, "")
  if (!s) return 0
  if (s.includes(",") && s.includes(".")) {
    // Es. "1.234,50" (IT) vs "1,234.50" (US)
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) {
      s = s.replace(/\./g, "").replace(",", ".")
    } else {
      s = s.replace(/,/g, "")
    }
  } else if (s.includes(",")) {
    s = s.replace(",", ".")
  }
  const n = parseFloat(s)
  return Number.isFinite(n) ? round2(n) : 0
}

function normalizeHeaderText(raw: unknown): string {
  return String(raw ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
}

type RimanenzeTarget = Branca | "altro"

const HEADER_TARGET_MAP: Record<string, RimanenzeTarget> = {
  lc: "LC",
  "branca lc": "LC",
  branco: "LC",
  cda: "CdA",
  "branca lc - cda": "CdA",
  "lc - cda": "CdA",
  "lc cda": "CdA",
  eg: "EG",
  reparto: "EG",
  "esploratori e guide": "EG",
  novi: "Novi",
  noviziato: "Novi",
  clan: "Clan",
  coca: "CoCa",
  "comunita capi": "CoCa",
  gruppo: "Gruppo",
  "cassa gruppo": "Gruppo",
  altro: "altro",
}

function matchHeaderTarget(raw: unknown): RimanenzeTarget | null {
  const norm = normalizeHeaderText(raw)
  if (!norm) return null
  const withoutPrefix = norm.replace(/^rimanenze\s+/, "").trim()
  return HEADER_TARGET_MAP[norm] ?? HEADER_TARGET_MAP[withoutPrefix] ?? null
}

/**
 * Legge la tabella delle rimanenze di inizio anno dallo sheet "Controllo" (righe 2-5):
 * riga 2: "Rimanenze <branca>" (o "Gruppo"/"Altro")
 * riga 3: saldo Carta
 * riga 4: saldo Contanti
 * riga 5: totale per branca
 */
export function parseRimanenzeControlloRows(rows: unknown[][]): RimanenzeInizioAnno {
  if (!Array.isArray(rows) || rows.length === 0) {
    return createEmptyRimanenze(false)
  }

  // Trova la riga delle intestazioni (tipicamente riga 2 -> indice 1) con più colonne riconosciute
  let bestRowIdx = -1
  let bestMatches: { colIdx: number; target: RimanenzeTarget }[] = []

  const maxScanRow = Math.min(rows.length - 1, 4)
  for (let r = 0; r <= maxScanRow; r++) {
    const row = rows[r] || []
    const matches: { colIdx: number; target: RimanenzeTarget }[] = []
    for (let c = 0; c < row.length; c++) {
      const target = matchHeaderTarget(row[c])
      if (target) matches.push({ colIdx: c, target })
    }
    if (matches.length > bestMatches.length) {
      bestMatches = matches
      bestRowIdx = r
    }
  }

  if (bestRowIdx === -1 || bestMatches.length === 0) {
    return createEmptyRimanenze(false)
  }

  const out = createEmptyRimanenze(true)
  const subRows = rows.slice(bestRowIdx + 1, bestRowIdx + 4)

  for (const { colIdx, target } of bestMatches) {
    let carta = 0
    let contanti = 0
    let totCell: number | null = null

    for (const row of subRows) {
      if (!row) continue
      const label = normalizeHeaderText(row[colIdx])
      const fallbackLabelA = normalizeHeaderText(row[0])

      if (label.includes("carta")) {
        carta = parseImportoSheet(row[colIdx + 1])
      } else if (label.includes("contant")) {
        contanti = parseImportoSheet(row[colIdx + 1])
      } else if (label === "tot" || label.startsWith("tot ")) {
        if (row[colIdx + 1] !== undefined && String(row[colIdx + 1] ?? "").trim() !== "") {
          totCell = parseImportoSheet(row[colIdx + 1])
        }
      } else if (!label && colIdx > 0) {
        if (fallbackLabelA.includes("carta")) carta = parseImportoSheet(row[colIdx])
        else if (fallbackLabelA.includes("contant")) contanti = parseImportoSheet(row[colIdx])
        else if (fallbackLabelA === "tot" || fallbackLabelA.startsWith("tot ")) {
          if (row[colIdx] !== undefined && String(row[colIdx] ?? "").trim() !== "") {
            totCell = parseImportoSheet(row[colIdx])
          }
        }
      }
    }

    const saldo: SaldoInizioBranca = {
      carta: round2(carta),
      contanti: round2(contanti),
      totale: round2(totCell ?? carta + contanti),
    }

    if (target === "altro") {
      out.altro = saldo
    } else {
      out.perBranca[target] = saldo
    }
  }

  let totCarta = out.altro.carta
  let totContanti = out.altro.contanti
  let totComplessivo = out.altro.totale
  for (const b of BRANCHE) {
    totCarta += out.perBranca[b].carta
    totContanti += out.perBranca[b].contanti
    totComplessivo += out.perBranca[b].totale
  }
  out.totale = {
    carta: round2(totCarta),
    contanti: round2(totContanti),
    totale: round2(totComplessivo),
  }

  return out
}

function normalizeMetodo(raw: string): string {
  const t = (raw || "").trim()
  if (!t || t === "-" || t === "—") return SENZA_VALORE
  return t
}

function sortMetodi(rows: RigaMetodoPagamento[]): RigaMetodoPagamento[] {
  return [...rows].sort((a, b) => {
    const aEmpty = a.metodo === SENZA_VALORE
    const bEmpty = b.metodo === SENZA_VALORE
    if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
    return a.metodo.localeCompare(b.metodo, "it", { sensitivity: "base" })
  })
}

export function calcolaStatoBranche(params: {
  righe: ReportRiga[]
  branchePresenti: string[]
  rimanenze: RimanenzeInizioAnno
}): StatoBrancheSummary {
  const { righe, branchePresenti, rimanenze } = params
  const presentiSet = new Set(branchePresenti)

  const brancheSummary: RiepilogoBranca[] = []
  const totalMethodsMap = new Map<string, { inizioAnno: number; entrate: number; uscite: number }>()

  const ensureTotalMethod = (metodo: string) => {
    let entry = totalMethodsMap.get(metodo)
    if (!entry) {
      entry = { inizioAnno: 0, entrate: 0, uscite: 0 }
      totalMethodsMap.set(metodo, entry)
    }
    return entry
  }

  let sumMovs = 0
  let sumEntrate = 0
  let sumUscite = 0

  for (const branca of BRANCHE) {
    const presente = presentiSet.has(branca)
    const rim = rimanenze.perBranca[branca] ?? emptySaldo()
    const rowsBranca = righe.filter(r => r.branca === branca)

    const methodsMap = new Map<string, { inizioAnno: number; entrate: number; uscite: number }>()
    const ensureMethod = (metodo: string) => {
      let entry = methodsMap.get(metodo)
      if (!entry) {
        entry = { inizioAnno: 0, entrate: 0, uscite: 0 }
        methodsMap.set(metodo, entry)
      }
      return entry
    }

    if (presente || rim.carta !== 0 || rim.contanti !== 0) {
      ensureMethod("Carta").inizioAnno = rim.carta
      ensureMethod("Contanti").inizioAnno = rim.contanti
      ensureTotalMethod("Carta").inizioAnno = round2(ensureTotalMethod("Carta").inizioAnno + rim.carta)
      ensureTotalMethod("Contanti").inizioAnno = round2(ensureTotalMethod("Contanti").inizioAnno + rim.contanti)
    }

    let entrate = 0
    let uscite = 0

    for (const r of rowsBranca) {
      const io = (r.inOut || "").trim().toLowerCase()
      if (io !== "entrata" && io !== "uscita") continue
      const metodo = normalizeMetodo(r.modalita)
      const mEntry = ensureMethod(metodo)
      const tEntry = ensureTotalMethod(metodo)

      if (io === "entrata") {
        entrate += r.importo
        mEntry.entrate += r.importo
        tEntry.entrate += r.importo
      } else {
        uscite += r.importo
        mEntry.uscite += r.importo
        tEntry.uscite += r.importo
      }
    }

    entrate = round2(entrate)
    uscite = round2(uscite)
    const flusso = round2(entrate - uscite)
    const cassa = round2(flusso + rim.totale)

    const metodi = sortMetodi(
      [...methodsMap.entries()].map(([metodo, m]) => ({
        metodo,
        inizioAnno: round2(m.inizioAnno),
        entrate: round2(m.entrate),
        uscite: round2(m.uscite),
        totale: round2(m.inizioAnno + m.entrate - m.uscite),
      }))
    )

    sumMovs += rowsBranca.length
    sumEntrate += entrate
    sumUscite += uscite

    brancheSummary.push({
      branca,
      presente,
      numeroMovimenti: rowsBranca.length,
      inizioAnno: rim,
      entrate,
      uscite,
      flusso,
      cassa,
      metodi,
    })
  }

  // Eventuale residuo "Altro" dal foglio Controllo
  if (rimanenze.altro.carta !== 0 || rimanenze.altro.contanti !== 0) {
    ensureTotalMethod("Carta").inizioAnno = round2(
      ensureTotalMethod("Carta").inizioAnno + rimanenze.altro.carta
    )
    ensureTotalMethod("Contanti").inizioAnno = round2(
      ensureTotalMethod("Contanti").inizioAnno + rimanenze.altro.contanti
    )
  }

  sumEntrate = round2(sumEntrate)
  sumUscite = round2(sumUscite)
  const totalFlusso = round2(sumEntrate - sumUscite)
  const totalCassa = round2(totalFlusso + rimanenze.totale.totale)

  const totalMetodi = sortMetodi(
    [...totalMethodsMap.entries()].map(([metodo, m]) => ({
      metodo,
      inizioAnno: round2(m.inizioAnno),
      entrate: round2(m.entrate),
      uscite: round2(m.uscite),
      totale: round2(m.inizioAnno + m.entrate - m.uscite),
    }))
  )

  return {
    totaleComplessivo: {
      numeroMovimenti: sumMovs,
      inizioAnno: rimanenze.totale,
      entrate: sumEntrate,
      uscite: sumUscite,
      flusso: totalFlusso,
      cassa: totalCassa,
      metodi: totalMetodi,
    },
    branche: brancheSummary,
  }
}
