import assert from "node:assert/strict"
import fs from "node:fs"
import Module, { createRequire } from "node:module"
import path from "node:path"
import { beforeEach, describe, test } from "node:test"
import ts from "typescript"

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, "src")

process.env.APP_CONFIG_SHEET_ID = "test-config-sheet"

// ── Stato isolato per ogni test ─────────────────────────────────────────────
const state = {
  session: { user: { email: "userLc@scout.it" } },
  adminEmails: ["admin@scout.it"],
  permessi: {
    "userLc@scout.it": { LC: true, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: false },
    "userGruppo@scout.it": { LC: false, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: true },
  },
  spreadsheetTitle: "Bilancio 2026-2027",
  annoAttivo: "test-bilancio-id",
  maxAttachmentSizeMb: 2,
  tabs: new Map(),
  blobs: new Map(),
  failArchiveForId: null,
  logs: [],
}

function colToIndex(letters) {
  let idx = 0
  for (const ch of letters.toUpperCase()) {
    idx = idx * 26 + (ch.charCodeAt(0) - 64)
  }
  return idx - 1
}

function parseA1Range(rangeStr) {
  const bangIdx = rangeStr.lastIndexOf("!")
  if (bangIdx < 0) throw new Error(`Range non valido: ${rangeStr}`)
  const sheetRaw = rangeStr.slice(0, bangIdx).trim()
  const sheetName =
    sheetRaw.startsWith("'") && sheetRaw.endsWith("'")
      ? sheetRaw.slice(1, -1).replace(/''/g, "'")
      : sheetRaw
  const a1 = rangeStr.slice(bangIdx + 1).trim()
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+)?)?$/i.exec(a1)
  if (!m) throw new Error(`Notazione A1 non supportata: ${rangeStr}`)
  const startCol = colToIndex(m[1])
  const startRow = Number(m[2])
  const endCol = m[3] ? colToIndex(m[3]) : startCol
  const endRow = m[4] ? Number(m[4]) : m[3] ? Infinity : startRow
  return { sheetName, startCol, startRow, endCol, endRow }
}

function findTabGrid(sheetName) {
  for (const [title, grid] of state.tabs.entries()) {
    if (title.toLowerCase() === sheetName.toLowerCase()) return grid
  }
  throw new Error(`Unable to parse range: ${sheetName}`)
}

function formatCellValue(v, unformatted) {
  if (v === undefined || v === null || v === "") return ""
  if (unformatted) return v
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE"
  if (typeof v === "string" && v.startsWith("=")) return "OK!"
  return String(v)
}

function readRange(rangeStr, valueRenderOption) {
  const { sheetName, startCol, startRow, endCol, endRow } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  const unformatted = valueRenderOption === "UNFORMATTED_VALUE"
  const lastRow = endRow === Infinity ? grid.length : endRow
  const out = []
  for (let r = startRow; r <= lastRow; r++) {
    const srcRow = grid[r - 1] || []
    const row = []
    for (let c = startCol; c <= endCol; c++) {
      row.push(formatCellValue(srcRow[c], unformatted))
    }
    out.push(row)
  }
  return out
}

function writeRange(rangeStr, values, valueInputOption) {
  const { sheetName, startCol, startRow } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  for (let ri = 0; ri < values.length; ri++) {
    const targetRowIdx = startRow - 1 + ri
    if (!grid[targetRowIdx]) grid[targetRowIdx] = []
    const srcRow = values[ri] || []
    for (let ci = 0; ci < srcRow.length; ci++) {
      let val = srcRow[ci]
      if (valueInputOption === "USER_ENTERED" && typeof val === "string" && val.startsWith("'")) {
        val = val.slice(1)
      }
      grid[targetRowIdx][startCol + ci] = val
    }
  }
}

function makeBranchGrid(initialRows = []) {
  const grid = []
  grid[2] = [
    "N°", "Data", "In/Out", "Modalità", "Fondo", "Importo", "Codice", "Note",
    "Status", "ID_NOTA", "Allegati", "Modificato da", "Modificato il", "Creato da", "Creato il",
  ]
  for (let r = 3; r < 30; r++) {
    grid[r] = Array(15).fill("")
    grid[r][8] = `=STATUS_FORMULA_R${r + 1}`
  }
  initialRows.forEach((vals, i) => {
    const r = 3 + i
    for (let c = 0; c < vals.length; c++) {
      if (c === 8) continue
      grid[r][c] = vals[c]
    }
  })
  return grid
}

function makeStoricoGrid(initialRows = []) {
  const grid = []
  grid[2] = [
    "N°", "Data", "In/Out", "Modalità", "Fondo", "Importo", "Codice", "Note",
    "Branca", "ID_NOTA", "Allegati", "Modificato da", "Modificato il", "Creato da", "Creato il",
    "Cancellato da", "Cancellato il",
  ]
  for (let r = 3; r < 30; r++) {
    grid[r] = Array(17).fill("")
  }
  initialRows.forEach((vals, i) => {
    const r = 3 + i
    for (let c = 0; c < vals.length; c++) {
      grid[r][c] = vals[c]
    }
  })
  return grid
}

function resetState() {
  state.session = { user: { email: "userLc@scout.it" } }
  state.adminEmails = ["admin@scout.it"]
  state.permessi = {
    "userLc@scout.it": { LC: true, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: false },
    "userGruppo@scout.it": { LC: false, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: true },
  }
  state.spreadsheetTitle = "Bilancio 2026-2027"
  state.annoAttivo = "test-bilancio-id"
  state.maxAttachmentSizeMb = 2
  state.blobs = new Map()
  state.failArchiveForId = null
  state.logs = []

  state.tabs = new Map([
    [
      "LC",
      makeBranchGrid([
        [1, "01/12/2026", "Entrata", "Contanti", "Materiale", 200, "INI", "Fondo iniziale", "", "BLC022", false, "-", "-", "admin@scout.it", "01/12/2026 09:00"],
      ]),
    ],
    ["CdA", makeBranchGrid()],
    ["EG", makeBranchGrid()],
    ["Novi", makeBranchGrid()],
    ["Clan", makeBranchGrid()],
    ["CoCa", makeBranchGrid()],
    [
      "Gruppo",
      makeBranchGrid([
        [1, "01/12/2026", "Entrata", "Carta", "Altro", 500, "INI", "Cassa gruppo", "", "GRU011", false, "-", "-", "admin@scout.it", "01/12/2026 09:00"],
      ]),
    ],
    [
      "Storico Cancellazioni",
      makeStoricoGrid([
        ["", "01/11/2026", "Uscita", "Contanti", "Materiale", 25, "OLD", "Vecchia nota EG", "EG", "BEG005", false, "-", "-", "admin@scout.it", "01/11/2026 10:00", "admin@scout.it", "02/11/2026 10:00"],
      ]),
    ],
  ])
}

// ── Mock dei confini esterni (Sheets, Blob, NextAuth, NextRequest, Config, Logger) ──
class FakeNextRequest extends Request {
  constructor(input, init) {
    super(input, init)
    this.nextUrl = new URL(this.url)
  }
}

const fakeNextAuth = {
  getServerSession: async () => state.session,
}

const fakeNextServer = {
  NextRequest: FakeNextRequest,
}

const fakeAuth = {
  authOptions: {},
}

const fakeLogger = {
  logError: async entry => {
    state.logs.push(entry)
  },
}

const fakeConfig = {
  getConfig: async () => ({
    annoAttivo: state.annoAttivo,
    adminEmails: state.adminEmails,
    maxAttachmentSizeMb: state.maxAttachmentSizeMb,
  }),
  isAdmin: async email => state.adminEmails.includes(email),
  getUserPermessi: async email =>
    state.permessi[email] || { LC: false, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: false },
  getAnnoAttivoName: async () => state.spreadsheetTitle,
  getListeValori: async () => ({
    inOut: [
      { valore: "Entrata", textColor: "#047857", bgColor: "#D1FAE5" },
      { valore: "Uscita", textColor: "#B91C1C", bgColor: "#FEE2E2" },
    ],
    modalita: [
      { valore: "Carta", textColor: "", bgColor: "" },
      { valore: "Contanti", textColor: "", bgColor: "" },
    ],
    fondo: [
      { valore: "Materiale", textColor: "", bgColor: "" },
      { valore: "VdB", textColor: "", bgColor: "" },
      { valore: "Altro", textColor: "", bgColor: "" },
    ],
  }),
}

const fakeGoogleAuth = {
  getSheetsClient: () => ({
    spreadsheets: {
      get: async () => ({
        data: {
          properties: { title: state.spreadsheetTitle },
          sheets: Array.from(state.tabs.keys()).map(title => ({ properties: { title } })),
        },
      }),
      values: {
        get: async ({ range, valueRenderOption }) => ({
          data: { values: readRange(range, valueRenderOption) },
        }),
        update: async ({ range, valueInputOption, requestBody }) => {
          writeRange(range, requestBody.values || [], valueInputOption)
          return { data: {} }
        },
        batchUpdate: async ({ requestBody }) => {
          for (const item of requestBody.data || []) {
            writeRange(item.range, item.values || [], requestBody.valueInputOption)
          }
          return { data: {} }
        },
      },
    },
  }),
}

const fakeVercelBlob = {
  put: async (pathname, body, options = {}) => {
    if (options.access !== "private") throw new Error("Blob put deve usare access: private")
    if (state.blobs.has(pathname) && !options.allowOverwrite) {
      throw new Error(`Blob già esistente: ${pathname}`)
    }
    const buffer = Buffer.isBuffer(body) ? Buffer.from(body) : Buffer.from(body)
    const url = `https://teststore.private.blob.vercel-storage.com/${pathname}`
    const contentType = options.contentType || "application/octet-stream"
    state.blobs.set(pathname, { pathname, url, contentType, buffer })
    return { url, downloadUrl: url, pathname, contentType, contentDisposition: "", etag: "etag-1" }
  },
  copy: async (fromUrlOrPathname, toPathname, options = {}) => {
    if (options.access !== "private") throw new Error("Blob copy deve usare access: private")
    if (state.failArchiveForId && toPathname.includes(`/cancellazioni/${state.failArchiveForId}/`)) {
      throw new Error(`Errore simulato archiviazione Blob per ${state.failArchiveForId}`)
    }
    let src = null
    for (const b of state.blobs.values()) {
      if (b.url === fromUrlOrPathname || b.pathname === fromUrlOrPathname) {
        src = b
        break
      }
    }
    if (!src) throw new Error(`Blob sorgente non trovato: ${fromUrlOrPathname}`)
    if (state.blobs.has(toPathname) && !options.allowOverwrite) {
      throw new Error(`Blob destinazione già esistente: ${toPathname}`)
    }
    const url = `https://teststore.private.blob.vercel-storage.com/${toPathname}`
    const contentType = options.contentType || "application/octet-stream"
    state.blobs.set(toPathname, { pathname: toPathname, url, contentType, buffer: Buffer.from(src.buffer) })
    return { url, downloadUrl: url, pathname: toPathname, contentType, contentDisposition: "", etag: "etag-2" }
  },
  list: async ({ prefix } = {}) => {
    const blobs = Array.from(state.blobs.values())
      .filter(b => !prefix || b.pathname.startsWith(prefix))
      .map(b => ({
        url: b.url,
        downloadUrl: b.url,
        pathname: b.pathname,
        size: b.buffer.length,
        uploadedAt: new Date(),
        etag: "etag-list",
      }))
    return { blobs, hasMore: false }
  },
  del: async urlOrPathname => {
    const items = Array.isArray(urlOrPathname) ? urlOrPathname : [urlOrPathname]
    for (const item of items) {
      for (const [pathname, b] of state.blobs.entries()) {
        if (b.url === item || b.pathname === item) {
          state.blobs.delete(pathname)
        }
      }
    }
  },
}

// ── Caricatore TypeScript in-process ────────────────────────────────────────
const MOCK_BY_FILE = new Map([
  [path.join(SRC_DIR, "lib", "auth.ts"), fakeAuth],
  [path.join(SRC_DIR, "lib", "google-auth.ts"), fakeGoogleAuth],
  [path.join(SRC_DIR, "lib", "config.ts"), fakeConfig],
  [path.join(SRC_DIR, "lib", "logger.ts"), fakeLogger],
])

Module._extensions[".ts"] = function compileTs(mod, filename) {
  const source = fs.readFileSync(filename, "utf8")
  const { outputText } = ts.transpileModule(source, {
    fileName: filename,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true,
    },
  })
  mod._compile(outputText, filename)
}

const origResolveFilename = Module._resolveFilename
Module._resolveFilename = function resolveWithAlias(request, parent, isMain, options) {
  const mapped = request.startsWith("@/") ? path.join(SRC_DIR, request.slice(2)) : request
  return origResolveFilename.call(this, mapped, parent, isMain, options)
}

const origLoad = Module._load
Module._load = function loadWithMocks(request, parent, isMain) {
  if (request === "next-auth") return fakeNextAuth
  if (request === "next/server") return fakeNextServer
  if (request === "next/cache") return { revalidatePath: () => {}, revalidateTag: () => {} }
  if (request === "@vercel/blob") return fakeVercelBlob

  try {
    const resolved = Module._resolveFilename(request, parent, isMain)
    if (MOCK_BY_FILE.has(resolved)) {
      return MOCK_BY_FILE.get(resolved)
    }
  } catch {
    // lascia gestire a Node (es. moduli built-in)
  }
  return origLoad.call(this, request, parent, isMain)
}

const cjsRequire = createRequire(import.meta.url)
const girocontoHelper = cjsRequire(path.join(SRC_DIR, "lib", "giroconto.ts"))
const sheetsLib = cjsRequire(path.join(SRC_DIR, "lib", "sheets.ts"))
const girocontoRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "giroconto", "route.ts"))
const girocontoAllegatiRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "giroconto", "allegati", "route.ts"))
const movimentiBrancaRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "movimenti", "[branca]", "route.ts"))

// ── Helper chiamate HTTP simulate ───────────────────────────────────────────
function jsonReq(url, method, body) {
  return new FakeNextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

function uploadAllegatoReq(branca, idNota, filename, content, mimeType) {
  const fd = new FormData()
  fd.append("branca", branca)
  fd.append("idNota", idNota)
  fd.append("file", new File([content], filename, { type: mimeType }))
  return new FakeNextRequest("http://localhost:3000/api/giroconto/allegati", {
    method: "POST",
    body: fd,
  })
}

async function createSampleGiroconto({
  brancaP = "LC",
  brancaD = "Gruppo",
  data = "15/12/2026",
  modalita = "Contanti",
  fondo = "Materiale",
  importo = 100,
  note = "Giroconto prova",
} = {}) {
  const getRes = await girocontoRoute.GET(
    new FakeNextRequest(`http://localhost:3000/api/giroconto?brancaP=${brancaP}&brancaD=${brancaD}`)
  )
  assert.equal(getRes.status, 200)
  const ids = await getRes.json()

  const postRes = await girocontoRoute.POST(
    jsonReq("http://localhost:3000/api/giroconto", "POST", {
      brancaP,
      brancaD,
      expectedIdNotaP: ids.idNotaP,
      expectedIdNotaD: ids.idNotaD,
      data,
      modalita,
      fondo,
      importo,
      note,
    })
  )
  assert.equal(postRes.status, 200)
  return await postRes.json()
}

// ── Suite di test ───────────────────────────────────────────────────────────
describe("Feature Giroconto — Suite completa", () => {
  beforeEach(() => {
    resetState()
  })

  test("TC01: helper puri giroconto.ts (format, parse, contropartita, isSame)", () => {
    const ref = { brancaP: "LC", idNotaP: "BLC023", brancaD: "Gruppo", idNotaD: "GRU012" }
    const codice = girocontoHelper.formatGirocontoCodice(ref)
    assert.equal(codice, "GIROCONTO | da: LC --> a: Gruppo\n(BLC023 --> GRU012)")
    assert.deepEqual(girocontoHelper.parseGirocontoCodice(codice), ref)
    assert.deepEqual(
      girocontoHelper.parseGirocontoCodice("  GIROCONTO | da:  CdA --> a: CoCa\r\n(CDA001 --> COC005)  "),
      { brancaP: "CdA", idNotaP: "CDA001", brancaD: "CoCa", idNotaD: "COC005" }
    )
    // Retrocompatibilità con il vecchio formato
    assert.deepEqual(
      girocontoHelper.parseGirocontoCodice("GIROCONTO DA: LC - BLC023 A: Gruppo - GRU012"),
      ref
    )
    assert.equal(
      girocontoHelper.parseGirocontoCodice("GIROCONTO | da: LC --> a: LC\n(BLC001 --> BLC002)"),
      null
    )
    assert.equal(girocontoHelper.parseGirocontoCodice("GIROCONTO DA: LC - BLC001 A: LC - BLC002"), null)
    assert.equal(girocontoHelper.parseGirocontoCodice("QUOTA"), null)
    assert.equal(girocontoHelper.parseGirocontoCodice(null), null)

    assert.deepEqual(girocontoHelper.getContropartita(ref, "LC", "BLC023"), {
      otherBranca: "Gruppo",
      otherIdNota: "GRU012",
      side: "P",
    })
    assert.deepEqual(girocontoHelper.getContropartita(ref, "Gruppo", "GRU012"), {
      otherBranca: "LC",
      otherIdNota: "BLC023",
      side: "D",
    })
    assert.equal(girocontoHelper.getContropartita(ref, "LC", "BLC999"), null)
    assert.equal(girocontoHelper.isSameGiroconto(ref, { ...ref }), true)
    assert.equal(girocontoHelper.isSameGiroconto(ref, { ...ref, idNotaD: "GRU099" }), false)
  })

  test("TC02: GET /api/giroconto calcola i primi ID liberi incluso Storico Cancellazioni", async () => {
    const res1 = await girocontoRoute.GET(
      new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo")
    )
    assert.equal(res1.status, 200)
    assert.equal(res1.headers.get("Cache-Control"), "no-store")
    assert.deepEqual(await res1.json(), {
      idNotaP: "BLC023",
      idNotaD: "GRU012",
      codice: "GIROCONTO | da: LC --> a: Gruppo\n(BLC023 --> GRU012)",
    })

    // Utente con permesso su EG vede BEG006 nonostante tab EG vuoto perché BEG005 è nello storico
    state.session = { user: { email: "admin@scout.it" } }
    const res2 = await girocontoRoute.GET(
      new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=EG&brancaD=Gruppo")
    )
    assert.equal(res2.status, 200)
    assert.deepEqual(await res2.json(), {
      idNotaP: "BEG006",
      idNotaD: "GRU012",
      codice: "GIROCONTO | da: EG --> a: Gruppo\n(BEG006 --> GRU012)",
    })
  })

  test("TC03: POST /api/giroconto crea entrambe le scritture anche senza permesso sulla destinazione", async () => {
    const created = await createSampleGiroconto({
      data: "15/12/2026",
      modalita: "Carta",
      fondo: "Materiale",
      importo: 100,
      note: "Rimborso cassa comune",
    })
    assert.equal(created.idNotaP, "BLC023")
    assert.equal(created.idNotaD, "GRU012")
    assert.equal(created.codice, "GIROCONTO | da: LC --> a: Gruppo\n(BLC023 --> GRU012)")

    const movLc = await sheetsLib.getMovimenti(state.annoAttivo, "LC")
    const movGru = await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")
    assert.equal(movLc.length, 2)
    assert.equal(movGru.length, 2)

    const pRow = movLc[1]
    const dRow = movGru[1]
    assert.equal(pRow.idNota, "BLC023")
    assert.equal(pRow.inOut, "Uscita")
    assert.equal(pRow.importo, 100)
    assert.equal(pRow.modalita, "Carta")
    assert.equal(pRow.fondo, "Materiale")
    assert.equal(pRow.codice, created.codice)
    assert.equal(pRow.note, "Rimborso cassa comune")
    assert.equal(pRow.creatoDa, "userLc@scout.it")

    assert.equal(dRow.idNota, "GRU012")
    assert.equal(dRow.inOut, "Entrata")
    assert.equal(dRow.importo, 100)
    assert.equal(dRow.modalita, "Carta")
    assert.equal(dRow.fondo, "Materiale")
    assert.equal(dRow.codice, created.codice)
    assert.equal(dRow.note, "Rimborso cassa comune")
    assert.equal(dRow.creatoDa, "userLc@scout.it")

    // Formule in colonna I intatte su entrambi i tab
    assert.equal(state.tabs.get("LC")[4][8], "=STATUS_FORMULA_R5")
    assert.equal(state.tabs.get("Gruppo")[4][8], "=STATUS_FORMULA_R5")
  })

  test("TC04: POST /api/giroconto/allegati carica su provenienza, copia su destinazione e attiva flag K su entrambe", async () => {
    await createSampleGiroconto()

    const payloadBytes = Buffer.from("fake-jpeg-bytes")
    const res = await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", payloadBytes, "image/jpeg")
    )
    assert.equal(res.status, 200)

    const blobP = state.blobs.get("allegati/20262027/BLC/BLC023/ricevuta.jpg")
    const blobD = state.blobs.get("allegati/20262027/GRU/GRU012/ricevuta.jpg")
    assert.ok(blobP, "Blob su provenienza mancante")
    assert.ok(blobD, "Blob copiato su destinazione mancante")
    assert.equal(blobP.contentType, "image/jpeg")
    assert.equal(blobD.contentType, "image/jpeg")
    assert.deepEqual(blobD.buffer, payloadBytes)

    const movLc = await sheetsLib.getMovimenti(state.annoAttivo, "LC")
    const movGru = await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")
    assert.equal(movLc[1].allegati, true)
    assert.equal(movGru[1].allegati, true)
  })

  test("TC05: Conflitto ID concorrente su branca destinazione risponde 409 ID_CONFLICT senza scrivere nulla e consente retry", async () => {
    const ids = await (
      await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo"))
    ).json()

    // Altro utente occupa GRU012 nel frattempo
    await sheetsLib.addMovimento(
      state.annoAttivo,
      "Gruppo",
      { data: "15/12/2026", inOut: "Entrata", modalita: "Carta", fondo: "Altro", importo: 50, codice: "X", note: "Altro" },
      "admin@scout.it"
    )

    const conflictRes = await girocontoRoute.POST(
      jsonReq("http://localhost:3000/api/giroconto", "POST", {
        brancaP: "LC",
        brancaD: "Gruppo",
        expectedIdNotaP: ids.idNotaP,
        expectedIdNotaD: ids.idNotaD,
        data: "15/12/2026",
        modalita: "Contanti",
        fondo: "Materiale",
        importo: 100,
        note: "Test conflitto",
      })
    )
    assert.equal(conflictRes.status, 409)
    const conflictBody = await conflictRes.json()
    assert.equal(conflictBody.code, "ID_CONFLICT")
    assert.equal(conflictBody.idNotaP, "BLC023")
    assert.equal(conflictBody.idNotaD, "GRU013")
    assert.equal(conflictBody.codice, "GIROCONTO | da: LC --> a: Gruppo\n(BLC023 --> GRU013)")

    // Nessuna scrittura parziale
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC")).length, 1)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 2)

    // Retry con i nuovi ID proposti
    const retryRes = await girocontoRoute.POST(
      jsonReq("http://localhost:3000/api/giroconto", "POST", {
        brancaP: "LC",
        brancaD: "Gruppo",
        expectedIdNotaP: conflictBody.idNotaP,
        expectedIdNotaD: conflictBody.idNotaD,
        data: "15/12/2026",
        modalita: "Contanti",
        fondo: "Materiale",
        importo: 100,
        note: "Test conflitto",
      })
    )
    assert.equal(retryRes.status, 200)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC")).length, 2)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 3)
  })

  test("TC06: Conflitto ID concorrente su branca provenienza risponde 409 ID_CONFLICT e non scrive su destinazione", async () => {
    const ids = await (
      await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo"))
    ).json()

    // Altro utente occupa BLC023 su LC
    await sheetsLib.addMovimento(
      state.annoAttivo,
      "LC",
      { data: "15/12/2026", inOut: "Uscita", modalita: "Contanti", fondo: "Materiale", importo: 10, codice: "Y", note: "Spesa" },
      "admin@scout.it"
    )

    const res = await girocontoRoute.POST(
      jsonReq("http://localhost:3000/api/giroconto", "POST", {
        brancaP: "LC",
        brancaD: "Gruppo",
        expectedIdNotaP: ids.idNotaP,
        expectedIdNotaD: ids.idNotaD,
        data: "15/12/2026",
        modalita: "Contanti",
        fondo: "Materiale",
        importo: 80,
        note: "Bloccato",
      })
    )
    assert.equal(res.status, 409)
    const body = await res.json()
    assert.equal(body.idNotaP, "BLC024")
    assert.equal(body.idNotaD, "GRU012")
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 1)
  })

  test("TC07: PUT /api/giroconto dalla branca di ORIGINE aggiorna entrambe le righe preservando Data, In/Out, Codice e formula I", async () => {
    const created = await createSampleGiroconto({
      data: "15/12/2026",
      modalita: "Contanti",
      fondo: "Materiale",
      importo: 100,
      note: "Originale",
    })

    const putRes = await girocontoRoute.PUT(
      jsonReq("http://localhost:3000/api/giroconto", "PUT", {
        branca: "LC",
        rowNumber: 5,
        idNota: "BLC023",
        modalita: "Carta",
        fondo: "VdB",
        importo: 150,
        note: "Modificata da origine",
      })
    )
    assert.equal(putRes.status, 200)
    const putBody = await putRes.json()
    assert.equal(putBody.otherBranca, "Gruppo")
    assert.equal(putBody.otherIdNota, "GRU012")

    const pRow = (await sheetsLib.getMovimenti(state.annoAttivo, "LC"))[1]
    const dRow = (await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo"))[1]

    for (const r of [pRow, dRow]) {
      assert.equal(r.data, "15/12/2026")
      assert.equal(r.codice, created.codice)
      assert.equal(r.modalita, "Carta")
      assert.equal(r.fondo, "VdB")
      assert.equal(r.importo, 150)
      assert.equal(r.note, "Modificata da origine")
      assert.equal(r.modificatoDa, "userLc@scout.it")
      assert.equal(r.creatoDa, "userLc@scout.it")
    }
    assert.equal(pRow.inOut, "Uscita")
    assert.equal(dRow.inOut, "Entrata")
    assert.equal(state.tabs.get("LC")[4][8], "=STATUS_FORMULA_R5")
    assert.equal(state.tabs.get("Gruppo")[4][8], "=STATUS_FORMULA_R5")
  })

  test("TC08: PUT /api/giroconto dalla branca di DESTINAZIONE risale a ID_NOTA_P e aggiorna entrambe le scritture", async () => {
    await createSampleGiroconto()

    state.session = { user: { email: "userGruppo@scout.it" } }
    const putRes = await girocontoRoute.PUT(
      jsonReq("http://localhost:3000/api/giroconto", "PUT", {
        branca: "Gruppo",
        rowNumber: 5,
        idNota: "GRU012",
        modalita: "Carta",
        fondo: "Altro",
        importo: 225.5,
        note: "Aggiornato da contropartita",
      })
    )
    assert.equal(putRes.status, 200)
    const body = await putRes.json()
    assert.equal(body.otherBranca, "LC")
    assert.equal(body.otherIdNota, "BLC023")

    const pRow = (await sheetsLib.getMovimenti(state.annoAttivo, "LC"))[1]
    const dRow = (await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo"))[1]
    assert.equal(pRow.importo, 225.5)
    assert.equal(dRow.importo, 225.5)
    assert.equal(pRow.note, "Aggiornato da contropartita")
    assert.equal(dRow.note, "Aggiornato da contropartita")
    assert.equal(pRow.modificatoDa, "userGruppo@scout.it")
    assert.equal(dRow.modificatoDa, "userGruppo@scout.it")
  })

  test("TC09: Aggiunta e rimozione allegati in modifica sincronizzate tra destinazione e origine (compreso flag K)", async () => {
    await createSampleGiroconto()
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("img-data"), "image/jpeg")
    )

    // Utente Gruppo aggiunge un secondo file e poi rimuove il primo
    state.session = { user: { email: "userGruppo@scout.it" } }
    const addPdfRes = await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("Gruppo", "GRU012", "fattura.pdf", Buffer.from("pdf-data"), "application/pdf")
    )
    assert.equal(addPdfRes.status, 200)
    assert.ok(state.blobs.has("allegati/20262027/GRU/GRU012/fattura.pdf"))
    assert.ok(state.blobs.has("allegati/20262027/BLC/BLC023/fattura.pdf"))

    const ricevutaUrlD = state.blobs.get("allegati/20262027/GRU/GRU012/ricevuta.jpg").url
    const delImgRes = await girocontoAllegatiRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto/allegati", "DELETE", {
        branca: "Gruppo",
        idNota: "GRU012",
        fileUrl: ricevutaUrlD,
      })
    )
    assert.equal(delImgRes.status, 200)
    assert.equal(state.blobs.has("allegati/20262027/GRU/GRU012/ricevuta.jpg"), false)
    assert.equal(state.blobs.has("allegati/20262027/BLC/BLC023/ricevuta.jpg"), false)
    assert.equal(state.blobs.has("allegati/20262027/GRU/GRU012/fattura.pdf"), true)
    assert.equal(state.blobs.has("allegati/20262027/BLC/BLC023/fattura.pdf"), true)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC"))[1].allegati, true)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo"))[1].allegati, true)

    // Utente LC rimuove l'ultimo file: colonna K deve tornare FALSE su entrambe
    state.session = { user: { email: "userLc@scout.it" } }
    const fatturaUrlP = state.blobs.get("allegati/20262027/BLC/BLC023/fattura.pdf").url
    const delPdfRes = await girocontoAllegatiRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto/allegati", "DELETE", {
        branca: "LC",
        idNota: "BLC023",
        fileUrl: fatturaUrlP,
      })
    )
    assert.equal(delPdfRes.status, 200)
    assert.equal(state.blobs.size, 0)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC"))[1].allegati, false)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo"))[1].allegati, false)
  })

  test("TC10: DELETE /api/giroconto da ORIGINE archivia nello storico, sposta righe sotto, conserva formule I e archivia allegati", async () => {
    await createSampleGiroconto({ note: "Da cancellare" })
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("img-del"), "image/jpeg")
    )

    // Movimenti successivi al giroconto per verificare lo shift in su
    await sheetsLib.addMovimento(
      state.annoAttivo,
      "LC",
      { data: "16/12/2026", inOut: "Uscita", modalita: "Contanti", fondo: "Materiale", importo: 15, codice: "POST", note: "Dopo LC" },
      "userLc@scout.it"
    )
    await sheetsLib.addMovimento(
      state.annoAttivo,
      "Gruppo",
      { data: "16/12/2026", inOut: "Entrata", modalita: "Carta", fondo: "Altro", importo: 30, codice: "POST", note: "Dopo Gruppo" },
      "userGruppo@scout.it"
    )

    const delRes = await girocontoRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto", "DELETE", {
        branca: "LC",
        rowNumber: 5,
        idNota: "BLC023",
      })
    )
    assert.equal(delRes.status, 200)
    const delBody = await delRes.json()
    assert.equal(delBody.warning, undefined)

    // Verifica righe residue nei tab branca (shift corretto)
    const movLc = await sheetsLib.getMovimenti(state.annoAttivo, "LC")
    const movGru = await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")
    assert.equal(movLc.length, 2)
    assert.equal(movLc[1].id, 5)
    assert.equal(movLc[1].idNota, "BLC024")
    assert.equal(movLc[1].note, "Dopo LC")

    assert.equal(movGru.length, 2)
    assert.equal(movGru[1].id, 5)
    assert.equal(movGru[1].idNota, "GRU013")
    assert.equal(movGru[1].note, "Dopo Gruppo")

    // Riga 6 svuotata ma formule in colonna I intatte ovunque
    assert.equal(state.tabs.get("LC")[5][1], "")
    assert.equal(state.tabs.get("LC")[4][8], "=STATUS_FORMULA_R5")
    assert.equal(state.tabs.get("LC")[5][8], "=STATUS_FORMULA_R6")
    assert.equal(state.tabs.get("Gruppo")[4][8], "=STATUS_FORMULA_R5")
    assert.equal(state.tabs.get("Gruppo")[5][8], "=STATUS_FORMULA_R6")

    // Storico Cancellazioni contiene entrambe le righe
    const storico = await sheetsLib.getStorico(state.annoAttivo)
    assert.equal(storico.length, 3)
    assert.equal(storico[1].idNota, "BLC023")
    assert.equal(storico[1].branca, "LC")
    assert.equal(storico[1].allegati, true)
    assert.equal(storico[1].cancellatoDa, "userLc@scout.it")
    assert.equal(storico[2].idNota, "GRU012")
    assert.equal(storico[2].branca, "Gruppo")
    assert.equal(storico[2].allegati, true)
    assert.equal(storico[2].cancellatoDa, "userLc@scout.it")

    // Allegati spostati in cancellazioni per entrambi gli ID
    assert.equal(state.blobs.has("allegati/20262027/BLC/BLC023/ricevuta.jpg"), false)
    assert.equal(state.blobs.has("allegati/20262027/GRU/GRU012/ricevuta.jpg"), false)
    assert.ok(state.blobs.has("allegati/20262027/cancellazioni/BLC023/ricevuta.jpg"))
    assert.ok(state.blobs.has("allegati/20262027/cancellazioni/GRU012/ricevuta.jpg"))

    // I nuovi ID non riutilizzano BLC023 / GRU012
    const nextRes = await girocontoRoute.GET(
      new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo")
    )
    assert.deepEqual(await nextRes.json(), {
      idNotaP: "BLC025",
      idNotaD: "GRU014",
      codice: "GIROCONTO | da: LC --> a: Gruppo\n(BLC025 --> GRU014)",
    })
  })

  test("TC11: DELETE /api/giroconto da DESTINAZIONE archivia entrambe le scritture in ordine P->D e sposta allegati", async () => {
    await createSampleGiroconto({ note: "Cancella da destinazione" })
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("img-dest-del"), "image/jpeg")
    )

    state.session = { user: { email: "userGruppo@scout.it" } }
    const delRes = await girocontoRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto", "DELETE", {
        branca: "Gruppo",
        rowNumber: 5,
        idNota: "GRU012",
      })
    )
    assert.equal(delRes.status, 200)
    const body = await delRes.json()
    assert.equal(body.otherBranca, "LC")
    assert.equal(body.otherIdNota, "BLC023")

    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC")).length, 1)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 1)

    const storico = await sheetsLib.getStorico(state.annoAttivo)
    assert.equal(storico.length, 3)
    assert.equal(storico[1].branca, "LC")
    assert.equal(storico[1].idNota, "BLC023")
    assert.equal(storico[2].branca, "Gruppo")
    assert.equal(storico[2].idNota, "GRU012")
    assert.equal(storico[1].cancellatoDa, "userGruppo@scout.it")

    assert.ok(state.blobs.has("allegati/20262027/cancellazioni/BLC023/ricevuta.jpg"))
    assert.ok(state.blobs.has("allegati/20262027/cancellazioni/GRU012/ricevuta.jpg"))
    assert.equal(state.blobs.has("allegati/20262027/BLC/BLC023/ricevuta.jpg"), false)
    assert.equal(state.blobs.has("allegati/20262027/GRU/GRU012/ricevuta.jpg"), false)
  })

  test("TC12: Fallimento parziale archiviazione Blob durante DELETE registra logError e restituisce warning chiaro", async () => {
    await createSampleGiroconto()
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("img-warn"), "image/jpeg")
    )

    state.failArchiveForId = "GRU012"
    const res = await girocontoRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto", "DELETE", {
        branca: "LC",
        rowNumber: 5,
        idNota: "BLC023",
      })
    )
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.ok(body.warning.includes("GRU012"))
    assert.ok(state.blobs.has("allegati/20262027/cancellazioni/BLC023/ricevuta.jpg"))
    assert.equal(state.logs.length, 1)
    assert.equal(state.logs[0].branca, "Gruppo")
  })

  test("TC13: Guardie su /api/movimenti/[branca] bloccano POST, PUT e DELETE su giroconti", async () => {
    const postResNew = await movimentiBrancaRoute.POST(
      jsonReq("http://localhost:3000/api/movimenti/LC", "POST", {
        data: "15/12/2026",
        inOut: "Uscita",
        modalita: "Contanti",
        fondo: "Materiale",
        importo: 50,
        codice: "GIROCONTO | da: LC --> a: Gruppo\n(BLC023 --> GRU012)",
        note: "Tentativo bypass",
      }),
      { params: Promise.resolve({ branca: "LC" }) }
    )
    assert.equal(postResNew.status, 400)

    const postResLegacy = await movimentiBrancaRoute.POST(
      jsonReq("http://localhost:3000/api/movimenti/LC", "POST", {
        data: "15/12/2026",
        inOut: "Uscita",
        modalita: "Contanti",
        fondo: "Materiale",
        importo: 50,
        codice: "GIROCONTO DA: LC - BLC023 A: Gruppo - GRU012",
        note: "Tentativo bypass legacy",
      }),
      { params: Promise.resolve({ branca: "LC" }) }
    )
    assert.equal(postResLegacy.status, 400)

    await createSampleGiroconto()

    const putRes = await movimentiBrancaRoute.PUT(
      jsonReq("http://localhost:3000/api/movimenti/LC", "PUT", {
        rowNumber: 5,
        data: "15/12/2026",
        inOut: "Uscita",
        modalita: "Carta",
        fondo: "Materiale",
        importo: 99,
        codice: "ALTRO",
        note: "Bypass PUT",
      }),
      { params: Promise.resolve({ branca: "LC" }) }
    )
    assert.equal(putRes.status, 400)

    const delRes = await movimentiBrancaRoute.DELETE(
      jsonReq("http://localhost:3000/api/movimenti/LC", "DELETE", {
        rowNumber: 5,
        idNota: "BLC023",
      }),
      { params: Promise.resolve({ branca: "LC" }) }
    )
    assert.equal(delRes.status, 400)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC")).length, 2)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 2)
  })

  test("TC14: Sicurezza, permessi, validazioni, StaleRowError, 404 contropartita e path traversal allegati", async () => {
    // Non autenticato -> 401
    state.session = null
    assert.equal(
      (await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo"))).status,
      401
    )
    assert.equal(
      (await girocontoRoute.POST(jsonReq("http://localhost:3000/api/giroconto", "POST", { brancaP: "LC", brancaD: "Gruppo" }))).status,
      401
    )

    // Utente senza permesso sulla branca -> 401
    state.session = { user: { email: "userGruppo@scout.it" } }
    assert.equal(
      (await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Gruppo"))).status,
      401
    )

    // Validazioni input
    state.session = { user: { email: "userLc@scout.it" } }
    assert.equal(
      (await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=LC"))).status,
      400
    )
    assert.equal(
      (
        await girocontoRoute.POST(
          jsonReq("http://localhost:3000/api/giroconto", "POST", {
            brancaP: "LC",
            brancaD: "Gruppo",
            expectedIdNotaP: "BLC023",
            expectedIdNotaD: "GRU012",
            data: "15/12/2026",
            importo: 0,
          })
        )
      ).status,
      400
    )
    assert.equal(
      (
        await girocontoRoute.POST(
          jsonReq("http://localhost:3000/api/giroconto", "POST", {
            brancaP: "LC",
            brancaD: "Gruppo",
            expectedIdNotaP: "BLC023",
            expectedIdNotaD: "GRU012",
            data: "31/02/2026",
            importo: 50,
          })
        )
      ).status,
      400
    )

    // Branca assente dal file anno attivo -> 400
    state.tabs.delete("Novi")
    assert.equal(
      (await girocontoRoute.GET(new FakeNextRequest("http://localhost:3000/api/giroconto?brancaP=LC&brancaD=Novi"))).status,
      400
    )

    // Allegati su nota non giroconto -> 400
    assert.equal(
      (await girocontoAllegatiRoute.POST(uploadAllegatoReq("LC", "BLC022", "doc.pdf", Buffer.from("x"), "application/pdf"))).status,
      400
    )

    // Crea giroconto e verifica StaleRowError + traversal URL + contropartita mancante
    await createSampleGiroconto()
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("safe"), "image/jpeg")
    )

    // Tentativo eliminazione allegato con URL di altra nota o traversal
    assert.equal(
      (
        await girocontoAllegatiRoute.DELETE(
          jsonReq("http://localhost:3000/api/giroconto/allegati", "DELETE", {
            branca: "LC",
            idNota: "BLC023",
            fileUrl: "https://teststore.private.blob.vercel-storage.com/allegati/20262027/BLC/BLC022/altro.jpg",
          })
        )
      ).status,
      400
    )
    assert.equal(
      (
        await girocontoAllegatiRoute.DELETE(
          jsonReq("http://localhost:3000/api/giroconto/allegati", "DELETE", {
            branca: "LC",
            idNota: "BLC023",
            fileUrl: "https://teststore.private.blob.vercel-storage.com/allegati/20262027/BLC/BLC023/../BLC022/altro.jpg",
          })
        )
      ).status,
      400
    )
    assert.ok(state.blobs.has("allegati/20262027/BLC/BLC023/ricevuta.jpg"))

    // StaleRowError (ID non corrispondente alla riga) -> 409
    assert.equal(
      (
        await girocontoRoute.PUT(
          jsonReq("http://localhost:3000/api/giroconto", "PUT", {
            branca: "LC",
            rowNumber: 4,
            idNota: "BLC023",
            modalita: "Carta",
            fondo: "Altro",
            importo: 100,
            note: "Stale",
          })
        )
      ).status,
      409
    )

    // Rimuovi la contropartita GRU012 manualmente dal foglio -> PUT e DELETE danno 404
    state.tabs.get("Gruppo")[4] = Array(15).fill("")
    assert.equal(
      (
        await girocontoRoute.PUT(
          jsonReq("http://localhost:3000/api/giroconto", "PUT", {
            branca: "LC",
            rowNumber: 5,
            idNota: "BLC023",
            modalita: "Carta",
            fondo: "Altro",
            importo: 100,
            note: "Orfano",
          })
        )
      ).status,
      404
    )
    assert.equal(
      (
        await girocontoRoute.DELETE(
          jsonReq("http://localhost:3000/api/giroconto", "DELETE", {
            branca: "LC",
            rowNumber: 5,
            idNota: "BLC023",
          })
        )
      ).status,
      404
    )
  })

  test("TC15: Assenza foglio Storico Cancellazioni blocca DELETE senza cancellare note o allegati", async () => {
    await createSampleGiroconto()
    await girocontoAllegatiRoute.POST(
      uploadAllegatoReq("LC", "BLC023", "ricevuta.jpg", Buffer.from("keep-me"), "image/jpeg")
    )

    state.tabs.delete("Storico Cancellazioni")
    const res = await girocontoRoute.DELETE(
      jsonReq("http://localhost:3000/api/giroconto", "DELETE", {
        branca: "LC",
        rowNumber: 5,
        idNota: "BLC023",
      })
    )
    assert.equal(res.status, 500)
    const body = await res.json()
    assert.ok(body.error.includes("Storico Cancellazioni"))

    // Nulla è stato eliminato
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "LC")).length, 2)
    assert.equal((await sheetsLib.getMovimenti(state.annoAttivo, "Gruppo")).length, 2)
    assert.ok(state.blobs.has("allegati/20262027/BLC/BLC023/ricevuta.jpg"))
    assert.ok(state.blobs.has("allegati/20262027/GRU/GRU012/ricevuta.jpg"))
  })
})
