import { put, list, del, copy } from "@vercel/blob"
import { Branca, BRANCA_CODICE, AllegatoFile } from "@/types"

export type { AllegatoFile }

/** Estrae i numeri di 4 cifre dal nome del file e li concatena. Es. "Bilancio 2026-2027" → "20262027" */
export function parseAnnoFromFileName(name: string): string {
  const years = name.match(/\d{4}/g) || []
  return years.join("")
}

function notaPrefix(anno: string, branca: Branca, idNota: string): string {
  return `allegati/${anno}/${BRANCA_CODICE[branca]}/${idNota}/`
}

const MAX_NOME_FILE = 100

/** Tiene solo l'ultimo segmento del nome e sostituisce i caratteri non sicuri; l'estensione viene conservata. */
export function sanitizeFilename(name: string): string {
  const base = (name.split(/[\\/]/).pop() || "").replace(/[^A-Za-z0-9._ -]/g, "_").replace(/^[.\s]+/, "").trim()
  if (!base) return "allegato"
  if (base.length <= MAX_NOME_FILE) return base
  const dot = base.lastIndexOf(".")
  const ext = dot > 0 ? base.slice(dot).slice(0, 10) : ""
  return base.slice(0, MAX_NOME_FILE - ext.length) + ext
}

export async function uploadAllegato(
  anno: string,
  branca: Branca,
  idNota: string,
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<AllegatoFile> {
  const safeName = sanitizeFilename(filename)
  const pathname = `${notaPrefix(anno, branca, idNota)}${safeName}`
  const blob = await put(pathname, buffer, {
    access: "private",
    contentType: mimeType,
  })
  return { id: blob.url, name: safeName, mimeType }
}

function mimeFromExt(filename: string): string {
  const ext = filename.split(".").pop()?.toLowerCase()
  if (ext === "pdf") return "application/pdf"
  if (ext === "png") return "image/png"
  return "image/jpeg"
}

export async function listAllegati(anno: string, branca: Branca, idNota: string): Promise<AllegatoFile[]> {
  const prefix = notaPrefix(anno, branca, idNota)
  const { blobs } = await list({ prefix })
  return blobs.map(b => {
    const name = b.pathname.split("/").pop() || b.pathname
    return { id: b.url, name, mimeType: mimeFromExt(name) }
  })
}

export async function listAllegatiCancellati(anno: string, idNota: string): Promise<AllegatoFile[]> {
  const { blobs } = await list({ prefix: `allegati/${anno}/cancellazioni/${idNota}/` })
  return blobs.map(b => {
    const name = b.pathname.split("/").pop() || b.pathname
    return { id: b.url, name, mimeType: mimeFromExt(name) }
  })
}

export async function deleteArchivedAllegati(anno: string, idNota: string): Promise<void> {
  const { blobs } = await list({ prefix: `allegati/${anno}/cancellazioni/${idNota}/` })
  if (blobs.length > 0) await del(blobs.map(b => b.url))
}

export async function deleteAllegato(url: string): Promise<void> {
  await del(url)
}

/** Sposta gli allegati di una nota cancellata in allegati/{anno}/cancellazioni/{idNota}/ (copia, poi elimina l'originale). */
export async function archiveNotaAllegati(anno: string, branca: Branca, idNota: string): Promise<void> {
  const { blobs } = await list({ prefix: notaPrefix(anno, branca, idNota) })
  for (const b of blobs) {
    const name = b.pathname.split("/").pop() || b.pathname
    await copy(b.url, `allegati/${anno}/cancellazioni/${idNota}/${name}`, { access: "private", addRandomSuffix: false, allowOverwrite: true })
    await del(b.url)
  }
}

/** Carica un allegato su una nota e lo copia nella cartella Blob della contropartita del giroconto. */
export async function uploadAllegatoGiroconto(
  anno: string,
  brancaA: Branca,
  idNotaA: string,
  brancaB: Branca,
  idNotaB: string,
  filename: string,
  mimeType: string,
  buffer: Buffer
): Promise<{ allegatoA: AllegatoFile; allegatoB: AllegatoFile }> {
  const safeName = sanitizeFilename(filename)
  const pathnameA = `${notaPrefix(anno, brancaA, idNotaA)}${safeName}`
  const pathnameB = `${notaPrefix(anno, brancaB, idNotaB)}${safeName}`
  const blobA = await put(pathnameA, buffer, {
    access: "private",
    contentType: mimeType,
    addRandomSuffix: false,
    allowOverwrite: true,
  })
  const blobB = await copy(blobA.url, pathnameB, {
    access: "private",
    contentType: mimeType,
    addRandomSuffix: false,
    allowOverwrite: true,
  })
  return {
    allegatoA: { id: blobA.url, name: safeName, mimeType },
    allegatoB: { id: blobB.url, name: safeName, mimeType },
  }
}

/** Elimina da Vercel Blob gli allegati di una nota corrispondenti al nome file indicato. */
export async function deleteAllegatoByName(
  anno: string,
  branca: Branca,
  idNota: string,
  filename: string
): Promise<void> {
  const { blobs } = await list({ prefix: notaPrefix(anno, branca, idNota) })
  const targets = blobs.filter(b => {
    const rawName = b.pathname.split("/").pop() || ""
    let decoded = rawName
    try {
      decoded = decodeURIComponent(rawName)
    } catch {}
    return rawName === filename || decoded === filename
  })
  if (targets.length > 0) await del(targets.map(b => b.url))
}
