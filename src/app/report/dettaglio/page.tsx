export const instant = false
export const prefetch = "force-disabled"

import { getServerSession } from "next-auth"
import { connection } from "next/server"
import { authOptions } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getConfig, getAnnoAttivoName, listBilanci } from "@/lib/config"
import { getBrancheDisponibili, getMovimenti } from "@/lib/sheets"
import { BRANCHE } from "@/types"
import AppHeader from "@/components/AppHeader"
import ReportDettaglio, { ReportDettaglioRiga } from "@/components/ReportDettaglio"

export default async function ReportDettaglioPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const searchParams = await props.searchParams
  await connection()
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) redirect("/login")

  const [config, bilanci] = await Promise.all([getConfig(), listBilanci()])
  const fileId = (searchParams?.fileId as string) || config.annoAttivo

  let righe: ReportDettaglioRiga[] = []
  let branche: string[] = []
  if (fileId) {
    const disponibili = await getBrancheDisponibili(fileId, BRANCHE)
    const presenti = BRANCHE.filter(b => disponibili.has(b))
    branche = presenti
    const per = await Promise.all(
      presenti.map(async b => {
        const movs = await getMovimenti(fileId, b).catch(() => [])
        return movs.map(m => ({
          branca: b as string,
          data: m.data,
          inOut: m.inOut,
          modalita: m.modalita,
          fondo: m.fondo,
          note: m.note,
          importo: m.importo,
        }))
      })
    )
    righe = per.flat()
  }
  const annoName = await getAnnoAttivoName(fileId)
  const selectedName = bilanci.find(b => b.id === fileId)?.name || annoName

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-900">
      <AppHeader backHref="/report" backLabel="Report">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon-prima-nota.png" alt="" width={32} height={32} className="w-8 h-8 flex-shrink-0" />
        <span className="font-bold text-white text-base">Report Dettaglio</span>
        {annoName && <span className="text-sm text-slate-300 hidden sm:inline">{annoName}</span>}
      </AppHeader>

      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-8">
        <ReportDettaglio
          righe={righe}
          branche={branche}
          bilanci={bilanci.map(b => ({ id: b.id, name: b.name }))}
          annoAttivoId={config.annoAttivo}
          selectedId={fileId}
          selectedName={selectedName}
        />
      </main>
    </div>
  )
}
