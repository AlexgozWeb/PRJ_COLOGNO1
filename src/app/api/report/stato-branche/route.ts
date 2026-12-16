import { NextRequest, NextResponse } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { listBilanci } from "@/lib/config"
import { getBrancheDisponibili, getMovimenti, getRimanenzeInizioAnno } from "@/lib/sheets"
import { logError } from "@/lib/logger"
import { BRANCHE } from "@/types"
import type { ReportRiga } from "@/lib/report-prima-nota"

export async function GET(req: NextRequest) {
  let userEmail = ""
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.email) {
      return NextResponse.json({ error: "Non autorizzato" }, { status: 401 })
    }
    userEmail = session.user.email

    const fileId = req.nextUrl.searchParams.get("fileId")?.trim() || ""
    if (!fileId) {
      return NextResponse.json({ error: "Parametro fileId mancante" }, { status: 400 })
    }

    const bilanci = await listBilanci()
    const match = bilanci.find(b => b.id === fileId)
    if (!match) {
      return NextResponse.json({ error: "File bilancio non valido o non trovato" }, { status: 400 })
    }

    const [disponibili, rimanenze] = await Promise.all([
      getBrancheDisponibili(fileId, BRANCHE),
      getRimanenzeInizioAnno(fileId),
    ])
    const presenti = BRANCHE.filter(b => disponibili.has(b))

    const perBranca = await Promise.all(
      presenti.map(async b => {
        const movs = await getMovimenti(fileId, b)
        return movs.map<ReportRiga>(m => ({
          branca: b,
          data: m.data,
          inOut: m.inOut,
          modalita: m.modalita,
          fondo: m.fondo,
          note: m.note,
          importo: m.importo,
        }))
      })
    )

    return NextResponse.json(
      {
        fileId,
        fileName: match.name,
        branche: presenti,
        righe: perBranca.flat(),
        rimanenze,
      },
      { headers: { "Cache-Control": "no-store" } }
    )
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno nel caricamento dello stato branche"
    await logError({
      tipo: "Sheets",
      route: "/api/report/stato-branche",
      utente: userEmail || undefined,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
