import { Branca } from "@/types"

export interface GirocontoRef {
  brancaP: Branca
  idNotaP: string
  brancaD: Branca
  idNotaD: string
}

const GIROCONTO_NEW_RE =
  /^GIROCONTO\s*\|\s*da:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*-->\s*a:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*\(\s*([A-Za-z0-9_-]+)\s*-->\s*([A-Za-z0-9_-]+)\s*\)$/

const GIROCONTO_LEGACY_RE =
  /^GIROCONTO DA:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*-\s*([A-Za-z0-9_-]+)\s+A:\s*(LC|CdA|EG|Novi|Clan|CoCa|Gruppo)\s*-\s*([A-Za-z0-9_-]+)$/

/** Formatta il codice standard condiviso dalle due scritture di un giroconto. */
export function formatGirocontoCodice(ref: GirocontoRef): string {
  return `GIROCONTO | da: ${ref.brancaP} --> a: ${ref.brancaD}\n(${ref.idNotaP} --> ${ref.idNotaD})`
}

/** Estrae branca e ID nota di provenienza/destinazione dal campo Codice di un giroconto. */
export function parseGirocontoCodice(codice: string | undefined | null): GirocontoRef | null {
  if (!codice) return null
  const trimmed = codice.trim()

  const mNew = GIROCONTO_NEW_RE.exec(trimmed)
  if (mNew) {
    const brancaP = mNew[1] as Branca
    const brancaD = mNew[2] as Branca
    if (brancaP === brancaD) return null
    return { brancaP, idNotaP: mNew[3], brancaD, idNotaD: mNew[4] }
  }

  const mLegacy = GIROCONTO_LEGACY_RE.exec(trimmed)
  if (mLegacy) {
    const brancaP = mLegacy[1] as Branca
    const brancaD = mLegacy[3] as Branca
    if (brancaP === brancaD) return null
    return { brancaP, idNotaP: mLegacy[2], brancaD, idNotaD: mLegacy[4] }
  }

  return null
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
