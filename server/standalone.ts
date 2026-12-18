import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { darkCutoutPng } from './cutout.ts'
import type { Repo } from './repo.ts'
import { filePaths, themeFolderFile } from './storage.ts'
import { FOLDER_LOGOS, listThemes } from './themes.ts'
import { cjkCodePoints, codePoints, DECK_DEFAULTS, type DeckLabels, deckOf, type DeckSlideRef } from '../src/domain/deck.ts'
import { entryItems } from '../src/domain/copy.ts'
import { type RichBlock, richBlocks } from '../src/domain/markdownInline.ts'
import { hasText } from '../src/domain/readings.ts'
import { hostSheetPage, hostSlide, pageSize, type PaperLook, paperAccentOf, paperClasses } from '../src/domain/host.ts'
import { entriesIn, itemsIn, sortedDays } from '../src/domain/order.ts'
import { deckPoolOf } from '../src/domain/pool.ts'
import { isLandscape, normalizeSheetHtml } from '../src/domain/sheets.ts'
import { esc, slideTitle } from '../src/domain/slides.ts'
import { type ThemeInfo, themeCss, titleOfTheme } from '../src/domain/theme.ts'
import { formatTime, scheduleDay } from '../src/domain/time.ts'
import type { ItemKind, LibraryEntry, Reading, Worksheet, WorkshopState } from '../src/domain/types.ts'

/**
 * A workshop's slides, worksheets, reading texts and agenda, and a library entry's slides, worksheets and reading
 * texts, for another program to show (docs/standalone.md): files of HTML that stand on their own, built on the server,
 * and a reading text as its blocks of text, for the program to set in its own page. Each file carries its stylesheet, the theme with its fonts and logos and
 * every picture as data, and no script at all, so a host may show it in a sandboxed frame under a policy that allows
 * none. A slide or page is laid out at its design size, as in the app, and scaled to the width it is given in steps
 * of a container query: no SVG frame (Safari places boxes in a foreignObject wrongly) and no `zoom` (it lays text
 * out again). Printed, every slide or page is a page of paper of its size.
 *
 * Only what the participants of a workshop see leaves here: slides, worksheets, reading texts, the plan's titles,
 * times and short descriptions (what the public agenda shows by default). Never the facilitation notes, the lead, the method, the
 * material, the goals or the members: the worksheets' facts block, which names method and material, stays empty. Of a
 * library entry only its title, its tags, its slides, its worksheets and its reading texts.
 */

export interface StandaloneSources {
  repo: Repo
  filesDir: string
  themesDir?: string
}

export type Lang = 'de' | 'en'

const WORDS: Record<Lang, { untitled: string; day: (n: number) => string; agenda: string; breakTitle: string; until: (t: string) => string; minutes: (n: number) => string; asOf: (d: string) => string; part: (n: number, of: number) => string; slide: (n: number, of: number) => string; page: (n: number, of: number) => string; slides: string; sheet: string }> = {
  de: { untitled: 'Workshop ohne Titel', day: (n) => `Tag ${n}`, agenda: 'Agenda', breakTitle: 'Pause', until: (t) => `bis ${t}`, minutes: (n) => `${n} Minuten`, asOf: (d) => `Stand ${d}`, part: (n, of) => `Teil ${n} von ${of}`, slide: (n, of) => `Folie ${n} von ${of}`, page: (n, of) => `Seite ${n} von ${of}`, slides: 'Folien', sheet: 'Arbeitsblatt' },
  en: { untitled: 'Untitled workshop', day: (n) => `Day ${n}`, agenda: 'Agenda', breakTitle: 'Break', until: (t) => `until ${t}`, minutes: (n) => `${n} minutes`, asOf: (d) => `As of ${d}`, part: (n, of) => `Part ${n} of ${of}`, slide: (n, of) => `Slide ${n} of ${of}`, page: (n, of) => `Page ${n} of ${of}`, slides: 'Slides', sheet: 'Worksheet' },
}
const LOCALE: Record<Lang, string> = { de: 'de-DE', en: 'en-GB' }

const utcDate = (date: string): Date => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}
const longDate = (lang: Lang) => (date: string) => new Intl.DateTimeFormat(LOCALE[lang], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utcDate(date))

export const deckLabelsFor = (lang: Lang): DeckLabels => {
  const w = WORDS[lang]
  return { untitled: w.untitled, day: w.day, agenda: w.agenda, breakTitle: w.breakTitle, until: w.until, minutes: w.minutes, date: longDate(lang) }
}

// ---------- what the files are made of ----------

const here = path.dirname(fileURLToPath(import.meta.url))
const coreFile = (rel: string) => readFileSync(path.join(here, '..', rel), 'utf8')
const require = createRequire(import.meta.url)
const pkgFile = (spec: string) => readFileSync(require.resolve(spec))

const SLIDES_CSS = () => coreFile('src/slides/slides.css').replace(/@import[^;]+;/g, '')
const SHEETS_CSS = () => coreFile('src/worksheets/sheets.css').replace(/@import[^;]+;/g, '')
const DEFAULT_THEME_CSS = () => coreFile('src/slides/themes/default.css')

/** The fonts the app hosts for themes (src/domain/theme.ts), as the browser's export inlines them (src/slides/export.ts). */
const HOSTED: { family: string; pkg: string; css: string[] }[] = [
  { family: 'Inter Variable', pkg: '@fontsource-variable/inter', css: ['index.css'] },
  { family: 'Manrope Variable', pkg: '@fontsource-variable/manrope', css: ['index.css'] },
  { family: 'Source Serif 4 Variable', pkg: '@fontsource-variable/source-serif-4', css: ['index.css'] },
  // Lato is a static family: the weights the slides use (light, regular, italic, bold, black), each its own file.
  { family: 'Lato', pkg: '@fontsource/lato', css: ['300.css', '400.css', '400-italic.css', '700.css', '900.css'] },
]
const NOTO = { pkg: '@fontsource/noto-sans-jp', css: ['400.css'] }

/** Whether a stylesheet names a font family in a font stack, quoted ('Inter Variable') or not (Lato). */
export const namesFamily = (css: string, family: string): boolean => {
  const name = family.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(['"])${name}\\1|(^|[\\s:,(])${name}\\s*([,;})!]|$)`, 'm').test(css)
}

const covers = (ranges: string, points: Set<number>): boolean =>
  ranges.split(',').some((r) => {
    const m = /U\+([0-9a-f]+)(?:-([0-9a-f]+))?/i.exec(r.trim())
    if (!m) return false
    const lo = parseInt(m[1], 16)
    const hi = m[2] ? parseInt(m[2], 16) : lo
    for (const p of points) if (p >= lo && p <= hi) return true
    return false
  })

/** The @font-face rules of a font package that the text's characters need, with their files as data. */
function fontFaces(pkg: string, cssFiles: string[], points: Set<number>): string {
  if (!points.size) return ''
  const out: string[] = []
  for (const f of cssFiles) {
    for (const block of pkgFile(`${pkg}/${f}`).toString('utf8').match(/@font-face\s*\{[^}]*\}/g) ?? []) {
      const ranges = /unicode-range:\s*([^;]+);/.exec(block)?.[1]
      const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block)?.[1]
      if (!file || (ranges && !covers(ranges, points))) continue
      out.push(block.replace(/src:[^;]+;/, `src: url(data:font/woff2;base64,${pkgFile(`${pkg}/files/${file}`).toString('base64')}) format('woff2');`))
    }
  }
  return out.join('\n')
}

/** The hosted fonts a theme's stylesheet names, cut to what the text needs, and the CJK slices where it has such characters. */
function fontsFor(themeCss: string, text: string): string {
  const points = codePoints(text)
  return [...HOSTED.filter((f) => namesFamily(themeCss, f.family)).map((f) => fontFaces(f.pkg, f.css, points)), fontFaces(NOTO.pkg, NOTO.css, cjkCodePoints(text))].filter(Boolean).join('\n')
}

const dataUrl = (mime: string, bytes: Buffer) => `data:${mime};base64,${bytes.toString('base64')}`
const read = (file: string): Buffer | null => {
  try {
    return readFileSync(file)
  } catch {
    return null
  }
}

/** What may come into a file from a theme: pictures and fonts, nothing that could run or fetch. */
const THEME_MEDIA = /^(?:image\/(?:png|jpeg|webp|gif|svg\+xml)|font\/(?:woff2?|ttf|otf))$/i
const MEDIA_BY_EXT: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf' }

interface ThemeLook {
  id: string
  css: string
  info: ThemeInfo | undefined
  dark: boolean
  /** The logo printouts show, on white paper, as data; null without one. */
  printLogo: string | null
  paper: PaperLook
  /** Changes when anything of the theme a file shows changes. */
  version: string
}

/**
 * A theme with its logos and files as data: the one named (a workshop's), or the settings' where none is named (a
 * workshop without one, and every library entry, which has none of its own). A theme that no longer exists gives the
 * built-in one, under its own name, as the browser's export does.
 */
function themeOf(src: StandaloneSources, named: string): ThemeLook {
  const settings = src.repo.getSettings()
  const wanted = named || settings.theme || 'default'
  const themes = listThemes(src.themesDir, src.repo.listThemes())
  const info = themes.find((t) => t.id === wanted)
  const files = filePaths(src.filesDir)
  const ownerLogo = () => {
    const bytes = settings.logo && read(files.logo)
    return bytes && settings.logo && THEME_MEDIA.test(settings.logo.mime) ? dataUrl(settings.logo.mime, bytes) : null
  }
  const owner = settings.logo ? `owner:${settings.logo.updatedAt}` : 'owner:none'
  const data = info?.kind === 'data' ? src.repo.getTheme(info.id) : null
  if (data && info) {
    const logo = (variant: 'logo' | 'logoLight') => {
      const meta = variant === 'logo' ? data.logo : data.logoLight
      const bytes = meta && THEME_MEDIA.test(meta.mime) && read(files.themeLogo(data.id, variant))
      return bytes && meta ? dataUrl(meta.mime, bytes) : null
    }
    const fileUrls: Record<string, string> = {}
    for (const f of data.files) {
      const bytes = THEME_MEDIA.test(f.mime) && read(files.themeFile(data.id, f.path))
      if (bytes) fileUrls[f.path] = dataUrl(f.mime, bytes)
    }
    const logoUrl = logo('logo')
    const css = themeCss(data.id, data.tokens, { logoUrl, logoLightUrl: logo('logoLight'), css: data.css, fileUrls })
    const dark = !!info.dark
    return { id: data.id, css, info, dark, printLogo: (!dark && logoUrl) || ownerLogo(), paper: { logo: info.paper?.logo ?? 'foot', footer: info.paper?.footer ?? '', dark, accent: info.paperAccent }, version: `${data.id}:${data.updatedAt}:${owner}` }
  }
  if (info?.kind === 'folder' && src.themesDir) {
    const dir = src.themesDir
    let css = read(themeFolderFile(dir, info.id, 'theme.css'))?.toString('utf8') ?? ''
    // the folder's own files, addressed relative to its stylesheet; everything else stays as it stands, unfetched
    for (const ref of new Set([...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((m) => m[2]))) {
      const parts = ref.split('/')
      if (!parts.every((p) => /^[A-Za-z0-9._-]+$/.test(p) && p !== '..')) continue
      const mime = MEDIA_BY_EXT[path.extname(ref).toLowerCase()]
      const bytes = mime && read(themeFolderFile(dir, info.id, ...parts))
      if (!bytes) continue
      const data = dataUrl(mime, bytes)
      for (const q of ['', "'", '"']) css = css.split(`url(${q}${ref}${q})`).join(`url(${q}${data}${q})`)
    }
    const logoFile = FOLDER_LOGOS.find((f) => existsSync(themeFolderFile(dir, info.id, f)))
    const logoBytes = logoFile && read(themeFolderFile(dir, info.id, logoFile))
    const printLogo = logoFile && logoBytes ? dataUrl(MEDIA_BY_EXT[path.extname(logoFile)], logoBytes) : ownerLogo()
    return { id: info.id, css, info, dark: !!info.dark, printLogo, paper: { logo: 'foot', footer: '', dark: !!info.dark, accent: undefined }, version: `${info.id}:${hash(css)}:${owner}` }
  }
  const builtin = themes.find((t) => t.id === 'default')
  return { id: 'default', css: DEFAULT_THEME_CSS(), info: builtin, dark: false, printLogo: ownerLogo(), paper: { logo: 'foot', footer: '', dark: false, accent: undefined }, version: `default:${owner}` }
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** A picture of the workshop as data, on the theme's ground (a cut-out has a variant for a dark one); '' where it is gone. */
function assetResolver(src: StandaloneSources, dark: boolean): (hash: string) => string {
  const files = filePaths(src.filesDir)
  const known = new Map<string, string>()
  return (h) => {
    if (known.has(h)) return known.get(h)!
    let out = ''
    const asset = /^[0-9a-f]{16,64}$/.test(h) ? src.repo.getAsset(h) : null
    let bytes = asset && /^image\//.test(asset.mime) ? read(files.asset(h)) : null
    if (asset && bytes && dark && asset.cutoutOf && asset.mime === 'image/png') bytes = read(files.darkAsset(h)) ?? darkCutoutPng(bytes) ?? bytes
    if (asset && bytes) out = dataUrl(asset.mime, bytes)
    known.set(h, out)
    return out
  }
}

// ---------- the frame: scaled in steps, no script ----------

/** The policy a file names for itself, the same a host should send with it: styles and data, nothing else. */
export const STANDALONE_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'"

const STEP = 8
const MIN_W = 160
const MAX_W = 3200

/**
 * Scales what stands in each `.sp-slot` from its design width to the slot's width, in steps of eight pixels of the
 * slot (a container query each; a scale a little under the slot's width, never over it).
 */
function scaleSteps(widths: number[]): string {
  const rule = (w: number) => widths.map((d, i) => `.sp-w${i}>.sp-in{transform:scale(${(w / d).toFixed(5)})}`).join('')
  const out = [rule(MIN_W)]
  for (let w = MIN_W + STEP; w <= MAX_W; w += STEP) out.push(`@container sp (min-width:${w}px){${rule(w)}}`)
  return out.join('\n')
}

const FRAME_CSS = `*,*::before,*::after{box-sizing:border-box}
html,body{margin:0}
.sp-slot{container:sp/inline-size;position:relative;overflow:hidden}
.sp-in{position:absolute;left:0;top:0;transform-origin:0 0}`

function htmlDocument(lang: Lang, theme: string, title: string, css: string[], body: string): string {
  return `<!doctype html>
<html lang="${LOCALE[lang]}" data-theme="${esc(theme)}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${STANDALONE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<style>${css.join('\n')}</style></head>
<body>${body}</body></html>`
}

// ---------- slides ----------

export interface OutlineSlide {
  /** Stable across changes elsewhere in the deck: `<item>:<slide>`, or the generated slide's key (title:<day>, agenda:<day>:<page>, break:<item>). */
  key: string
  /** Its place in the deck as the app presents it. */
  n: number
  title: string
  /** The step it belongs to; none for a title or agenda slide. */
  itemId?: string
  dayId: string
  generated?: 'title' | 'agenda' | 'break'
  /** Changes when the slide's markup changes. */
  version: string
}

/** The deck as the app presents it (agenda and break slides in, no divider slides), with the day of every slide. */
function deckWithDays(src: StandaloneSources, state: WorkshopState, look: ThemeLook, lang: Lang): { ref: DeckSlideRef; dayId: string }[] {
  const deck = deckOf(state, deckLabelsFor(lang), DECK_DEFAULTS, deckPoolOf(src.repo.listPool(look.id), look.info), titleOfTheme(look.info))
  const dayOfItem = new Map(state.items.map((i) => [i.id, i.dayId]))
  let day = ''
  return deck.map((ref) => {
    const fromKey = /^(?:title|agenda):([^:]+)/.exec(ref.key)?.[1]
    day = (ref.itemId && dayOfItem.get(ref.itemId)) || fromKey || day
    return { ref, dayId: day }
  })
}

/** A slide chosen for a file: its markup, its place among all the slides of what it is taken from, and what its footer says of its part. */
interface FileSlide {
  key: string
  html: string
  n: number
  part?: string
}

/** The file of the chosen slides: each with the footer line of its label and place, named "slide n of total". */
function slidesFile(src: StandaloneSources, look: ThemeLook, lang: Lang, label: string, chosen: FileSlide[], total: number): { html: string; slides: number; version: string } {
  const resolve = assetResolver(src, look.dark)
  const sections = chosen.map((d) => hostSlide(d.html, resolve, { label, n: d.n, part: d.part }))
  const text = sections.join('')
  const body = `<main class="sp-deck">${sections.map((s, i) => `<div class="sp-slot sp-w0" role="group" aria-label="${esc(WORDS[lang].slide(chosen[i].n, total))}"><div class="sp-in">${s}</div></div>`).join('\n')}</main>`
  const css = [SLIDES_CSS(), look.css, fontsFor(look.css, text), FRAME_CSS, DECK_CSS, scaleSteps([1280])]
  const title = label ? `${label} – ${WORDS[lang].slides}` : WORDS[lang].slides
  return { html: htmlDocument(lang, look.id, title, css, body), slides: chosen.length, version: hash(look.version + chosen.map((d) => `${d.key}:${d.n}:${hash(d.html)}`).join('|')) }
}

/**
 * The slides of a file: those of `keys` that the deck has, in the deck's order, each with the footer line of its
 * place in the whole deck, so "slide 23" means the same here as in the room.
 */
export function deckFile(src: StandaloneSources, workshopId: string, keys: string[], lang: Lang = 'de'): { html: string; slides: number; version: string } | null {
  const state = src.repo.loadWorkshop(workshopId)
  if (!state) return null
  const look = themeOf(src, state.workshop.theme)
  const deck = deckWithDays(src, state, look, lang)
  const wanted = new Set(keys)
  const chosen = deck.map(({ ref }, i): FileSlide => ({ key: ref.key, html: ref.html, n: i + 1, part: ref.part ? WORDS[lang].part(ref.part.n, ref.part.of) : undefined })).filter((d) => wanted.has(d.key))
  if (!chosen.length) return null
  return slidesFile(src, look, lang, state.workshop.title || WORDS[lang].untitled, chosen, deck.length)
}

const DECK_CSS = `html,body{background:#1c1f22}
.sp-deck{display:flex;flex-direction:column;gap:12px}
.sp-deck>.sp-slot{width:100%;aspect-ratio:16/9;background:var(--bg,#fff)}
.sp-deck section.slide{display:flex}
@media print{html,body{background:#fff}.sp-deck{gap:0}.sp-deck>.sp-slot{width:auto;aspect-ratio:auto;overflow:visible;container-type:normal;break-after:page}.sp-in{position:static;transform:none!important}@page{size:338.667mm 190.5mm;margin:0}}`

// ---------- worksheets ----------

/** One worksheet of the workshop as a file: its pages on paper of its size, with the host's footer and the theme's logo. */
export function sheetFile(src: StandaloneSources, workshopId: string, worksheetId: string, lang: Lang = 'de'): { html: string; pages: number; version: string } | null {
  const state = src.repo.loadWorkshop(workshopId)
  const found = state && placedSheets(state).find((s) => s.sheet.id === worksheetId)
  if (!state || !found || !found.sheet.pages.length) return null
  return pagesFile(src, themeOf(src, state.workshop.theme), found.sheet, lang)
}

/** The file of a worksheet that has pages. */
function pagesFile(src: StandaloneSources, look: ThemeLook, sheet: Worksheet, lang: Lang): { html: string; pages: number; version: string } {
  const resolve = assetResolver(src, false)
  const date = WORDS[lang].asOf(new Intl.DateTimeFormat(LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(sheet.updatedAt)))
  const total = sheet.pages.length
  // no facts: the facts block names the step's method and material, which stay in AgendaFuchs
  const pages = sheet.pages.map((p, i) => hostSheetPage(p.html, resolve, { date, n: i + 1, total, logo: look.printLogo }, look.paper))
  const sizes = sheet.pages.map((p) => pageSize(sheet.paper, isLandscape(normalizeSheetHtml(p.html))))
  const widths = [...new Set(sizes.map((s) => s.w))]
  const accent = paperAccentOf(look.paper)
  const frame = paperClasses(sheet.paper, look.paper)
  const body = `<main class="sp-sheets">${pages
    .map((p, i) => {
      const s = sizes[i]
      const land = s.w > s.h
      return `<div class="sp-slot sp-w${widths.indexOf(s.w)}${land ? ' sp-land' : ''}" style="aspect-ratio:${s.w.toFixed(1)}/${s.h.toFixed(1)}" role="group" aria-label="${esc(WORDS[lang].page(i + 1, total))}"><div class="sp-in ${frame}"${accent ? ` style="--paper-accent:${esc(accent)}"` : ''}>${p}</div></div>`
    })
    .join('\n')}</main>`
  const portrait = pageSize(sheet.paper, false)
  const mm = (px: number) => `${((px * 25.4) / 96).toFixed(1)}mm`
  const print = `@media print{html,body{background:#fff}.sp-sheets{gap:0;padding:0}.sp-slot{width:auto!important;aspect-ratio:auto!important;overflow:visible;container-type:normal;box-shadow:none!important;break-after:page;page:sp-portrait}.sp-slot.sp-land{page:sp-land}.sp-in{position:static;transform:none!important}@page sp-portrait{size:${mm(portrait.w)} ${mm(portrait.h)};margin:0}@page sp-land{size:${mm(portrait.h)} ${mm(portrait.w)};margin:0}@page{size:${mm(portrait.w)} ${mm(portrait.h)};margin:0}}`
  const css = [SHEETS_CSS(), look.css, fontsFor(look.css, pages.join('')), FRAME_CSS, SHEET_CSS, scaleSteps(widths), print]
  return { html: htmlDocument(lang, look.id, sheet.title || WORDS[lang].sheet, css, body), pages: total, version: hash(look.version + sheetVersion(sheet)) }
}

const SHEET_CSS = `html,body{background:#e9e7e3}
.sp-sheets{display:flex;flex-direction:column;gap:16px;padding:16px 0}
.sp-sheets>.sp-slot{width:100%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.2)}`

const sheetVersion = (sheet: Worksheet) => hash(`${sheet.paper}|${sheet.pages.map((p) => p.html).join('|')}`)

/** The worksheets of the steps on the days, in agenda order (the parking lot's stay out). */
function placedSheets(state: WorkshopState): { sheet: Worksheet; itemId: string; dayId: string }[] {
  return sortedDays(state.days).flatMap((day) => itemsIn(state, day.id).flatMap((item) => (item.worksheets ?? []).map((sheet) => ({ sheet, itemId: item.id, dayId: day.id }))))
}

// ---------- reading texts ----------

/**
 * A reading text for another program to set in its own page: the text as the app's own Markdown reader reads it
 * (src/domain/markdown.ts, markdownInline.ts), every line as runs with their formatting. Plain data: no markup.
 */
export interface ReadingText {
  id: string
  title: string
  updatedAt: string
  /** Changes when the title or the text changes. */
  version: string
  blocks: RichBlock[]
}

const readingVersion = (reading: Reading) => hash(JSON.stringify([reading.title, reading.text]))
const readingText = (reading: Reading): ReadingText => ({ id: reading.id, title: reading.title, updatedAt: reading.updatedAt, version: readingVersion(reading), blocks: richBlocks(reading.text) })

/**
 * The readings there are to show, of items in their order: those with a text, never a note item's (a note is the
 * facilitator's), and where two share an id the first.
 */
function shownReadings<T extends { kind: ItemKind; readings?: Reading[] }>(items: T[]): { reading: Reading; item: T }[] {
  const shown = new Map<string, { reading: Reading; item: T }>()
  for (const item of items) {
    if (item.kind === 'note') continue
    for (const reading of item.readings ?? []) if (hasText(reading) && !shown.has(reading.id)) shown.set(reading.id, { reading, item })
  }
  return [...shown.values()]
}

/** The reading texts of the steps on the days, in agenda order (the parking lot's stay out), each with the day its step stands on. */
function placedReadings(state: WorkshopState): { reading: Reading; itemId: string; dayId: string }[] {
  const placed = sortedDays(state.days).flatMap((day) => itemsIn(state, day.id).map((item) => ({ kind: item.kind, readings: item.readings, itemId: item.id, dayId: day.id })))
  return shownReadings(placed).map(({ reading, item }) => ({ reading, itemId: item.itemId, dayId: item.dayId }))
}

/** One reading text of a placed step of the workshop; null where there is none of that id, or it has no text. */
export function readingOf(src: StandaloneSources, workshopId: string, readingId: string): ReadingText | null {
  const state = src.repo.loadWorkshop(workshopId)
  const found = state && placedReadings(state).find((r) => r.reading.id === readingId)
  return found ? readingText(found.reading) : null
}

// ---------- outline and agenda ----------

export interface AgendaRow {
  kind: 'group' | Exclude<ItemKind, 'note'>
  title: string
  /** HH:mm; a marker has no end. */
  start: string
  end?: string
  /** The step's short description, as the public agenda shows it; none where it has none. */
  description?: string
  /** The step's goal, which the public agenda shows when its link says so; none where it has none. */
  goal?: string
  /** A step under the group heading before it; the group heading's end is the end of its last step. */
  inGroup?: true
  /** The step's id; none for a group heading. */
  itemId?: string
}

export interface AgendaDay {
  id: string
  date: string
  /** What the day is about, where it has a title and the workshop several days. */
  title?: string
  start: string
  end: string | null
  rows: AgendaRow[]
}

/**
 * The plan of every day with its computed times: titles of groups and steps, the steps' short descriptions and goals,
 * what the public agenda can show; no notes. The program that shows it chooses what of it to show.
 */
export function agendaOf(state: WorkshopState, lang: Lang = 'de'): AgendaDay[] {
  // a day's title is for telling several days apart: a workshop of one day shows none
  const titled = state.days.length > 1
  return sortedDays(state.days).map((day) => {
    const schedule = scheduleDay(day.startMin, day.endMin, itemsIn(state, day.id))
    const rows: AgendaRow[] = []
    let last = day.startMin
    for (const e of entriesIn(state, day.id)) {
      const items = e.type === 'group' ? e.items : [e.item]
      let headed = false
      if (e.type === 'group') {
        const shown = items.filter((i) => schedule.slots[i.id] && i.kind !== 'note')
        if (shown.length && e.group.title.trim()) {
          headed = true
          const start = Math.min(...shown.map((i) => schedule.slots[i.id].start))
          const end = Math.max(...shown.map((i) => schedule.slots[i.id].end))
          rows.push({ kind: 'group', title: e.group.title, start: formatTime(start), end: formatTime(end) })
        }
      }
      for (const item of items) {
        const slot = schedule.slots[item.id]
        if (!slot || item.kind === 'note') continue
        last = Math.max(last, slot.end)
        const title = item.title || (item.kind === 'break' ? WORDS[lang].breakTitle : '')
        const description = item.description.trim()
        const goal = item.goal.trim()
        rows.push({
          kind: item.kind,
          title,
          start: formatTime(slot.start),
          ...(item.kind === 'marker' ? {} : { end: formatTime(slot.end) }),
          ...(description ? { description } : {}),
          ...(goal && item.kind === 'block' ? { goal } : {}),
          ...(headed ? { inGroup: true as const } : {}),
          itemId: item.id,
        })
      }
    }
    return { id: day.id, date: day.date, ...(titled && day.title?.trim() ? { title: day.title.trim() } : {}), start: formatTime(day.startMin), end: rows.length ? formatTime(last) : null, rows }
  })
}

export interface Outline {
  id: string
  title: string
  /** The workshop's goal, which the public agenda shows in its head when its link says so; none where it has none. */
  goal?: string
  /** The first and last day. */
  dates: string[]
  theme: string
  slides: OutlineSlide[]
  worksheets: { id: string; title: string; itemId: string; dayId: string; pages: number; paper: string; updatedAt: string; version: string }[]
  /** The reading texts of the placed steps that have a text; `readingOf` gives one. */
  readings: { id: string; title: string; itemId: string; dayId: string; updatedAt: string; version: string }[]
  agenda: AgendaDay[]
  /** Changes when the agenda changes. */
  agendaVersion: string
  /** Changes when the theme (or the owner's logo) changes: every file looks different then. */
  themeVersion: string
}

/** What a workshop offers to show: its slides, worksheets, reading texts and agenda, with a version each to tell a change by. */
export function outlineOf(src: StandaloneSources, workshopId: string, lang: Lang = 'de'): Outline | null {
  const state = src.repo.loadWorkshop(workshopId)
  if (!state) return null
  const look = themeOf(src, state.workshop.theme)
  const days = sortedDays(state.days)
  const agenda = agendaOf(state, lang)
  return {
    id: state.workshop.id,
    title: state.workshop.title,
    ...(state.workshop.goal.trim() ? { goal: state.workshop.goal.trim() } : {}),
    dates: days.length ? [days[0].date, days[days.length - 1].date] : [],
    theme: look.id,
    slides: deckWithDays(src, state, look, lang)
      .filter((d) => d.ref.generated !== 'group')
      .map(({ ref, dayId }, i) => ({
        key: ref.key,
        n: i + 1,
        title: (ref.generated ? ref.caption : slideTitle(ref.html)) || ref.caption,
        ...(ref.itemId ? { itemId: ref.itemId } : {}),
        dayId,
        ...(ref.generated ? { generated: ref.generated as OutlineSlide['generated'] } : {}),
        version: hash(ref.html),
      })),
    worksheets: placedSheets(state).map(({ sheet, itemId, dayId }) => ({ id: sheet.id, title: sheet.title, itemId, dayId, pages: sheet.pages.length, paper: sheet.paper, updatedAt: sheet.updatedAt, version: sheetVersion(sheet) })),
    readings: placedReadings(state).map(({ reading, itemId, dayId }) => ({ id: reading.id, title: reading.title, itemId, dayId, updatedAt: reading.updatedAt, version: readingVersion(reading) })),
    agenda,
    agendaVersion: hash(JSON.stringify(agenda)),
    themeVersion: hash(look.version),
  }
}

// ---------- library entries ----------

/** A library entry that has something to show, as a list of them names it. */
export interface LibraryLine {
  id: string
  title: string
  tags: string[]
  /** How many slides the entry's outline has. */
  slides: number
  /** How many of its worksheets have a page: the ones there is a file of. */
  worksheets: number
  /** How many of its reading texts have a text. */
  readings: number
  updatedAt: string
}

export interface LibraryOutline {
  id: string
  title: string
  tags: string[]
  /** The settings' theme: an entry has none of its own. */
  theme: string
  updatedAt: string
  /** `key` is the slide's own id, `n` its place among the entry's slides, `item` the title of the item it belongs to. */
  slides: { key: string; n: number; title: string; item: string; version: string }[]
  worksheets: { id: string; title: string; item: string; pages: number; paper: string; updatedAt: string; version: string }[]
  /** The reading texts that have a text, `item` the title of the item each belongs to; `libraryReadingOf` gives one. */
  readings: { id: string; title: string; item: string; updatedAt: string; version: string }[]
  /** Changes when the theme (or the owner's logo) changes: every file looks different then. */
  themeVersion: string
}

/**
 * The slides, worksheets and reading texts of an entry, its items in order, each with the title of its item. As in a
 * workshop's deck, a marker's and a note's slides stay out; a note item stays out altogether, its title being a
 * facilitation note. Where two slides, two sheets or two readings of an entry share an id, the first stands for it.
 */
function entryParts(entry: LibraryEntry): { slides: { key: string; html: string; item: string }[]; sheets: { sheet: Worksheet; item: string }[]; readings: { reading: Reading; item: string }[] } {
  const slides = new Map<string, { key: string; html: string; item: string }>()
  const sheets = new Map<string, { sheet: Worksheet; item: string }>()
  for (const item of entryItems(entry)) {
    if (item.kind === 'note') continue
    if (item.kind !== 'marker') for (const s of item.slides ?? []) if (!slides.has(s.id)) slides.set(s.id, { key: s.id, html: s.html, item: item.title })
    for (const sheet of item.worksheets ?? []) if (!sheets.has(sheet.id)) sheets.set(sheet.id, { sheet, item: item.title })
  }
  return { slides: [...slides.values()], sheets: [...sheets.values()], readings: shownReadings(entryItems(entry)).map(({ reading, item }) => ({ reading, item: item.title })) }
}

/** The library entries in use that have a slide, a worksheet with a page or a reading text with a text, in the library's order. */
export function libraryList(src: StandaloneSources): LibraryLine[] {
  return src.repo.listLibrary().flatMap((entry): LibraryLine[] => {
    const parts = entryParts(entry)
    const worksheets = parts.sheets.filter((s) => s.sheet.pages.length).length
    return parts.slides.length || worksheets || parts.readings.length ? [{ id: entry.id, title: entry.title, tags: entry.tags, slides: parts.slides.length, worksheets, readings: parts.readings.length, updatedAt: entry.updatedAt }] : []
  })
}

/** What a library entry offers to show: its slides, worksheets and reading texts, with a version each to tell a change by. */
export function libraryOutlineOf(src: StandaloneSources, entryId: string): LibraryOutline | null {
  const entry = src.repo.getLibraryEntry(entryId)
  if (!entry) return null
  const look = themeOf(src, '')
  const parts = entryParts(entry)
  return {
    id: entry.id,
    title: entry.title,
    tags: entry.tags,
    theme: look.id,
    updatedAt: entry.updatedAt,
    slides: parts.slides.map((s, i) => ({ key: s.key, n: i + 1, title: slideTitle(s.html) || s.item, item: s.item, version: hash(s.html) })),
    worksheets: parts.sheets.map(({ sheet, item }) => ({ id: sheet.id, title: sheet.title, item, pages: sheet.pages.length, paper: sheet.paper, updatedAt: sheet.updatedAt, version: sheetVersion(sheet) })),
    readings: parts.readings.map(({ reading, item }) => ({ id: reading.id, title: reading.title, item, updatedAt: reading.updatedAt, version: readingVersion(reading) })),
    themeVersion: hash(look.version),
  }
}

/**
 * The slides of a file: those of `keys` that the entry has, in the entry's order, each with the entry's title and its
 * place among the entry's slides in its footer line. Nothing is generated: an entry has no title, agenda or break slides.
 */
export function libraryDeckFile(src: StandaloneSources, entryId: string, keys: string[], lang: Lang = 'de'): { html: string; slides: number; version: string } | null {
  const entry = src.repo.getLibraryEntry(entryId)
  if (!entry) return null
  const { slides } = entryParts(entry)
  const wanted = new Set(keys)
  const chosen = slides.map((s, i): FileSlide => ({ key: s.key, html: s.html, n: i + 1 })).filter((s) => wanted.has(s.key))
  if (!chosen.length) return null
  return slidesFile(src, themeOf(src, ''), lang, entry.title, chosen, slides.length)
}

/** One worksheet of a library entry as a file, as `sheetFile` makes one of a workshop's. */
export function librarySheetFile(src: StandaloneSources, entryId: string, worksheetId: string, lang: Lang = 'de'): { html: string; pages: number; version: string } | null {
  const entry = src.repo.getLibraryEntry(entryId)
  const found = entry && entryParts(entry).sheets.find((s) => s.sheet.id === worksheetId)
  if (!found || !found.sheet.pages.length) return null
  return pagesFile(src, themeOf(src, ''), found.sheet, lang)
}

/** One reading text of a library entry, as `readingOf` gives one of a workshop's. */
export function libraryReadingOf(src: StandaloneSources, entryId: string, readingId: string): ReadingText | null {
  const entry = src.repo.getLibraryEntry(entryId)
  const found = entry && entryParts(entry).readings.find((r) => r.reading.id === readingId)
  return found ? readingText(found.reading) : null
}
