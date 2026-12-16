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
  bilanci: [{ id: "file-2026", name: "Bilancio 2026-2027" }],
  branche: new Set(["LC", "Clan"]),
  movimenti: new Map([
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
          note: "Quote",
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
      "file-2026:Clan",
      [
        {
          id: 2,
          numero: 1,
          data: "2026-11-05",
          inOut: "Uscita",
          modalita: "Carta",
          fondo: "Route",
          importo: 100,
          codice: "",
          note: "Acquisto",
          status: "OK!",
          idNota: "CLA001",
          allegati: false,
          modificatoDa: "",
          modificatoIl: "",
          creatoDa: "",
          creatoIl: "",
        },
      ],
    ],
  ]),
  controlloRows: [
    ["Rimanenze Anno Passato"],
    ["Rimanenze LC", "", "", "Rimanenze EG", "", "", "Rimanenze Noviziato", "", "", "Rimanenze Clan", "", "", "Rimanenze CoCa", "", "", "Gruppo", "", "", "Altro"],
    ["Carta", 0, "", "Carta", 0, "", "Carta", 0, "", "Carta", 579.21, "", "Carta", 0, "", "Carta", 0, "", "Carta", 0],
    ["Contanti", 0, "", "Contanti", 0, "", "Contanti", 3.27, "", "Contanti", 427.22, "", "Contanti", 0, "", "Contanti", 0, "", "Contanti", 0],
    ["TOT", 0, "", "TOT", 0, "", "TOT", 3.27, "", "TOT", 1006.43, "", "TOT", 0, "", "TOT", 0, "", "TOT", 0],
  ],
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

const fakeLogger = {
  logError: async entry => {
    state.logs.push(entry)
  },
}

let helperRef = null

const fakeSheets = {
  getBrancheDisponibili: async (_fileId, branche) => {
    if (state.throwSheetsError) throw new Error("Errore Sheets simulato")
    return new Set(branche.filter(b => state.branche.has(b)))
  },
  getMovimenti: async (fileId, branca) => {
    if (state.throwSheetsError) throw new Error("Errore Sheets simulato")
    return state.movimenti.get(`${fileId}:${branca}`) || []
  },
  getRimanenzeInizioAnno: async () => {
    if (state.throwSheetsError) throw new Error("Errore Sheets simulato")
    return helperRef.parseRimanenzeControlloRows(state.controlloRows)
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
const primaNotaHelper = cjsRequire(path.join(SRC_DIR, "lib", "report-prima-nota.ts"))
const helper = cjsRequire(path.join(SRC_DIR, "lib", "report-stato-branche.ts"))
helperRef = helper
const statoBrancheRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "report", "stato-branche", "route.ts"))

beforeEach(() => {
  state.session = { user: { email: "utente@scout.it" } }
  state.throwSheetsError = false
  state.logs = []
})

describe("Feature Report Stato Branche — Suite completa", () => {
  test("TC01: parseRimanenzeControlloRows legge le righe 2-5 di Controllo e calcola i totali Gruppo", () => {
    const rim = helper.parseRimanenzeControlloRows(state.controlloRows)
    assert.equal(rim.disponibile, true)
    assert.deepEqual(rim.perBranca.LC, { carta: 0, contanti: 0, totale: 0 })
    assert.deepEqual(rim.perBranca.Novi, { carta: 0, contanti: 3.27, totale: 3.27 })
    assert.deepEqual(rim.perBranca.Clan, { carta: 579.21, contanti: 427.22, totale: 1006.43 })
    assert.deepEqual(rim.totale, { carta: 579.21, contanti: 430.49, totale: 1009.7 })

    // Supporta anche stringhe formattate in euro italiano
    const rimStringhe = helper.parseRimanenzeControlloRows([
      ["Rimanenze Anno Passato"],
      ["Rimanenze LC", "", "", "Rimanenze CdA"],
      ["Carta", "1.234,50 €", "", "Carta", "10,00"],
      ["Contanti", "5,50 €", "", "Contanti", "20"],
      ["TOT", "", "", "TOT", "30"],
    ])
    assert.deepEqual(rimStringhe.perBranca.LC, { carta: 1234.5, contanti: 5.5, totale: 1240 })
    assert.deepEqual(rimStringhe.perBranca.CdA, { carta: 10, contanti: 20, totale: 30 })
    assert.deepEqual(rimStringhe.totale, { carta: 1244.5, contanti: 25.5, totale: 1270 })

    // Foglio mancante o vuoto -> disponibile: false, saldi a 0
    const empty = helper.parseRimanenzeControlloRows([])
    assert.equal(empty.disponibile, false)
    assert.deepEqual(empty.totale, { carta: 0, contanti: 0, totale: 0 })
  })

  test("TC02: calcolaStatoBranche calcola Cassa = Entrate - Uscite + Inizio e quadra i metodi di pagamento", () => {
    const rim = helper.parseRimanenzeControlloRows(state.controlloRows)
    const righe = [
      { branca: "LC", data: "2026-10-10", inOut: "Entrata", modalita: "Contanti", fondo: "Pernotti", note: "Q", importo: 35 },
      { branca: "LC", data: "2026-10-11", inOut: "Uscita", modalita: "Contanti", fondo: "Pernotti", note: "Sp", importo: 34.4 },
      { branca: "LC", data: "2026-11-10", inOut: "Entrata", modalita: "Assegno", fondo: "Autofin.", note: "Ass", importo: 5 },
      { branca: "LC", data: "2026-11-10", inOut: "Uscita", modalita: "-", fondo: "-", note: "Varie", importo: 1 },
      { branca: "Clan", data: "2026-11-15", inOut: "Uscita", modalita: "Carta", fondo: "Route", note: "Treni", importo: 100 },
    ]

    const res = helper.calcolaStatoBranche({
      righe,
      branchePresenti: ["LC", "EG", "Novi", "Clan", "CoCa", "Gruppo"],
      rimanenze: rim,
    })

    const lc = res.branche.find(b => b.branca === "LC")
    assert.equal(lc.presente, true)
    assert.equal(lc.entrate, 40)
    assert.equal(lc.uscite, 35.4)
    assert.equal(lc.flusso, 4.6)
    assert.equal(lc.cassa, 4.6)
    const lcSumMetodi = helper.round2(lc.metodi.reduce((s, m) => s + m.totale, 0))
    assert.equal(lcSumMetodi, lc.cassa)
    assert.equal(lc.metodi.find(m => m.metodo === "(non specificato)").uscite, 1)

    const cda = res.branche.find(b => b.branca === "CdA")
    assert.equal(cda.presente, false)

    const clan = res.branche.find(b => b.branca === "Clan")
    assert.equal(clan.inizioAnno.totale, 1006.43)
    assert.equal(clan.entrate, 0)
    assert.equal(clan.uscite, 100)
    assert.equal(clan.cassa, 906.43)
    assert.equal(clan.metodi.find(m => m.metodo === "Carta").totale, 479.21)
    assert.equal(clan.metodi.find(m => m.metodo === "Contanti").totale, 427.22)

    // Totale complessivo = somma saldi inizio (1009.70) + flusso (4.60 - 100 = -95.40) = 914.30
    assert.equal(res.totaleComplessivo.inizioAnno.totale, 1009.7)
    assert.equal(res.totaleComplessivo.entrate, 40)
    assert.equal(res.totaleComplessivo.uscite, 135.4)
    assert.equal(res.totaleComplessivo.flusso, -95.4)
    assert.equal(res.totaleComplessivo.cassa, 914.3)
    const totSumMetodi = helper.round2(res.totaleComplessivo.metodi.reduce((s, m) => s + m.totale, 0))
    assert.equal(totSumMetodi, res.totaleComplessivo.cassa)
  })

  test("TC03: filtro date limita Entrate/Uscite preservando la situazione di inizio anno nella Cassa", () => {
    const biennio = primaNotaHelper.parseBiennioFromFileName("Bilancio 2026-2027")
    const rim = helper.parseRimanenzeControlloRows(state.controlloRows)
    const righe = [
      { branca: "Clan", data: "2026-02-01", inOut: "Entrata", modalita: "Carta", fondo: "Route", note: "Prima", importo: 50 },
      { branca: "Clan", data: "2026-10-15", inOut: "Uscita", modalita: "Carta", fondo: "Route", note: "Nel periodo", importo: 20 },
    ]

    const filtrate = primaNotaHelper.filterRigheByDateRange(righe, "2026-10-01", "2026-12-31", biennio)
    const res = helper.calcolaStatoBranche({
      righe: filtrate,
      branchePresenti: ["Clan"],
      rimanenze: rim,
    })

    const clan = res.branche.find(b => b.branca === "Clan")
    assert.equal(clan.entrate, 0)
    assert.equal(clan.uscite, 20)
    assert.equal(clan.inizioAnno.totale, 1006.43)
    assert.equal(clan.cassa, 986.43)
  })

  test("TC04: GET /api/report/stato-branche gestisce auth 401, 400, risposta completa 200 e logError 500", async () => {
    state.session = null
    const unauth = await statoBrancheRoute.GET(new FakeNextRequest("http://localhost/api/report/stato-branche?fileId=file-2026"))
    assert.equal(unauth.status, 401)

    state.session = { user: { email: "utente@scout.it" } }
    const missing = await statoBrancheRoute.GET(new FakeNextRequest("http://localhost/api/report/stato-branche"))
    assert.equal(missing.status, 400)

    const unknown = await statoBrancheRoute.GET(new FakeNextRequest("http://localhost/api/report/stato-branche?fileId=altro"))
    assert.equal(unknown.status, 400)

    const ok = await statoBrancheRoute.GET(new FakeNextRequest("http://localhost/api/report/stato-branche?fileId=file-2026"))
    assert.equal(ok.status, 200)
    const body = await ok.json()
    assert.equal(body.fileName, "Bilancio 2026-2027")
    assert.deepEqual(body.branche, ["LC", "Clan"])
    assert.equal(body.righe.length, 2)
    assert.equal(body.rimanenze.disponibile, true)
    assert.equal(body.rimanenze.totale.totale, 1009.7)

    state.throwSheetsError = true
    const err = await statoBrancheRoute.GET(new FakeNextRequest("http://localhost/api/report/stato-branche?fileId=file-2026"))
    assert.equal(err.status, 500)
    assert.equal(state.logs.length, 1)
    assert.equal(state.logs[0].route, "/api/report/stato-branche")
  })
})
