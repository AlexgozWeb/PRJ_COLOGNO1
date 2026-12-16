import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin } from "@/lib/config"
import {
  getWelcomeMessageConfig,
  saveWelcomeMessageSlot,
  deleteWelcomeMessageSlot,
  saveWelcomeSlotsLayout,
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
    const config = await getWelcomeMessageConfig()
    return Response.json(config, { headers: { "Cache-Control": "no-store" } })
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
      enabled?: unknown
      slot?: unknown
      titolo?: unknown
      testo?: unknown
      attivo?: unknown
      items?: unknown
    }

    if (body.action === "toggle") {
      if (typeof body.enabled !== "boolean") {
        return Response.json({ error: "Parametro enabled mancante" }, { status: 400 })
      }
      const config = await setWelcomeMessageEnabled(body.enabled)
      return Response.json(config, { headers: { "Cache-Control": "no-store" } })
    }

    if (body.action === "save_slot") {
      if (typeof body.slot !== "string" || !body.slot.trim()) {
        return Response.json({ error: "Slot mancante" }, { status: 400 })
      }
      const titolo = typeof body.titolo === "string" ? body.titolo : ""
      const testo = typeof body.testo === "string" ? body.testo : ""
      const attivo = typeof body.attivo === "boolean" ? body.attivo : undefined
      const config = await saveWelcomeMessageSlot({
        slot: body.slot,
        titolo,
        testo,
        attivo,
        userEmail: admin,
      })
      return Response.json(config, { headers: { "Cache-Control": "no-store" } })
    }

    if (body.action === "delete_slot") {
      if (typeof body.slot !== "string" || !body.slot.trim()) {
        return Response.json({ error: "Slot mancante" }, { status: 400 })
      }
      const config = await deleteWelcomeMessageSlot({ slot: body.slot })
      return Response.json(config, { headers: { "Cache-Control": "no-store" } })
    }

    if (body.action === "save_layout") {
      if (!Array.isArray(body.items)) {
        return Response.json({ error: "Parametro items non valido" }, { status: 400 })
      }
      const items = body.items.map(entry => {
        const obj = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {}
        return {
          slot: typeof obj.slot === "string" ? obj.slot : "",
          attivo: Boolean(obj.attivo),
        }
      })
      const config = await saveWelcomeSlotsLayout({ items, userEmail: admin })
      return Response.json(config, { headers: { "Cache-Control": "no-store" } })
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
