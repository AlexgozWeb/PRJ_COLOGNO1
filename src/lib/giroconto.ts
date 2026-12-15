import { Branca } from "@/types"

export interface GirocontoRef {
  brancaP: Branca
  idNotaP: string
  brancaD: Branca
  idNotaD: string
}

const GIROCONTO_RE =
  /^GIROCONTO DA:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*-\s*([A-Za-z0-9_-]+)\s+A:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*-\s*([A-Za-z0-9_-]+)$/

/** Formatta il codice standard condiviso dalle due scritture di un giroconto. */
export function formatGirocontoCodice(ref: GirocontoRef): string {
  return `GIROCONTO DA: ${ref.brancaP} - ${ref.idNotaP} A: ${ref.brancaD} - ${ref.idNotaD}`
}

/** Estrae branca e ID nota di provenienza/destinazione dal campo Codice di un giroconto. */
export function parseGirocontoCodice(codice: string | undefined | null): GirocontoRef | null {
  if (!codice) return null
  const m = GIROCONTO_RE.exec(codice.trim())
  if (!m) return null
  const brancaP = m[1] as Branca
  const idNotaP = m[2]
  const brancaD = m[3] as Branca
  const idNotaD = m[4]
  if (brancaP === brancaD) return null
  return { brancaP, idNotaP, brancaD, idNotaD }
}

/** Restituisce l'altra scrittura collegata dato un riferimento giroconto e la nota corrente. */
export function getContropartita(
  ref: GirocontoRef,
  currentBranca: Branca,
  currentIdNota: string
): { otherBranca: Branca; otherIdNota: string; side: "P" | "D" } | null {
  if (currentBranca === ref.brancaP && currentIdNota === ref.idNotaP) {
    return { otherBranca: ref.brancaD, otherIdNota: ref.idNotaD, side: "P" }
  }
  if (currentBranca === ref.brancaD && currentIdNota === ref.idNotaD) {
    return { otherBranca: ref.brancaP, otherIdNota: ref.idNotaP, side: "D" }
  }
  return null
}

/** Verifica se due riferimenti giroconto identificano la stessa coppia di scritture. */
export function isSameGiroconto(a: GirocontoRef, b: GirocontoRef): boolean {
  return (
    a.brancaP === b.brancaP &&
    a.idNotaP === b.idNotaP &&
    a.brancaD === b.brancaD &&
    a.idNotaD === b.idNotaD
  )
}
