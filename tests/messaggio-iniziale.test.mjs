import assert from "node:assert/strict"
import fs from "node:fs"
import Module, { createRequire } from "node:module"
import path from "node:path"
import { beforeEach, describe, test } from "node:test"
import ts from "typescript"

const ROOT = process.cwd()
const SRC_DIR = path.join(ROOT, "src")

process.env.APP_CONFIG_SHEET_ID = "test-config-sheet"

// ── Stato isolato Google Sheets & Auth per ogni test ────────────────────────
const state = {
  session: { user: { email: "admin@scout.it" } },
  logs: [],
  tabs: new Map(),
}

function resetState(options = {}) {
  state.session = { user: { email: "admin@scout.it" } }
  state.logs = []

  const impRows = [
    ["anno_attivo", "bilancio-test-id"],
    ["admin_emails", "admin@scout.it"],
    ["messaggio_iniziale_abilitato", "FALSE"],
  ]
  if (options.legacy) {
    impRows.push(["messaggio_iniziale_titolo", options.legacy.titolo ?? ""])
    impRows.push(["messaggio_iniziale_testo", options.legacy.testo ?? ""])
    if (options.legacy.immagineUrl !== undefined) {
      impRows.push(["messaggio_iniziale_immagine", options.legacy.immagineUrl])
    }
  }

  state.tabs = new Map([
    ["Impostazioni", impRows],
    [
      "Permessi",
      [
        ["Email", "LC", "CdA", "EG", "Novi", "Clan", "CoCa", "Gruppo", "Chatbot_AI", "Messaggio Iniziale"],
        ["user1@scout.it", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "TRUE", "FALSE"],
        ["user2@scout.it", "FALSE", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", ""],
        ["user3@scout.it", "FALSE", "FALSE", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE", "TRUE"],
      ],
    ],
  ])

  if (options.preexistingMessagesGrid) {
    state.tabs.set("Messaggi Iniziali", options.preexistingMessagesGrid)
  }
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
  const m = /^([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/i.exec(a1)
  if (!m) throw new Error(`Notazione A1 non supportata: ${rangeStr}`)
  const startCol = colToIndex(m[1])
  const startRow = m[2] ? Number(m[2]) : 1
  const endCol = m[3] ? colToIndex(m[3]) : startCol
  const endRow = m[4] ? Number(m[4]) : m[3] ? Infinity : m[2] ? startRow : Infinity
  return { sheetName, startCol, startRow, endCol, endRow }
}

function findTabGrid(sheetName) {
  for (const [title, grid] of state.tabs.entries()) {
    if (title.trim().toLowerCase() === sheetName.trim().toLowerCase()) return grid
  }
  throw new Error(`Foglio non trovato: ${sheetName}`)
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
      grid[targetRowIdx][startCol + ci] = srcRow[ci] === undefined || srcRow[ci] === null ? "" : String(srcRow[ci])
    }
  }
}

function appendRange(rangeStr, values) {
  const { sheetName, startCol } = parseA1Range(rangeStr)
  const grid = findTabGrid(sheetName)
  for (const srcRow of values || []) {
    const newRow = []
    for (let ci = 0; ci < srcRow.length; ci++) {
      newRow[startCol + ci] = srcRow[ci] === undefined || srcRow[ci] === null ? "" : String(srcRow[ci])
    }
    grid.push(newRow)
  }
}

// ── Mock dei confini esterni (Sheets, NextAuth, NextRequest, Cache, Logger) ─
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
  unstable_cache: fn => (...args) => fn(...args),
  revalidatePath: () => {},
  revalidateTag: () => {},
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
      get: async () => ({
        data: {
          properties: { title: "App Config" },
          sheets: Array.from(state.tabs.keys()).map(title => ({ properties: { title } })),
        },
      }),
      batchUpdate: async ({ requestBody }) => {
        for (const req of requestBody.requests || []) {
          const addTitle = req?.addSheet?.properties?.title
          if (addTitle && !state.tabs.has(addTitle)) {
            state.tabs.set(addTitle, [])
          }
        }
        return { data: {} }
      },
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
  getDriveClient: () => ({
    files: {
      get: async () => ({ data: { name: "Test Bilancio" } }),
      list: async () => ({ data: { files: [] } }),
    },
  }),
}

// ── Caricatore TypeScript in-process ────────────────────────────────────────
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
    const resolved = origResolveFilename.call(
      this,
      request.startsWith("@/") ? path.join(SRC_DIR, request.slice(2)) : request,
      parent,
      isMain
    )
    if (MOCK_BY_FILE.has(resolved)) {
      return MOCK_BY_FILE.get(resolved)
    }
  } catch {
    // modulo standard/esterno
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

describe("Feature Messaggi Iniziali (6 slot + carosello) — Suite completa", () => {
  beforeEach(() => {
    resetState()
  })

  test("TC01: sanitizer HTML, anteprima testuale compatta e helper dei 6 slot", () => {
    const dirty =
      `<p>Ciao <b>Scout</b> 📢!</p>` +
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

    assert.ok(clean.includes("<b>Scout</b> 📢"))
    assert.ok(clean.includes('style="color: #ea580c; font-size: 16px"'))
    assert.ok(clean.includes('<font face="Georgia, serif" size="5" color="#047857">Novità</font>'))
    assert.ok(clean.includes("<ul><li>Uno</li></ul>"))
    assert.ok(clean.includes('<a href="https://example.org/guida" target="_blank" rel="noopener noreferrer">Guida</a>'))

    assert.equal(htmlHelper.hasVisibleWelcomeText("<script>alert(1)</script><p>&nbsp;</p>"), false)
    assert.equal(htmlHelper.hasVisibleWelcomeText("<p>⚜️</p>"), true)
    assert.equal(
      htmlHelper.extractWelcomePlainPreview("<p>Primo&nbsp;&amp; <b>Secondo</b></p><p>Terzo</p>", 20),
      "Primo & Secondo Ter…"
    )

    const empty = htmlHelper.createEmptyWelcomeSlots()
    assert.equal(empty.length, 6)
    assert.deepEqual(
      empty.map(s => `${s.posizione}:${s.slot}`),
      ["1:S1", "2:S2", "3:S3", "4:S4", "5:S5", "6:S6"]
    )
  })

  test("TC02: auto-creazione tab 'Messaggi Iniziali', migrazione one-time (no re-migrazione dopo delete) e rispetto A1:H1 esistente", async () => {
    // Parte A: tab mancante + vecchio messaggio in Impostazioni
    resetState({
      legacy: {
        titolo: "Avviso Migrato",
        testo: "<p>Vecchio corpo <b>HTML</b></p><script>x()</script>",
        immagineUrl: "https://example.org/img.png",
      },
    })

    const getRes = await adminMsgRoute.GET()
    assert.equal(getRes.status, 200)
    const cfg = await getRes.json()
    assert.equal(cfg.slots.length, 6)
    assert.equal(cfg.slots[0].slot, "S1")
    assert.equal(cfg.slots[0].posizione, 1)
    assert.equal(cfg.slots[0].attivo, true)
    assert.equal(cfg.slots[0].titolo, "Avviso Migrato")
    assert.equal(cfg.slots[0].testo, "<p>Vecchio corpo <b>HTML</b></p>")
    assert.equal(cfg.slots[0].immagineUrl, "https://example.org/img.png")
    assert.equal(cfg.slots[0].aggiornatoDa, "migrazione")

    const sheetGrid = state.tabs.get("Messaggi Iniziali")
    assert.ok(Array.isArray(sheetGrid))
    assert.deepEqual(sheetGrid[0], [
      "POSIZIONE", "SLOT", "ATTIVO", "TITOLO", "TESTO_HTML", "IMMAGINE_URL", "AGGIORNATO_DA", "AGGIORNATO_IL",
    ])
    assert.equal(sheetGrid[1][1], "S1")
    assert.equal(sheetGrid[1][2], "TRUE")

    // Elimina S1 anche mentre le chiavi legacy sono ancora in Impostazioni -> NON deve ri-migrare
    const delRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "delete_slot",
        slot: "S1",
      })
    )
    assert.equal(delRes.status, 200)
    const afterDel = await (await adminMsgRoute.GET()).json()
    assert.equal(afterDel.slots[0].titolo, "")
    assert.equal(afterDel.slots[0].testo, "")
    assert.equal(afterDel.slots[0].attivo, false)

    // Parte B: tab preesistente con intestazione utente in A1:H1 (non deve sovrascrivere riga 1)
    const customHeaders = ["POSIZIONE", "SLOT", "ATTIVO", "TITOLO", "TESTO_HTML", "IMMAGINE_URL", "AGGIORNATO_DA", "CUSTOM_H1"]
    resetState({
      preexistingMessagesGrid: [[...customHeaders]],
    })
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_slot",
        slot: "S2",
        titolo: "Manuale",
        testo: "<p>Ok</p>",
      })
    )
    assert.deepEqual(state.tabs.get("Messaggi Iniziali")[0], customHeaders)
  })

  test("TC03: save_slot e delete_slot sanificano HTML, aggiornano metadati e non alterano Permessi", async () => {
    const save1 = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_slot",
        slot: "S1",
        titolo: "  Nuovo Giroconto  ",
        testo: '<p>Disponibile ora! 🔄</p><script>steal()</script>',
      })
    )
    assert.equal(save1.status, 200)
    const body1 = await save1.json()
    const s1 = body1.slots.find(s => s.slot === "S1")
    assert.equal(s1.titolo, "Nuovo Giroconto")
    assert.equal(s1.testo, "<p>Disponibile ora! 🔄</p>")
    assert.equal(s1.attivo, true)
    assert.equal(s1.aggiornatoDa, "admin@scout.it")
    assert.ok(s1.aggiornatoIl.length > 0)
    assert.equal(body1.enabled, false)

    // Permessi!J non toccato dal salvataggio dello slot
    const permRows = state.tabs.get("Permessi")
    assert.equal(permRows[1][9], "FALSE")
    assert.equal(permRows[2][9], "")

    // Inserimento secondo slot S3
    const save3 = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_slot",
        slot: "S3",
        titolo: "Chiusura anno",
        testo: "<p>Scadenza fine mese</p>",
      })
    )
    assert.equal(save3.status, 200)
    const body3 = await save3.json()
    assert.equal(body3.slots.find(s => s.slot === "S3").attivo, true)

    // Eliminazione S3 non tocca S1
    const del3 = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "delete_slot",
        slot: "S3",
      })
    )
    assert.equal(del3.status, 200)
    const afterDel = await del3.json()
    assert.equal(afterDel.slots.find(s => s.slot === "S3").titolo, "")
    assert.equal(afterDel.slots.find(s => s.slot === "S3").attivo, false)
    assert.equal(afterDel.slots.find(s => s.slot === "S1").titolo, "Nuovo Giroconto")
  })

  test("TC04: save_layout riordina fisicamente A2:H7 (POSIZIONE 1..6) mantenendo gli ID S1..S6 e stati ATTIVO", async () => {
    for (const [slot, titolo] of [["S1", "Uno"], ["S2", "Due"], ["S3", "Tre"]]) {
      await adminMsgRoute.POST(
        jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
          action: "save_slot",
          slot,
          titolo,
          testo: `<p>${titolo}</p>`,
        })
      )
    }

    const layoutRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_layout",
        items: [
          { slot: "S3", attivo: true },
          { slot: "S1", attivo: true },
          { slot: "S2", attivo: false },
          { slot: "S4", attivo: false },
          { slot: "S5", attivo: false },
          { slot: "S6", attivo: false },
        ],
      })
    )
    assert.equal(layoutRes.status, 200)
    const layoutBody = await layoutRes.json()
    assert.deepEqual(
      layoutBody.slots.map(s => `${s.posizione}:${s.slot}:${s.attivo}`),
      [
        "1:S3:true",
        "2:S1:true",
        "3:S2:false",
        "4:S4:false",
        "5:S5:false",
        "6:S6:false",
      ]
    )

    // Verifica righe fisiche scritte su Google Sheet "Messaggi Iniziali"
    const grid = state.tabs.get("Messaggi Iniziali")
    assert.equal(grid[1][0], "1")
    assert.equal(grid[1][1], "S3")
    assert.equal(grid[1][2], "TRUE")
    assert.equal(grid[1][3], "Tre")

    assert.equal(grid[2][0], "2")
    assert.equal(grid[2][1], "S1")
    assert.equal(grid[2][2], "TRUE")
    assert.equal(grid[2][3], "Uno")

    assert.equal(grid[3][0], "3")
    assert.equal(grid[3][1], "S2")
    assert.equal(grid[3][2], "FALSE")
    assert.equal(grid[3][3], "Due")
  })

  test("TC05: toggle globale richiede almeno 1 slot configurato/attivo e aggiorna Impostazioni + Permessi!J", async () => {
    // 0 slot configurati -> 400
    const emptyRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )
    assert.equal(emptyRes.status, 400)

    // Slot configurato ma disattivato (attivo: false) -> 400
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_slot",
        slot: "S1",
        titolo: "Bozza spenta",
        testo: "<p>Test</p>",
        attivo: false,
      })
    )
    const inactiveRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )
    assert.equal(inactiveRes.status, 400)

    // Attiva S1 e attiva lo switcher globale
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_slot",
        slot: "S1",
        titolo: "Avviso attivo",
        testo: "<p><b>Messaggio importante</b></p>",
        attivo: true,
      })
    )
    const onRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )
    assert.equal(onRes.status, 200)
    assert.equal((await onRes.json()).enabled, true)

    const imp = state.tabs.get("Impostazioni")
    const perm = state.tabs.get("Permessi")
    assert.equal(imp[2][1], "TRUE")
    assert.equal(perm[0][9], "Messaggio Iniziale")
    assert.equal(perm[1][9], "TRUE")
    assert.equal(perm[2][9], "TRUE")
    assert.equal(perm[3][9], "TRUE")

    // Disattiva switcher globale -> FALSE ovunque, ma S1 resta salvato
    const offRes = await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: false,
      })
    )
    assert.equal(offRes.status, 200)
    const offBody = await offRes.json()
    assert.equal(offBody.enabled, false)
    assert.equal(offBody.slots[0].titolo, "Avviso attivo")
    assert.equal(imp[2][1], "FALSE")
    assert.equal(perm[1][9], "FALSE")
    assert.equal(perm[2][9], "FALSE")
    assert.equal(perm[3][9], "FALSE")
  })

  test("TC06: /api/admin/permessi colonna J + carosello multi-messaggio utente post-login", async () => {
    // Configura 3 slot, riordina S3 -> S1 -> S2 con S2 spento, attiva switcher globale
    for (const [slot, titolo] of [["S1", "Primo salvato"], ["S2", "Spento"], ["S3", "Prioritario"]]) {
      await adminMsgRoute.POST(
        jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
          action: "save_slot",
          slot,
          titolo,
          testo: `<p>${titolo}</p>`,
        })
      )
    }
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "save_layout",
        items: [
          { slot: "S3", attivo: true },
          { slot: "S1", attivo: true },
          { slot: "S2", attivo: false },
          { slot: "S4", attivo: false },
          { slot: "S5", attivo: false },
          { slot: "S6", attivo: false },
        ],
      })
    )
    await adminMsgRoute.POST(
      jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
        action: "toggle",
        enabled: true,
      })
    )

    // Verifica /api/admin/permessi GET & POST
    const permGet = await permessiRoute.GET()
    assert.equal(permGet.status, 200)
    const permGetData = await permGet.json()
    assert.equal(permGetData.messaggioIniziale["user1@scout.it"], true)
    assert.equal(permGetData.messaggioIniziale["user2@scout.it"], true)

    await permessiRoute.POST(
      jsonReq("http://localhost:3000/api/admin/permessi", "POST", {
        email: "nuovo@scout.it",
        branche: { LC: false, CdA: false, EG: false, Novi: false, Clan: false, CoCa: false, Gruppo: false },
        messaggioIniziale: false,
      })
    )
    const permRows = state.tabs.get("Permessi")
    assert.equal(permRows[4][0], "nuovo@scout.it")
    assert.equal(permRows[4][8], "FALSE")
    assert.equal(permRows[4][9], "FALSE")

    // Disabilita solo per user1 preservando LC e Chatbot_AI
    await permessiRoute.POST(
      jsonReq("http://localhost:3000/api/admin/permessi", "POST", {
        email: "user1@scout.it",
        messaggioIniziale: false,
      })
    )
    assert.equal(permRows[1][1], "TRUE")
    assert.equal(permRows[1][8], "TRUE")
    assert.equal(permRows[1][9], "FALSE")

    // Admin non in Permessi -> nessun messaggio
    const adminUserGet = await (await userMsgRoute.GET()).json()
    assert.deepEqual(adminUserGet.messages, [])
    assert.equal(adminUserGet.message, null)

    // user1 disabilitato -> nessun messaggio
    state.session = { user: { email: "user1@scout.it" } }
    assert.deepEqual((await (await userMsgRoute.GET()).json()).messages, [])

    // user2 abilitato -> riceve il carosello ordinato [S3, S1] (S2 escluso perché attivo=false)
    state.session = { user: { email: "user2@scout.it" } }
    const res2 = await userMsgRoute.GET()
    assert.equal(res2.status, 200)
    const body2 = await res2.json()
    assert.deepEqual(
      body2.messages.map(m => `${m.posizione}:${m.slot}:${m.titolo}`),
      ["1:S3:Prioritario", "2:S1:Primo salvato"]
    )
    assert.equal(body2.message.slot, "S3")

    // user2 spunta "Non mostrare più" ed esce
    const dismissRes = await userMsgRoute.POST()
    assert.equal(dismissRes.status, 200)
    assert.equal(permRows[2][9], "FALSE")
    assert.equal(permRows[3][9], "TRUE")

    assert.deepEqual((await (await userMsgRoute.GET()).json()).messages, [])
  })

  test("TC07: autorizzazioni (401) e validazioni input (400)", async () => {
    // Non autenticato
    state.session = null
    assert.equal((await userMsgRoute.GET()).status, 401)
    assert.equal((await userMsgRoute.POST()).status, 401)
    assert.equal((await adminMsgRoute.GET()).status, 401)
    assert.equal((await permessiRoute.GET()).status, 401)

    // Utente non admin su route admin
    state.session = { user: { email: "user1@scout.it" } }
    assert.equal((await adminMsgRoute.GET()).status, 401)
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save_slot",
            slot: "S1",
            titolo: "X",
            testo: "Y",
          })
        )
      ).status,
      401
    )
    assert.equal((await permessiRoute.GET()).status, 401)

    // Validazioni admin -> 400
    state.session = { user: { email: "admin@scout.it" } }
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save_slot",
            slot: "S1",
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
            action: "save_slot",
            slot: "S1",
            titolo: "   ",
            testo: "<script>alert(1)</script><p>&nbsp;</p>",
          })
        )
      ).status,
      400
    )
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save_slot",
            slot: "S9",
            titolo: "Titolo",
            testo: "Corpo",
          })
        )
      ).status,
      400
    )
    assert.equal(
      (
        await adminMsgRoute.POST(
          jsonReq("http://localhost:3000/api/admin/messaggio-iniziale", "POST", {
            action: "save_layout",
            items: [{ slot: "S1", attivo: true }],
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
