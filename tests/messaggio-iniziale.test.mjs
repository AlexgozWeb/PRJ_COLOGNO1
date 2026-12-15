import assert from "node:assert/strict"
import fs from "node:fs"
import Module, { createRequire } from "node:module"
import path from "node:path"
import { beforeEach, describe, test } from "node:test"
import ts from "typescript"

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, "src")

process.env.APP_CONFIG_SHEET_ID = "test-config-sheet"

const state = {
  session: { user: { email: "admin@scout.it" } },
  tabs: new Map(),
  logs: [],
  revalidatedTags: [],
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
  const m = /^([A-Z]+)(\d*)(?::([A-Z]+)(\d*))?$/i.exec(a1)
  if (!m) throw new Error(`Notazione A1 non supportata: ${rangeStr}`)
  const startCol = colToIndex(m[1])
  const startRow = m[2] ? Number(m[2]) : 1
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

function readRange(rangeStr) {
  const { sheetName, startCol, startRow, endCol, endRow } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  const lastRow = endRow === Infinity ? grid.length : endRow
  const out = []
  for (let r = startRow; r <= lastRow; r++) {
    const srcRow = grid[r - 1] || []
    const row = []
    for (let c = startCol; c <= endCol; c++) {
      const v = srcRow[c]
      row.push(v === undefined || v === null ? "" : String(v))
    }
    out.push(row)
  }
  return out
}

function writeRange(rangeStr, values) {
  const { sheetName, startCol, startRow } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  for (let ri = 0; ri < values.length; ri++) {
    const targetRowIdx = startRow - 1 + ri
    if (!grid[targetRowIdx]) grid[targetRowIdx] = []
    const srcRow = values[ri] || []
    for (let ci = 0; ci < srcRow.length; ci++) {
      grid[targetRowIdx][startCol + ci] = srcRow[ci]
    }
  }
}

function appendRange(rangeStr, values) {
  const { sheetName, startCol } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  let lastNonEmpty = -1
  for (let r = 0; r < grid.length; r++) {
    if (grid[r] && grid[r].some(c => String(c ?? "").trim() !== "")) {
      lastNonEmpty = r
    }
  }
  const startRow = lastNonEmpty + 2
  for (let ri = 0; ri < values.length; ri++) {
    const targetRowIdx = startRow - 1 + ri
    if (!grid[targetRowIdx]) grid[targetRowIdx] = []
    const srcRow = values[ri] || []
    for (let ci = 0; ci < srcRow.length; ci++) {
      grid[targetRowIdx][startCol + ci] = srcRow[ci]
    }
  }
}

function resetState() {
  state.session = { user: { email: "admin@scout.it" } }
  state.logs = []
  state.revalidatedTags = []
  state.tabs = new Map([
    [
      "Impostazioni",
      [
        ["anno_attivo", "sheet-2026"],
        ["admin_emails", "admin@scout.it"],
        ["messaggio_iniziale_abilitato", "FALSE"],
        ["messaggio_iniziale_titolo", ""],
        ["messaggio_iniziale_testo", ""],
      ],
    ],
    [
      "Permessi",
      [
        ["Email", "LC", "CdA", "EG", "Novi", "Clan", "CoCa", "Gruppo", "Chatbot_AI", "Messaggio Iniziale"],
        ["user1@scout.it", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "TRUE", "FALSE"],
        ["user2@scout.it", "FALSE", "FALSE", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", ""],
        ["admin@scout.it", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "FALSE"],
      ],
    ],
  ])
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
}

const fakeNextCache = {
  unstable_cache: fn => fn,
  revalidateTag: tag => {
    state.revalidatedTags.push(tag)
  },
}

const fakeAuth = {
  authOptions: {},
}

const fakeLogger = {
  logError: async entry => {
    state.logs.push(entry)
  },
}

const fakeGoogleAuth = {
  getSheetsClient: () => ({
    spreadsheets: {
      values: {
        get: async ({ range }) => ({
          data: { values: readRange(range) },
        }),
        update: async ({ range, requestBody }) => {
          writeRange(range, requestBody.values || [])
          return { data: {} }
        },
        append: async ({ range, requestBody }) => {
          appendRange(range, requestBody.values || [])
          return { data: {} }
        },
        batchUpdate: async ({ requestBody }) => {
          for (const item of requestBody.data || []) {
            writeRange(item.range, item.values || [])
          }
          return { data: {} }
        },
      },
    },
  }),
}

const MOCK_BY_FILE = new Map([
  [path.join(SRC_DIR, "lib", "auth.ts"), fakeAuth],
  [path.join(SRC_DIR, "lib", "google-auth.ts"), fakeGoogleAuth],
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
  if (request === "next/cache") return fakeNextCache

  try {
    const resolved = Module._resolveFilename(request, parent, isMain)
    if (MOCK_BY_FILE.has(resolved)) {
      return MOCK_BY_FILE.get(resolved)
    }
  } catch {
    // built-in modules
  }
  return origLoad.call(this, request, parent, isMain)
}

const cjsRequire = createRequire(import.meta.url)
const htmlHelper = cjsRequire(path.join(SRC_DIR, "lib", "welcome-message-html.ts"))
const adminMsgRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "admin", "messaggio-iniziale", "route.ts"))
const userMsgRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "messaggio-iniziale", "route.ts"))
const permessiRoute = cjsRequire(path.join(SRC_DIR, "app", "api", "admin", "permessi", "route.ts"))

function jsonReq(url, method, body) {
  return new FakeNextRequest(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe("Feature Messaggio Iniziale — Suite completa", () => {
  beforeEach(() => {
    resetState()
  })

  test("TC01: sanitizer HTML rimuove contenuti pericolosi e preserva formattazione sicura", () => {
    const dirty =
      `<p>Ciao <b>Scout</b>!</p>` +
      `<script>alert(1)</script>` +
      `<div onclick="evil()" style="color: #ea580c; background-image: url(https://evil.com); font-size: 16px">` +
      `<font face="Georgia, serif" size="5" color="#047857">Novità</font>` +
      `<ul><li>Uno</li></ul>` +
      `<a href="javascript:alert(2)">Bad</a>` +
      `<a href="https://example.org/guida">Guida</a>` +
      `<svg onload="x()"></svg></div>`

    const clean = htmlHelper.sanitizeWelcomeHtml(dirty)
    assert.equal(clean.includes("<script"), false)
    assert.equal(clean.includes("alert("), false)
    assert.equal(clean.includes("onclick"), false)
    assert.equal(clean.includes("javascript:"), false)
    assert.equal(clean.includes("background-image"), false)
    assert.equal(clean.includes("<svg"), false)

    assert.ok(clean.includes("<b>Scout</b>"))
    assert.ok(clean.includes('style="color: #ea580c; font-size: 16px"'))
    assert.ok(clean.includes('<font face="Georgia, serif" size="5" color="#047857">Novità</font>'))
    assert.ok(clean.includes("<ul><li>Uno</li></ul>"))
    assert.ok(clean.includes('<a href="https://example.org/guida" target="_blank" rel="noopener noreferrer">Guida</a>'))

    assert.equal(htmlHelper.hasVisibleWelcomeText("<script>alert(1)</script><p>&nbsp;</p>"), false)
    assert.equal(htmlHelper.hasVisibleWelcomeText("<p><b>Test</b></p>"), true)
  })

  test("TC02: salvataggio contenuto admin in Impostazioni sanifica HTML e non modifica Permessi", async () => {
    const res = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save",
        titolo: "  Nuovo Giroconto  ",
        testo: '<p>Disponibile ora!</p><script>steal()</script>',
      })
    )
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.config.titolo, "Nuovo Giroconto")
    assert.equal(body.config.testo, "<p>Disponibile ora!</p>")
    assert.equal(body.config.enabled, false)

    const permRows = state.tabs.get("Permessi")
    assert.equal(permRows[1][9], "FALSE")
    assert.equal(permRows[2][9], "")
  })

  test("TC03: toggle ATTIVO richiede contenuto e aggiorna Impostazioni + tutte le righe di Permessi!J", async () => {
    // Contenuto vuoto -> 400
    const emptyRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )
    assert.equal(emptyRes.status, 400)

    // Salva contenuto poi attiva
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save",
        titolo: "Avviso",
        testo: "<p><b>Messaggio importante</b></p>",
      })
    )

    const onRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )
    assert.equal(onRes.status, 200)
    assert.equal((await onRes.json()).config.enabled, true)

    const imp = state.tabs.get("Impostazioni")
    assert.equal(imp[2][1], "TRUE")
    const perm = state.tabs.get("Permessi")
    assert.equal(perm[0][9], "Messaggio Iniziale")
    assert.equal(perm[1][9], "TRUE")
    assert.equal(perm[2][9], "TRUE")
    assert.equal(perm[3][9], "TRUE")

    // Disattiva -> FALSE su Impostazioni e su tutte le righe Permessi!J
    const offRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: false,
      })
    )
    assert.equal(offRes.status, 200)
    assert.equal((await offRes.json()).config.enabled, false)
    assert.equal(imp[2][1], "FALSE")
    assert.equal(perm[1][9], "FALSE")
    assert.equal(perm[2][9], "FALSE")
    assert.equal(perm[3][9], "FALSE")
  })

  test("TC04: API /api/admin/permessi legge/scrive colonna J, preserva AI e crea nuovi utenti con J=FALSE", async () => {
    // Attiva messaggio iniziale
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save",
        titolo: "Avviso",
        testo: "<p>Test</p>",
      })
    )
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )

    // GET restituisce sia permessi che messaggioIniziale
    const getRes = await permessiRoute.GET()
    assert.equal(getRes.status, 200)
    const getData = await getRes.json()
    assert.equal(getData.messaggioIniziale["user1@scout.it"], true)
    assert.equal(getData.messaggioIniziale["user2@scout.it"], true)

    // Aggiunge nuovo utente mentre messaggio è attivo: deve nascere con J = FALSE
    const addRes = await permessiRoute.POST(
      jsonReq("http://localhost:3000/api/admin/permessi", "POST", {
        email: "nuovo@scout.it",
        branche: { LC: false, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: false },
        messaggioIniziale: false,
      })
    )
    assert.equal(addRes.status, 200)
    const permRows = state.tabs.get("Permessi")
    assert.equal(permRows[4][0], "nuovo@scout.it")
    assert.equal(permRows[4][8], "FALSE")
    assert.equal(permRows[4][9], "FALSE")

    // Disabilita manualmente Messaggio Iniziale solo per user1 senza toccare branche o Chatbot_AI
    const toggleUserRes = await permessiRoute.POST(
      jsonReq("http://localhost:3000/api/admin/permessi", "POST", {
        email: "user1@scout.it",
        messaggioIniziale: false,
      })
    )
    assert.equal(toggleUserRes.status, 200)
    assert.equal(permRows[1][1], "TRUE") // LC invariato
    assert.equal(permRows[1][8], "TRUE") // Chatbot_AI invariato
    assert.equal(permRows[1][9], "FALSE") // Messaggio Iniziale aggiornato
  })

  test("TC05: flusso post-login utente (mostra se J=TRUE, Non mostrare più imposta J=FALSE solo per sé)", async () => {
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save",
        titolo: "Benvenuti",
        testo: "<p>Ecco le novità</p>",
      })
    )
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )

    // user1 vede il messaggio
    state.session = { user: { email: "user1@scout.it" } }
    const res1 = await userMsgRoute.GET()
    assert.equal(res1.status, 200)
    const body1 = await res1.json()
    assert.equal(body1.message.titolo, "Benvenuti")
    assert.equal(body1.message.testo, "<p>Ecco le novità</p>")

    // user1 spunta "Non mostrare più" e clicca Esci -> POST /api/messaggio-iniziale
    const dismissRes = await userMsgRoute.POST()
    assert.equal(dismissRes.status, 200)
    assert.equal(state.tabs.get("Permessi")[1][9], "FALSE")
    assert.equal(state.tabs.get("Permessi")[2][9], "TRUE")

    // Al prossimo login user1 non lo vede più
    const res1After = await userMsgRoute.GET()
    assert.equal((await res1After.json()).message, null)

    // user2 invece lo vede ancora
    state.session = { user: { email: "user2@scout.it" } }
    const res2 = await userMsgRoute.GET()
    assert.equal((await res2.json()).message.titolo, "Benvenuti")
  })

  test("TC06: autorizzazioni (401) e validazioni (400)", async () => {
    // Non autenticato
    state.session = null
    assert.equal((await userMsgRoute.GET()).status, 401)
    assert.equal((await userMsgRoute.POST()).status, 401)
    assert.equal((await adminMsgRoute.GET()).status, 401)
    assert.equal((await permessiRoute.GET()).status, 401)

    // Utente non admin sulle route admin
    state.session = { user: { email: "user1@scout.it" } }
    assert.equal((await adminMsgRoute.GET()).status, 401)
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save",
            titolo: "X",
            testo: "Y",
          })
        )
      ).status,
      401
    )
    assert.equal((await permessiRoute.GET()).status, 401)

    // Validazioni admin
    state.session = { user: { email: "admin@scout.it" } }
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save",
            titolo: "A".repeat(201),
            testo: "ok",
          })
        )
      ).status,
      400
    )
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "unknown",
          })
        )
      ).status,
      400
    )
    assert.equal(
      (await permessiRoute.POST(jsonReq("http://localhost:3000/api/admin/permessi", "POST", { email: "" }))).status,
      400
    )
  })
})
