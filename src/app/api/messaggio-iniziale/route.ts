import { getServerSession } from "next-auth"
import { authOptions } from "@/lib/auth"
import { getWelcomeMessageForUser, setWelcomeMessageUser } from "@/lib/welcome-message"
import { logError } from "@/lib/logger"

export async function GET() {
  const session = await getServerSession(authOptions)
  const email = session?.user?.email
  if (!email) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  try {
    const message = await getWelcomeMessageForUser(email)
    return Response.json({ message }, { headers: { "Cache-Control": "no-store" } })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "GET /api/messaggio-iniziale",
      utente: email,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return Response.json({ error: msg }, { status: 500 })
  }
}

export async function POST() {
  const session = await getServerSession(authOptions)
  const email = session?.user?.email
  if (!email) return Response.json({ error: "Non autorizzato" }, { status: 401 })

  try {
    await setWelcomeMessageUser(email, false)
    return Response.json({ success: true })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Errore interno"
    await logError({
      tipo: "Sheets",
      route: "POST /api/messaggio-iniziale",
      utente: email,
      messaggio: msg,
      stack: e instanceof Error ? e.stack : undefined,
    })
    return Response.json({ error: msg }, { status: 500 })
  }
}
