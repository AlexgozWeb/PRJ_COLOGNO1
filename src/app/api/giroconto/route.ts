import { NextRequest } from "next/server"
import { revalidatePath } from "next/cache"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getConfig, isAdmin, getUserPermessi, getListeValori, getAnnoAttivoName } from "@/lib/config"
import {
  getBrancheDisponibili,
  getNextGirocontoIds,
  addGiroconto,
  updateGiroconto,
  deleteGiroconto,
  validaDatiMovimento,
  ValidationError,
  StaleRowError,
  GirocontoConflictError,
  GirocontoNotFoundError,
} from "@/lib/sheets"
import { archiveNotaAllegati, parseAnnoFromFileName } from "@/lib/blob"
import { logError } from "@/lib/logger"
import { BRANCHE, Branca } from "@/types"

const ID_NOTA_RE = /^[A-Za-z0-9_-]{1,40}$/

function invalidateReports() {
  try {
    revalidatePath("/report", "layout")
  } catch {
    // fuori dal contesto richiesta Next.js (es. test unitari)
  }
}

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

export async function GET(req: NextRequest) {
  const brancaP = req.nextUrl.searchParams.get("brancaP")
  const brancaD = req.nextUrl.searchParams.get("brancaD")
  let utente: string | undefined

  try {
    if (!brancaP || !BRANCHE.includes(brancaP as Branca))
      return errResponse("Branca di provenienza non valida", 400)
    if (!brancaD || !BRANCHE.includes(brancaD as Branca))
      return errResponse("Branca di destinazione non valida", 400)
    if (brancaP === brancaD)
      return errResponse("La branca di destinazione deve essere diversa da quella di provenienza", 400)

    const auth = await checkWriteAuth(brancaP as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    const disponibili = await getBrancheDisponibili(config.annoAttivo, BRANCHE)
    if (!disponibili.has(brancaP as Branca) || !disponibili.has(brancaD as Branca)) {
      return errResponse("Una delle branche selezionate non è presente nell'anno attivo", 400)
    }

    const result = await getNextGirocontoIds(config.annoAttivo, brancaP as Branca, brancaD as Branca)
    return Response.json(result, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "GET /api/giroconto",
      branca: brancaP ?? "",
      utente,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}

export async function POST(req: NextRequest) {
  let brancaLog = ""
  let utente: string | undefined

  try {
    const body = await req.json()
    const {
      brancaP,
      brancaD,
      expectedIdNotaP,
      expectedIdNotaD,
      data,
      modalita,
      fondo,
      importo,
      note,
    } = body as Record<string, unknown>

    if (typeof brancaP !== "string" || !BRANCHE.includes(brancaP as Branca))
      return errResponse("Branca di provenienza non valida", 400)
    brancaLog = brancaP

    if (typeof brancaD !== "string" || !BRANCHE.includes(brancaD as Branca))
      return errResponse("Branca di destinazione non valida", 400)
    if (brancaP === brancaD)
      return errResponse("La branca di destinazione deve essere diversa da quella di provenienza", 400)

    const auth = await checkWriteAuth(brancaP as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    if (typeof expectedIdNotaP !== "string" || !ID_NOTA_RE.test(expectedIdNotaP))
      return errResponse("ID Nota di provenienza non valido", 400)
    if (typeof expectedIdNotaD !== "string" || !ID_NOTA_RE.test(expectedIdNotaD))
      return errResponse("ID Nota di destinazione non valido", 400)

    try {
      validaDatiMovimento({ data, modalita, fondo, importo, note })
    } catch (e) {
      if (e instanceof ValidationError) return errResponse(e.message, 400)
      throw e
    }

    if (typeof data !== "string" || !data.trim())
      return errResponse("Data obbligatoria", 400)
    if (typeof importo !== "number" || !Number.isFinite(importo) || importo <= 0)
      return errResponse("Importo obbligatorio e maggiore di zero", 400)

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    const disponibili = await getBrancheDisponibili(config.annoAttivo, BRANCHE)
    if (!disponibili.has(brancaP as Branca) || !disponibili.has(brancaD as Branca)) {
      return errResponse("Una delle branche selezionate non è presente nell'anno attivo", 400)
    }

    const { inOut } = await getListeValori()
    const inOutP = inOut.find(x => x.valore.toLowerCase() === "uscita")?.valore ?? "Uscita"
    const inOutD = inOut.find(x => x.valore.toLowerCase() === "entrata")?.valore ?? "Entrata"

    const result = await addGiroconto(
      config.annoAttivo,
      {
        brancaP: brancaP as Branca,
        brancaD: brancaD as Branca,
        expectedIdNotaP,
        expectedIdNotaD,
        data,
        inOutP,
        inOutD,
        modalita: typeof modalita === "string" ? modalita : "",
        fondo: typeof fondo === "string" ? fondo : "",
        importo,
        note: typeof note === "string" ? note : "",
      },
      auth.email
    )

    invalidateReports()
    return Response.json({ success: true, ...result })
  } catch (e) {
    if (e instanceof GirocontoConflictError) {
      return Response.json(
        {
          error: e.message,
          code: "ID_CONFLICT",
          idNotaP: e.nextIdNotaP,
          idNotaD: e.nextIdNotaD,
          codice: e.codice,
        },
        { status: 409 }
      )
    }
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "POST /api/giroconto",
      branca: brancaLog,
      utente,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}

export async function PUT(req: NextRequest) {
  let brancaLog = ""
  let utente: string | undefined

  try {
    const body = await req.json()
    const { branca, rowNumber, idNota, modalita, fondo, importo, note } = body as Record<string, unknown>

    if (typeof branca !== "string" || !BRANCHE.includes(branca as Branca))
      return errResponse("Branca non valida", 400)
    brancaLog = branca

    const auth = await checkWriteAuth(branca as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    if (typeof rowNumber !== "number" || !Number.isInteger(rowNumber) || rowNumber < 1)
      return errResponse("rowNumber non valido", 400)
    if (typeof idNota !== "string" || !ID_NOTA_RE.test(idNota))
      return errResponse("ID Nota non valido", 400)

    try {
      validaDatiMovimento({ modalita, fondo, importo, note })
    } catch (e) {
      if (e instanceof ValidationError) return errResponse(e.message, 400)
      throw e
    }

    if (typeof importo !== "number" || !Number.isFinite(importo) || importo <= 0)
      return errResponse("Importo obbligatorio e maggiore di zero", 400)

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    const result = await updateGiroconto(
      config.annoAttivo,
      {
        branca: branca as Branca,
        rowNumber,
        expectedIdNota: idNota,
        modalita: typeof modalita === "string" ? modalita : "",
        fondo: typeof fondo === "string" ? fondo : "",
        importo,
        note: typeof note === "string" ? note : "",
      },
      auth.email
    )

    invalidateReports()
    return Response.json({ success: true, ...result })
  } catch (e) {
    if (e instanceof StaleRowError) return errResponse(e.message, 409)
    if (e instanceof ValidationError) return errResponse(e.message, 400)
    if (e instanceof GirocontoNotFoundError) return errResponse(e.message, 404)

    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "PUT /api/giroconto",
      branca: brancaLog,
      utente,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}

export async function DELETE(req: NextRequest) {
  let brancaLog = ""
  let utente: string | undefined

  try {
    const body = await req.json()
    const { branca, rowNumber, idNota } = body as Record<string, unknown>

    if (typeof branca !== "string" || !BRANCHE.includes(branca as Branca))
      return errResponse("Branca non valida", 400)
    brancaLog = branca

    const auth = await checkWriteAuth(branca as Branca)
    if (!auth) return errResponse("Non autorizzato", 401)
    utente = auth.email

    if (typeof rowNumber !== "number" || !Number.isInteger(rowNumber) || rowNumber < 1)
      return errResponse("rowNumber non valido", 400)
    if (typeof idNota !== "string" || !ID_NOTA_RE.test(idNota))
      return errResponse("ID Nota non valido", 400)

    const config = await getConfig()
    if (!config.annoAttivo) return errResponse("Anno attivo non configurato")

    const { ref, otherBranca, otherIdNota } = await deleteGiroconto(
      config.annoAttivo,
      {
        branca: branca as Branca,
        rowNumber,
        expectedIdNota: idNota,
      },
      auth.email
    )

    let warning: string | undefined
    try {
      const spreadsheetName = await getAnnoAttivoName(config.annoAttivo)
      const annoFolder = parseAnnoFromFileName(spreadsheetName)
      if (annoFolder) {
        const failed: string[] = []
        for (const [b, id] of [
          [ref.brancaP, ref.idNotaP],
          [ref.brancaD, ref.idNotaD],
        ] as [Branca, string][]) {
          try {
            await archiveNotaAllegati(annoFolder, b, id)
          } catch (e) {
            failed.push(id)
            await logError({
              tipo: "App",
              route: "DELETE /api/giroconto",
              branca: b,
              utente: auth.email,
              messaggio: `Spostamento allegati in cancellazioni fallito per ${id}`,
              stack: e instanceof Error ? e.stack : undefined,
            })
          }
        }
        if (failed.length > 0) {
          warning = `Giroconto eliminato, ma gli allegati (${failed.join(", ")}) non sono stati spostati nella cartella cancellazioni. Contatta l'amministratore.`
        }
      }
    } catch (e) {
      warning = `Giroconto eliminato, ma gli allegati (${ref.idNotaP}, ${ref.idNotaD}) non sono stati spostati nella cartella cancellazioni. Contatta l'amministratore.`
      await logError({
        tipo: "App",
        route: "DELETE /api/giroconto",
        branca: brancaLog,
        utente: auth.email,
        messaggio: `Impossibile determinare cartella anno per archiviazione allegati: ${e instanceof Error ? e.message : "errore"}`,
        stack: e instanceof Error ? e.stack : undefined,
      })
    }

    invalidateReports()
    return Response.json({ success: true, ref, otherBranca, otherIdNota, warning })
  } catch (e) {
    if (e instanceof StaleRowError) return errResponse(e.message, 409)
    if (e instanceof ValidationError) return errResponse(e.message, 400)
    if (e instanceof GirocontoNotFoundError) return errResponse(e.message, 404)

    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "DELETE /api/giroconto",
      branca: brancaLog,
      utente,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return errResponse(msg)
  }
}
