export const instant = false
export const prefetch = "force-disabled"

import { getServerSession } from "next-auth"
import { connection } from "next/server"
import { authOptions } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getConfig, getAnnoAttivoName, listBilanci } from "@/lib/config"
import { getBrancheDisponibili, getMovimenti, getRimanenzeInizioAnno } from "@/lib/sheets"
import { BRANCHE } from "@/types"
import type { ReportRiga } from "@/lib/report-prima-nota"
import { createEmptyRimanenze } from "@/lib/report-stato-branche"
import AppHeader from "@/components/AppHeader"
import ReportStatoBranche from "@/components/ReportStatoBranche"

function StatoBrancheHeaderIcon() {
  return (
    <svg viewBox="0 0 24 24" width="28" height="28" fill="none" aria-hidden="true" className="flex-shrink-0">
      <rect x="2" y="12" width="5" height="9" rx="1.2" fill="#34d399" />
      <rect x="9.5" y="7" width="5" height="14" rx="1.2" fill="#38bdf8" />
      <rect x="17" y="3" width="5" height="18" rx="1.2" fill="#fbbf24" />
    </svg>
  )
}

export default async function ReportStatoBranchePage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const searchParams = await props.searchParams
  await connection()
  const session = await getServerSession(authOptions)
  if (!session?.user?.email) redirect("/login")

  const [config, bilanci] = await Promise.all([getConfig(), listBilanci()])
  const fileId = (searchParams?.fileId as string) || config.annoAttivo

  let righe: ReportRiga[] = []
  let branche: string[] = []
  let rimanenze = createEmptyRimanenze(false)

  if (fileId) {
    const [disponibili, rim] = await Promise.all([
      getBrancheDisponibili(fileId, BRANCHE),
      getRimanenzeInizioAnno(fileId),
    ])
    rimanenze = rim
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
        <StatoBrancheHeaderIcon />
        <span className="font-bold text-white text-base">Report Stato Branche</span>
        {annoName && <span className="text-sm text-slate-300 hidden sm:inline">{annoName}</span>}
      </AppHeader>

      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-4 sm:py-8">
        <ReportStatoBranche
          righe={righe}
          branche={branche}
          rimanenze={rimanenze}
          bilanci={bilanci.map(b => ({ id: b.id, name: b.name }))}
          annoAttivoId={config.annoAttivo}
          selectedId={fileId}
          selectedName={selectedName}
        />
      </main>
    </div>
  )
}
