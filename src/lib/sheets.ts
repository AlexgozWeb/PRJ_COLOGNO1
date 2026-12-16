import { getSheetsClient } from "./google-auth"
import { Movimento, MovimentoStorico, Branca, BRANCA_CODICE } from "@/types"
import { formatGirocontoCodice, parseGirocontoCodice, getContropartita, isSameGiroconto, GirocontoRef } from "./giroconto"
import { createEmptyRimanenze, parseRimanenzeControlloRows, RimanenzeInizioAnno } from "./report-stato-branche"


function parseImporto(raw: string): number {
  if (!raw) return 0
  let s = raw.replace(/[€$\s]/g, "")
  if (s.includes(",") && s.includes(".")) {
    // es. "2,000.00" → virgola = migliaia, punto = decimale
    s = s.replace(/,/g, "")
  } else if (s.includes(",")) {
    // es. "15,00" → virgola = decimale (formato italiano)
    s = s.replace(",", ".")
  }
  const n = parseFloat(s)
  return isNaN(n) ? 0 : n
}

/** Un testo che inizia con = + - @ verrebbe interpretato da Sheets come formula: l'apice lo rende testo semplice. */
function safeText<T>(v: T): T | string {
  if (typeof v === "string" && v !== "-" && /^[=+\-@\t\r]/.test(v)) return `'${v}`
  return v
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ValidationError"
  }
}

const MAX_TESTO = 2000

/** Controlla i campi di una nota ricevuti dal client; solleva ValidationError se non validi. */
export function validaDatiMovimento(d: Record<string, unknown>): void {
  for (const k of ["inOut", "modalita", "fondo", "codice", "note"]) {
    const v = d[k]
    if (v == null) continue
    if (typeof v !== "string") throw new ValidationError(`Campo "${k}" non valido`)
    if (v.length > MAX_TESTO) throw new ValidationError(`Campo "${k}" troppo lungo (max ${MAX_TESTO} caratteri)`)
  }

  const data = d.data
  if (data != null && data !== "") {
    const m = typeof data === "string" ? /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(data) : null
    const giorno = m ? Number(m[1]) : 0
    const mese = m ? Number(m[2]) : 0
    const anno = m ? Number(m[3]) : 0
    const dt = new Date(Date.UTC(anno, mese - 1, giorno))
    if (!m || dt.getUTCFullYear() !== anno || dt.getUTCMonth() !== mese - 1 || dt.getUTCDate() !== giorno)
      throw new ValidationError("Data non valida (formato gg/mm/aaaa)")
  }

  const importo = d.importo
  if (importo != null && (typeof importo !== "number" || !Number.isFinite(importo)))
    throw new ValidationError("Importo non valido")
}

function isDataRow(row: string[]): boolean {
  const dateCell = row[1] || ""
  // Esclude righe vuote e righe intestazione (dove la cella data contiene testo non-data)
  if (!dateCell || dateCell.toLowerCase() === "data") return false
  // Almeno un campo significativo deve essere valorizzato
  return !!(row[1] || row[7] || row[5])
}

function rowToMovimento(row: string[], sheetRowIndex: number): Movimento {
  return {
    id: sheetRowIndex + 1, // riga 1-based nel foglio (sheetRowIndex è 0-based dall'inizio lettura A1)
    numero: Number(row[0]) || 0,
    data: row[1] || "",
    inOut: row[2] || "",
    modalita: row[3] || "",
    fondo: row[4] || "",
    importo: parseImporto(row[5]),
    codice: row[6] || "",
    note: row[7] || "",
    status: row[8] || "",
    idNota: row[9] || "",
    allegati: (row[10] || "").trim().toUpperCase() === "TRUE",
    modificatoDa: row[11] || "",
    modificatoIl: row[12] || "",
    creatoDa: row[13] || "",
    creatoIl: row[14] || "",
  }
}

function userName(email: string): string {
  return email
}

function todayIt(): string {
  return new Date().toLocaleString("it-IT", {
    timeZone: "Europe/Rome", day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).replace(",", "")
}

// L'ID è il massimo della stessa branca tra note presenti e storico, più 1
function generateIdNota(branca: Branca, existing: Movimento[], archivedIds: string[]): string {
  const prefix = BRANCA_CODICE[branca]
  const nums = [...existing.map(m => m.idNota), ...archivedIds]
    .map(id => (id?.startsWith(prefix) ? parseInt(id.slice(prefix.length)) || 0 : 0))
  const max = Math.max(0, ...nums)
  return `${prefix}${String(max + 1).padStart(3, "0")}`
}

const STORICO_TITLE = "storico cancellazioni"
const STORICO_FIRST_ROW = 4

async function getStoricoTitle(spreadsheetId: string): Promise<string> {
  const sheets = getSheetsClient()
  const res = await sheets.spreadsheets.get({ spreadsheetId, fields: "properties.title,sheets.properties.title" })
  const title = (res.data.sheets || []).map(s => s.properties?.title || "").find(t => t.trim().toLowerCase() === STORICO_TITLE)
  if (!title) throw new Error(`Per il file "${res.data.properties?.title || spreadsheetId}" la cancellazione non è prevista (manca il foglio "Storico Cancellazioni"). Nota non eliminata.`)
  return title
}

// ID nota già archiviati: servono perché un ID cancellato non venga riassegnato a una nuova nota
async function getArchivedIdNota(spreadsheetId: string): Promise<string[]> {
  try {
    const title = await getStoricoTitle(spreadsheetId)
    const res = await getSheetsClient().spreadsheets.values.get({ spreadsheetId, range: `'${title}'!J${STORICO_FIRST_ROW}:J` })
    return ((res.data.values || []) as string[][]).map(r => (r[0] || "").trim()).filter(Boolean)
  } catch {
    return []
  }
}

// Copia la nota (valori grezzi di B:H e J:O) nello storico, con branca, autore e data della cancellazione
async function archiviaNota(spreadsheetId: string, branca: Branca, rowNumber: number, userEmail: string): Promise<void> {
  const sheets = getSheetsClient()
  const title = await getStoricoTitle(spreadsheetId)

  const src = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${branca}!B${rowNumber}:O${rowNumber}`,
    valueRenderOption: "UNFORMATTED_VALUE",
  })
  const row = ((src.data.values?.[0]) || []) as unknown[]
  if (row.every(c => c === "" || c == null)) return
  const cell = (i: number) => safeText(row[i] ?? "")

  // Le righe dello storico sono preformattate: si cerca la prima libera in B/J invece di usare append
  const used = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${title}'!B${STORICO_FIRST_ROW}:J` })
  const usedRows = (used.data.values || []) as string[][]
  let last = 0
  usedRows.forEach((r, i) => { if (r.some(c => String(c ?? "").trim() !== "")) last = i + 1 })
  const target = STORICO_FIRST_ROW + last

  // B:H dati, I branca, J:O (ID_NOTA, Allegati, audit), P cancellato da, Q cancellato il
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${title}'!B${target}:Q${target}`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [[
        cell(0), cell(1), cell(2), cell(3), cell(4), cell(5), cell(6),
        branca,
        cell(8), cell(9), cell(10), cell(11), cell(12), cell(13),
        userName(userEmail), todayIt(),
      ]],
    },
  })
}

// Elenco delle branche con un foglio nel file; se la lettura fallisce le considera tutte presenti
export async function getBrancheDisponibili(spreadsheetId: string, branche: Branca[]): Promise<Set<Branca>> {
  try {
    const sheets = getSheetsClient()
    const res = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" })
    const titles = new Set((res.data.sheets || []).map(s => (s.properties?.title || "").trim().toLowerCase()))
    return new Set(branche.filter(b => titles.has(b.toLowerCase())))
  } catch {
    return new Set(branche)
  }
}

// Legge la situazione di inizio anno (Rimanenze per branca e metodo) dal foglio "Controllo" (righe 2-5)
export async function getRimanenzeInizioAnno(spreadsheetId: string): Promise<RimanenzeInizioAnno> {
  try {
    const sheets = getSheetsClient()
    const meta = await sheets.spreadsheets.get({ spreadsheetId, fields: "sheets.properties.title" })
    const title = (meta.data.sheets || [])
      .map(s => s.properties?.title || "")
      .find(t => t.trim().toLowerCase() === "controllo")
    if (!title) return createEmptyRimanenze(false)

    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${title}'!A1:AC6`,
      valueRenderOption: "UNFORMATTED_VALUE",
    })
    return parseRimanenzeControlloRows((res.data.values || []) as unknown[][])
  } catch {
    return createEmptyRimanenze(false)
  }
}

export async function hasStorico(spreadsheetId: string): Promise<boolean> {
  try {
    await getStoricoTitle(spreadsheetId)
    return true
  } catch {
    return false
  }
}

export async function getStorico(spreadsheetId: string): Promise<MovimentoStorico[]> {
  const title = await getStoricoTitle(spreadsheetId)
  const response = await getSheetsClient().spreadsheets.values.get({
    spreadsheetId,
    range: `'${title}'!A1:Q`,
  })
  const rows = (response.data.values || []) as string[][]
  return rows
    .map((row, index) => ({ row, sheetRow: index + 1 }))
    .filter(({ row }) => isDataRow(row))
    .map(({ row, sheetRow }) => ({
      ...rowToMovimento(row, sheetRow - 1),
      status: "",
      branca: (row[8] || "").trim(),
      cancellatoDa: row[15] || "",
      cancellatoIl: row[16] || "",
    }))
}

// Cancellazione definitiva di una riga dello storico: le righe sotto scorrono in su su B:Q, l'ultima viene svuotata
export async function deleteStoricoRow(spreadsheetId: string, rowNumber: number, expectedIdNota: string): Promise<void> {
  const sheets = getSheetsClient()
  const title = await getStoricoTitle(spreadsheetId)

  const check = await sheets.spreadsheets.values.get({ spreadsheetId, range: `'${title}'!J${rowNumber}` })
  const current = (check.data.values?.[0]?.[0] ?? "").toString().trim()
  if (current !== expectedIdNota) throw new StaleRowError()

  const rows = await getStorico(spreadsheetId)
  const last = Math.max(rows.length > 0 ? rows[rows.length - 1].id : rowNumber, rowNumber)

  let below: unknown[][] = []
  if (last > rowNumber) {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${title}'!B${rowNumber + 1}:Q${last}`,
      valueRenderOption: "UNFORMATTED_VALUE",
    })
    below = (res.data.values || []) as unknown[][]
  }

  const block: unknown[][] = []
  for (let i = 0; i <= last - rowNumber; i++) {
    const src = below[i]
    block.push(Array.from({ length: 16 }, (_, c) => safeText(src?.[c] ?? "")))
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${title}'!B${rowNumber}:Q${last}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: block },
  })
}

export async function getMovimenti(spreadsheetId: string, branca: Branca): Promise<Movimento[]> {
  const sheets = getSheetsClient()
  const response = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${branca}!A1:O`,
  })
  const rows = (response.data.values || []) as string[][]
  return rows
    .map((row, index) => ({ row, sheetRow: index + 1 }))
    .filter(({ row }) => isDataRow(row))
    .map(({ row, sheetRow }) => rowToMovimento(row, sheetRow - 1))
}

export async function addMovimento(
  spreadsheetId: string,
  branca: Branca,
  data: Pick<Movimento, "data" | "inOut" | "modalita" | "fondo" | "importo" | "codice" | "note">,
  userEmail: string
): Promise<{ idNota: string }> {
  const sheets = getSheetsClient()
  const existing = await getMovimenti(spreadsheetId, branca)
  const nextNum = existing.length + 1
  const idNota = generateIdNota(branca, existing, await getArchivedIdNota(spreadsheetId))

  const lastId = existing.length > 0 ? existing[existing.length - 1].id : 3
  const targetRow = lastId + 1

  // Scrivi A:H (dati) e J (ID_NOTA) in un colpo solo, lasciando I (Status, formula) intatta
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [
        {
          range: `${branca}!A${targetRow}:H${targetRow}`,
          values: [[
            nextNum,
            safeText(data.data),
            safeText(data.inOut),
            safeText(data.modalita),
            safeText(data.fondo),
            data.importo,
            safeText(data.codice),
            safeText(data.note),
          ]],
        },
        {
          range: `${branca}!J${targetRow}`,
          values: [[idNota]],
        },
        {
          range: `${branca}!L${targetRow}:O${targetRow}`,
          values: [["-", "-", userName(userEmail), todayIt()]],
        },
      ],
    },
  })

  return { idNota }
}

export async function setAllegatiFlag(
  spreadsheetId: string,
  branca: Branca,
  idNota: string,
  hasAllegati: boolean
): Promise<void> {
  const movimenti = await getMovimenti(spreadsheetId, branca)
  const movimento = movimenti.find(m => m.idNota === idNota)
  if (!movimento || movimento.allegati === hasAllegati) return

  const sheets = getSheetsClient()
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${branca}!K${movimento.id}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [[hasAllegati]] },
  })
}

export async function updateMovimento(
  spreadsheetId: string,
  branca: Branca,
  rowNumber: number,
  data: Partial<Pick<Movimento, "data" | "inOut" | "modalita" | "fondo" | "importo" | "codice" | "note">>,
  userEmail: string
): Promise<void> {
  const sheets = getSheetsClient()
  // Aggiorna B:H (dati) e L:M (Modificato da/il); lascia intatte I (formula), J (ID_NOTA), K, N, O
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [
        {
          range: `${branca}!B${rowNumber}:H${rowNumber}`,
          values: [[
            safeText(data.data ?? ""),
            safeText(data.inOut ?? ""),
            safeText(data.modalita ?? ""),
            safeText(data.fondo ?? ""),
            data.importo ?? 0,
            safeText(data.codice ?? ""),
            safeText(data.note ?? ""),
          ]],
        },
        {
          range: `${branca}!L${rowNumber}:M${rowNumber}`,
          values: [[userName(userEmail), todayIt()]],
        },
      ],
    },
  })
}

async function prepareDeleteShiftRanges(
  spreadsheetId: string,
  branca: Branca,
  rowNumber: number,
  movimenti: Movimento[]
): Promise<{ range: string; values: unknown[][] }[]> {
  const sheets = getSheetsClient()
  const lastDataRow = movimenti.length > 0 ? movimenti[movimenti.length - 1].id : rowNumber
  const last = Math.max(lastDataRow, rowNumber)

  // Valori grezzi di B:O dalla riga successiva a quella eliminata fino all'ultima nota
  let below: unknown[][] = []
  if (last > rowNumber) {
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${branca}!B${rowNumber + 1}:O${last}`,
      valueRenderOption: "UNFORMATTED_VALUE",
    })
    below = (res.data.values || []) as unknown[][]
  }

  // Colonne B:O → B:H (dati) e J:O (ID_NOTA, Allegati, audit); I (Status, formula) non viene toccata
  const cell = (row: unknown[] | undefined, i: number) => safeText(row?.[i] ?? "")
  const count = last - rowNumber + 1
  const dataBlock: unknown[][] = []
  const idBlock: unknown[][] = []
  for (let i = 0; i < count; i++) {
    const src = below[i] // undefined per l'ultima riga: viene svuotata
    dataBlock.push([0, 1, 2, 3, 4, 5, 6].map(c => cell(src, c)))
    idBlock.push([8, 9, 10, 11, 12, 13].map(c => cell(src, c)))
  }

  return [
    { range: `${branca}!B${rowNumber}:H${last}`, values: dataBlock },
    { range: `${branca}!J${rowNumber}:O${last}`, values: idBlock },
  ]
}

export async function deleteMovimento(
  spreadsheetId: string,
  branca: Branca,
  rowNumber: number,
  userEmail: string,
  expectedIdNota?: string
): Promise<void> {
  const sheets = getSheetsClient()

  // La pagina può essere obsoleta: la riga deve ancora contenere la nota attesa
  if (expectedIdNota) {
    const check = await sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${branca}!J${rowNumber}`,
    })
    const current = (check.data.values?.[0]?.[0] ?? "").toString().trim()
    if (current !== expectedIdNota) throw new StaleRowError()
  }

  // Se l'archiviazione fallisce la nota non viene toccata
  await archiviaNota(spreadsheetId, branca, rowNumber, userEmail)

  const movimenti = await getMovimenti(spreadsheetId, branca)
  const ranges = await prepareDeleteShiftRanges(spreadsheetId, branca, rowNumber, movimenti)

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: ranges,
    },
  })
}

export class StaleRowError extends Error {
  constructor() {
    super("Impossibile cancellare la transazione: la posizione delle note è cambiata per un accesso simultaneo di un altro utente. Chiudi la finestra, attendi l'aggiornamento della pagina e riprova.")
    this.name = "StaleRowError"
  }
}

export class GirocontoConflictError extends Error {
  nextIdNotaP: string
  nextIdNotaD: string
  codice: string
  constructor(nextIdNotaP: string, nextIdNotaD: string, codice: string) {
    super("Gli ID Nota proposti sono stati occupati nel frattempo da un altro movimento. Gli ID sono stati aggiornati: controlla e clicca nuovamente su Salva.")
    this.name = "GirocontoConflictError"
    this.nextIdNotaP = nextIdNotaP
    this.nextIdNotaD = nextIdNotaD
    this.codice = codice
  }
}

export class GirocontoNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "GirocontoNotFoundError"
  }
}

/** Restituisce i primi ID Nota liberi per entrambe le branche coinvolte in un giroconto. */
export async function getNextGirocontoIds(
  spreadsheetId: string,
  brancaP: Branca,
  brancaD: Branca
): Promise<{ idNotaP: string; idNotaD: string; codice: string }> {
  const [movP, movD, archived] = await Promise.all([
    getMovimenti(spreadsheetId, brancaP),
    getMovimenti(spreadsheetId, brancaD),
    getArchivedIdNota(spreadsheetId),
  ])
  const idNotaP = generateIdNota(brancaP, movP, archived)
  const idNotaD = generateIdNota(brancaD, movD, archived)
  return {
    idNotaP,
    idNotaD,
    codice: formatGirocontoCodice({ brancaP, idNotaP, brancaD, idNotaD }),
  }
}

/** Registra un giroconto su provenienza e destinazione verificando prima che entrambi gli ID Nota siano ancora liberi. */
export async function addGiroconto(
  spreadsheetId: string,
  params: {
    brancaP: Branca
    brancaD: Branca
    expectedIdNotaP: string
    expectedIdNotaD: string
    data: string
    inOutP: string
    inOutD: string
    modalita: string
    fondo: string
    importo: number
    note: string
  },
  userEmail: string
): Promise<{ idNotaP: string; idNotaD: string; codice: string }> {
  const [movP, movD, archived] = await Promise.all([
    getMovimenti(spreadsheetId, params.brancaP),
    getMovimenti(spreadsheetId, params.brancaD),
    getArchivedIdNota(spreadsheetId),
  ])

  const actualIdNotaP = generateIdNota(params.brancaP, movP, archived)
  const actualIdNotaD = generateIdNota(params.brancaD, movD, archived)
  const codice = formatGirocontoCodice({
    brancaP: params.brancaP,
    idNotaP: actualIdNotaP,
    brancaD: params.brancaD,
    idNotaD: actualIdNotaD,
  })

  if (actualIdNotaP !== params.expectedIdNotaP || actualIdNotaD !== params.expectedIdNotaD) {
    throw new GirocontoConflictError(actualIdNotaP, actualIdNotaD, codice)
  }

  const nextNumP = movP.length + 1
  const targetRowP = (movP.length > 0 ? movP[movP.length - 1].id : 3) + 1
  const nextNumD = movD.length + 1
  const targetRowD = (movD.length > 0 ? movD[movD.length - 1].id : 3) + 1
  const now = todayIt()
  const author = userName(userEmail)

  const sheets = getSheetsClient()
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [
        {
          range: `${params.brancaP}!A${targetRowP}:H${targetRowP}`,
          values: [[
            nextNumP,
            safeText(params.data),
            safeText(params.inOutP),
            safeText(params.modalita),
            safeText(params.fondo),
            params.importo,
            safeText(codice),
            safeText(params.note),
          ]],
        },
        {
          range: `${params.brancaP}!J${targetRowP}`,
          values: [[actualIdNotaP]],
        },
        {
          range: `${params.brancaP}!L${targetRowP}:O${targetRowP}`,
          values: [["-", "-", author, now]],
        },
        {
          range: `${params.brancaD}!A${targetRowD}:H${targetRowD}`,
          values: [[
            nextNumD,
            safeText(params.data),
            safeText(params.inOutD),
            safeText(params.modalita),
            safeText(params.fondo),
            params.importo,
            safeText(codice),
            safeText(params.note),
          ]],
        },
        {
          range: `${params.brancaD}!J${targetRowD}`,
          values: [[actualIdNotaD]],
        },
        {
          range: `${params.brancaD}!L${targetRowD}:O${targetRowD}`,
          values: [["-", "-", author, now]],
        },
      ],
    },
  })

  return { idNotaP: actualIdNotaP, idNotaD: actualIdNotaD, codice }
}

/** Aggiorna Modalità, Fondo, Importo e Note su entrambe le scritture di un giroconto esistente. */
export async function updateGiroconto(
  spreadsheetId: string,
  params: {
    branca: Branca
    rowNumber: number
    expectedIdNota: string
    modalita: string
    fondo: string
    importo: number
    note: string
  },
  userEmail: string
): Promise<{ ref: GirocontoRef; otherBranca: Branca; otherIdNota: string }> {
  const movCurrent = await getMovimenti(spreadsheetId, params.branca)
  const currentRow = movCurrent.find(m => m.id === params.rowNumber)
  if (!currentRow || currentRow.idNota !== params.expectedIdNota) {
    throw new StaleRowError()
  }

  const ref = parseGirocontoCodice(currentRow.codice)
  if (!ref) {
    throw new ValidationError("La nota selezionata non è un giroconto valido")
  }

  const contra = getContropartita(ref, params.branca, currentRow.idNota)
  if (!contra) {
    throw new ValidationError("Codice giroconto non coerente con l'ID della nota")
  }

  const movOther = await getMovimenti(spreadsheetId, contra.otherBranca)
  const otherRow = movOther.find(m => m.idNota === contra.otherIdNota)
  if (!otherRow) {
    throw new GirocontoNotFoundError(
      `Scrittura collegata ${contra.otherIdNota} su ${contra.otherBranca} non trovata: impossibile aggiornare il giroconto.`
    )
  }

  const otherRef = parseGirocontoCodice(otherRow.codice)
  if (!otherRef || !isSameGiroconto(otherRef, ref)) {
    throw new ValidationError("La scrittura collegata non appartiene allo stesso giroconto")
  }

  const now = todayIt()
  const author = userName(userEmail)
  const sheets = getSheetsClient()

  // Aggiorna solo D:F (Modalità, Fondo, Importo), H (Note) e L:M (Modificato da/il) su entrambe le righe
  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [
        {
          range: `${params.branca}!D${currentRow.id}:F${currentRow.id}`,
          values: [[safeText(params.modalita), safeText(params.fondo), params.importo]],
        },
        {
          range: `${params.branca}!H${currentRow.id}`,
          values: [[safeText(params.note)]],
        },
        {
          range: `${params.branca}!L${currentRow.id}:M${currentRow.id}`,
          values: [[author, now]],
        },
        {
          range: `${contra.otherBranca}!D${otherRow.id}:F${otherRow.id}`,
          values: [[safeText(params.modalita), safeText(params.fondo), params.importo]],
        },
        {
          range: `${contra.otherBranca}!H${otherRow.id}`,
          values: [[safeText(params.note)]],
        },
        {
          range: `${contra.otherBranca}!L${otherRow.id}:M${otherRow.id}`,
          values: [[author, now]],
        },
      ],
    },
  })

  return { ref, otherBranca: contra.otherBranca, otherIdNota: contra.otherIdNota }
}

/** Legge il campo Codice (colonna G) di una riga specifica nel foglio della branca. */
export async function getMovimentoCodiceAtRow(
  spreadsheetId: string,
  branca: Branca,
  rowNumber: number
): Promise<string> {
  const sheets = getSheetsClient()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${branca}!G${rowNumber}`,
  })
  return (res.data.values?.[0]?.[0] ?? "").toString().trim()
}

/** Archivia ed elimina entrambe le scritture collegate di un giroconto. */
export async function deleteGiroconto(
  spreadsheetId: string,
  params: {
    branca: Branca
    rowNumber: number
    expectedIdNota: string
  },
  userEmail: string
): Promise<{ ref: GirocontoRef; otherBranca: Branca; otherIdNota: string }> {
  const storicoTitle = await getStoricoTitle(spreadsheetId)

  const movCurrent = await getMovimenti(spreadsheetId, params.branca)
  const currentRow = movCurrent.find(m => m.id === params.rowNumber)
  if (!currentRow || currentRow.idNota !== params.expectedIdNota) {
    throw new StaleRowError()
  }

  const ref = parseGirocontoCodice(currentRow.codice)
  if (!ref) {
    throw new ValidationError("La nota selezionata non è un giroconto valido")
  }

  const contra = getContropartita(ref, params.branca, currentRow.idNota)
  if (!contra) {
    throw new ValidationError("Codice giroconto non coerente con l'ID della nota")
  }

  const movOther = await getMovimenti(spreadsheetId, contra.otherBranca)
  const otherRow = movOther.find(m => m.idNota === contra.otherIdNota)
  if (!otherRow) {
    throw new GirocontoNotFoundError(
      `Scrittura collegata ${contra.otherIdNota} su ${contra.otherBranca} non trovata: impossibile eliminare il giroconto.`
    )
  }

  const otherRef = parseGirocontoCodice(otherRow.codice)
  if (!otherRef || !isSameGiroconto(otherRef, ref)) {
    throw new ValidationError("La scrittura collegata non appartiene allo stesso giroconto")
  }

  const sheets = getSheetsClient()
  const rowP = contra.side === "P" ? currentRow.id : otherRow.id
  const rowD = contra.side === "P" ? otherRow.id : currentRow.id

  // Archivia entrambe le righe nello Storico Cancellazioni (prima di modificare i fogli branca)
  const [srcP, srcD, used] = await Promise.all([
    sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${ref.brancaP}!B${rowP}:O${rowP}`,
      valueRenderOption: "UNFORMATTED_VALUE",
    }),
    sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `${ref.brancaD}!B${rowD}:O${rowD}`,
      valueRenderOption: "UNFORMATTED_VALUE",
    }),
    sheets.spreadsheets.values.get({
      spreadsheetId,
      range: `'${storicoTitle}'!B${STORICO_FIRST_ROW}:J`,
    }),
  ])

  const usedRows = (used.data.values || []) as string[][]
  let lastUsed = 0
  usedRows.forEach((r, i) => {
    if (r.some(c => String(c ?? "").trim() !== "")) lastUsed = i + 1
  })
  const target = STORICO_FIRST_ROW + lastUsed
  const author = userName(userEmail)
  const now = todayIt()

  const buildStoricoRow = (raw: unknown[], branca: Branca): unknown[] => {
    const cell = (i: number) => safeText(raw[i] ?? "")
    return [
      cell(0), cell(1), cell(2), cell(3), cell(4), cell(5), cell(6),
      branca,
      cell(8), cell(9), cell(10), cell(11), cell(12), cell(13),
      author, now,
    ]
  }

  const rawP = ((srcP.data.values?.[0]) || []) as unknown[]
  const rawD = ((srcD.data.values?.[0]) || []) as unknown[]
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `'${storicoTitle}'!B${target}:Q${target + 1}`,
    valueInputOption: "USER_ENTERED",
    requestBody: {
      values: [
        buildStoricoRow(rawP, ref.brancaP),
        buildStoricoRow(rawD, ref.brancaD),
      ],
    },
  })

  // Elimina le due righe dai rispettivi fogli spostando in su quelle sottostanti senza toccare colonna I
  const [rangesCurrent, rangesOther] = await Promise.all([
    prepareDeleteShiftRanges(spreadsheetId, params.branca, currentRow.id, movCurrent),
    prepareDeleteShiftRanges(spreadsheetId, contra.otherBranca, otherRow.id, movOther),
  ])

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [...rangesCurrent, ...rangesOther],
    },
  })

  return { ref, otherBranca: contra.otherBranca, otherIdNota: contra.otherIdNota }
}
