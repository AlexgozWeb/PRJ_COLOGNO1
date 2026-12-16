export const MAX_WELCOME_TITLE = 200
export const MAX_WELCOME_HTML = 20000
export const WELCOME_DISMISS_PREFIX = "nsc1-welcome-dismissed:"

const ALLOWED_TAGS = new Set([
  "b", "strong", "i", "em", "u", "s", "strike",
  "p", "div", "br", "ul", "ol", "li", "span", "font",
  "h1", "h2", "h3", "h4", "blockquote", "hr", "a",
])

const VOID_TAGS = new Set(["br", "hr"])

const SAFE_COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,20})$/i
const SAFE_FONT_FAMILY_RE = /^[A-Za-z0-9 ,'"-]+$/
const SAFE_FONT_SIZE_RE = /^(\d{1,3}(\.\d+)?(px|rem|em|%)|xx-small|x-small|small|medium|large|x-large|xx-large)$/i

function isSafeColor(v: string): boolean {
  return SAFE_COLOR_RE.test(v.trim())
}

function escapeAttr(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
}

function decodeBasicEntities(v: string): string {
  return v
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
}

function sanitizeStyle(rawStyle: string): string {
  const parts = rawStyle.split(";")
  const safeParts: string[] = []

  for (const part of parts) {
    const colon = part.indexOf(":")
    if (colon <= 0) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const val = decodeBasicEntities(part.slice(colon + 1)).trim()
    if (!val) continue
    if (/(url\s*\(|expression\s*\(|@import|javascript:|[<>{};\\])/i.test(val)) continue

    let valid = false
    switch (prop) {
      case "color":
      case "background-color":
        valid = isSafeColor(val)
        break
      case "font-size":
        valid = SAFE_FONT_SIZE_RE.test(val)
        break
      case "font-family":
        valid = SAFE_FONT_FAMILY_RE.test(val)
        break
      case "font-weight":
        valid = /^(normal|bold|bolder|lighter|[1-9]00)$/i.test(val)
        break
      case "font-style":
        valid = /^(normal|italic|oblique)$/i.test(val)
        break
      case "text-decoration":
        valid = /^(none|underline|line-through)(\s+(underline|line-through))*$/i.test(val)
        break
      case "text-align":
        valid = /^(left|center|right|justify)$/i.test(val)
        break
      default:
        valid = false
    }
    if (valid) {
      safeParts.push(`${prop}: ${val}`)
    }
  }

  return safeParts.join("; ")
}

function sanitizeHref(rawHref: string): string | null {
  const decoded = decodeBasicEntities(rawHref).replace(/[\u0000-\u001f\u007f]/g, "").trim()
  if (!/^(https?:\/\/|mailto:)/i.test(decoded)) return null
  return escapeAttr(decoded)
}

function parseAttributes(attrsRaw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const re = /([a-zA-Z0-9:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g
  let m: RegExpExecArray | null
  while ((m = re.exec(attrsRaw)) !== null) {
    const name = m[1].toLowerCase()
    const val = m[2] ?? m[3] ?? m[4] ?? ""
    if (!(name in attrs)) attrs[name] = val
  }
  return attrs
}

/** Rimuove tag/script/attributi pericolosi preservando solo la formattazione sicura. */
export function sanitizeWelcomeHtml(raw: string): string {
  if (!raw || typeof raw !== "string") return ""

  let cleaned = raw
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\/?[a-zA-Z][^>]*$/g, "")

  // Rimuove ripetutamente i blocchi pericolosi per evitare bypass annidati
  const dangerousBlock = /<\s*(script|style|iframe|object|embed|svg|math|form|textarea|button)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi
  let prev = ""
  while (cleaned !== prev) {
    prev = cleaned
    cleaned = cleaned.replace(dangerousBlock, "")
  }
  cleaned = cleaned.replace(/<\s*\/?\s*(script|style|iframe|object|embed|svg|math|form|input|textarea|button)\b[^>]*>/gi, "")

  return cleaned.replace(/<\/?([a-zA-Z0-9]+)(\s+[^>]*)?\s*\/?>/g, (full, tagNameRaw: string, attrsRaw = "") => {
    const tag = tagNameRaw.toLowerCase()
    if (!ALLOWED_TAGS.has(tag)) return ""

    const isClosing = full.startsWith("</")
    if (isClosing) {
      return VOID_TAGS.has(tag) ? "" : `</${tag}>`
    }

    const attrs = parseAttributes(attrsRaw)
    const outAttrs: string[] = []

    if (tag === "a" && attrs.href) {
      const safeHref = sanitizeHref(attrs.href)
      if (safeHref) {
        outAttrs.push(`href="${safeHref}"`, `target="_blank"`, `rel="noopener noreferrer"`)
      }
    }

    if (tag === "font") {
      if (attrs.face && SAFE_FONT_FAMILY_RE.test(attrs.face.trim())) {
        outAttrs.push(`face="${escapeAttr(attrs.face.trim())}"`)
      }
      if (attrs.size && /^[1-7]$/.test(attrs.size.trim())) {
        outAttrs.push(`size="${attrs.size.trim()}"`)
      }
      if (attrs.color && isSafeColor(attrs.color)) {
        outAttrs.push(`color="${escapeAttr(attrs.color.trim())}"`)
      }
    }

    if (attrs.style) {
      const safeStyle = sanitizeStyle(attrs.style)
      if (safeStyle) {
        outAttrs.push(`style="${escapeAttr(safeStyle)}"`)
      }
    }

    return outAttrs.length > 0 ? `<${tag} ${outAttrs.join(" ")}>` : `<${tag}>`
  })
}

/** Verifica se l'HTML contiene testo visibile dopo sanitizzazione e rimozione tag. */
export function hasVisibleWelcomeText(html: string): boolean {
  const plain = sanitizeWelcomeHtml(html)
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .trim()
  return plain.length > 0
}

/** Pulisce il flag temporaneo di chiusura nella sessione browser (chiamato a login/logout). */
export function clearWelcomeDismissStorage(): void {
  if (typeof window === "undefined") return
  try {
    const keys: string[] = []
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i)
      if (k && k.startsWith(WELCOME_DISMISS_PREFIX)) keys.push(k)
    }
    for (const k of keys) window.sessionStorage.removeItem(k)
  } catch {
    // sessionStorage può non essere disponibile
  }
}

export const WELCOME_SLOT_IDS = ["S1", "S2", "S3", "S4", "S5", "S6"] as const
export type WelcomeSlotId = (typeof WELCOME_SLOT_IDS)[number]

export interface WelcomeMessageSlot {
  posizione: number
  slot: WelcomeSlotId
  attivo: boolean
  titolo: string
  testo: string
  immagineUrl: string
  aggiornatoDa: string
  aggiornatoIl: string
}

export interface WelcomeMessageItem {
  slot: WelcomeSlotId
  posizione: number
  titolo: string
  testo: string
  immagineUrl: string
}

export interface WelcomeMessageConfig {
  enabled: boolean
  slots: WelcomeMessageSlot[]
}

/** Restituisce i 6 slot predefiniti vuoti ordinati per posizione (1..6). */
export function createEmptyWelcomeSlots(): WelcomeMessageSlot[] {
  return WELCOME_SLOT_IDS.map((slot, idx) => ({
    posizione: idx + 1,
    slot,
    attivo: false,
    titolo: "",
    testo: "",
    immagineUrl: "",
    aggiornatoDa: "",
    aggiornatoIl: "",
  }))
}

/** Verifica se uno slot contiene un messaggio configurato (titolo, testo o immagine). */
export function isSlotConfigured(
  slot: Pick<WelcomeMessageSlot, "titolo" | "testo" | "immagineUrl">
): boolean {
  return (
    slot.titolo.trim().length > 0 ||
    hasVisibleWelcomeText(slot.testo) ||
    slot.immagineUrl.trim().length > 0
  )
}

/** Estrae un'anteprima testuale compatta dal corpo HTML di uno slot. */
export function extractWelcomePlainPreview(html: string, maxLen = 90): string {
  const plain = sanitizeWelcomeHtml(html)
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6])>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
  if (plain.length <= maxLen) return plain
  return `${plain.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

