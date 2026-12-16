import { unstable_cache, revalidateTag } from "next/cache"
import { getSheetsClient } from "./google-auth"
import {
  MAX_WELCOME_HTML,
  MAX_WELCOME_TITLE,
  WELCOME_SLOT_IDS,
  createEmptyWelcomeSlots,
  hasVisibleWelcomeText,
  isSlotConfigured,
  sanitizeWelcomeHtml,
  type WelcomeMessageConfig,
  type WelcomeMessageItem,
  type WelcomeMessageSlot,
  type WelcomeSlotId,
} from "./welcome-message-html"

export type {
  WelcomeSlotId,
  WelcomeMessageSlot,
  WelcomeMessageItem,
  WelcomeMessageConfig,
}
export { WELCOME_SLOT_IDS, createEmptyWelcomeSlots, isSlotConfigured }

const CONFIG_SHEET_ID = process.env.APP_CONFIG_SHEET_ID!
const KEY_ENABLED = "messaggio_iniziale_abilitato"
const LEGACY_KEY_TITOLO = "messaggio_iniziale_titolo"
const LEGACY_KEY_TESTO = "messaggio_iniziale_testo"
const LEGACY_KEY_IMMAGINE = "messaggio_iniziale_immagine"

const MESSAGES_SHEET_NAME = "Messaggi Iniziali"
const MESSAGES_HEADERS = [
  "POSIZIONE",
  "SLOT",
  "ATTIVO",
  "TITOLO",
  "TESTO_HTML",
  "IMMAGINE_URL",
  "AGGIORNATO_DA",
  "AGGIORNATO_IL",
]

// Colonna J (indice 0-based 9) nel tab "Permessi"
const PERMESSI_COL_INDEX = 9
const PERMESSI_COL_LETTER = "J"

export class WelcomeMessageValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "WelcomeMessageValidationError"
  }
}

function normalizeBool(val: string | undefined): boolean {
  return String(val || "").trim().toUpperCase() === "TRUE"
}

function normalizeEmail(email: string | undefined): string {
  return String(email || "").trim().toLowerCase()
}

function normalizeSlotId(raw: string | undefined): WelcomeSlotId | null {
  const clean = String(raw || "").trim().toUpperCase()
  return (WELCOME_SLOT_IDS as readonly string[]).includes(clean)
    ? (clean as WelcomeSlotId)
    : null
}

function nowIt(): string {
  return new Intl.DateTimeFormat("it-IT", {
    timeZone: "Europe/Rome",
    dateStyle: "short",
    timeStyle: "medium",
  }).format(new Date())
}

function quotedSheetRange(sheetTitle: string, range: string): string {
  const escaped = sheetTitle.replace(/'/g, "''")
  return `'${escaped}'!${range}`
}

async function findOrCreateMessagesSheet(
  sheets: ReturnType<typeof getSheetsClient>
): Promise<{ title: string; created: boolean }> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: CONFIG_SHEET_ID,
    fields: "sheets.properties.title",
  })
  const titles = (meta.data.sheets || [])
    .map(s => s.properties?.title)
    .filter((t): t is string => Boolean(t))

  const existing = titles.find(
    t => t.trim().toLowerCase() === MESSAGES_SHEET_NAME.toLowerCase()
  )
  if (existing) {
    return { title: existing, created: false }
  }

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: CONFIG_SHEET_ID,
    requestBody: {
      requests: [{ addSheet: { properties: { title: MESSAGES_SHEET_NAME } } }],
    },
  })

  await sheets.spreadsheets.values.update({
    spreadsheetId: CONFIG_SHEET_ID,
    range: quotedSheetRange(MESSAGES_SHEET_NAME, "A1:H1"),
    valueInputOption: "RAW",
    requestBody: { values: [MESSAGES_HEADERS] },
  })

  return { title: MESSAGES_SHEET_NAME, created: true }
}

function parseSlotsFromRows(dataRows: string[][]): WelcomeMessageSlot[] {
  const parsed: WelcomeMessageSlot[] = []
  const seen = new Set<WelcomeSlotId>()

  dataRows.forEach((row, idx) => {
    const slot = normalizeSlotId(row?.[1])
    if (!slot || seen.has(slot)) return
    seen.add(slot)

    const posNum = Number(String(row?.[0] || "").trim())
    const posizione = Number.isInteger(posNum) && posNum >= 1 && posNum <= 6 ? posNum : idx + 1
    const rawHtml = String(row?.[4] || "")
    const titolo = String(row?.[3] || "").trim()
    const testo = rawHtml ? sanitizeWelcomeHtml(rawHtml) : ""
    const immagineUrl = String(row?.[5] || "").trim()
    const configured = isSlotConfigured({ titolo, testo, immagineUrl })

    parsed.push({
      posizione,
      slot,
      attivo: configured ? normalizeBool(row?.[2]) : false,
      titolo,
      testo,
      immagineUrl,
      aggiornatoDa: String(row?.[6] || "").trim(),
      aggiornatoIl: String(row?.[7] || "").trim(),
    })
  })

  for (const slotId of WELCOME_SLOT_IDS) {
    if (!seen.has(slotId)) {
      parsed.push({
        posizione: parsed.length + 1,
        slot: slotId,
        attivo: false,
        titolo: "",
        testo: "",
        immagineUrl: "",
        aggiornatoDa: "",
        aggiornatoIl: "",
      })
    }
  }

  parsed.sort((a, b) => {
    if (a.posizione !== b.posizione) return a.posizione - b.posizione
    return WELCOME_SLOT_IDS.indexOf(a.slot) - WELCOME_SLOT_IDS.indexOf(b.slot)
  })

  return parsed.slice(0, WELCOME_SLOT_IDS.length).map((item, idx) => ({
    ...item,
    posizione: idx + 1,
  }))
}

async function writeSlotsSorted(
  sheets: ReturnType<typeof getSheetsClient>,
  sheetTitle: string,
  slots: WelcomeMessageSlot[]
): Promise<WelcomeMessageSlot[]> {
  const normalized: WelcomeMessageSlot[] = slots
    .slice(0, WELCOME_SLOT_IDS.length)
    .map((item, idx) => {
      const configured = isSlotConfigured(item)
      return {
        ...item,
        posizione: idx + 1,
        attivo: configured ? Boolean(item.attivo) : false,
      }
    })

  const values = normalized.map(item => [
    String(item.posizione),
    item.slot,
    item.attivo ? "TRUE" : "FALSE",
    item.titolo,
    item.testo,
    item.immagineUrl,
    item.aggiornatoDa,
    item.aggiornatoIl,
  ])

  await sheets.spreadsheets.values.update({
    spreadsheetId: CONFIG_SHEET_ID,
    range: quotedSheetRange(sheetTitle, "A2:H7"),
    valueInputOption: "RAW",
    requestBody: { values },
  })

  return normalized
}

async function readConfigAndSlotsUncached(options?: {
  allowMigration?: boolean
}): Promise<{ config: WelcomeMessageConfig; sheetTitle: string }> {
  const sheets = getSheetsClient()
  const { title: sheetTitle } = await findOrCreateMessagesSheet(sheets)

  const [impRes, msgRes] = await Promise.all([
    sheets.spreadsheets.values.get({
      spreadsheetId: CONFIG_SHEET_ID,
      range: "Impostazioni!A:B",
    }),
    sheets.spreadsheets.values.get({
      spreadsheetId: CONFIG_SHEET_ID,
      range: quotedSheetRange(sheetTitle, "A1:H"),
    }),
  ])

  const impRows = (impRes.data.values || []) as string[][]
  const impMap: Record<string, string> = {}
  for (const row of impRows) {
    if (row[0]) impMap[String(row[0]).trim()] = String(row[1] ?? "")
  }
  const enabled = normalizeBool(impMap[KEY_ENABLED])

  const msgRows = (msgRes.data.values || []) as string[][]
  if (msgRows.length === 0) {
    // Intestazione mancante su tab vuoto: scrivi A1:H1 senza toccare dati esistenti altrove
    await sheets.spreadsheets.values.update({
      spreadsheetId: CONFIG_SHEET_ID,
      range: quotedSheetRange(sheetTitle, "A1:H1"),
      valueInputOption: "RAW",
      requestBody: { values: [MESSAGES_HEADERS] },
    })
  }

  const dataRows = msgRows.slice(1)
  const hasAnyDataRow = dataRows.some(row =>
    Array.isArray(row) && row.some(cell => String(cell ?? "").trim() !== "")
  )

  if (!hasAnyDataRow) {
    const legacyTitolo = String(impMap[LEGACY_KEY_TITOLO] ?? "").trim()
    const legacyTestoRaw = String(impMap[LEGACY_KEY_TESTO] ?? "")
    const legacyTesto = legacyTestoRaw ? sanitizeWelcomeHtml(legacyTestoRaw) : ""
    const legacyImmagine = String(impMap[LEGACY_KEY_IMMAGINE] ?? "").trim()
    const hasLegacy =
      legacyTitolo.length > 0 ||
      hasVisibleWelcomeText(legacyTesto) ||
      legacyImmagine.length > 0

    if (options?.allowMigration && hasLegacy) {
      const migrated = createEmptyWelcomeSlots()
      migrated[0] = {
        posizione: 1,
        slot: "S1",
        attivo: true,
        titolo: legacyTitolo.slice(0, MAX_WELCOME_TITLE),
        testo: legacyTesto.slice(0, MAX_WELCOME_HTML),
        immagineUrl: legacyImmagine,
        aggiornatoDa: "migrazione",
        aggiornatoIl: nowIt(),
      }
      const written = await writeSlotsSorted(sheets, sheetTitle, migrated)
      return {
        config: { enabled, slots: written },
        sheetTitle,
      }
    }

    return {
      config: { enabled, slots: createEmptyWelcomeSlots() },
      sheetTitle,
    }
  }

  return {
    config: { enabled, slots: parseSlotsFromRows(dataRows) },
    sheetTitle,
  }
}

async function getWelcomeMessageConfigUncached(): Promise<WelcomeMessageConfig> {
  const { config } = await readConfigAndSlotsUncached({ allowMigration: true })
  return config
}

/** Legge stato abilitazione e i 6 slot dal foglio App Config (cached 15s). */
export const getWelcomeMessageConfig = unstable_cache(
  getWelcomeMessageConfigUncached,
  ["welcome-message-config"],
  { revalidate: 15, tags: ["welcome-message"] }
)

async function upsertImpostazione(
  sheets: ReturnType<typeof getSheetsClient>,
  key: string,
  value: string
): Promise<void> {
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: CONFIG_SHEET_ID,
    range: "Impostazioni!A:B",
  })
  const rows = (res.data.values || []) as string[][]
  const idx = rows.findIndex(r => String(r[0] || "").trim() === key)
  if (idx >= 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: CONFIG_SHEET_ID,
      range: `Impostazioni!B${idx + 1}`,
      valueInputOption: "RAW",
      requestBody: { values: [[value]] },
    })
  } else {
    await sheets.spreadsheets.values.append({
      spreadsheetId: CONFIG_SHEET_ID,
      range: "Impostazioni!A:B",
      valueInputOption: "RAW",
      requestBody: { values: [[key, value]] },
    })
  }
}

/** Salva titolo e corpo HTML di uno specifico slot nel tab "Messaggi Iniziali". */
export async function saveWelcomeMessageSlot(params: {
  slot: string
  titolo: string
  testo: string
  attivo?: boolean
  userEmail?: string
}): Promise<WelcomeMessageConfig> {
  const slotId = normalizeSlotId(params.slot)
  if (!slotId) {
    throw new WelcomeMessageValidationError("Slot messaggio non valido.")
  }

  const cleanTitle = (params.titolo ?? "").trim()
  if (cleanTitle.length > MAX_WELCOME_TITLE) {
    throw new WelcomeMessageValidationError(
      `Il titolo non può superare ${MAX_WELCOME_TITLE} caratteri.`
    )
  }

  const cleanHtml = sanitizeWelcomeHtml(params.testo ?? "")
  if (cleanHtml.length > MAX_WELCOME_HTML) {
    throw new WelcomeMessageValidationError(
      "Il testo formattato è troppo lungo. Riduci il contenuto o la formattazione."
    )
  }

  if (!cleanTitle && !hasVisibleWelcomeText(cleanHtml)) {
    throw new WelcomeMessageValidationError(
      "Inserisci almeno un titolo o un testo prima di salvare lo slot."
    )
  }

  const sheets = getSheetsClient()
  const { config, sheetTitle } = await readConfigAndSlotsUncached({
    allowMigration: true,
  })
  const nextSlots = [...config.slots]
  const targetIdx = nextSlots.findIndex(s => s.slot === slotId)
  if (targetIdx === -1) {
    throw new WelcomeMessageValidationError("Slot messaggio non trovato.")
  }

  const prev = nextSlots[targetIdx]
  const nextAttivo =
    typeof params.attivo === "boolean"
      ? params.attivo
      : isSlotConfigured(prev)
        ? prev.attivo
        : true

  nextSlots[targetIdx] = {
    ...prev,
    attivo: nextAttivo,
    titolo: cleanTitle,
    testo: cleanHtml,
    aggiornatoDa: (params.userEmail || "").trim(),
    aggiornatoIl: nowIt(),
  }

  const written = await writeSlotsSorted(sheets, sheetTitle, nextSlots)
  revalidateTag("welcome-message", { expire: 0 })
  return { enabled: config.enabled, slots: written }
}

/** Svuota uno specifico slot nel tab "Messaggi Iniziali". */
export async function deleteWelcomeMessageSlot(params: {
  slot: string
}): Promise<WelcomeMessageConfig> {
  const slotId = normalizeSlotId(params.slot)
  if (!slotId) {
    throw new WelcomeMessageValidationError("Slot messaggio non valido.")
  }

  const sheets = getSheetsClient()
  const { config, sheetTitle } = await readConfigAndSlotsUncached({
    allowMigration: true,
  })
  const nextSlots = config.slots.map(item =>
    item.slot === slotId
      ? {
          posizione: item.posizione,
          slot: item.slot,
          attivo: false,
          titolo: "",
          testo: "",
          immagineUrl: "",
          aggiornatoDa: "",
          aggiornatoIl: "",
        }
      : item
  )

  const written = await writeSlotsSorted(sheets, sheetTitle, nextSlots)
  revalidateTag("welcome-message", { expire: 0 })
  return { enabled: config.enabled, slots: written }
}

/** Salva ordine (POSIZIONE 1..6) e stati ATTIVO degli slot, riordinando fisicamente il foglio. */
export async function saveWelcomeSlotsLayout(params: {
  items: { slot: string; attivo: boolean }[]
  userEmail?: string
}): Promise<WelcomeMessageConfig> {
  if (!Array.isArray(params.items) || params.items.length !== WELCOME_SLOT_IDS.length) {
    throw new WelcomeMessageValidationError(
      `La configurazione deve contenere esattamente ${WELCOME_SLOT_IDS.length} slot.`
    )
  }

  const seen = new Set<WelcomeSlotId>()
  const normalizedItems: { slot: WelcomeSlotId; attivo: boolean }[] = []
  for (const item of params.items) {
    const slotId = normalizeSlotId(item?.slot)
    if (!slotId || seen.has(slotId)) {
      throw new WelcomeMessageValidationError(
        "Elenco slot non valido o duplicato durante il salvataggio dell'ordine."
      )
    }
    seen.add(slotId)
    normalizedItems.push({ slot: slotId, attivo: Boolean(item.attivo) })
  }

  const sheets = getSheetsClient()
  const { config, sheetTitle } = await readConfigAndSlotsUncached({
    allowMigration: true,
  })
  const byId = new Map(config.slots.map(s => [s.slot, s]))
  const updatedTime = nowIt()
  const editorEmail = (params.userEmail || "").trim()

  const reordered: WelcomeMessageSlot[] = normalizedItems.map((entry, idx) => {
    const prev = byId.get(entry.slot)!
    const configured = isSlotConfigured(prev)
    const nextAttivo = configured ? entry.attivo : false
    const attivoChanged = configured && prev.attivo !== nextAttivo
    return {
      ...prev,
      posizione: idx + 1,
      attivo: nextAttivo,
      aggiornatoDa: attivoChanged && editorEmail ? editorEmail : prev.aggiornatoDa,
      aggiornatoIl: attivoChanged ? updatedTime : prev.aggiornatoIl,
    }
  })

  const written = await writeSlotsSorted(sheets, sheetTitle, reordered)
  revalidateTag("welcome-message", { expire: 0 })
  return { enabled: config.enabled, slots: written }
}

/**
 * Attiva o disattiva il messaggio iniziale:
 * - su TRUE richiede almeno uno slot configurato e attivo (ATTIVO=TRUE)
 * - aggiorna `messaggio_iniziale_abilitato` in `Impostazioni`
 * - resetta in blocco la colonna J ("Messaggio Iniziale") di `Permessi` a TRUE o FALSE
 */
export async function setWelcomeMessageEnabled(
  enabled: boolean
): Promise<WelcomeMessageConfig> {
  const { config } = await readConfigAndSlotsUncached({ allowMigration: true })

  if (enabled) {
    const hasActiveSlot = config.slots.some(s => s.attivo && isSlotConfigured(s))
    if (!hasActiveSlot) {
      throw new WelcomeMessageValidationError(
        "Configura e attiva almeno uno slot messaggio prima di abilitare la visualizzazione al login."
      )
    }
  }

  const sheets = getSheetsClient()
  const valStr = enabled ? "TRUE" : "FALSE"

  await upsertImpostazione(sheets, KEY_ENABLED, valStr)

  const permRes = await sheets.spreadsheets.values.get({
    spreadsheetId: CONFIG_SHEET_ID,
    range: "Permessi!A:A",
  })
  const emailRows = (permRes.data.values || []) as string[][]
  const userRowCount = Math.max(0, emailRows.length - 1)
  if (userRowCount > 0) {
    const colValues = Array.from({ length: userRowCount }, () => [valStr])
    await sheets.spreadsheets.values.update({
      spreadsheetId: CONFIG_SHEET_ID,
      range: `Permessi!${PERMESSI_COL_LETTER}2:${PERMESSI_COL_LETTER}${emailRows.length}`,
      valueInputOption: "RAW",
      requestBody: { values: colValues },
    })
  }

  revalidateTag("welcome-message", { expire: 0 })
  revalidateTag("permessi", { expire: 0 })
  return { enabled, slots: config.slots }
}

/** Legge la mappa email(lowercase) -> boolean dalla colonna J ("Messaggio Iniziale") di Permessi. */
export const getWelcomeMessageUsers = unstable_cache(
  async (): Promise<Record<string, boolean>> => {
    const sheets = getSheetsClient()
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: CONFIG_SHEET_ID,
      range: "Permessi!A:J",
    })
    const rows = (res.data.values || []) as string[][]
    const map: Record<string, boolean> = {}
    rows.slice(1).forEach(row => {
      const email = normalizeEmail(row[0])
      if (email) {
        map[email] = normalizeBool(row[PERMESSI_COL_INDEX])
      }
    })
    return map
  },
  ["welcome-message-users"],
  { revalidate: 15, tags: ["welcome-message", "permessi"] }
)

/** Aggiorna la colonna J ("Messaggio Iniziale") per un singolo utente esistente in Permessi. */
export async function setWelcomeMessageUser(
  email: string,
  enabled: boolean
): Promise<boolean> {
  const target = normalizeEmail(email)
  if (!target) return false

  const sheets = getSheetsClient()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: CONFIG_SHEET_ID,
    range: "Permessi!A:A",
  })
  const rows = (res.data.values || []) as string[][]
  const rowIndex = rows.findIndex((r, i) => i > 0 && normalizeEmail(r[0]) === target)
  if (rowIndex === -1) return false

  await sheets.spreadsheets.values.update({
    spreadsheetId: CONFIG_SHEET_ID,
    range: `Permessi!${PERMESSI_COL_LETTER}${rowIndex + 1}`,
    valueInputOption: "RAW",
    requestBody: { values: [[enabled ? "TRUE" : "FALSE"]] },
  })
  revalidateTag("welcome-message", { expire: 0 })
  revalidateTag("permessi", { expire: 0 })
  return true
}

/** Restituisce l'elenco ordinato (1..6) dei messaggi iniziali visibili per l'utente al login. */
export async function getWelcomeMessagesForUser(
  email: string
): Promise<WelcomeMessageItem[]> {
  const target = normalizeEmail(email)
  if (!target) return []

  const [config, usersMap] = await Promise.all([
    getWelcomeMessageConfig(),
    getWelcomeMessageUsers(),
  ])

  if (!config.enabled) return []
  if (usersMap[target] !== true) return []

  return config.slots
    .filter(s => s.attivo && isSlotConfigured(s))
    .map(s => ({
      slot: s.slot,
      posizione: s.posizione,
      titolo: s.titolo,
      testo: s.testo,
      immagineUrl: s.immagineUrl,
    }))
}

/** Compatibilità: restituisce il primo messaggio iniziale visibile per l'utente (oppure null). */
export async function getWelcomeMessageForUser(
  email: string
): Promise<WelcomeMessageItem | null> {
  const list = await getWelcomeMessagesForUser(email)
  return list[0] ?? null
}
