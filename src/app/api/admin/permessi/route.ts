import { NextRequest } from "next/server"
import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { isAdmin, getPermessi, setPermessi } from "@/lib/config"
import { getWelcomeMessageUsers } from "@/lib/welcome-message"
import { logError } from "@/lib/logger"
import { Branca } from "@/types"

async function checkAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) return null
  const admin = await isAdmin(session.user.email)
  return admin ? session.user.email : null
}

export async function GET() {
  const admin = await checkAdmin()
  if (!admin) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  const [permessi, messaggioIniziale] = await Promise.all([
    getPermessi(),
    getWelcomeMessageUsers(),
  ])
  return Response.json({ permessi, messaggioIniziale })
}

export async function POST(req: NextRequest) {
  const admin = await checkAdmin()
  if (!admin) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  try {
    const body = (await req.json()) as {
      email?: unknown
      branche?: unknown
      messaggioIniziale?: unknown
    }
    const email = typeof body.email === "string" ? body.email.trim() : ""
    if (!email) return Response.json({ error: "Email mancante" }, { status: 400 })

    const hasBranche = Boolean(body.branche && typeof body.branche === "object" && !Array.isArray(body.branche))
    const hasMsg = typeof body.messaggioIniziale === "boolean"
    if (!hasBranche && !hasMsg) {
      return Response.json({ error: "Dati permessi mancanti" }, { status: 400 })
    }

    await setPermessi(
      email,
      hasBranche ? (body.branche as Partial<Record<Branca, boolean>>) : {},
      hasMsg ? (body.messaggioIniziale as boolean) : undefined
    )
    return Response.json({ success: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({ tipo: "Sheets", route: "POST /api/admin/permessi", utente: admin, messaggio: msg, stack: e instanceof Error ? e.stack : undefined })
    return Response.json({ error: msg }, { status: 500 })
  }
}
