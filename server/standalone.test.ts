import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { filePaths } from './storage.ts'
import { agendaOf, deckFile, outlineOf, sheetFile, STANDALONE_CSP } from './standalone.ts'
import { hostSlide } from '../src/domain/host.ts'
import { DEFAULT_TOKENS } from '../src/domain/theme.ts'
import type { Item, Worksheet } from '../src/domain/types.ts'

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

function item(over: Partial<Item> & Pick<Item, 'id' | 'dayId' | 'position'>, workshopId: string): Item {
  return { workshopId, groupId: null, kind: 'block', title: '', description: 'Kurz erklärt', duration: 30, fixedStart: null, goal: 'GEHEIM-ZIEL', method: 'GEHEIM-METHODE', lead: 'GEHEIM-LEITUNG', notes: 'GEHEIM-NOTIZ', materials: [{ id: 'm1', label: 'GEHEIM-MATERIAL', qty: 1 }], attachmentIds: [], printRules: {}, groups: 1, slides: [], worksheets: [], categoryId: null, color: null, ...over }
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
    item({ id: 'i1', dayId: day, position: 1, title: 'Einstieg', duration: 45, slides: [{ id: 's1', html: '<section class="slide statement"><h1>Willkommen</h1></section>' }, { id: 's2', html: `<section class="slide figure"><h2>Bild</h2><figure class="main"><img src="asset:${PIC}" alt=""></figure></section>` }] }, id),
    item({ id: 'i2', dayId: day, position: 2, kind: 'break', title: '', duration: 15 }, id),
    item({ id: 'i3', dayId: day, position: 3, kind: 'note', title: 'Raum lüften', duration: 0 }, id),
    item({ id: 'i4', dayId: day, position: 4, title: 'Reflexion', duration: 60, worksheets: [sheet()], slides: [{ id: 's3', html: '<section class="slide statement"><h1>Zurückschauen</h1></section>' }] }, id),
    item({ id: 'i5', dayId: null, position: 1, title: 'Im Parkplatz', worksheets: [sheet({ id: 'w-park' })] }, id),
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

  it('never carry notes, lead, method, material or members; goals only in the agenda', () => {
    const { src, id } = setup()
    const o = outlineOf(src, id)!
    const outline = JSON.stringify(o)
    const files = deckFile(src, id, o.slides.map((s) => s.key))!.html + sheetFile(src, id, 'w1')!.html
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
