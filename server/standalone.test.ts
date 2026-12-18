import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { filePaths } from './storage.ts'
import { agendaOf, deckFile, libraryDeckFile, libraryList, libraryOutlineOf, libraryReadingOf, librarySheetFile, outlineOf, readingOf, sheetFile, STANDALONE_CSP } from './standalone.ts'
import { hostSlide } from '../src/domain/host.ts'
import { DEFAULT_TOKENS } from '../src/domain/theme.ts'
import type { Item, ItemContent, Reading, Worksheet } from '../src/domain/types.ts'

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

// a 1×1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const PIC = 'c'.repeat(64)
const SECRET = ['GEHEIM-NOTIZ', 'GEHEIM-METHODE', 'GEHEIM-LEITUNG', 'GEHEIM-MATERIAL', 'gast@example.com']
// What the public agenda may show when its link says so: in the agenda's rows only, never in a file.
const GOAL = 'GEHEIM-ZIEL'

const sheet = (over: Partial<Worksheet> = {}): Worksheet => ({
  id: 'w1',
  title: 'Reflexion',
  paper: 'A4',
  updatedAt: '2026-11-18T09:00:00.000Z',
  pages: [
    { id: 'p1', html: '<section class="sheet"><h1 class="block">Rückblick</h1><p class="block facts"></p><p class="block">Was nimmst du mit?</p></section>' },
    { id: 'p2', html: `<section class="sheet landscape"><h2 class="block">Bild</h2><figure class="block"><img src="asset:${PIC}" alt=""></figure></section>` },
  ],
  ...over,
})

// A reading text with every kind of block the notes' Markdown has.
const READING_TEXT = ['# Feedback geben', '', 'Feedback ist ein **Geschenk**.', 'Mehr dazu im [Leitfaden](https://example.com/leitfaden).', '', '1. Wahrnehmung', '2. Wirkung', '', '- *Wunsch*', '', '> Erst fragen, dann sagen.', '', '| Schritt | Frage |', '|---|:-:|', '| Wunsch | Was wünsche ich mir? |'].join('\n')
const reading = (over: Partial<Reading> = {}): Reading => ({ id: 'r1', title: 'Feedback geben', text: READING_TEXT, updatedAt: '2026-12-08T09:00:00.000Z', ...over })

function item(over: Partial<Item> & Pick<Item, 'id' | 'dayId' | 'position'>, workshopId: string): Item {
  return { workshopId, groupId: null, kind: 'block', title: '', description: 'Kurz erklärt', duration: 30, fixedStart: null, goal: 'GEHEIM-ZIEL', method: 'GEHEIM-METHODE', lead: 'GEHEIM-LEITUNG', notes: 'GEHEIM-NOTIZ', materials: [{ id: 'm1', label: 'GEHEIM-MATERIAL', qty: 1 }], attachmentIds: [], printRules: {}, groups: 1, slides: [], worksheets: [], readings: [], categoryId: null, color: null, ...over }
}

function setup() {
  const root = mkdtempSync(path.join(tmpdir(), 'sp-standalone-'))
  dirs.push(root)
  const filesDir = path.join(root, 'files')
  const p = filePaths(filesDir)
  mkdirSync(p.assetsDir, { recursive: true })
  const repo = new Repo(openDb(':memory:'))
  const ws = repo.createWorkshop({ title: 'Teamtag', client: 'Beispiel GmbH', date: '2026-11-10' })
  const id = ws.workshop.id
  const day = ws.days[0].id
  writeFileSync(p.asset(PIC), PNG)
  repo.addAsset({ hash: PIC, mime: 'image/png', size: PNG.length })
  const items: Item[] = [
    // a reading without a text is not shown yet
    item({ id: 'i1', dayId: day, position: 1, title: 'Einstieg', duration: 45, readings: [reading({ id: 'r-leer', title: 'Noch leer', text: ' \n' })], slides: [{ id: 's1', html: '<section class="slide statement"><h1>Willkommen</h1></section>' }, { id: 's2', html: `<section class="slide figure"><h2>Bild</h2><figure class="main"><img src="asset:${PIC}" alt=""></figure></section>` }] }, id),
    item({ id: 'i2', dayId: day, position: 2, kind: 'break', title: '', duration: 15 }, id),
    // a note is the facilitator's: a reading it holds (from before it was made a note) is shown to nobody
    item({ id: 'i3', dayId: day, position: 3, kind: 'note', title: 'Raum lüften', duration: 0, readings: [reading({ id: 'r-note', title: 'GEHEIM-LESETEXT', text: 'GEHEIM-NOTIZ im Text' })] }, id),
    item({ id: 'i4', dayId: day, position: 4, title: 'Reflexion', duration: 60, worksheets: [sheet()], readings: [reading(), reading({ id: 'r2', title: 'Hintergrund', text: 'Woher das Modell kommt.', updatedAt: '2026-12-08T10:00:00.000Z' })], slides: [{ id: 's3', html: '<section class="slide statement"><h1>Zurückschauen</h1></section>' }] }, id),
    item({ id: 'i5', dayId: null, position: 1, title: 'Im Parkplatz', worksheets: [sheet({ id: 'w-park' })], readings: [reading({ id: 'r-park', title: 'Geparkt' })] }, id),
  ]
  repo.applyOps(id, items.map((record) => ({ op: 'create', entity: 'item', record })))
  repo.setMember(id, 'gast@example.com', 'view', false)
  return { src: { repo, filesDir }, repo, id, day, p }
}

/** Every address a file names: none may lead anywhere but into the file itself. */
function outsideAddresses(html: string): string[] {
  const refs = [...html.matchAll(/\b(?:src|href|action|poster|srcset)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]).concat([...html.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)].map((m) => m[2]))
  return refs.filter((r) => r && !r.startsWith('data:'))
}

describe('a deck file', () => {
  it('holds the chosen slides in the deck order, numbered by their place in the whole deck, as the host renders them', () => {
    const { src, id } = setup()
    const outline = outlineOf(src, id)!
    const keys = outline.slides.map((s) => s.key)
    // title, agenda, two slides of the first step, the break, the slide of the reflection
    expect(outline.slides.map((s) => s.generated ?? 'own')).toEqual(['title', 'agenda', 'own', 'own', 'break', 'own'])
    const file = deckFile(src, id, ['i4:s3', 'i1:s1', 'nichts:da'])!
    expect(file.slides).toBe(2)
    const sections = [...file.html.slice(file.html.indexOf("<body>")).matchAll(/<section class="slide[\s\S]*?<\/section>/g)].map((m) => m[0])
    expect(sections).toHaveLength(2)
    expect(sections[0]).toBe(hostSlide('<section class="slide statement"><h1>Willkommen</h1></section>', () => '', { label: 'Teamtag', n: keys.indexOf('i1:s1') + 1 }))
    expect(sections[1]).toContain('<span>6</span>')
    expect(file.html).toContain('aria-label="Folie 3 von 6"')
  })

  it('carries its pictures, theme and fonts as data, and no script or address outside itself', () => {
    const { src, id } = setup()
    const { html } = deckFile(src, id, outlineOf(src, id)!.slides.map((s) => s.key))!
    expect(html).toContain(`data:image/png;base64,${PNG.toString('base64')}`)
    expect(html).not.toContain('asset:')
    expect(html).toMatch(/@font-face\s*\{[^}]*font-family: 'Inter Variable'[^}]*url\(data:font\/woff2;base64,/)
    expect(html).not.toMatch(/<script|\bon[a-z]+\s*=|javascript:|@import/i)
    expect(outsideAddresses(html)).toEqual([])
    expect(html).toContain(`content="${STANDALONE_CSP}"`)
    expect(html).toContain('data-theme="default"')
    // scaled by container queries in steps, from the design size of 1280
    expect(html).toContain('@container sp (min-width:640px){.sp-w0>.sp-in{transform:scale(0.50000)}}')
  })

  it('takes a data theme with its logo as data', () => {
    const { src, repo, id, p } = setup()
    repo.createTheme({ id: 'haus', name: 'Haus', tokens: { ...DEFAULT_TOKENS, fonts: { display: 'lato', body: 'lato' } } })
    mkdirSync(p.themeLogosDir, { recursive: true })
    writeFileSync(p.themeLogo('haus', 'logo'), PNG)
    repo.setThemeLogo('haus', 'logo', { mime: 'image/png', updatedAt: '2026-11-01T00:00:00.000Z' })
    repo.applyOps(id, [{ op: 'set', entity: 'workshop', id, fields: { theme: 'haus' } }])
    const before = outlineOf(src, id)!.themeVersion
    const { html } = deckFile(src, id, ['i1:s1'])!
    expect(html).toContain('data-theme="haus"')
    expect(html).toMatch(/--logo: url\("data:image\/png;base64,/)
    expect(html).toMatch(/font-family: 'Lato'/)
    expect(outsideAddresses(html)).toEqual([])
    repo.updateTheme('haus', { css: ':scope { --radius: 0px; }' })
    expect(outlineOf(src, id)!.themeVersion).not.toBe(before)
  })

  it('is nothing for an unknown workshop or a choice without a slide of it', () => {
    const { src, id } = setup()
    expect(deckFile(src, 'nope', ['i1:s1'])).toBeNull()
    expect(deckFile(src, id, ['x:y'])).toBeNull()
  })
})

describe('a worksheet file', () => {
  it('shows the pages on their paper with the host footer, pictures as data, landscape pages turned', () => {
    const { src, id } = setup()
    const file = sheetFile(src, id, 'w1')!
    expect(file.pages).toBe(2)
    expect(file.html).toContain('<span class="date">Stand 18.11.2026</span><span class="page">1/2</span>')
    expect(file.html).toContain('class="sp-in paper-a4"')
    expect(file.html).toMatch(/class="sp-slot sp-w1 sp-land" style="aspect-ratio:1122\.5\/793\.7"/)
    expect(file.html).toContain('@page sp-land{size:297.0mm 210.0mm;margin:0}')
    expect(file.html).toContain(`data:image/png;base64,${PNG.toString('base64')}`)
    expect(file.html).not.toMatch(/<script|\bon[a-z]+\s*=|javascript:|@import/i)
    expect(outsideAddresses(file.html)).toEqual([])
  })

  it('leaves the facts block empty: method and material stay in the plan', () => {
    const { src, id } = setup()
    const { html } = sheetFile(src, id, 'w1')!
    expect(html).toContain('<p class="block facts"></p>')
  })

  it('carries the owner logo where the theme has none', () => {
    const { src, repo, id, p } = setup()
    writeFileSync(p.logo, PNG)
    repo.saveSettings({ ...repo.getSettings(), logo: { mime: 'image/png', updatedAt: '2026-11-01T00:00:00.000Z' } })
    expect(sheetFile(src, id, 'w1')!.html).toMatch(/<img src="data:image\/png;base64,[^"]+" alt=""><\/div><\/section>/)
  })

  it('is nothing for a sheet in the parking lot or of another workshop', () => {
    const { src, repo, id } = setup()
    expect(sheetFile(src, id, 'w-park')).toBeNull()
    const other = repo.createWorkshop({ title: 'Anders' }).workshop.id
    expect(sheetFile(src, other, 'w1')).toBeNull()
    expect(outlineOf(src, id)!.worksheets.map((w) => w.id)).toEqual(['w1'])
  })
})

describe('the agenda and the outline', () => {
  it('give the day with computed times, groups and breaks, without notes', () => {
    const { repo, id, day } = setup()
    repo.applyOps(id, [{ op: 'set', entity: 'day', id: day, fields: { startMin: 540 } }])
    const [d] = agendaOf(repo.loadWorkshop(id)!)
    expect(d).toMatchObject({ date: '2026-11-10', start: '09:00', end: '11:00' })
    expect(d.rows.map((r) => [r.kind, r.title, r.start, r.end])).toEqual([
      ['block', 'Einstieg', '09:00', '09:45'],
      ['break', 'Pause', '09:45', '10:00'],
      ['block', 'Reflexion', '10:00', '11:00'],
    ])
    // the short description, as the public agenda shows it
    expect(d.rows[0].description).toBe('Kurz erklärt')
  })

  it('name a day by its title only where the workshop has several days', () => {
    const { repo, id, day } = setup()
    repo.applyOps(id, [{ op: 'set', entity: 'day', id: day, fields: { title: 'Bestandsaufnahme' } }])
    expect(agendaOf(repo.loadWorkshop(id)!)[0].title).toBeUndefined()
    repo.applyOps(id, [{ op: 'create', entity: 'day', record: { id: 'd2', workshopId: id, position: 2, date: '2026-11-11', startMin: 540, endMin: null, title: '' } }])
    expect(agendaOf(repo.loadWorkshop(id)!).map((d) => d.title)).toEqual(['Bestandsaufnahme', undefined])
  })

  it('never carry notes, lead, method, material or members; goals only in the agenda', () => {
    const { src, id } = setup()
    const o = outlineOf(src, id)!
    const outline = JSON.stringify(o)
    const files = deckFile(src, id, o.slides.map((s) => s.key))!.html + sheetFile(src, id, 'w1')!.html + JSON.stringify(o.readings.map((r) => readingOf(src, id, r.id)))
    for (const s of SECRET) {
      expect(outline).not.toContain(s)
      expect(files).not.toContain(s)
    }
    expect(files).not.toContain(GOAL)
    expect(JSON.stringify({ ...o, agenda: [] })).not.toContain(GOAL)
    expect(o.agenda[0].rows.find((r) => r.kind === 'block')!.goal).toBe(GOAL)
    // a break has no goal to show
    expect(o.agenda[0].rows.find((r) => r.kind === 'break')!.goal).toBeUndefined()
  })

  it('give a group heading the span of its steps, and mark the steps under it', () => {
    const { repo, id, day } = setup()
    repo.applyOps(id, [{ op: 'set', entity: 'day', id: day, fields: { startMin: 540 } }])
    const state = repo.loadWorkshop(id)!
    const groupId = 'g1'
    repo.applyOps(id, [
      { op: 'create', entity: 'group', record: { id: groupId, workshopId: id, dayId: day, position: 0, title: 'Vormittag' } },
      ...state.items.filter((i) => i.dayId === day && i.kind !== 'break').slice(0, 1).map((i) => ({ op: 'set' as const, entity: 'item' as const, id: i.id, fields: { groupId } })),
    ])
    const [d] = agendaOf(repo.loadWorkshop(id)!)
    const g = d.rows.find((r) => r.kind === 'group')
    expect(g).toMatchObject({ title: 'Vormittag', start: '09:00', end: '09:45' })
    expect(d.rows.filter((r) => r.inGroup).map((r) => r.title)).toEqual(['Einstieg'])
  })

  it('tell a change by the version of the slide or sheet that changed', () => {
    const { src, repo, id } = setup()
    const before = outlineOf(src, id)!
    const state = repo.loadWorkshop(id)!
    const i1 = state.items.find((i) => i.id === 'i1')!
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i1', fields: { slides: [{ ...i1.slides[0], html: '<section class="slide statement"><h1>Hallo</h1></section>' }, i1.slides[1]] } }])
    const after = outlineOf(src, id)!
    const v = (o: typeof before, key: string) => o.slides.find((s) => s.key === key)!.version
    expect(v(after, 'i1:s1')).not.toBe(v(before, 'i1:s1'))
    expect(v(after, 'i1:s2')).toBe(v(before, 'i1:s2'))
    expect(after.worksheets[0].version).toBe(before.worksheets[0].version)
  })
})

// What a library entry holds beside its slides and worksheets: none of it may be in an answer.
const ENTRY_SECRET = [...SECRET, GOAL, 'GEHEIM-BESCHREIBUNG', 'GEHEIM-ANHANG', 'GEHEIM-KATEGORIE', 'GEHEIM-HINWEIS']
const slide = (id: string, title: string) => ({ id, html: `<section class="slide statement"><h1>${title}</h1></section>` })

function content(over: Partial<ItemContent> = {}): ItemContent {
  return { kind: 'block', title: 'Baustein', description: 'GEHEIM-BESCHREIBUNG', duration: 30, goal: GOAL, method: 'GEHEIM-METHODE', lead: 'GEHEIM-LEITUNG', notes: 'GEHEIM-NOTIZ', materials: [{ id: 'm1', label: 'GEHEIM-MATERIAL', qty: 1 }], attachmentIds: [], printRules: {}, slides: [], worksheets: [], readings: [], categoryId: 'GEHEIM-KATEGORIE', color: 'plum', ...over }
}

function library() {
  const base = setup()
  const { repo } = base
  const feedback = content({
    title: 'Feedback geben',
    attachmentIds: ['f1'],
    printRules: { f1: { mode: 'count', count: 3, paper: 'A4', duplex: false } },
    // the second slide has no words of its own
    slides: [slide('s1', 'Regeln'), { id: 's2', html: `<section class="slide figure"><figure class="main"><img src="asset:${PIC}" alt=""></figure></section>` }],
    worksheets: [sheet({ id: 'lw1' }), sheet({ id: 'lw-leer', title: 'Noch leer', pages: [] })],
    // the second has no text yet
    readings: [reading({ id: 'lr1' }), reading({ id: 'lr-leer', title: 'Noch leer', text: '' })],
  })
  const item = repo.saveLibraryEntry(null, { kind: 'item', title: 'Feedback geben', tags: ['Feedback', 'Kurz'], data: feedback }, [{ id: 'f1', name: 'GEHEIM-ANHANG.pdf', mime: 'application/pdf', size: 10 }])!.id
  const items = [
    content({ title: 'Ankommen', slides: [slide('g1', 'Hallo'), slide('g2', 'Runde')], readings: [reading({ id: 'gr1', title: 'Zum Ankommen', text: 'Erst ankommen.' })] }),
    // a cue for the facilitators: nothing of it is shown, as in a workshop
    content({ kind: 'note', title: 'GEHEIM-HINWEIS', duration: 0, slides: [slide('gn', 'GEHEIM-HINWEIS')], worksheets: [sheet({ id: 'gw-note', title: 'GEHEIM-HINWEIS' })], readings: [reading({ id: 'gr-note', title: 'GEHEIM-HINWEIS', text: 'GEHEIM-HINWEIS im Text' })] }),
    // a marker's slides are in no deck
    content({ kind: 'marker', title: 'Mittag', duration: 0, slides: [slide('gm', 'Am Marker')] }),
    // a slide under an id the entry has already: the first one stands
    // and a reading under an id the entry has already
    content({ title: 'Abschluss', slides: [slide('g1', 'Doppelt'), slide('g3', 'Tschüss')], worksheets: [sheet({ id: 'gw1', title: 'Abschlussblatt' })], readings: [reading({ id: 'gr1', title: 'Doppelter Text', text: 'Zweimal.' }), reading({ id: 'gr2', title: 'Zum Abschluss', text: 'Danke.' })] }),
  ]
  const group = repo.saveLibraryEntry(null, { kind: 'group', title: 'Einstieg und Abschluss', data: { items } })!.id
  const bare = repo.saveLibraryEntry(null, { kind: 'item', title: 'Nur Text', data: content({ title: 'Nur Text' }) })!.id
  // an entry that is a reading text and nothing else
  const text = repo.saveLibraryEntry(null, { kind: 'item', title: 'Lesetext Zuhören', tags: ['Lesetext'], data: content({ title: 'Lesetext Zuhören', readings: [reading({ id: 'nr1', title: 'Aktives Zuhören', text: 'Zuhören ist *Arbeit*.' })] }) })!.id
  const gone = repo.saveLibraryEntry(null, { kind: 'item', title: 'Im Papierkorb', data: content({ title: 'Im Papierkorb', slides: [slide('t1', 'Weg')], worksheets: [sheet({ id: 'tw1' })], readings: [reading({ id: 'tr1' })] }) })!.id
  repo.trashLibraryEntry(gone)
  return { ...base, item, group, bare, text, gone, feedback, items }
}

const sectionsOf = (html: string) => [...html.slice(html.indexOf('<body>')).matchAll(/<section class="slide[\s\S]*?<\/section>/g)].map((m) => m[0])

describe('the library', () => {
  it('lists the entries in use that have a slide, a worksheet with a page or a reading with a text, in the library order', () => {
    const { src, repo, item, group, text } = library()
    expect(repo.listLibrary().map((e) => e.title)).toEqual(['Einstieg und Abschluss', 'Feedback geben', 'Lesetext Zuhören', 'Nur Text'])
    expect(libraryList(src)).toEqual([
      // the reading of the note and the second one under the same id are not counted
      { id: group, title: 'Einstieg und Abschluss', tags: [], slides: 3, worksheets: 1, readings: 2, updatedAt: repo.getLibraryEntry(group)!.updatedAt },
      // the sheet without a page is not counted, nor the reading without a text
      { id: item, title: 'Feedback geben', tags: ['Feedback', 'Kurz'], slides: 2, worksheets: 1, readings: 1, updatedAt: repo.getLibraryEntry(item)!.updatedAt },
      // an entry that has only a reading is listed
      { id: text, title: 'Lesetext Zuhören', tags: ['Lesetext'], slides: 0, worksheets: 0, readings: 1, updatedAt: repo.getLibraryEntry(text)!.updatedAt },
    ])
  })

  it('gives the outline of an entry: its slides by their own ids, its worksheets, the theme of the settings', () => {
    const { src, repo, item, bare } = library()
    const o = libraryOutlineOf(src, item)!
    expect(Object.keys(o)).toEqual(['id', 'title', 'tags', 'theme', 'updatedAt', 'slides', 'worksheets', 'readings', 'themeVersion'])
    expect(o).toMatchObject({ id: item, title: 'Feedback geben', tags: ['Feedback', 'Kurz'], theme: 'default', updatedAt: repo.getLibraryEntry(item)!.updatedAt })
    // a slide without words of its own is called by its item
    expect(o.slides.map((s) => [s.key, s.n, s.title, s.item])).toEqual([
      ['s1', 1, 'Regeln', 'Feedback geben'],
      ['s2', 2, 'Feedback geben', 'Feedback geben'],
    ])
    expect(Object.keys(o.slides[0])).toEqual(['key', 'n', 'title', 'item', 'version'])
    expect(o.worksheets.map((w) => [w.id, w.title, w.item, w.pages, w.paper, w.updatedAt])).toEqual([
      ['lw1', 'Reflexion', 'Feedback geben', 2, 'A4', '2026-11-18T09:00:00.000Z'],
      ['lw-leer', 'Noch leer', 'Feedback geben', 0, 'A4', '2026-11-18T09:00:00.000Z'],
    ])
    expect(Object.keys(o.worksheets[0])).toEqual(['id', 'title', 'item', 'pages', 'paper', 'updatedAt', 'version'])
    // an entry with nothing to show is in no list, and has an outline that says so
    expect(libraryOutlineOf(src, bare)).toMatchObject({ title: 'Nur Text', slides: [], worksheets: [], readings: [] })
  })

  it('tells the items of a group entry apart, leaves out notes and a marker\'s slides, and takes the first of two slides under one id', () => {
    const { src, group } = library()
    const o = libraryOutlineOf(src, group)!
    expect(o.slides.map((s) => [s.key, s.n, s.title, s.item])).toEqual([
      ['g1', 1, 'Hallo', 'Ankommen'],
      ['g2', 2, 'Runde', 'Ankommen'],
      ['g3', 3, 'Tschüss', 'Abschluss'],
    ])
    expect(o.worksheets.map((w) => [w.id, w.item])).toEqual([['gw1', 'Abschluss']])
    expect(libraryDeckFile(src, group, ['gn'])).toBeNull()
    expect(libraryDeckFile(src, group, ['gm'])).toBeNull()
    expect(librarySheetFile(src, group, 'gw-note')).toBeNull()
  })

  it('makes a file of the chosen slides in the entry order, with the entry title and their place in the footer, and no generated slide', () => {
    const { src, group, items } = library()
    const file = libraryDeckFile(src, group, ['g3', 'g1', 'nichts-da'])!
    expect(file.slides).toBe(2)
    const sections = sectionsOf(file.html)
    expect(sections).toHaveLength(2)
    expect(sections[0]).toBe(hostSlide(items[0].slides[0].html, () => '', { label: 'Einstieg und Abschluss', n: 1 }))
    expect(sections[1]).toContain('<span>Einstieg und Abschluss</span><span>3</span>')
    expect(file.html).toContain('aria-label="Folie 1 von 3"')
    expect(file.html).toContain('aria-label="Folie 3 von 3"')
    expect(file.html).toContain('<title>Einstieg und Abschluss – Folien</title>')
    // all of them: the three slides and nothing beside them (no title, agenda or break slide)
    const all = libraryDeckFile(src, group, libraryOutlineOf(src, group)!.slides.map((s) => s.key))!
    expect(sectionsOf(all.html)).toHaveLength(3)
    expect(all.html).not.toContain('Doppelt')
    expect(libraryDeckFile(src, group, ['g1'], 'en')!.html).toContain('aria-label="Slide 1 of 3"')
  })

  it('makes a file of a worksheet of any item of the entry, the facts block empty', () => {
    const { src, item, group } = library()
    const file = librarySheetFile(src, item, 'lw1')!
    expect(file.pages).toBe(2)
    expect(file.html).toContain('<span class="date">Stand 18.11.2026</span><span class="page">1/2</span>')
    expect(file.html).toContain('<p class="block facts"></p>')
    expect(file.html).toContain(`data:image/png;base64,${PNG.toString('base64')}`)
    expect(librarySheetFile(src, group, 'gw1')!.html).toContain('<title>Abschlussblatt</title>')
    // as a workshop's: the same sheet gives the same file
    const { src: other, id } = setup()
    expect(librarySheetFile(src, item, 'lw1')!.html).toBe(sheetFile(other, id, 'w1')!.html)
  })

  it('is nothing for an unknown entry, a choice without a slide of it, a sheet without pages or of another entry', () => {
    const { src, item, group } = library()
    expect(libraryOutlineOf(src, 'nope')).toBeNull()
    expect(libraryDeckFile(src, 'nope', ['s1'])).toBeNull()
    expect(librarySheetFile(src, 'nope', 'lw1')).toBeNull()
    expect(libraryDeckFile(src, item, ['g1'])).toBeNull()
    expect(libraryDeckFile(src, item, [])).toBeNull()
    expect(librarySheetFile(src, item, 'lw-leer')).toBeNull()
    expect(librarySheetFile(src, item, 'gw1')).toBeNull()
    expect(librarySheetFile(src, group, 'lw1')).toBeNull()
  })

  it('does not find an entry in the trash', () => {
    const { src, repo, item, gone } = library()
    expect(libraryList(src).map((l) => l.id)).not.toContain(gone)
    expect(libraryOutlineOf(src, gone)).toBeNull()
    expect(libraryDeckFile(src, gone, ['t1'])).toBeNull()
    expect(librarySheetFile(src, gone, 'tw1')).toBeNull()
    repo.trashLibraryEntry(item)
    expect(libraryList(src).map((l) => l.id)).not.toContain(item)
    expect(libraryOutlineOf(src, item)).toBeNull()
    expect(libraryDeckFile(src, item, ['s1'])).toBeNull()
    expect(librarySheetFile(src, item, 'lw1')).toBeNull()
  })

  it('never carries notes, lead, method, material, goal, description, files, print rules, category or colour', () => {
    const { src, repo, item, group, bare } = library()
    const outlines = [item, group, bare].map((id) => libraryOutlineOf(src, id)!)
    const data = JSON.stringify([libraryList(src), outlines, [item, group].flatMap((id) => libraryOutlineOf(src, id)!.readings.map((r) => libraryReadingOf(src, id, r.id)!))])
    const files = [item, group].flatMap((id) => {
      const o = libraryOutlineOf(src, id)!
      return [libraryDeckFile(src, id, o.slides.map((s) => s.key))!.html, ...o.worksheets.filter((w) => w.pages).map((w) => librarySheetFile(src, id, w.id)!.html)]
    })
    expect(files).toHaveLength(4)
    for (const s of ENTRY_SECRET) {
      expect(data).not.toContain(s)
      for (const f of files) expect(f).not.toContain(s)
    }
    // the entry does hold all of it
    for (const s of ENTRY_SECRET.filter((s) => s !== 'gast@example.com')) expect(JSON.stringify(repo.listLibrary())).toContain(s)
    expect(data).not.toMatch(/plum|printRules|duplex|attachment|categoryId|"f1"/)
  })

  it('makes files that carry their pictures, theme and fonts as data, no script, and the policy', () => {
    const { src, item } = library()
    for (const html of [libraryDeckFile(src, item, ['s1', 's2'])!.html, librarySheetFile(src, item, 'lw1')!.html]) {
      expect(html).toContain(`data:image/png;base64,${PNG.toString('base64')}`)
      expect(html).not.toContain('asset:')
      expect(html).not.toMatch(/<script|\bon[a-z]+\s*=|javascript:|@import/i)
      expect(outsideAddresses(html)).toEqual([])
      expect(html).toContain(`content="${STANDALONE_CSP}"`)
      expect(html).toContain('data-theme="default"')
    }
  })

  it('shows in the theme of the settings, as a workshop without one of its own', () => {
    const { src, repo, id, item } = library()
    const before = libraryOutlineOf(src, item)!.themeVersion
    expect(before).toBe(outlineOf(src, id)!.themeVersion)
    repo.createTheme({ id: 'haus', name: 'Haus', tokens: { ...DEFAULT_TOKENS, fonts: { display: 'lato', body: 'lato' } } })
    repo.saveSettings({ ...repo.getSettings(), theme: 'haus' })
    const o = libraryOutlineOf(src, item)!
    expect(o.theme).toBe('haus')
    expect(o.themeVersion).not.toBe(before)
    expect(o.themeVersion).toBe(outlineOf(src, id)!.themeVersion)
    expect(libraryDeckFile(src, item, ['s1'])!.html).toContain('data-theme="haus"')
    expect(librarySheetFile(src, item, 'lw1')!.html).toContain('data-theme="haus"')
    repo.updateTheme('haus', { css: ':scope { --radius: 0px; }' })
    expect(libraryOutlineOf(src, item)!.themeVersion).not.toBe(o.themeVersion)
  })

  it('tells a change by the version of the slide or sheet that changed, and none where only the notes changed', () => {
    const { src, repo, item, feedback } = library()
    const before = libraryOutlineOf(src, item)!
    const deck = libraryDeckFile(src, item, ['s1', 's2'])!.version
    const page = librarySheetFile(src, item, 'lw1')!.version
    repo.saveLibraryEntry(item, { kind: 'item', title: 'Feedback geben', data: { ...feedback, notes: 'Andere Notiz', lead: 'Jemand', method: 'Anders', description: 'Neu', goal: 'Neu' } })
    const noted = libraryOutlineOf(src, item)!
    expect(noted.slides).toEqual(before.slides)
    expect(noted.worksheets).toEqual(before.worksheets)
    expect(libraryDeckFile(src, item, ['s1', 's2'])!.version).toBe(deck)
    expect(librarySheetFile(src, item, 'lw1')!.version).toBe(page)
    repo.saveLibraryEntry(item, { kind: 'item', title: 'Feedback geben', data: { ...feedback, slides: [slide('s1', 'Neue Regeln'), feedback.slides[1]], worksheets: [sheet({ id: 'lw1', paper: 'A5' }), feedback.worksheets[1]] } })
    const after = libraryOutlineOf(src, item)!
    expect(after.slides[0].version).not.toBe(before.slides[0].version)
    expect(after.slides[1].version).toBe(before.slides[1].version)
    expect(after.worksheets[0].version).not.toBe(before.worksheets[0].version)
    expect(after.worksheets[1].version).toBe(before.worksheets[1].version)
    expect(libraryDeckFile(src, item, ['s1', 's2'])!.version).not.toBe(deck)
  })
})

describe('reading texts', () => {
  const BLOCKS = [
    { type: 'h', level: 1, runs: [{ text: 'Feedback geben' }] },
    { type: 'p', lines: [[{ text: 'Feedback ist ein ' }, { text: 'Geschenk', bold: true }, { text: '.' }], [{ text: 'Mehr dazu im ' }, { text: 'Leitfaden', href: 'https://example.com/leitfaden' }, { text: '.' }]] },
    { type: 'ol', items: [[{ text: 'Wahrnehmung' }], [{ text: 'Wirkung' }]] },
    { type: 'ul', items: [[{ text: 'Wunsch', italic: true }]] },
    { type: 'quote', blocks: [{ type: 'p', lines: [[{ text: 'Erst fragen, dann sagen.' }]] }] },
    { type: 'table', head: [[{ text: 'Schritt' }], [{ text: 'Frage' }]], align: [null, 'center'], rows: [[[{ text: 'Wunsch' }], [{ text: 'Was wünsche ich mir?' }]]] },
  ]

  it('are listed in the outline of a workshop: those of placed steps that have a text, in agenda order', () => {
    const { src, id, day } = setup()
    const o = outlineOf(src, id)!
    expect(Object.keys(o)).toEqual(['id', 'title', 'dates', 'theme', 'slides', 'worksheets', 'readings', 'agenda', 'agendaVersion', 'themeVersion'])
    // not the one without a text, not the note's, not the parked step's
    expect(o.readings).toEqual([
      { id: 'r1', title: 'Feedback geben', itemId: 'i4', dayId: day, updatedAt: '2026-12-08T09:00:00.000Z', version: o.readings[0].version },
      { id: 'r2', title: 'Hintergrund', itemId: 'i4', dayId: day, updatedAt: '2026-12-08T10:00:00.000Z', version: o.readings[1].version },
    ])
    expect(o.readings.map((r) => r.version)).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/), expect.stringMatching(/^[0-9a-f]{16}$/)])
    expect(o.readings[0].version).not.toBe(o.readings[1].version)
  })

  it('give a reading as the blocks of its text, every line as runs, and nothing else of its step', () => {
    const { src, id } = setup()
    const r = readingOf(src, id, 'r1')!
    expect(r).toEqual({ id: 'r1', title: 'Feedback geben', updatedAt: '2026-12-08T09:00:00.000Z', version: outlineOf(src, id)!.readings[0].version, blocks: BLOCKS })
    expect(Object.keys(r)).toEqual(['id', 'title', 'updatedAt', 'version', 'blocks'])
    // plain data: it survives the wire as it is
    expect(JSON.parse(JSON.stringify(r))).toEqual(r)
    for (const s of [...SECRET, GOAL, 'Kurz erklärt', 'Reflexion']) expect(JSON.stringify(r)).not.toContain(s)
  })

  it('are nothing for a reading without a text, of a note, of a parked step, of another workshop or of no workshop', () => {
    const { src, repo, id } = setup()
    for (const hidden of ['r-leer', 'r-note', 'r-park', 'nope', '']) expect(readingOf(src, id, hidden), hidden).toBeNull()
    const other = repo.createWorkshop({ title: 'Anders' }).workshop.id
    expect(readingOf(src, other, 'r1')).toBeNull()
    expect(readingOf(src, 'nope', 'r1')).toBeNull()
    // the note's and the parked step's are stored, and still in no answer
    const stored = JSON.stringify(repo.loadWorkshop(id)!.items.map((i) => i.readings))
    for (const hidden of ['GEHEIM-LESETEXT', 'Geparkt', 'Noch leer']) {
      expect(stored).toContain(hidden)
      expect(JSON.stringify(outlineOf(src, id))).not.toContain(hidden)
    }
    // a step made a note takes its readings out of sight; back on a day as a unit, the parked one shows
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i4', fields: { kind: 'note' } }, { op: 'set', entity: 'item', id: 'i5', fields: { dayId: repo.loadWorkshop(id)!.days[0].id, position: 9 } }])
    expect(outlineOf(src, id)!.readings.map((r) => r.id)).toEqual(['r-park'])
    expect(readingOf(src, id, 'r1')).toBeNull()
    expect(readingOf(src, id, 'r-park')).toMatchObject({ title: 'Geparkt' })
  })

  it('take the first of two readings under one id, in a workshop as in an entry', () => {
    const { src, repo, id, day } = setup()
    repo.applyOps(id, [{ op: 'create', entity: 'item', record: item({ id: 'i6', dayId: day, position: 5, title: 'Später', readings: [reading({ title: 'Doppelter Text', text: 'Zweimal.' })] }, id) }])
    expect(outlineOf(src, id)!.readings.map((r) => [r.id, r.title, r.itemId])).toEqual([['r1', 'Feedback geben', 'i4'], ['r2', 'Hintergrund', 'i4']])
    expect(readingOf(src, id, 'r1')!.title).toBe('Feedback geben')
  })

  it('tell a change of the title or the text by the version, and none where anything else changed', () => {
    const { src, repo, id } = setup()
    const before = outlineOf(src, id)!.readings
    const i4 = () => repo.loadWorkshop(id)!.items.find((i) => i.id === 'i4')!
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i4', fields: { notes: 'Andere Notiz', method: 'Anders', readings: i4().readings.map((r) => ({ ...r, updatedAt: '2026-12-09T09:00:00.000Z' })) } }])
    expect(outlineOf(src, id)!.readings.map((r) => r.version)).toEqual(before.map((r) => r.version))
    expect(readingOf(src, id, 'r1')!.version).toBe(before[0].version)
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i4', fields: { readings: [{ ...i4().readings[0], text: `${READING_TEXT}\n\nUnd ein Satz mehr.` }, { ...i4().readings[1], title: 'Zum Hintergrund' }] } }])
    const after = outlineOf(src, id)!.readings
    expect(after[0].version).not.toBe(before[0].version)
    expect(after[1].version).not.toBe(before[1].version)
    expect(readingOf(src, id, 'r1')!.version).toBe(after[0].version)
    // title and text are told apart: moving words from one to the other is a change
    const version = (title: string, text: string) => {
      repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i4', fields: { readings: [reading({ title, text })] } }])
      return readingOf(src, id, 'r1')!.version
    }
    expect(version('a', 'b c')).not.toBe(version('a b', 'c'))
  })

  it('never carry a link that is not a web or mail address, nor markup', () => {
    const { src, repo, id } = setup()
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: 'i4', fields: { readings: [reading({ text: '[Klick](javascript:alert`1`) und [Datei](file:///etc/passwd) und [Mail](mailto:hallo@example.com)\n\n<script>alert(1)</script>' })] } }])
    const r = readingOf(src, id, 'r1')!
    const runs = r.blocks.flatMap((b) => (b.type === 'p' ? b.lines.flat() : []))
    expect(runs.filter((x) => x.href).map((x) => [x.text, x.href])).toEqual([['Mail', 'mailto:hallo@example.com']])
    expect(JSON.stringify(r)).not.toMatch(/javascript:|file:/)
    // what looks like markup is a run of text, which a program sets as text
    expect(r.blocks[1]).toEqual({ type: 'p', lines: [[{ text: '<script>alert(1)</script>' }]] })
    for (const run of runs) expect(Object.keys(run).every((k) => ['text', 'bold', 'italic', 'code', 'href'].includes(k))).toBe(true)
  })

  it('are listed in the outline of a library entry with the title of their item, and given one by one', () => {
    const { src, item, group, text, bare } = library()
    const o = libraryOutlineOf(src, item)!
    // not the one without a text
    expect(o.readings).toEqual([{ id: 'lr1', title: 'Feedback geben', item: 'Feedback geben', updatedAt: '2026-12-08T09:00:00.000Z', version: o.readings[0].version }])
    expect(libraryReadingOf(src, item, 'lr1')).toEqual({ id: 'lr1', title: 'Feedback geben', updatedAt: '2026-12-08T09:00:00.000Z', version: o.readings[0].version, blocks: BLOCKS })
    // the same text gives the same version and blocks as in a workshop
    const { src: other, id } = setup()
    expect(libraryReadingOf(src, item, 'lr1')).toEqual({ ...readingOf(other, id, 'r1')!, id: 'lr1' })
    // a group: its items told apart, the note left out, the first of two under one id
    expect(libraryOutlineOf(src, group)!.readings.map((r) => [r.id, r.title, r.item])).toEqual([
      ['gr1', 'Zum Ankommen', 'Ankommen'],
      ['gr2', 'Zum Abschluss', 'Abschluss'],
    ])
    expect(libraryReadingOf(src, group, 'gr1')).toMatchObject({ title: 'Zum Ankommen', blocks: [{ type: 'p', lines: [[{ text: 'Erst ankommen.' }]] }] })
    expect(libraryReadingOf(src, group, 'gr-note')).toBeNull()
    // an entry that is a reading and nothing else
    expect(libraryOutlineOf(src, text)).toMatchObject({ title: 'Lesetext Zuhören', slides: [], worksheets: [], readings: [{ id: 'nr1', title: 'Aktives Zuhören', item: 'Lesetext Zuhören' }] })
    expect(libraryReadingOf(src, text, 'nr1')!.blocks).toEqual([{ type: 'p', lines: [[{ text: 'Zuhören ist ' }, { text: 'Arbeit', italic: true }, { text: '.' }]] }])
    expect(libraryOutlineOf(src, bare)!.readings).toEqual([])
  })

  it('are nothing for an unknown entry, a reading without a text, of another entry or of an entry in the trash', () => {
    const { src, repo, item, group, text, gone } = library()
    expect(libraryReadingOf(src, 'nope', 'lr1')).toBeNull()
    expect(libraryReadingOf(src, item, 'lr-leer')).toBeNull()
    expect(libraryReadingOf(src, item, 'gr1')).toBeNull()
    expect(libraryReadingOf(src, group, 'lr1')).toBeNull()
    expect(libraryReadingOf(src, item, 'nope')).toBeNull()
    expect(libraryReadingOf(src, gone, 'tr1')).toBeNull()
    repo.trashLibraryEntry(text)
    expect(libraryReadingOf(src, text, 'nr1')).toBeNull()
    expect(libraryOutlineOf(src, text)).toBeNull()
    expect(libraryList(src).map((l) => l.id)).not.toContain(text)
  })

  it('carry only the title and the text of a reading: never notes, lead, method, material, goal or description of its entry', () => {
    const { src, repo, item, group, text } = library()
    const answers = JSON.stringify([item, group, text].flatMap((id) => libraryOutlineOf(src, id)!.readings.map((r) => libraryReadingOf(src, id, r.id)!)))
    expect(answers).toContain('Geschenk')
    for (const s of ENTRY_SECRET) expect(answers).not.toContain(s)
    expect(JSON.stringify(repo.listLibrary())).toContain('GEHEIM-HINWEIS im Text')
  })
})
