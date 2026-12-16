import assert from "node:assert/strict"
import fs from "node:fs"
import Module, { createRequire } from "node:module"
import path from "node:path"
import { beforeEach, describe, test } from "node:test"
import ts from "typescript"

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, "src")

const state = {
  session: { user: { email: "utente@scout.it" } },
  bilanci: [
    { id: "file-2026", name: "Bilancio 2026-2027" },
    { id: "file-2024", name: "Bilancio 2024-2025" },
    { id: "file-nobiennio", name: "Bilancio prova" },
  ],
  brancheByFile: new Map([
    ["file-2026", new Set(["LC", "EG", "Gruppo"])],
    ["file-2024", new Set(["LC"])],
  ]),
  movimentiByFileAndBranca: new Map([
    [
      "file-2026:LC",
      [
        {
          id: 2,
          numero: 1,
          data: "2026-10-10",
          inOut: "Entrata",
          modalita: "Contanti",
          fondo: "Pernotti",
          importo: 20,
          codice: "",
          note: "Quota uscita",
          status: "OK!",
          idNota: "BLC001",
          allegati: false,
          modificatoDa: "",
          modificatoIl: "",
          creatoDa: "",
          creatoIl: "",
        },
      ],
    ],
    [
      "file-2026:EG",
      [
        {
          id: 2,
          numero: 1,
          data: "15/11/2026",
          inOut: "Uscita",
          modalita: "Carta",
          fondo: "Materiale",
          importo: 12.5,
          codice: "",
          note: "Corde",
          status: "OK!",
          idNota: "BEG001",
          allegati: false,
          modificatoDa: "",
          modificatoIl: "",
          creatoDa: "",
          creatoIl: "",
        },
      ],
    ],
  ]),
  throwSheetsError: false,
  logs: [],
}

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
  NextResponse: {
    json: (data, init = {}) =>
      new Response(JSON.stringify(data), {
        status: init.status ?? 200,
        headers: {
          "content-type": "application/json",
          ...(init.headers || {}),
        },
      }),
  },
}

const fakeAuth = { authOptions: {} }

const fakeConfig = {
  listBilanci: async () => state.bilanci,
}

const fakeSheets = {
  getBrancheDisponibili: async (fileId, branche) => {
    if (state.throwSheetsError) throw new Error("Errore Google Sheets simulato")
    const set = state.brancheByFile.get(fileId) || new Set()
    return new Set(branche.filter(b => set.has(b)))
  },
  getMovimenti: async (fileId, branca) => {
    if (state.throwSheetsError) throw new Error("Errore Google Sheets simulato")
    return state.movimentiByFileAndBranca.get(`${fileId}:${branca}`) || []
  },
}

const fakeLogger = {
  logError: async entry => {
    state.logs.push(entry)
  },
}

const MOCK_BY_FILE = new Map([
  [path.join(SRC_DIR, "lib", "auth.ts"), fakeAuth],
  [path.join(SRC_DIR, "lib", "config.ts"), fakeConfig],
  [path.join(SRC_DIR, "lib", "sheets.ts"), fakeSheets],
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

  try {
    const resolved = Module._resolveFilename(request, parent, isMain)
    if (MOCK_BY_FILE.has(resolved)) {
      return MOCK_BY_FILE.get(resolved)
    }
  } catch {
    // built-in
  }
  return origLoad.call(this, request, parent, isMain)
}

const cjsRequire = createRequire(import.meta.url)
const helper = cjsRequire(path.join(SRC_DIR, "lib", "report-prima-nota.ts"))
const reportRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "report", "prima-nota", "route.ts"))

beforeEach(() => {
  state.session = { user: { email: "utente@scout.it" } }
  state.throwSheetsError = false
  state.logs = []
})

describe("Feature Report Prima Nota — Suite completa", () => {
  test("TC01: parseBiennioFromFileName estrae bienni validi e scarta nomi senza biennio", () => {
    const b1 = helper.parseBiennioFromFileName("Bilancio 2026-2027")
    assert.deepEqual(b1, {
      anno1: 2026,
      anno2: 2027,
      minDate: "2026-01-01",
      maxDate: "2027-12-31",
      serialized: "2026-2027",
    })

    assert.equal(helper.parseBiennioFromFileName("Bilancio_2026/2027")?.serialized, "2026-2027")
    assert.equal(helper.parseBiennioFromFileName("Bilancio 2026-27")?.serialized, "2026-2027")
    assert.equal(helper.parseBiennioFromFileName("Bilancio 2026 2027")?.serialized, "2026-2027")
    assert.equal(helper.parseBiennioFromFileName("Rendiconto 2026 e 2027")?.serialized, "2026-2027")

    assert.equal(helper.parseBiennioFromFileName("Bilancio prova"), null)
    assert.equal(helper.parseBiennioFromFileName("Bilancio 2026"), null)
    assert.equal(helper.parseBiennioFromFileName("Bilancio 2027-2026"), null)
    assert.equal(helper.parseBiennioFromFileName(""), null)
  })

  test("TC02: parseMovimentoDateISO e formatISOToItalian gestiscono formati ISO/IT e rifiutano date impossibili", () => {
    assert.equal(helper.parseMovimentoDateISO("2026-10-10"), "2026-10-10")
    assert.equal(helper.parseMovimentoDateISO("10/10/2026"), "2026-10-10")
    assert.equal(helper.parseMovimentoDateISO("5/1/2027"), "2027-01-05")
    assert.equal(helper.parseMovimentoDateISO("2024-02-29"), "2024-02-29")
    assert.equal(helper.parseMovimentoDateISO("31/02/2026"), null)
    assert.equal(helper.parseMovimentoDateISO("2026-02-29"), null)
    assert.equal(helper.parseMovimentoDateISO(""), null)

    assert.equal(helper.formatISOToItalian("2026-03-09"), "09/03/2026")
  })

  test("TC03: validateReportRefreshFilters blocca file senza biennio, date invalide, fuori range o invertite", () => {
    const biennio = helper.parseBiennioFromFileName("Bilancio 2026-2027")

    const noBiennio = helper.validateReportRefreshFilters({
      fileName: "Bilancio prova",
      biennio: null,
      dataDa: "",
      dataA: "",
    })
    assert.equal(noBiennio.ok, false)
    assert.match(noBiennio.error, /biennio/i)

    const badInput = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "",
      dataA: "",
      dataDaInvalid: true,
    })
    assert.equal(badInput.ok, false)
    assert.match(badInput.error, /Data da/)

    const outLeft = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "2025-12-31",
      dataA: "",
    })
    assert.equal(outLeft.ok, false)
    assert.match(outLeft.error, /fuori dal biennio/)

    const outRight = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "",
      dataA: "2028-01-01",
    })
    assert.equal(outRight.ok, false)
    assert.match(outRight.error, /fuori dal biennio/)

    const inverted = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "2026-06-10",
      dataA: "2026-06-01",
    })
    assert.equal(inverted.ok, false)
    assert.match(inverted.error, /successiva/)

    const emptyDates = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "",
      dataA: "",
    })
    assert.deepEqual(emptyDates, {
      ok: true,
      effectiveFrom: "2026-01-01",
      effectiveTo: "2027-12-31",
    })

    const halfOpen = helper.validateReportRefreshFilters({
      fileName: "Bilancio 2026-2027",
      biennio,
      dataDa: "2026-03-01",
      dataA: "",
    })
    assert.deepEqual(halfOpen, {
      ok: true,
      effectiveFrom: "2026-03-01",
      effectiveTo: "2027-12-31",
    })
  })

  test("TC04: filterRigheByDateRange filtra sul biennio o sull'intervallo esplicito", () => {
    const biennio = helper.parseBiennioFromFileName("Bilancio 2026-2027")
    const righe = [
      { branca: "LC", data: "2025-12-31", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Fuori prima", importo: 10 },
      { branca: "LC", data: "2026-01-01", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Inizio", importo: 20 },
      { branca: "LC", data: "15/11/2026", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Meta", importo: 30 },
      { branca: "LC", data: "2027-12-31", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Fine", importo: 40 },
      { branca: "LC", data: "2028-01-01", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Fuori dopo", importo: 50 },
      { branca: "LC", data: "", inOut: "Entrata", modalita: "Contanti", fondo: "Altro", note: "Senza data", importo: 5 },
    ]

    const allBiennio = helper.filterRigheByDateRange(righe, "", "", biennio)
    assert.deepEqual(
      allBiennio.map(r => r.note),
      ["Inizio", "Meta", "Fine", "Senza data"]
    )

    const range = helper.filterRigheByDateRange(righe, "2026-06-01", "2026-12-31", biennio)
    assert.deepEqual(
      range.map(r => r.note),
      ["Meta"]
    )
  })

  test("TC05: raggruppaPerDimensione ordina alfabeticamente i campi testo e cronologicamente DATA", () => {
    const righe = [
      { branca: "LC", data: "15/12/2026", inOut: "Entrata", modalita: "Contanti", fondo: "Pernotti", note: "Biglietti", importo: 10 },
      { branca: "EG", data: "05/01/2027", inOut: "Entrata", modalita: "", fondo: "Autofin.", note: "", importo: 25 },
      { branca: "LC", data: "2026-10-04", inOut: "Entrata", modalita: "Carta", fondo: "Distintivi", note: "Acquisto", importo: 15 },
      { branca: "EG", data: "05/01/2027", inOut: "Entrata", modalita: "Carta", fondo: "Distintivi", note: "Acquisto", importo: 5 },
      { branca: "LC", data: "", inOut: "Entrata", modalita: "Assegno", fondo: "", note: "Zaini", importo: 50 },
    ]

    const perData = helper.raggruppaPerDimensione(righe, "DATA")
    assert.deepEqual(
      perData.map(g => ({ label: g.label, tot: g.tot })),
      [
        { label: "04/10/2026", tot: 15 },
        { label: "15/12/2026", tot: 10 },
        { label: "05/01/2027", tot: 30 },
        { label: "(non specificato)", tot: 50 },
      ]
    )

    const perDescrizione = helper.raggruppaPerDimensione(righe, "DESCRIZIONE")
    assert.deepEqual(
      perDescrizione.map(g => ({ label: g.label, tot: g.tot })),
      [
        { label: "Acquisto", tot: 20 },
        { label: "Biglietti", tot: 10 },
        { label: "Zaini", tot: 50 },
        { label: "(non specificato)", tot: 25 },
      ]
    )

    const perFondo = helper.raggruppaPerDimensione(righe, "FONDO")
    assert.deepEqual(
      perFondo.map(g => g.label),
      ["Autofin.", "Distintivi", "Pernotti", "(non specificato)"]
    )
  })

  test("TC06: GET /api/report/prima-nota gestisce auth 401, fileId 400, caricamento 200 e logError 500", async () => {
    state.session = null
    const unauth = await reportRoute.GET(new FakeNextRequest("http://localhost/api/report/prima-nota?fileId=file-2026"))
    assert.equal(unauth.status, 401)

    state.session = { user: { email: "utente@scout.it" } }
    const missingId = await reportRoute.GET(new FakeNextRequest("http://localhost/api/report/prima-nota"))
    assert.equal(missingId.status, 400)

    const unknownId = await reportRoute.GET(new FakeNextRequest("http://localhost/api/report/prima-nota?fileId=inesistente"))
    assert.equal(unknownId.status, 400)

    const okRes = await reportRoute.GET(new FakeNextRequest("http://localhost/api/report/prima-nota?fileId=file-2026"))
    assert.equal(okRes.status, 200)
    const body = await okRes.json()
    assert.equal(body.fileId, "file-2026")
    assert.equal(body.fileName, "Bilancio 2026-2027")
    assert.deepEqual(body.branche, ["LC", "EG", "Gruppo"])
    assert.equal(body.righe.length, 2)
    assert.deepEqual(body.righe[0], {
      branca: "LC",
      data: "2026-10-10",
      inOut: "Entrata",
      modalita: "Contanti",
      fondo: "Pernotti",
      note: "Quota uscita",
      importo: 20,
    })
    assert.equal(body.righe[1].note, "Corde")

    state.throwSheetsError = true
    const errRes = await reportRoute.GET(new FakeNextRequest("http://localhost/api/report/prima-nota?fileId=file-2026"))
    assert.equal(errRes.status, 500)
    assert.equal(state.logs.length, 1)
    assert.equal(state.logs[0].route, "/api/report/prima-nota")
    assert.equal(state.logs[0].utente, "utente@scout.it")
  })
})
