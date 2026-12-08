import { afterEach, describe, expect, it } from 'vitest'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { forGuest, libraryForGuest } from './access.ts'
import { createApp } from './app.ts'
import { Hub } from './hub.ts'
import { getMeta, openDb } from './db.ts'
import { Ops } from './ops.ts'
import { Repo } from './repo.ts'
import { BadRequest, validateLibraryEntry, validateOps } from './validate.ts'
import { contentOf, fromLibrary } from '../src/domain/copy.ts'
import { ITEM_FIELDS } from '../src/domain/ops.ts'
import { firstLines, MAX_READING_TEXT, MAX_READING_TITLE, MAX_READINGS, newReadings, readingLine } from '../src/domain/readings.ts'
import type { Item, ItemContent, Reading } from '../src/domain/types.ts'

/** Reading texts (src/domain/readings.ts): the model, its limits, its copies, old data, the migration and the agents' tools. */

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})
const tmp = (name: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), name))
  dirs.push(dir)
  return dir
}

const TEXT = '# Feedback geben\n\nFeedback ist ein **Geschenk**.\n\n- Wahrnehmung\n- Wirkung\n- Wunsch'
const reading = (over: Partial<Reading> = {}): Reading => ({ id: 'r1', title: 'Feedback geben', text: TEXT, updatedAt: '2026-12-08T09:00:00.000Z', ...over })
const content = (over: Partial<ItemContent> = {}): ItemContent => ({ kind: 'block', title: 'Feedback', description: '', duration: 30, goal: '', method: '', lead: '', notes: 'Nur für mich', materials: [], attachmentIds: [], printRules: {}, slides: [], worksheets: [], readings: [], categoryId: null, color: null, ...over })
const item = (workshopId: string, dayId: string | null, over: Partial<Item> = {}): Item => ({ ...content(), id: 'i1', workshopId, dayId, position: 1, groupId: null, fixedStart: null, groups: 1, ...over })

function setup() {
  const repo = new Repo(openDb(':memory:'))
  const ops = new Ops(repo, { filesDir: tmp('sp-readings-'), today: () => '2026-12-08' })
  const ws = repo.createWorkshop({ title: 'Teamtag', date: '2026-12-10' })
  return { repo, ops, id: ws.workshop.id, day: ws.days[0].id }
}

describe('the model', () => {
  it('is a field of an item like its worksheets, and travels with its changes', () => {
    expect(ITEM_FIELDS).toContain('readings')
    const { repo, id, day } = setup()
    repo.applyOps(id, validateOps({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item(id, day, { readings: [reading()] }) }] }).ops)
    expect(repo.loadWorkshop(id)!.items[0].readings).toEqual([reading()])
    const changed = [reading({ text: 'Neu', updatedAt: '2026-12-08T10:00:00.000Z' }), reading({ id: 'r2', title: 'Hintergrund' })]
    repo.applyOps(id, validateOps({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'i1', fields: { readings: changed } }] }).ops)
    expect(repo.loadWorkshop(id)!.items[0].readings).toEqual(changed)
  })

  it('gives a new item from a client that does not know readings none', () => {
    const { repo, id, day } = setup()
    const { readings: _none, ...old } = item(id, day)
    const [op] = validateOps({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: old }] }).ops
    expect(op).toMatchObject({ record: { readings: [] } })
    repo.applyOps(id, [op])
    expect(repo.loadWorkshop(id)!.items[0].readings).toEqual([])
    const { readings: _gone, ...entry } = content()
    expect(validateLibraryEntry({ kind: 'item', title: 'Alt', data: entry }).data).toMatchObject({ readings: [] })
  })

  it('keeps to its limits: 20 readings, a title of 200 and a text of 100 000 characters, and no field of its own making', () => {
    const set = (readings: unknown) => validateOps({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'i1', fields: { readings } }] })
    const many = (n: number) => Array.from({ length: n }, (_, i) => reading({ id: `r${i}` }))
    expect([MAX_READINGS, MAX_READING_TITLE, MAX_READING_TEXT]).toEqual([20, 200, 100_000])
    expect(() => set(many(20))).not.toThrow()
    expect(() => set(many(21))).toThrow(BadRequest)
    expect(() => set([reading({ title: 'x'.repeat(200), text: 'y'.repeat(100_000) })])).not.toThrow()
    expect(() => set([reading({ title: 'x'.repeat(201) })])).toThrow(BadRequest)
    expect(() => set([reading({ text: 'y'.repeat(100_001) })])).toThrow(BadRequest)
    expect(() => set([{ ...reading(), html: '<p>x</p>' }])).toThrow(BadRequest)
    expect(() => set([{ ...reading(), updatedAt: 'gestern' }])).toThrow(BadRequest)
    expect(() => set([{ id: 'r1', title: 'ohne Text', updatedAt: '2026-12-08T09:00:00.000Z' }])).toThrow(BadRequest)
    // the same in a library entry
    expect(() => validateLibraryEntry({ kind: 'item', title: 'x', data: content({ readings: many(21) }) })).toThrow(BadRequest)
    expect(() => validateLibraryEntry({ kind: 'group', title: 'x', data: { items: [content({ readings: [reading({ text: 'y'.repeat(100_001) })] })] } })).toThrow(BadRequest)
    // the text is kept as typed: it is Markdown, read as text wherever it is shown
    const typed = '<script>alert(1)</script>\r\n**fett**'
    expect(validateLibraryEntry({ kind: 'item', title: 'x', data: content({ readings: [reading({ text: typed })] }) }).data).toMatchObject({ readings: [{ text: typed }] })
  })

  it('says what a list shows of a reading', () => {
    expect(firstLines('\n# Kopf\n\nErster Satz.\n\n\nZweiter Satz.\nDritter.\nVierter.')).toBe('# Kopf\nErster Satz.\nZweiter Satz.')
    expect(firstLines('x'.repeat(400))).toBe(`${'x'.repeat(300)}…`)
    expect(firstLines('  \n')).toBe('')
    expect(readingLine({ title: ' ', text: '## **Hintergrund** zum Modell\nmehr' })).toBe('Hintergrund zum Modell')
    expect(readingLine({ title: 'Titel', text: 'Text' })).toBe('Titel')
  })
})

describe('copies', () => {
  it('copies a reading into the library with the step, and out of it with ids of its own', () => {
    const { repo, id, day } = setup()
    const step = item(id, day, { readings: [reading(), reading({ id: 'r2', title: 'Hintergrund' })] })
    // saved from the planner: the step's content
    const entry = repo.saveLibraryEntry(null, validateLibraryEntry({ kind: 'item', title: step.title, data: contentOf(step) }))!
    expect(entry.kind === 'item' && entry.data.readings).toEqual(step.readings)
    // inserted into a workshop: a copy of its own
    const { items } = fromLibrary(entry, id, day, null, 2)
    expect(items[0].readings.map((r) => [r.title, r.text, r.updatedAt])).toEqual(step.readings.map((r) => [r.title, r.text, r.updatedAt]))
    expect(items[0].readings.map((r) => r.id)).not.toEqual(expect.arrayContaining(['r1', 'r2']))
    expect(new Set(items[0].readings.map((r) => r.id)).size).toBe(2)
    // the entry's stay as they are
    expect(repo.getLibraryEntry(entry.id)).toMatchObject({ data: { readings: step.readings } })
    expect(newReadings(undefined, () => 'x')).toEqual([])
  })

  it('copies them through the agents\' tools both ways, each side keeping its own', () => {
    const { repo, ops, id } = setup()
    ops.itemCreate(id, 1, { title: 'Feedback' })
    ops.readingAdd({ workshop: id, item: 'Feedback', title: 'Feedback geben', text: TEXT })
    const saved = ops.librarySave(id, { item: 'Feedback' })
    const inLibrary = repo.getLibraryEntry(saved.id!)!
    expect(inLibrary.kind === 'item' && inLibrary.data.readings.map((r) => [r.title, r.text])).toEqual([['Feedback geben', TEXT]])
    ops.readingUpdate({ entry: saved.id, reading: 1, text: 'In der Bibliothek geändert.' })
    expect(repo.loadWorkshop(id)!.items[0].readings[0].text).toBe(TEXT)
    ops.libraryInsert(id, saved.id!, 1)
    const [first, second] = repo.loadWorkshop(id)!.items
    expect(second.readings.map((r) => [r.title, r.text])).toEqual([['Feedback geben', 'In der Bibliothek geändert.']])
    expect(second.readings[0].id).not.toBe(first.readings[0].id)
    expect(second.readings[0].id).not.toBe(repo.getLibraryEntry(saved.id!)!.kind === 'item' ? (repo.getLibraryEntry(saved.id!)!.data as ItemContent).readings[0].id : '')
    // a group with its items
    ops.groupCreate(id, 1, { title: 'Block', items: [first.id] })
    const group = repo.getLibraryEntry(ops.librarySave(id, { group: 'Block' }).id!)!
    expect(group.kind === 'group' && group.data.items[0].readings.map((r) => r.title)).toEqual(['Feedback geben'])
  })

  it('gives the readings of a duplicated workshop ids of their own', () => {
    const { repo, id, day } = setup()
    repo.applyOps(id, [{ op: 'create', entity: 'item', record: item(id, day, { readings: [reading()] }) }])
    const copy = repo.duplicateWorkshop(id, { title: 'Kopie' })!.state
    expect(copy.items[0].readings).toEqual([{ ...reading(), id: copy.items[0].readings[0].id }])
    expect(copy.items[0].readings[0].id).not.toBe('r1')
  })

  it('shows a guest the readings, and without the notes none of a note item', () => {
    const { repo, id, day } = setup()
    repo.applyOps(id, [
      { op: 'create', entity: 'item', record: item(id, day, { readings: [reading()] }) },
      { op: 'create', entity: 'item', record: item(id, day, { id: 'i2', position: 2, kind: 'note', title: 'Stichwort', readings: [reading({ id: 'rn', title: 'Nur intern' })] }) },
    ])
    const seen = forGuest(repo.loadWorkshop(id)!, { role: 'view', showNotes: false, library: false })
    expect(seen.items.map((i) => [i.id, i.notes, i.readings.map((r) => r.title)])).toEqual([['i1', '', ['Feedback geben']]])
    const entry = repo.saveLibraryEntry(null, { kind: 'item', title: 'Feedback', data: content({ readings: [reading()] }) })!
    const [read] = libraryForGuest([entry], { notes: false })
    expect(read.kind === 'item' && [read.data.notes, read.data.readings]).toEqual(['', [reading()]])
  })
})

describe('data from before', () => {
  it('reads a library entry stored without the field as one without readings', () => {
    const db = openDb(':memory:')
    const repo = new Repo(db)
    const { readings: _none, worksheets: _sheets, ...old } = content({ title: 'Alt' })
    db.prepare('INSERT INTO library (id, kind, title, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('alt', 'item', 'Alt', JSON.stringify(old), '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    db.prepare('INSERT INTO library (id, kind, title, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run('gruppe', 'group', 'Gruppe', JSON.stringify({ items: [old, old] }), '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')
    expect(repo.getLibraryEntry('alt')).toMatchObject({ data: { readings: [], worksheets: [] } })
    expect(repo.getLibraryEntry('gruppe')).toMatchObject({ data: { items: [{ readings: [] }, { readings: [] }] } })
    expect(repo.listLibrary().flatMap((e) => (e.kind === 'group' ? e.data.items : [e.data])).map((c) => c.readings)).toEqual([[], [], []])
  })

  it('migrates a database of before: the steps it holds have no readings, and nothing else of them changes', () => {
    const dir = tmp('sp-readings-db-')
    const real = path.join(import.meta.dirname, 'db', 'migrations')
    const before = path.join(dir, 'before')
    mkdirSync(before)
    for (const f of readdirSync(real).filter((f) => f < '0021')) cpSync(path.join(real, f), path.join(before, f))
    const file = path.join(dir, 'sessions.db')
    const old = openDb(file, before)
    expect(getMeta(old, 'schema')).toBe('20')
    expect((old.prepare('PRAGMA table_info(items)').all() as { name: string }[]).map((c) => c.name)).not.toContain('readings')
    old.prepare("INSERT INTO workshops (id, title, created_at, updated_at) VALUES ('w', 'Alt', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')").run()
    old.prepare("INSERT INTO days (id, workshop_id, position, date, start_min) VALUES ('d', 'w', 1, '2026-01-10', 540)").run()
    old.prepare(`INSERT INTO items (id, workshop_id, day_id, position, kind, title, notes, worksheets) VALUES ('i', 'w', 'd', 1, 'block', 'Schritt', 'Notiz', '[{"id":"s","title":"Blatt","paper":"A4","pages":[],"updatedAt":"2026-01-01T00:00:00.000Z"}]')`).run()
    old.close()
    const db = openDb(file)
    expect(Number(getMeta(db, 'schema'))).toBeGreaterThanOrEqual(21)
    const raw = new DatabaseSync(file)
    expect(raw.prepare('SELECT readings FROM items').all()).toEqual([{ readings: '[]' }])
    raw.close()
    const repo = new Repo(db)
    expect(repo.loadWorkshop('w')!.items[0]).toMatchObject({ title: 'Schritt', notes: 'Notiz', readings: [], worksheets: [{ id: 's', title: 'Blatt' }] })
    // and takes one from then on
    repo.applyOps('w', [{ op: 'set', entity: 'item', id: 'i', fields: { readings: [reading()] } }])
    expect(repo.loadWorkshop('w')!.items[0].readings).toEqual([reading()])
    db.close()
  })
})

describe("the agents' tools", () => {
  it('add, list, read, change and remove the readings of a unit', () => {
    const { ops, repo, id } = setup()
    ops.itemCreate(id, 1, { title: 'Feedback', notes: 'Nur für mich' })
    const step = { workshop: id, item: 'Feedback' }
    expect(ops.readingList(step)).toEqual({ item: 'Feedback', count: 0, readings: [] })
    const added = ops.readingAdd({ ...step, title: '  Feedback geben ', text: TEXT.replace(/\n/g, '\r\n') })
    expect(added).toMatchObject({ item: 'Feedback', count: 1, added: 1 })
    const stored = repo.loadWorkshop(id)!.items[0].readings[0]
    expect(added.id).toBe(stored.id)
    expect(stored).toMatchObject({ title: 'Feedback geben', text: TEXT })
    expect(added.readings).toEqual([{ n: 1, id: stored.id, title: 'Feedback geben', updatedAt: stored.updatedAt, length: TEXT.length, firstLines: '# Feedback geben\nFeedback ist ein **Geschenk**.\n- Wahrnehmung' }])
    // a list never carries a whole text; reading_get does, by id, title or number
    expect(JSON.stringify(ops.readingList(step))).not.toContain('Wunsch')
    for (const ref of [stored.id, 'feedback geben', 1, '1']) expect(ops.readingGet({ ...step, reading: ref })).toEqual({ item: 'Feedback', n: 1, id: stored.id, title: 'Feedback geben', updatedAt: stored.updatedAt, length: TEXT.length, text: TEXT })
    ops.readingAdd({ ...step, title: 'Hintergrund', text: 'Woher das Modell kommt.' })
    expect(ops.readingList(step).readings.map((r) => [r.n, r.title])).toEqual([[1, 'Feedback geben'], [2, 'Hintergrund']])

    const retitled = ops.readingUpdate({ ...step, reading: 2, title: 'Zum Hintergrund' })
    expect(retitled.updated).toMatchObject({ n: 2, title: 'Zum Hintergrund', text: 'Woher das Modell kommt.' })
    const rewritten = ops.readingUpdate({ ...step, reading: 'Zum Hintergrund', text: 'Ganz neu.' })
    expect(rewritten.updated).toMatchObject({ title: 'Zum Hintergrund', text: 'Ganz neu.' })
    expect(rewritten.updated.updatedAt! >= stored.updatedAt).toBe(true)
    const replaced = ops.readingUpdate({ ...step, reading: 1, replace: [{ find: 'Geschenk', with: 'Angebot' }, { find: '- Wunsch', with: '- Wunsch\n- Dank' }] })
    expect(replaced.updated.text).toBe(TEXT.replace('Geschenk', 'Angebot') + '\n- Dank')
    // the id stays, and nothing else of the step changes
    expect(replaced.updated.id).toBe(stored.id)
    expect(repo.loadWorkshop(id)!.items[0]).toMatchObject({ notes: 'Nur für mich', title: 'Feedback' })

    expect(ops.readingRemove({ ...step, reading: 'Zum Hintergrund' })).toMatchObject({ removed: 1, count: 1 })
    expect(ops.readingRemove({ ...step, readings: [1] })).toMatchObject({ removed: 1, count: 0 })
    expect(repo.loadWorkshop(id)!.items[0].readings).toEqual([])
  })

  it('refuse what the model refuses, and say why', () => {
    const { ops, id } = setup()
    ops.itemCreateMany(id, 1, [{ title: 'Feedback' }, { title: 'Pause', kind: 'break' }, { title: 'Stichwort', kind: 'note' }])
    const step = { workshop: id, item: 'Feedback' }
    expect(() => ops.readingAdd({ workshop: id, item: 'Pause', title: 'x', text: 'y' })).toThrow(/only units/)
    expect(() => ops.readingAdd({ workshop: id, item: 'Stichwort', title: 'x', text: 'y' })).toThrow(/only units/)
    expect(() => ops.readingAdd({ ...step, title: '  ', text: 'y' })).toThrow(/needs a title/)
    expect(() => ops.readingAdd({ ...step, title: 'x', text: ' \n ' })).toThrow(/needs its text/)
    expect(() => ops.readingAdd({ ...step, title: 'x'.repeat(201), text: 'y' })).toThrow(/at most 200 characters/)
    expect(() => ops.readingAdd({ ...step, title: 'x', text: 'y'.repeat(100_001) })).toThrow(/at most 100000 characters/)
    expect(() => ops.readingAdd({ item: 'Feedback', title: 'x', text: 'y' })).toThrow(/give a workshop and its item, or a library entry/)
    expect(() => ops.readingAdd({ ...step, entry: 'x', title: 'x', text: 'y' })).toThrow(/not both/)
    ops.readingAdd({ ...step, title: 'Eins', text: 'Text' })
    expect(() => ops.readingGet({ ...step, reading: 'Zwei' })).toThrow(/no reading text "Zwei" \(the item has 1\)/)
    expect(() => ops.readingGet({ ...step, reading: 2 })).toThrow(/no reading text/)
    expect(() => ops.readingUpdate({ ...step, reading: 1 })).toThrow(/nothing to change/)
    expect(() => ops.readingUpdate({ ...step, reading: 1, text: 'a', replace: [{ find: 'T', with: 'x' }] })).toThrow(/not both/)
    expect(() => ops.readingUpdate({ ...step, reading: 1, replace: [{ find: 'fehlt', with: 'x' }] })).toThrow(/does not occur/)
    expect(() => ops.readingUpdate({ ...step, reading: 1, replace: [{ find: 'Text', with: ' ' }] })).toThrow(/needs its text/)
    expect(() => ops.readingUpdate({ ...step, reading: 1, title: ' ' })).toThrow(/needs a title/)
    expect(() => ops.readingRemove(step)).toThrow(/give the reading text/)
    for (let n = 2; n <= 20; n++) ops.readingAdd({ ...step, title: `Text ${n}`, text: 'Text' })
    expect(() => ops.readingAdd({ ...step, title: 'Einer zu viel', text: 'Text' })).toThrow(/at most 20 reading texts/)
    expect(ops.readingList(step).count).toBe(20)
  })

  it('work on a library entry, and on an item of a group entry', () => {
    const { ops, repo } = setup()
    const entry = ops.libraryCreate({ title: 'Feedback geben', duration: 20, notes: 'Nur für mich' })
    expect(ops.readingAdd({ entry: entry.id, title: 'Einführung', text: TEXT })).toMatchObject({ entry: 'Feedback geben', count: 1, added: 1 })
    expect(ops.readingGet({ entry: 'Feedback geben', reading: 'Einführung' })).toMatchObject({ entry: 'Feedback geben', title: 'Einführung', text: TEXT })
    expect(ops.readingUpdate({ entry: entry.id, reading: 1, title: 'Zur Einführung' }).updated.title).toBe('Zur Einführung')
    expect(repo.getLibraryEntry(entry.id!)).toMatchObject({ data: { notes: 'Nur für mich', readings: [{ title: 'Zur Einführung', text: TEXT }] } })
    expect(ops.readingRemove({ entry: entry.id, reading: 1 })).toMatchObject({ removed: 1, count: 0 })

    const group = ops.libraryCreate({ title: 'Einstieg', items: [{ title: 'Ankommen' }, { title: 'Stichwort', kind: 'note' }, { title: 'Runde' }] })
    expect(() => ops.readingList({ entry: group.id })).toThrow(/is a group: give the item inside it/)
    expect(() => ops.readingAdd({ entry: group.id, item: 'Stichwort', title: 'x', text: 'y' })).toThrow(/only units/)
    expect(ops.readingAdd({ entry: group.id, item: 'Runde', title: 'Warum eine Runde', text: 'Weil alle zu Wort kommen.' })).toMatchObject({ entry: 'Einstieg', item: 'Runde', count: 1 })
    expect(ops.readingList({ entry: group.id, item: 3 }).readings.map((r) => r.title)).toEqual(['Warum eine Runde'])
    expect(ops.readingList({ entry: group.id, item: 1 }).count).toBe(0)
    const stored = repo.getLibraryEntry(group.id!)!
    expect(stored.kind === 'group' && stored.data.items.map((c) => c.readings.length)).toEqual([0, 0, 1])
  })

  it('name a step\'s readings by title where a workshop or an entry is read', () => {
    const { ops, id } = setup()
    ops.itemCreateMany(id, 1, [{ title: 'Feedback' }, { title: 'Ohne' }])
    ops.readingAdd({ workshop: id, item: 'Feedback', title: 'Feedback geben', text: TEXT })
    ops.readingAdd({ workshop: id, item: 'Feedback', title: 'Hintergrund', text: 'Text' })
    const entries = ops.workshopGet(id).days![0].entries as { title: string; readings?: string[] }[]
    expect(entries.map((e) => [e.title, e.readings])).toEqual([['Feedback', ['Feedback geben', 'Hintergrund']], ['Ohne', undefined]])
    expect(JSON.stringify(ops.workshopGet(id))).not.toContain('Geschenk')
    const saved = ops.librarySave(id, { item: 'Feedback' })
    const full = ops.libraryGet(saved.id!) as { item: { readings: { n: number; id: string; title: string; length: number }[] } }
    expect(full.item.readings.map((r) => [r.n, r.title, r.length])).toEqual([[1, 'Feedback geben', TEXT.length], [2, 'Hintergrund', 4]])
    expect(full.item.readings[0].id).toBeTruthy()
    const listed = ops.libraryList().find((e) => e.id === saved.id) as { item: { readings: string[] } }
    expect(listed.item.readings).toEqual(['Feedback geben', 'Hintergrund'])
    expect(JSON.stringify([full, listed])).not.toContain('Geschenk')
  })
})

describe('the app', () => {
  it('saves a step and a library entry whose reading texts are at their limits', async () => {
    const repo = new Repo(openDb(':memory:'))
    const app = createApp({ repo, hub: new Hub((id) => repo.revisionOf(id)), filesDir: tmp('sp-readings-app-'), owners: [], ownerHeader: 'x-auth-request-email' })
    const send = (address: string, body: unknown) => app.request(`http://127.0.0.1${address}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-sp': '1' }, body: JSON.stringify(body) })
    // German prose with its umlauts, as long as a text may be
    const line = 'Wer zuhört, fragt nach, fasst zusammen und hält die eigene Antwort zurück, bis der andere fertig ist.\n'
    const full = Array.from({ length: MAX_READINGS }, (_, n) => reading({ id: `r${n}`, title: `Text ${n + 1}`, text: line.repeat(Math.ceil(MAX_READING_TEXT / line.length)).slice(0, MAX_READING_TEXT) }))
    expect(full[0].text.length).toBe(MAX_READING_TEXT)
    const ws = repo.createWorkshop({ title: 'Teamtag', date: '2026-12-10' })
    const id = ws.workshop.id
    expect((await send(`/api/workshops/${id}/ops`, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item(id, ws.days[0].id, { readings: full }) }] })).status).toBe(200)
    expect(repo.loadWorkshop(id)!.items[0].readings).toHaveLength(MAX_READINGS)
    // the library's editor sends the whole entry with every change: it has to pass as the step's change does
    const saved = await send('/api/library', { kind: 'item', title: 'Lange Texte', data: content({ readings: full }) })
    expect(saved.status).toBe(201)
    expect(repo.listLibrary()[0].data).toMatchObject({ readings: full })
  })
})
