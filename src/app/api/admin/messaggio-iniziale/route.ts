import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/config"
import {
  getWelcomeMessageConfig,
  getWelcomeMessageUsers,
  saveWelcomeMessageContent,
  setWelcomeMessageEnabled,
  WelcomeMessageValidationError,
} from "@/lib/welcome-message"
import { logError } from "@/lib/logger"

async function checkAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) return null
  const admin = await isAdmin(session.user.email)
  return admin ? session.user.email : null
}

export async function GET() {
  const admin = await checkAdmin()
  if (!admin) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  try {
    const [config, users] = await Promise.all([
      getWelcomeMessageConfig(),
      getWelcomeMessageUsers(),
    ])
    return Response.json({ config, users }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "GET /api/admin/messaggio-iniziale",
      utente: admin,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return Response.json({ error: msg }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  const admin = await checkAdmin()
  if (!admin) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  try {
    const body = (await req.json()) as {
      action?: unknown
      titolo?: unknown
      testo?: unknown
      enabled?: unknown
    }

    if (body?.action === "save") {
      if (typeof body.titolo !== "string" || typeof body.testo !== "string") {
        return Response.json({ error: "Titolo o testo non validi" }, { status: 400 })
      }
      const config = await saveWelcomeMessageContent(body.titolo, body.testo)
      return Response.json({ success: true, config })
    }

    if (body?.action === "toggle") {
      if (typeof body.enabled !== "boolean") {
        return Response.json({ error: "Valore abilitazione non valido" }, { status: 400 })
      }
      const config = await setWelcomeMessageEnabled(body.enabled)
      return Response.json({ success: true, config })
    }

    return Response.json({ error: "Azione non valida" }, { status: 400 })
  } catch (e) {
    if (e instanceof WelcomeMessageValidationError) {
      return Response.json({ error: e.message }, { status: 400 })
    }
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "POST /api/admin/messaggio-iniziale",
      utente: admin,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return Response.json({ error: msg }, { status: 500 })
  }
}
