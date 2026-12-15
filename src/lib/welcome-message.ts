import { unstable_cache, revalidateTag } from "next/cache"
import { getSheetsClient } from "./google-auth"
import {
  sanitizeWelcomeHtml,
  hasVisibleWelcomeText,
  MAX_WELCOME_TITLE,
  MAX_WELCOME_HTML,
} from "./welcome-message-html"

const KEY_ENABLED = "messaggio_iniziale_abilitato"
const KEY_TITLE = "messaggio_iniziale_titolo"
const KEY_TEXT = "messaggio_iniziale_testo"
const KEY_IMAGE = "messaggio_iniziale_immagine"

const PERMESSI_COL_INDEX = 9 // colonna J ("Messaggio Iniziale") del foglio Permessi
const PERMESSI_COL_LETTER = "J"
const PERMESSI_COL_HEADER = "Messaggio Iniziale"

const isTrue = (v: unknown) => ["TRUE", "✅"].includes(String(v ?? "").trim().toUpperCase())
const getConfigSheetId = () => process.env.APP_CONFIG_SHEET_ID!

export interface WelcomeMessageConfig {
  enabled: boolean
  titolo: string
  testo: string
  immagine?: string
}

export class WelcomeMessageValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "WelcomeMessageValidationError"
  }
}

function parseImpostazioni(rows: string[][]): WelcomeMessageConfig {
  const getVal = (key: string) =>
    String(rows.find(r => r[0]?.trim().toLowerCase() === key)?.[1] ?? "")
  const immagine = getVal(KEY_IMAGE).trim()
  return {
    enabled: isTrue(getVal(KEY_ENABLED)),
    titolo: getVal(KEY_TITLE).trim(),
    testo: sanitizeWelcomeHtml(getVal(KEY_TEXT)),
    ...(immagine ? { immagine } : {}),
  }
}

async function readImpostazioniDirect(): Promise<{ rows: string[][]; config: WelcomeMessageConfig }> {
  const sheets = getSheetsClient()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: getConfigSheetId(),
    range: "Impostazioni!A:B",
  })
  const rows = (res.data.values || []) as string[][]
  return { rows, config: parseImpostazioni(rows) }
}

async function upsertImpostazioniValues(
  entries: { key: string; value: string }[],
  existingRows?: string[][]
): Promise<void> {
  const sheets = getSheetsClient()
  const spreadsheetId = getConfigSheetId()
  const rows =
    existingRows ??
    (((await sheets.spreadsheets.values.get({ spreadsheetId, range: "Impostazioni!A:A" })).data.values ||
      []) as string[][])

  const batchData: { range: string; values: string[][] }[] = []
  const appends: string[][] = []

  for (const { key, value } of entries) {
    const idx = rows.findIndex(r => r[0]?.trim().toLowerCase() === key)
    if (idx >= 0) {
      batchData.push({ range: `Impostazioni!B${idx + 1}`, values: [[value]] })
    } else {
      appends.push([key, value])
    }
  }

  if (batchData.length > 0) {
    await sheets.spreadsheets.values.batchUpdate({
      spreadsheetId,
      requestBody: {
        valueInputOption: "RAW",
        data: batchData,
      },
    })
  }
  if (appends.length > 0) {
    await sheets.spreadsheets.values.append({
      spreadsheetId,
      range: "Impostazioni!A:B",
      valueInputOption: "RAW",
      requestBody: { values: appends },
    })
  }
}

export const getWelcomeMessageConfig = unstable_cache(
  async (): Promise<WelcomeMessageConfig> => {
    const { config } = await readImpostazioniDirect()
    return config
  },
  ["welcome-message-config"],
  { revalidate: 15, tags: ["welcome-message"] }
)

/** Salva titolo e testo formattato (sanificato) nel foglio Impostazioni senza alterare i permessi utenti. */
export async function saveWelcomeMessageContent(
  titolo: string,
  testo: string
): Promise<WelcomeMessageConfig> {
  if (typeof titolo !== "string" || typeof testo !== "string") {
    throw new WelcomeMessageValidationError("Titolo o testo non validi")
  }
  const cleanTitle = titolo.trim()
  if (cleanTitle.length > MAX_WELCOME_TITLE) {
    throw new WelcomeMessageValidationError(`Titolo troppo lungo (max ${MAX_WELCOME_TITLE} caratteri)`)
  }
  if (testo.length > MAX_WELCOME_HTML) {
    throw new WelcomeMessageValidationError(`Testo troppo lungo (max ${MAX_WELCOME_HTML} caratteri)`)
  }
  const cleanHtml = sanitizeWelcomeHtml(testo)
  if (cleanHtml.length > MAX_WELCOME_HTML) {
    throw new WelcomeMessageValidationError(`Testo troppo lungo (max ${MAX_WELCOME_HTML} caratteri)`)
  }

  const { rows, config } = await readImpostazioniDirect()
  await upsertImpostazioniValues(
    [
      { key: KEY_TITLE, value: cleanTitle },
      { key: KEY_TEXT, value: cleanHtml },
    ],
    rows
  )

  revalidateTag("welcome-message", { expire: 0 })
  return {
    ...config,
    titolo: cleanTitle,
    testo: cleanHtml,
  }
}

/** Attiva o disattiva il messaggio iniziale e aggiorna la colonna "Messaggio Iniziale" per tutti gli utenti in Permessi. */
export async function setWelcomeMessageEnabled(enabled: boolean): Promise<WelcomeMessageConfig> {
  const { rows, config } = await readImpostazioniDirect()

  if (enabled && !config.titolo.trim() && !hasVisibleWelcomeText(config.testo) && !config.immagine) {
    throw new WelcomeMessageValidationError(
      "Inserisci almeno un titolo o un testo e salva prima di attivare il messaggio iniziale."
    )
  }

  const flagStr = enabled ? "TRUE" : "FALSE"
  await upsertImpostazioniValues([{ key: KEY_ENABLED, value: flagStr }], rows)

  const sheets = getSheetsClient()
  const spreadsheetId = getConfigSheetId()
  const permRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `Permessi!A:${PERMESSI_COL_LETTER}`,
  })
  const permRows = (permRes.data.values || []) as string[][]

  const colValues: string[][] = []
  const header = (permRows[0]?.[PERMESSI_COL_INDEX] || "").trim() || PERMESSI_COL_HEADER
  colValues.push([header])
  for (let i = 1; i < permRows.length; i++) {
    const email = (permRows[i]?.[0] || "").trim()
    colValues.push([email ? flagStr : (permRows[i]?.[PERMESSI_COL_INDEX] ?? "")])
  }

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `Permessi!${PERMESSI_COL_LETTER}1:${PERMESSI_COL_LETTER}${colValues.length}`,
    valueInputOption: "RAW",
    requestBody: { values: colValues },
  })

  revalidateTag("welcome-message", { expire: 0 })
  revalidateTag("permessi", { expire: 0 })

  return {
    ...config,
    enabled,
  }
}

export const getWelcomeMessageUsers = unstable_cache(
  async (): Promise<Record<string, boolean>> => {
    const sheets = getSheetsClient()
    const res = await sheets.spreadsheets.values.get({
      spreadsheetId: getConfigSheetId(),
      range: `Permessi!A:${PERMESSI_COL_LETTER}`,
    })
    const rows = (res.data.values || []) as string[][]
    const users: Record<string, boolean> = {}
    for (const row of rows.slice(1)) {
      const email = (row[0] || "").trim().toLowerCase()
      if (!email) continue
      users[email] = isTrue(row[PERMESSI_COL_INDEX])
    }
    return users
  },
  ["welcome-message-users"],
  { revalidate: 15, tags: ["welcome-message", "permessi"] }
)

/** Imposta la colonna "Messaggio Iniziale" (J) per una singola email in Permessi. */
export async function setWelcomeMessageUser(email: string, enabled: boolean): Promise<boolean> {
  const sheets = getSheetsClient()
  const spreadsheetId = getConfigSheetId()
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: "Permessi!A:A",
  })
  const rows = (res.data.values || []) as string[][]
  const target = email.trim().toLowerCase()
  const idx = rows.findIndex((r, i) => i > 0 && r[0]?.trim().toLowerCase() === target)
  if (idx === -1) return false

  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `Permessi!${PERMESSI_COL_LETTER}${idx + 1}`,
    valueInputOption: "RAW",
    requestBody: { values: [[enabled ? "TRUE" : "FALSE"]] },
  })

  revalidateTag("welcome-message", { expire: 0 })
  revalidateTag("permessi", { expire: 0 })
  return true
}

/** Restituisce il messaggio iniziale da mostrare all'utente loggato, oppure null se disabilitato o già chiuso. */
export async function getWelcomeMessageForUser(
  email: string
): Promise<{ titolo: string; testo: string; immagine?: string } | null> {
  const [config, users] = await Promise.all([
    getWelcomeMessageConfig(),
    getWelcomeMessageUsers(),
  ])
  if (!config.enabled) return null
  if (!config.titolo.trim() && !hasVisibleWelcomeText(config.testo) && !config.immagine) return null
  if (!users[email.trim().toLowerCase()]) return null

  return {
    titolo: config.titolo,
    testo: config.testo,
    ...(config.immagine ? { immagine: config.immagine } : {}),
  }
}
