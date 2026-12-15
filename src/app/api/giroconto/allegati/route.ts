import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getConfig, isAdmin, getUserPermessi, getAnnoAttivoName } from "@/lib/config"
import {
  uploadAllegatoGiroconto,
  listAllegati,
  deleteAllegato,
  deleteAllegatoByName,
  parseAnnoFromFileName,
} from "@/lib/blob"
import { logError } from "@/lib/logger"
import {
  getMovimenti,
  setAllegatiFlag,
  ValidationError,
  GirocontoNotFoundError,
} from "@/lib/sheets"
import { parseGirocontoCodice, getContropartita, isSameGiroconto } from "@/lib/giroconto"
import { BRANCHE, Branca, BRANCA_CODICE } from "@/types"

const ALLOWED_MIME = new Set(["image/jpeg", "image/png", "application/pdf"])
const ID_NOTA_RE = /^[A-Za-z0-9_-]{1,40}$/

function errResponse(msg: string, status = 500) {
  return Response.json({ error: msg }, { status })
}

async function checkWriteAuth(branca: Branca) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) return null
  const email = session.user.email
  if (await isAdmin(email)) return { email, isAdmin: true }
  const permessi = await getUserPermessi(email)
  if (!permessi[branca]) return null
  return { email, isAdmin: false }
}

async function getAnno(annoAttivoId: string): Promise<string | null> {
  const name = await getAnnoAttivoName(annoAttivoId)
  const anno = parseAnnoFromFileName(name)
  return anno || null
}

async function syncAllegatiFlag(spreadsheetId: string, branca: Branca, idNota: string, value: boolean) {
  try {
    await setAllegatiFlag(spreadsheetId, branca, idNota, value)
  } catch (e) {
    await logError({
      tipo: "Sheets",
      route: `allegati giroconto flag ${branca}/${idNota}`,
      branca,
      messaggio: `Aggiornamento colonna Allegati fallito: ${e instanceof Error ? e.message : "errore"}`,
      stack: e instanceof Error ? e.stack : undefined,
    })
  }
}

/** Ricava in modo autorevole dai fogli Google la scrittura collegata del giroconto. */
async function resolveGirocontoPair(
  spreadsheetId: string,
  branca: Branca,
  idNota: string
): Promise<{ otherBranca: Branca; otherIdNota: string }> {
  const movimenti = await getMovimenti(spreadsheetId, branca)
  const row = movimenti.find(m => m.idNota === idNota)
  if (!row) throw new GirocontoNotFoundError("Nota non trovata")

  const ref = parseGirocontoCodice(row.codice)
  if (!ref) throw new ValidationError("La nota indicata non è un giroconto valido")

  const contra = getContropartita(ref, branca, idNota)
  if (!contra) throw new ValidationError("Codice giroconto non coerente con l'ID della nota")

  const otherMovimenti = await getMovimenti(spreadsheetId, contra.otherBranca)
  const otherRow = otherMovimenti.find(m => m.idNota === contra.otherIdNota)
  if (!otherRow) throw new GirocontoNotFoundError("Scrittura collegata del giroconto non trovata")

  const otherRef = parseGirocontoCodice(otherRow.codice)
  if (!otherRef || !isSameGiroconto(otherRef, ref)) {
    throw new ValidationError("La scrittura collegata non appartiene allo stesso giroconto")
  }

  return { otherBranca: contra.otherBranca, otherIdNota: contra.otherIdNota }
}

export async function POST(req: NextRequest) {
  let brancaLog = ""
  let idNotaLog = ""
  let utente: string | undefined

  try {
    const formData = await req.formData()
    const file = formData.get("file") as File | null
    const brancaRaw = formData.get("branca")
    const idNotaRaw = formData.get("idNota")

    const branca = typeof brancaRaw === "string" ? brancaRaw : ""
    const idNota = typeof idNotaRaw === "string" ? idNotaRaw : ""
    brancaLog = branca
    idNotaLog = idNota

    if (!BRANCHE.includes(branca as Branca)) return errResponse("Branca non valida", 400)
    if (!ID_NOTA_RE.test(idNota)) return errResponse("ID nota non valido", 400)

    const auth = await checkWriteAuth(branca as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    if (!file) return errResponse("File mancante", 400)
    if (!ALLOWED_MIME.has(file.type)) return errResponse("Tipo file non ammesso (solo JPG, PNG, PDF)", 400)
    if (file.size > config.maxAttachmentSizeMb * 1024 * 1024) {
      return errResponse(`File troppo grande (max ${config.maxAttachmentSizeMb} MB)`, 400)
    }

    const { otherBranca, otherIdNota } = await resolveGirocontoPair(
      config.annoAttivo,
      branca as Branca,
      idNota
    )

    const anno = await getAnno(config.annoAttivo)
    if (!anno) return errResponse("Impossibile determinare l'anno dal file attivo")

    const buffer = Buffer.from(await file.arrayBuffer())
    const { allegatoA } = await uploadAllegatoGiroconto(
      anno,
      branca as Branca,
      idNota,
      otherBranca,
      otherIdNota,
      file.name,
      file.type,
      buffer
    )

    await Promise.all([
      syncAllegatiFlag(config.annoAttivo, branca as Branca, idNota, true),
      syncAllegatiFlag(config.annoAttivo, otherBranca, otherIdNota, true),
    ])

    return Response.json({ success: true, allegato: allegatoA })
  } catch (e) {
    if (e instanceof ValidationError) return errResponse(e.message, 400)
    if (e instanceof GirocontoNotFoundError) return errResponse(e.message, 404)

    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "App",
      route: `POST /api/giroconto/allegati (${brancaLog}/${idNotaLog})`,
      branca: brancaLog,
      utente,
      messaggio: `Upload allegato giroconto fallito: ${msg}`,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}

export async function DELETE(req: NextRequest) {
  let brancaLog = ""
  let idNotaLog = ""
  let utente: string | undefined

  try {
    const body = await req.json()
    const { branca, idNota, fileUrl } = body as Record<string, unknown>

    if (typeof branca !== "string" || !BRANCHE.includes(branca as Branca))
      return errResponse("Branca non valida", 400)
    if (typeof idNota !== "string" || !ID_NOTA_RE.test(idNota))
      return errResponse("ID nota non valido", 400)
    if (!fileUrl || typeof fileUrl !== "string")
      return errResponse("fileUrl mancante", 400)

    brancaLog = branca
    idNotaLog = idNota

    const auth = await checkWriteAuth(branca as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    const { otherBranca, otherIdNota } = await resolveGirocontoPair(
      config.annoAttivo,
      branca as Branca,
      idNota
    )

    const anno = await getAnno(config.annoAttivo)
    if (!anno) return errResponse("Impossibile determinare l'anno dal file attivo")

    let parsed: URL
    try {
      parsed = new URL(fileUrl)
    } catch {
      return errResponse("URL non valido", 400)
    }

    const prefix = `/allegati/${anno}/${BRANCA_CODICE[branca as Branca]}/${idNota}/`
    const rawTail = parsed.pathname.startsWith(prefix) ? parsed.pathname.slice(prefix.length) : ""
    if (
      parsed.protocol !== "https:" ||
      !parsed.hostname.endsWith(".private.blob.vercel-storage.com") ||
      !parsed.pathname.startsWith(prefix) ||
      parsed.pathname.includes("..") ||
      !rawTail ||
      rawTail.includes("/")
    ) {
      return errResponse("URL non valido", 400)
    }

    let filename = rawTail
    try {
      filename = decodeURIComponent(rawTail)
    } catch {}

    await deleteAllegato(parsed.toString())
    await deleteAllegatoByName(anno, otherBranca, otherIdNota, filename)

    const [rimastiA, rimastiB] = await Promise.all([
      listAllegati(anno, branca as Branca, idNota),
      listAllegati(anno, otherBranca, otherIdNota),
    ])

    await Promise.all([
      syncAllegatiFlag(config.annoAttivo, branca as Branca, idNota, rimastiA.length > 0),
      syncAllegatiFlag(config.annoAttivo, otherBranca, otherIdNota, rimastiB.length > 0),
    ])

    return Response.json({ success: true })
  } catch (e) {
    if (e instanceof ValidationError) return errResponse(e.message, 400)
    if (e instanceof GirocontoNotFoundError) return errResponse(e.message, 404)

    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "App",
      route: `DELETE /api/giroconto/allegati (${brancaLog}/${idNotaLog})`,
      branca: brancaLog,
      utente,
      messaggio: `Eliminazione allegato giroconto fallita: ${msg}`,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}
