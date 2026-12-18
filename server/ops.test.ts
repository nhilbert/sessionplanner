import { describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { Hub } from './hub.ts'
import { MAX_BATCH_ITEMS, Ops } from './ops.ts'
import { BadRequest, validateOps } from './validate.ts'
import { StorageBudget } from './budget.ts'
import { emptyTrash } from './files.ts'
import { TRASH_DAYS } from '../src/domain/types.ts'
import type { ServerEvent } from '../src/domain/ops.ts'

function setup() {
  const repo = new Repo(openDb(':memory:'))
  const hub = new Hub()
  const filesDir = mkdtempSync(path.join(tmpdir(), 'sp-mcp-'))
  const ops = new Ops(repo, { hub, filesDir, today: () => '2026-11-10' })
  return { repo, hub, ops, filesDir }
}

type View = ReturnType<Ops['workshopGet']>
type DayView = NonNullable<View['days']>[number]
type ItemView = { id: string; title: string; start?: string; end?: string; group?: string; day?: string; late?: boolean; gap?: number; overlap?: number }
const flat = (d: DayView): ItemView[] => (d.entries ?? []).flatMap((e) => ('group' in e ? e.items : [e]) as ItemView[])
const titles = (d: DayView) => flat(d).map((i) => i.title)

/** A one-day workshop with a morning agenda. */
function teamDay(ops: Ops) {
  const ws = ops.workshopCreate({ title: 'Teamtag', client: 'Beispiel GmbH', date: '2026-11-10', start: '09:00', end: '17:00' })
  ops.itemCreateMany(ws.id!, 1, [
    { title: 'Ankommen', kind: 'marker' },
    { title: 'Begrüßung', duration: 30, lead: 'N.', materials: [{ label: 'Flipchart', qty: 2 }] },
    { title: 'Erwartungen', duration: 60, method: 'Kartenabfrage', materials: [{ label: 'Moderationskarten', qty: 100 }, { label: 'Flipchart', qty: 1 }] },
    { title: 'Pause', kind: 'break', duration: 15 },
    { title: 'Rollen', duration: 90, category: 'discussion' },
  ])
  return ws.id!
}

describe('workshops and days', () => {
  it('leaves no half-made workshop behind when its details are refused', () => {
    const { ops } = setup()
    expect(() => ops.workshopCreate({ title: 'x'.repeat(301) })).toThrow(/invalid workshop/)
    expect(() => ops.workshopCreate({ title: 'Zu lang', notes: 'x'.repeat(100_001) })).toThrow(/invalid ops/)
    expect(ops.workshopList({ includeArchived: true })).toEqual([])
  })

  it('creates a workshop with consecutive days and the given times', () => {
    const { ops } = setup()
    const ws = ops.workshopCreate({ title: 'Klausur', days: 2, start: '10:00', end: null, location: 'Bonn' })
    expect(ws.days?.map((d) => [d.date, d.start, d.end])).toEqual([
      ['2026-11-10', '10:00', undefined],
      ['2026-11-11', '10:00', undefined],
    ])
    expect(ws.location).toBe('Bonn')
    expect(ops.workshopList()).toMatchObject([{ title: 'Klausur', firstDate: '2026-11-10', lastDate: '2026-11-11', items: 0 }])
  })

  it('refuses dates that are not on the calendar, as the HTTP API does', () => {
    const { ops } = setup()
    expect(() => ops.workshopCreate({ title: 'Teamtag', date: '2026-02-30' })).toThrow(/date YYYY-MM-DD/)
    expect(() => ops.workshopCreate({ title: 'Teamtag', date: '2026-13-01' })).toThrow(/date YYYY-MM-DD/)
    expect(ops.workshopCreate({ title: 'Teamtag', date: '2028-02-29', days: 2 }).days?.map((d) => d.date)).toEqual(['2028-02-29', '2028-03-01'])
  })

  it('finds workshops by title, current before archived, and complains about ambiguity', () => {
    const { ops } = setup()
    const a = ops.workshopCreate({ title: 'Teamtag' })
    ops.workshopCreate({ title: 'Teamtag Vertrieb' })
    expect(ops.workshopGet('teamtag').id).toBe(a.id)
    expect(() => ops.workshopGet('team')).toThrow(/several workshops/)
    expect(() => ops.workshopGet('nope')).toThrow(/no workshop/)
    ops.workshopUpdate(a.id!, { archived: true })
    expect(ops.workshopList().map((w) => w.title)).toEqual(['Teamtag Vertrieb'])
    expect(ops.workshopList({ includeArchived: true })).toHaveLength(2)
  })

  it('updates details, appends notes, adds, changes and removes days (parking their items)', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    ops.workshopUpdate(id, { notes: 'Vorab: Ziele klären', client: 'Beispiel AG' })
    const w = ops.workshopUpdate(id, { appendNotes: 'Nachtrag: Raum ab 8 Uhr' })
    expect(w.notes).toBe('Vorab: Ziele klären\n\nNachtrag: Raum ab 8 Uhr')
    expect(w.client).toBe('Beispiel AG')
    ops.dayAdd(id, { date: '2026-11-11' })
    const first = ops.dayAdd(id, { date: '2026-11-09', at: 0, start: '13:00' })
    expect(first.days?.map((d) => [d.day, d.date, d.start])).toEqual([
      [1, '2026-11-09', '13:00'],
      [2, '2026-11-10', '09:00'],
      [3, '2026-11-11', '09:00'],
    ])
    const changed = ops.dayUpdate(id, '2026-11-11', { end: null, start: '08:30' })
    expect(changed).toMatchObject({ date: '2026-11-11', start: '08:30' })
    expect(changed.end).toBeUndefined()
    // a day's title: set, shown with the day, and cleared again
    expect(changed.title).toBeUndefined()
    expect(ops.dayUpdate(id, '2026-11-11', { title: '  Vorhaben  ' }).title).toBe('Vorhaben')
    expect(ops.workshopGet(id).days?.map((d) => d.title)).toEqual([undefined, undefined, 'Vorhaben'])
    expect(ops.dayUpdate(id, '2026-11-11', { title: null }).title).toBeUndefined()
    // one line: line breaks become spaces, nothing but blanks is no title, and 200 characters are the limit
    expect(ops.dayUpdate(id, '2026-11-11', { title: ' Vorhaben\r\n  und Termine ' }).title).toBe('Vorhaben und Termine')
    expect(ops.dayUpdate(id, '2026-11-11', { title: ' \n ' }).title).toBeUndefined()
    expect(() => ops.dayUpdate(id, '2026-11-11', { title: 'x'.repeat(201) })).toThrow()
    expect(ops.dayAdd(id, { date: '2026-11-12', title: 'Abschluss' }).days?.at(-1)?.title).toBe('Abschluss')
    ops.dayRemove(id, '2026-11-12')
    const removed = ops.dayRemove(id, 2)
    expect(removed).toEqual({ removed: '2026-11-10', parkedItems: 5, days: ['2026-11-09', '2026-11-11'] })
    expect(ops.workshopGet(id).parkingLot?.map((e) => ('title' in e ? e.title : ''))).toEqual(['Ankommen', 'Begrüßung', 'Erwartungen', 'Pause', 'Rollen'])
  })
})

describe('items', () => {
  it('takes a batch up to its limit, and refuses a larger one before any work and with nothing written', () => {
    const { ops, repo } = setup()
    const { id } = ops.workshopCreate({ title: 'Viele', date: '2026-12-01', start: '09:00' })
    const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Punkt ${i + 1}`, duration: 1 }))
    expect(() => ops.itemCreateMany(id!, 1, batch(MAX_BATCH_ITEMS + 1))).toThrow(BadRequest)
    expect(repo.loadWorkshop(id!)!.items).toHaveLength(0)
    expect(ops.itemCreateMany(id!, 1, batch(MAX_BATCH_ITEMS))).toHaveLength(MAX_BATCH_ITEMS)
    expect(repo.loadWorkshop(id!)!.items).toHaveLength(MAX_BATCH_ITEMS)
  })

  it('stops a batch as soon as renumbering the day makes it too large to store, with nothing written', () => {
    const { ops, repo } = setup()
    const { id } = ops.workshopCreate({ title: 'Voll', date: '2026-12-01', start: '09:00' })
    const batch = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Punkt ${i + 1}`, duration: 1 }))
    for (let i = 0; i < 3; i++) ops.itemCreateMany(id!, 1, batch(MAX_BATCH_ITEMS))
    expect(() => ops.itemCreateMany(id!, 1, batch(MAX_BATCH_ITEMS), { at: 0 })).toThrow(/too many changes/)
    expect(repo.loadWorkshop(id!)!.items).toHaveLength(3 * MAX_BATCH_ITEMS)
  })

  it('drafts an agenda in order with computed times and reports what does not fit', () => {
    const { ops, hub } = setup()
    const seen: ServerEvent[] = []
    const id = teamDay(ops)
    hub.subscribe(id, (e) => seen.push(e))
    const day = ops.workshopGet(id).days![0]
    expect(flat(day).map((i) => [i.title, i.start, i.end])).toEqual([
      ['Ankommen', '09:00', undefined],
      ['Begrüßung', '09:00', '09:30'],
      ['Erwartungen', '09:30', '10:30'],
      ['Pause', '10:30', '10:45'],
      ['Rollen', '10:45', '12:15'],
    ])
    expect(day).toMatchObject({ computedEnd: '12:15', workMinutes: 180, breakMinutes: 15, longestStretch: 90 })
    expect(day.warnings).toBeUndefined()
    const lunch = ops.itemCreate(id, 1, { title: 'Mittag', kind: 'break', duration: 60, fixedStart: '12:00' })
    expect(lunch).toMatchObject({ start: '12:00', end: '13:00', overlap: 15, day: '2026-11-10' })
    expect(lunch.dayWarnings).toEqual(['"Rollen" ends after the next fixed start or the target end', '"Mittag" (fixed 12:00): the items before run 15 min into it'])
    expect(seen.at(-1)).toMatchObject({ type: 'ops', clientId: 'mcp' })
    // shrinking the discussion resolves it; the category came by name
    const rollen = ops.itemUpdate(id, 'Rollen', { duration: 75 })
    expect(rollen).toMatchObject({ end: '12:00', category: 'discussion' })
    expect(rollen.dayWarnings).toBeUndefined()
    expect(() => ops.itemUpdate(id, 'Rollen', { category: 'Nonsense' })).toThrow(/no category/)
    expect(() => ops.itemCreate(id, 1, { title: 'x', fixedStart: '25:00' })).toThrow(/HH:mm/)
  })

  it('places items after a named entry and moves them between days, groups and the parking lot', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    ops.itemCreate(id, 1, { title: 'Energizer', duration: 10, after: 'Pause' })
    ops.dayAdd(id, { date: '2026-11-11' })
    let [d1] = ops.workshopGet(id).days!
    expect(titles(d1)).toEqual(['Ankommen', 'Begrüßung', 'Erwartungen', 'Pause', 'Energizer', 'Rollen'])
    expect(ops.itemMove(id, 'Rollen', { day: 2 })).toMatchObject({ day: '2026-11-11', start: '09:00' })
    expect(ops.itemMove(id, 'Energizer', { day: null }).day).toBe('parking lot')
    ops.itemMove(id, 'Begrüßung', { at: 0 })
    ;[d1] = ops.workshopGet(id).days!
    expect(titles(d1)).toEqual(['Begrüßung', 'Ankommen', 'Erwartungen', 'Pause'])
    expect(ops.itemDelete(id, 'Energizer')).toEqual({ deleted: 'Energizer' })
    expect(() => ops.itemMove(id, 'Energizer', {})).toThrow(/no item/)
  })
})

describe('groups', () => {
  it('groups items where the first one stood, moves the group and ungroups in place', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    const g = ops.groupCreate(id, 1, { title: 'Einstieg', items: ['Begrüßung', 'Erwartungen'] })
    expect(g.items?.map((i) => [i.title, i.start])).toEqual([
      ['Begrüßung', '09:00'],
      ['Erwartungen', '09:30'],
    ])
    let day = ops.workshopGet(id).days![0]
    expect(day.entries?.map((e) => ('group' in e ? `[${e.title}]` : e.title))).toEqual(['Ankommen', '[Einstieg]', 'Pause', 'Rollen'])
    expect(ops.itemMove(id, 'Rollen', { group: 'Einstieg' }).group).toBe('Einstieg')
    day = ops.workshopGet(id).days![0]
    expect(titles(day)).toEqual(['Ankommen', 'Begrüßung', 'Erwartungen', 'Rollen', 'Pause'])
    // the group goes to the parking lot and back, with its items
    expect(ops.groupUpdate(id, 'Einstieg', { day: null, title: 'Start' }).day).toBe('parking lot')
    expect(ops.workshopGet(id).parkingLot).toHaveLength(1)
    ops.groupUpdate(id, 'Start', { day: 1, at: 0 })
    day = ops.workshopGet(id).days![0]
    expect(titles(day)).toEqual(['Begrüßung', 'Erwartungen', 'Rollen', 'Ankommen', 'Pause'])
    expect(ops.groupDelete(id, 'Start')).toEqual({ deleted: 'Start', ungroupedItems: ['Begrüßung', 'Erwartungen', 'Rollen'] })
    day = ops.workshopGet(id).days![0]
    expect(titles(day)).toEqual(['Begrüßung', 'Erwartungen', 'Rollen', 'Ankommen', 'Pause'])
    expect(flat(day).every((i) => !i.group)).toBe(true)
  })
})

describe('packing list and library', () => {
  it('computes the list from placed items and takes ticks, overrides and workshop-wide material', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    expect(ops.packingList(id).lines).toEqual([
      { label: 'Flipchart', qty: 2, items: ['Begrüßung', 'Erwartungen'] },
      { label: 'Moderationskarten', qty: 100, items: ['Erwartungen'] },
    ])
    const updated = ops.packingUpdate(id, { lines: [{ label: 'moderationskarten', qty: 250, checked: true }], add: [{ label: 'Beamer', link: 'https://example.com/beamer' }] })
    expect(updated.lines).toEqual([
      { label: 'Beamer', qty: 1, links: ['https://example.com/beamer'] },
      { label: 'Flipchart', qty: 2, items: ['Begrüßung', 'Erwartungen'] },
      { label: 'Moderationskarten', qty: 250, suggested: 100, checked: true, items: ['Erwartungen'] },
    ])
    expect(() => ops.packingUpdate(id, { lines: [{ label: 'Kekse', checked: true }] })).toThrow(/no line/)
    expect(ops.packingUpdate(id, { remove: ['Beamer'], lines: [{ label: 'Moderationskarten', qty: null }] }).lines.map((l) => [l.label, l.qty])).toEqual([
      ['Flipchart', 2],
      ['Moderationskarten', 100],
    ])
    ops.itemMove(id, 'Erwartungen', { day: null })
    expect(ops.packingList(id).lines.map((l) => l.label)).toEqual(['Flipchart'])
    // A parked step packs nothing, so its material is no line to tick; a step's material is not removed here but on the item.
    expect(() => ops.packingUpdate(id, { lines: [{ label: 'Moderationskarten', checked: true }] })).toThrow(/no line/)
    expect(() => ops.packingUpdate(id, { remove: ['Flipchart'] })).toThrow(/material of a step/)
    // Workshop-wide material that a step also needs: removing the workshop's entry keeps the line and its tick.
    ops.packingUpdate(id, { add: [{ label: 'Flipchart' }], lines: [{ label: 'Flipchart', checked: true }] })
    expect(ops.packingUpdate(id, { remove: ['Flipchart'] }).lines).toEqual([{ label: 'Flipchart', qty: 2, checked: true, items: ['Begrüßung'] }])
  })

  it('saves items and groups to the library and inserts copies', () => {
    const { ops, repo } = setup()
    const id = teamDay(ops)
    const saved = ops.librarySave(id, { item: 'Erwartungen' })
    expect(saved).toMatchObject({ kind: 'item', title: 'Erwartungen', item: { duration: 60, method: 'Kartenabfrage' } })
    ops.groupCreate(id, 1, { title: 'Einstieg', items: ['Begrüßung', 'Erwartungen'] })
    expect(ops.librarySave(id, { group: 'Einstieg', title: 'Standard-Einstieg' })).toMatchObject({ kind: 'group', items: [{ title: 'Begrüßung' }, { title: 'Erwartungen' }] })
    expect(ops.libraryList().map((e) => e.title)).toEqual(['Erwartungen', 'Standard-Einstieg'])
    const other = ops.workshopCreate({ title: 'Anderer Tag' })
    const inserted = ops.libraryInsert(other.id!, 'Standard-Einstieg', 1)
    expect(inserted.map((i) => [i.title, i.start, i.group])).toEqual([
      ['Begrüßung', '09:00', 'Standard-Einstieg'],
      ['Erwartungen', '09:30', 'Standard-Einstieg'],
    ])
    ops.libraryInsert(other.id!, 'Erwartungen', 1, { at: 0 })
    expect(titles(ops.workshopGet(other.id!).days![0])).toEqual(['Erwartungen', 'Begrüßung', 'Erwartungen'])
    // copies: the library entry stays as it was when the workshop changes
    ops.itemUpdate(other.id!, inserted[1].id!, { duration: 20 })
    expect(repo.listLibrary().find((e) => e.title === 'Erwartungen')).toMatchObject({ data: { duration: 60 } })
  })

  it('carries files as copies in both directions, and clears them with their entry or item', () => {
    const { ops, repo, filesDir } = setup()
    const id = ops.workshopCreate({ title: 'Quelle', date: '2026-11-10' }).id!
    ops.itemCreate(id, 1, { title: 'Karten' })
    const placed = repo.loadWorkshop(id)!.items[0]
    const source = 'source-file'
    writeFileSync(path.join(filesDir, source), 'original')
    repo.addAttachment(id, { id: source, name: 'Karten.pdf', mime: 'application/pdf', size: 8 })
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: placed.id, fields: { attachmentIds: [source] } }])

    // workshop → library: a copy of its own
    expect(ops.librarySave(id, { item: 'Karten' })).toMatchObject({ item: { attachments: ['Karten.pdf'] } })
    const entry = repo.listLibrary()[0]
    const held = entry.attachments[0].id
    expect(held).not.toBe(source)
    writeFileSync(path.join(filesDir, source), 'changed in the workshop')
    expect(readFileSync(path.join(filesDir, held), 'utf8')).toBe('original')

    // library → workshop: linked at the new item, listed in the workshop, a file of its own
    const target = ops.workshopCreate({ title: 'Ziel', date: '2026-11-11' }).id!
    ops.libraryInsert(target, entry.id, 1)
    const filesBefore = readdirSync(filesDir).length
    const state = repo.loadWorkshop(target)!
    expect(state.attachments.map((a) => a.name)).toEqual(['Karten.pdf'])
    expect(state.items[0].attachmentIds).toEqual([state.attachments[0].id])
    expect(state.attachments[0].id).not.toBe(held)
    writeFileSync(path.join(filesDir, held), 'a new version')
    expect(readFileSync(path.join(filesDir, state.attachments[0].id), 'utf8')).toBe('original')

    // an insertion that cannot store its items leaves no copy of the files behind
    const failing = ops.workshopCreate({ title: 'Scheitert', date: '2026-11-12' }).id!
    const applyOps = repo.applyOps.bind(repo)
    repo.applyOps = () => {
      throw new Error('cannot store')
    }
    try {
      expect(() => ops.libraryInsert(failing, entry.id, 1)).toThrow('cannot store')
    } finally {
      repo.applyOps = applyOps
    }
    expect(repo.loadWorkshop(failing)!.attachments).toEqual([])
    expect(readdirSync(filesDir).length).toBe(filesBefore)

    // a deleted entry waits in the trash with its files; when the trash lets go of it they go, not the copies
    ops.libraryDelete(entry.id)
    expect(repo.listLibrary()).toEqual([])
    expect(existsSync(path.join(filesDir, held))).toBe(true)
    emptyTrash(repo, filesDir, new Date(Date.now() + (TRASH_DAYS + 1) * 86_400_000))
    expect(repo.listLibraryTrash()).toEqual([])
    expect(existsSync(path.join(filesDir, held))).toBe(false)
    expect(existsSync(path.join(filesDir, state.attachments[0].id))).toBe(true)
  })

  it('moves the file lists with a group entry\'s items and drops the files of removed items', () => {
    const { ops, repo, filesDir } = setup()
    ops.libraryCreate({ title: 'Einstieg', items: [{ title: 'Eins' }, { title: 'Zwei' }] })
    const entry = repo.listLibrary()[0]
    writeFileSync(path.join(filesDir, 'f1'), 'x')
    writeFileSync(path.join(filesDir, 'f2'), 'x')
    repo.addLibraryAttachment(entry.id, 0, { id: 'f1', name: 'eins.pdf', mime: 'application/pdf', size: 1 })
    repo.addLibraryAttachment(entry.id, 1, { id: 'f2', name: 'zwei.pdf', mime: 'application/pdf', size: 1 })
    expect(ops.libraryUpdate(entry.id, { item: 'Zwei', at: 0 })).toMatchObject({ items: [{ title: 'Zwei', attachments: ['zwei.pdf'] }, { title: 'Eins', attachments: ['eins.pdf'] }] })
    ops.libraryUpdate(entry.id, { removeItems: ['Eins'] })
    expect(repo.getLibraryEntry(entry.id)!.attachments.map((a) => a.name)).toEqual(['zwei.pdf'])
    expect(existsSync(path.join(filesDir, 'f1'))).toBe(false)
    expect(existsSync(path.join(filesDir, 'f2'))).toBe(true)
  })

  it('adds, reads, changes and deletes library entries without touching placed copies', () => {
    const { ops } = setup()
    const slide = '<section class="slide list"><header><h2>Check-in</h2></header></section>'
    const checkin = ops.libraryCreate({ title: ' Check-in ', duration: 20, method: 'Blitzlicht', materials: [{ label: 'Ball' }], category: 'Energizer', notes: 'Kreis stellen', slides: [{ html: slide }] })
    expect(checkin).toMatchObject({ kind: 'item', title: 'Check-in', item: { kind: 'block', title: 'Check-in', duration: 20, method: 'Blitzlicht', materials: [{ label: 'Ball', qty: 1 }], category: 'energizer', notes: 'Kreis stellen', slides: [{ n: 1, layout: 'list', title: 'Check-in' }] } })
    const opening = ops.libraryCreate({ title: 'Standard-Einstieg', items: [{ title: 'Begrüßung', duration: 15 }, { title: 'Pause', kind: 'break' }, { title: 'Erwartungen', duration: 45, notes: 'Karten vorbereiten' }] })
    expect(opening).toMatchObject({ kind: 'group', items: [{ title: 'Begrüßung', duration: 15 }, { kind: 'break', duration: 15 }, { title: 'Erwartungen', duration: 45, notes: 'Karten vorbereiten' }] })
    expect(() => ops.libraryCreate({ title: 'x', duration: 10, items: [{ title: 'y' }] })).toThrow(/per item/)
    expect(() => ops.libraryCreate({ title: 'x'.repeat(301) })).toThrow(/invalid library entry/)
    expect(() => ops.libraryCreate({ title: 'x', materials: [{ label: 'Link', link: 'javascript:alert(1)' }] })).toThrow(/invalid library entry/)
    // The list is compact, library_get in full.
    expect(ops.libraryList().map((e) => e.title)).toEqual(['Check-in', 'Standard-Einstieg'])
    expect(ops.libraryList()[0]).toMatchObject({ item: { slides: 1 } })
    expect(ops.libraryList()[0].item).not.toHaveProperty('notes')
    expect(ops.libraryGet('standard').items?.[2]).toMatchObject({ notes: 'Karten vorbereiten' })
    // An item entry: title and fields change its item; the slides stay unless replaced.
    const renamed = ops.libraryUpdate('Check-in', { title: 'Ankommen', duration: 25, appendNotes: 'Ball mitbringen', category: null })
    expect(renamed).toMatchObject({ title: 'Ankommen', item: { title: 'Ankommen', duration: 25, notes: 'Kreis stellen\n\nBall mitbringen', method: 'Blitzlicht' } })
    expect(renamed.item).not.toHaveProperty('category')
    expect(renamed.item?.slides).toHaveLength(1)
    expect(() => ops.libraryUpdate('Ankommen', { item: 1, duration: 5 })).toThrow(/single item/)
    expect(() => ops.libraryUpdate('Ankommen', { title: '  ' })).toThrow(/title must not be empty/)
    // A group entry: the heading alone; an item inside by title or number, moved, added and taken out.
    expect(ops.libraryUpdate('Standard-Einstieg', { title: 'Einstieg' }).title).toBe('Einstieg')
    expect(() => ops.libraryUpdate('Einstieg', { duration: 5 })).toThrow(/is a group: give the item inside it.*1 Begrüßung, 2 Pause, 3 Erwartungen/)
    const moved = ops.libraryUpdate('Einstieg', { item: 'Erwartungen', title: 'Erwartungen klären', duration: 60, at: 0 })
    expect(moved.title).toBe('Einstieg')
    expect(moved.items?.map((i) => [i.title, i.duration])).toEqual([
      ['Erwartungen klären', 60],
      ['Begrüßung', 15],
      ['Pause', 15],
    ])
    const grown = ops.libraryUpdate('Einstieg', { removeItems: ['Pause'], addItems: [{ title: 'Agenda', duration: 10 }, { title: 'Pause', kind: 'break', duration: 10 }], addAt: 1 })
    expect(grown.items?.map((i) => i.title)).toEqual(['Erwartungen klären', 'Agenda', 'Pause', 'Begrüßung'])
    expect(ops.libraryUpdate('Einstieg', { item: 4, at: 0 }).items?.map((i) => i.title)).toEqual(['Begrüßung', 'Erwartungen klären', 'Agenda', 'Pause'])
    expect(() => ops.libraryUpdate('Einstieg', { item: 'nope', duration: 5 })).toThrow(/no item of the entry/)
    expect(() => ops.libraryUpdate('Einstieg', { removeItems: [1, 2, 3, 4] })).toThrow(/at least one item/)
    // Copies placed before stay as they are, through changes and the delete.
    const ws = ops.workshopCreate({ title: 'Teamtag' })
    ops.libraryInsert(ws.id!, 'Ankommen', 1)
    ops.libraryUpdate('Ankommen', { duration: 10 })
    expect(ops.libraryDelete('Ankommen')).toMatchObject({ deleted: 'Ankommen', kind: 'item' })
    expect(flat(ops.workshopGet(ws.id!).days![0])).toMatchObject([{ title: 'Ankommen', end: '09:25' }])
    expect(ops.libraryList().map((e) => e.title)).toEqual(['Einstieg'])
    expect(() => ops.libraryGet('Ankommen')).toThrow(/no library entry/)
  })

  it('refuses an item both changed and removed, counts positions after removal and trims the titles inside a group', () => {
    const { ops } = setup()
    const entry = ops.libraryCreate({ title: 'Block', items: [{ title: ' A ' }, { title: 'B' }, { title: 'C' }, { title: 'D' }] })
    expect(entry.items?.map((i) => i.title)).toEqual(['A', 'B', 'C', 'D'])
    expect(() => ops.libraryUpdate('Block', { item: 2, duration: 60, removeItems: [2] })).toThrow(/both changed .* and removed/)
    // A taken out; D moved to position 1 of what is left (B, C) lands between them.
    expect(ops.libraryUpdate('Block', { item: 'D', at: 1, removeItems: ['A'] }).items?.map((i) => i.title)).toEqual(['B', 'D', 'C'])
    expect(ops.libraryUpdate('Block', { addItems: [{ title: '  E  ' }] }).items?.map((i) => i.title)).toEqual(['B', 'D', 'C', 'E'])
    // An entry is found by its id directly.
    expect(ops.libraryGet(entry.id!).title).toBe('Block')
  })

  it('saves a workshop step to the library in full, as library_create answers', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    ops.itemUpdate(id, 'Rollen', { notes: 'Rollenkarten' })
    expect(ops.librarySave(id, { item: 'Rollen' })).toMatchObject({ kind: 'item', title: 'Rollen', item: { notes: 'Rollenkarten', category: 'discussion' } })
  })
})

describe('the storage budget, for agents too', () => {
  const content = { kind: 'block' as const, title: 'E', description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], slides: [], categoryId: null, color: null }
  const stage = () => {
    const repo = new Repo(openDb(':memory:'))
    const filesDir = mkdtempSync(path.join(tmpdir(), 'sp-budget-'))
    const ops = new Ops(repo, { hub: new Hub(), filesDir, today: () => '2026-11-10', budget: new StorageBudget(repo, () => 10) })
    const { id } = ops.workshopCreate({ title: 'W', date: '2026-12-01', start: '09:00' })
    writeFileSync(path.join(filesDir, 'f'), '123456')
    repo.addAttachment(id!, { id: 'f', name: 'f.txt', mime: 'text/plain', size: 6 })
    return { repo, ops, id: id! }
  }

  it('refuses to duplicate a workshop whose files do not fit, and leaves no half workshop', async () => {
    const { repo, ops, id } = stage()
    await expect(ops.workshopDuplicate(id, { title: 'Kopie' })).rejects.toThrow(/storage_full/)
    expect(repo.listWorkshops()).toHaveLength(1)
  })

  it('refuses to copy a library entry\'s files into a workshop when they do not fit', () => {
    const { repo, ops, id } = stage()
    const entry = repo.saveLibraryEntry(null, { kind: 'item', title: 'E', data: content })!
    repo.addLibraryAttachment(entry.id, 0, { id: 'l', name: 'l.txt', mime: 'text/plain', size: 3 })
    expect(() => ops.libraryInsert(id, 'E', 1)).toThrow(/storage_full/)
    expect(repo.attachmentBytes(id)).toBe(6)
  })
})

describe('duplicate and settings', () => {
  it('copies a workshop with its files to a new first date', async () => {
    const { ops, repo, filesDir } = setup()
    const id = teamDay(ops)
    const att = repo.addAttachment(id, { id: 'f1', name: 'handout.pdf', mime: 'application/pdf', size: 7 })!
    writeFileSync(path.join(filesDir, att.id), 'handout')
    ops.itemUpdate(id, 'Rollen', { appendNotes: 'Handout verteilen' })
    const copy = await ops.workshopDuplicate(id, { title: 'Teamtag 2', firstDate: '2027-01-05' })
    expect(copy.days?.[0]).toMatchObject({ date: '2027-01-05', computedEnd: '12:15' })
    expect(copy.attachments).toMatchObject([{ name: 'handout.pdf' }])
    expect(readFileSync(path.join(filesDir, copy.attachments![0].id), 'utf8')).toBe('handout')
    expect(ops.workshopList().map((w) => w.title)).toEqual(['Teamtag 2', 'Teamtag'])
  })

  it('tells the agent the categories and default times', () => {
    const { ops } = setup()
    const s = ops.settingsGet()
    expect(s.categories.map((c) => c.id)).toContain('discussion')
    expect(s).toMatchObject({ dayStart: '09:00', dayEnd: '17:00' })
  })
})

describe('slides', () => {
  const statement = '<section class="slide statement"><div class="text"><p class="big">Stress entsteht.</p></div></section>'
  const heading = (text: string) => `<section class="slide list"><header><h2>${text}</h2></header></section>`

  it('lists, sets, adds and removes slides of an item, with copies from the pool', () => {
    const { ops, repo } = setup()
    const id = teamDay(ops)
    const step = { workshop: id, item: 'Begrüßung' }
    expect(ops.slideList(step)).toEqual({ item: 'Begrüßung', count: 0, slides: [] })
    const { slides: pool } = repo.createDeck({ title: 'Resilienz', theme: '', source: '', slides: [{ html: statement, caption: 'Stress entsteht.' }] })
    expect(ops.slideAdd({ ...step, html: '<section class="slide list"><header><h2>Willkommen</h2></header><ul class="list"><li>a</li></ul><script>x()</script></section>' }).added).toEqual([1])
    const after = ops.slideAdd({ ...step, pool: pool[0].id, at: 0 })
    expect(after.added).toEqual([1])
    expect(after.slides.map((s) => [s.n, s.layout, s.title])).toEqual([[1, 'statement', 'Stress entsteht.'], [2, 'list', 'Willkommen']])
    expect(ops.slideList({ ...step, html: true }).slides[1].html).not.toContain('script')
    // Reorder by keeping, drop one, add markup.
    const set = ops.slideSet({ ...step, slides: [{ keep: 2 }, { html: '<p>neu</p>' }] })
    expect(set.slides.map((s) => s.title)).toEqual(['Willkommen', 'neu'])
    expect(ops.slideRemove({ ...step, slide: 1 })).toMatchObject({ removed: 1, count: 1 })
    expect(ops.slideList(step).slides.map((s) => s.title)).toEqual(['neu'])
    // Markers have no slides: reading says so quietly, writing refuses.
    expect(ops.slideList({ workshop: id, item: 'Ankommen' }).count).toBe(0)
    expect(() => ops.slideAdd({ workshop: id, item: 'Ankommen', html: '<p>x</p>' })).toThrow(/no slides/)
    expect(() => ops.slideAdd({ ...step, pool: 'nope' })).toThrow(/pool/)
    expect(() => ops.slideAdd({ ...step })).toThrow(/html \(markup\) or pool/)
    expect(() => ops.slideAdd({ ...step, html: '<p>a</p>', slides: [{ html: '<p>b</p>' }] })).toThrow(/not both/)
    const found = ops.poolSearch({ query: 'stress entsteht' })
    expect(found.total).toBe(1)
    expect(found.decks).toMatchObject([{ title: 'Resilienz', slides: 1 }])
    expect(found.slides[0]).toMatchObject({ deck: 'Resilienz', layout: 'statement', n: 1 })
    expect(ops.poolSearch({ query: 'nirgends' }).total).toBe(0)
    expect(ops.poolSearch({ layout: 'list' }).total).toBe(0)
    expect(ops.poolSearch({ deck: pool[0].deckId }).total).toBe(1)
    expect(ops.poolSearch({ deck: ` ${pool[0].deckId} ` }).total).toBe(1)
    const outline = ops.deckOutline(id)
    expect(outline.theme).toBe('default')
    expect(outline.deck.map((d) => d.generated ?? d.item)).toEqual(['title', 'agenda', 'Begrüßung', 'break'])
    expect(ops.deckOutline(id, { agenda: false, breaks: false }).deck.map((d) => d.generated ?? d.item)).toEqual(['title', 'Begrüßung'])
    expect(ops.workshopGet(id).days![0].entries!.some((e) => 'slides' in e && (e as { slides?: number }).slides === 1)).toBe(true)
  })

  it('reads one slide, edits it in place, moves it and removes several', () => {
    const { ops, repo } = setup()
    const id = teamDay(ops)
    const step = { workshop: id, item: 'Begrüßung' }
    const { slides: pool } = repo.createDeck({ title: 'Resilienz', theme: '', source: '', slides: [{ html: '<section class="slide figure"><header><h2>Bild</h2></header><figure class="main"><img src="asset:0123456789abcdef" alt=""></figure></section>', caption: '' }] })
    const added = ops.slideAdd({ ...step, slides: [{ html: heading('Eins') }, { html: heading('Zwei') }, { pool: pool[0].id }] })
    expect(added.added).toEqual([1, 2, 3])
    const one = ops.slideGet({ ...step, slide: 1 })
    expect(one).toMatchObject({ item: 'Begrüßung', n: 1, layout: 'list', title: 'Eins', assets: [] })
    expect(one.html).toContain('<h2>Eins</h2>')
    expect(ops.slideGet({ ...step, slide: 3 }).assets).toEqual(['0123456789abcdef'])
    expect(ops.slideGet({ pool: pool[0].id })).toMatchObject({ deck: 'Resilienz', n: 1, layout: 'figure', title: 'Bild', assets: ['0123456789abcdef'] })
    expect(() => ops.slideGet({ ...step, slide: 9 })).toThrow(/no slide "9" \(the item has 3\)/)
    expect(() => ops.slideGet({ ...step })).toThrow(/give the slide/)
    // Text replacement in the stored markup, sanitised again; the id stays.
    const edited = ops.slideUpdate({ ...step, slide: one.id!, replace: [{ find: '<h2>Eins</h2>', with: '<h2>Eins neu</h2><script>x()</script>' }] })
    expect(edited.updated).toMatchObject({ n: 1, id: one.id, title: 'Eins neu' })
    expect(edited.updated.html).not.toContain('script')
    expect(() => ops.slideUpdate({ ...step, slide: 1, replace: [{ find: 'fehlt', with: 'x' }] })).toThrow(/does not occur/)
    expect(() => ops.slideUpdate({ ...step, slide: 1, html: '<p>a</p>', replace: [{ find: 'a', with: 'b' }] })).toThrow(/not both/)
    expect(() => ops.slideUpdate({ ...step, slide: 1 })).toThrow(/nothing to change/)
    // New markup and a move to the end in one call; a string of digits is a number.
    const moved = ops.slideUpdate({ ...step, slide: '1', html: statement, at: 5 })
    expect(moved.updated).toMatchObject({ n: 3, id: one.id, layout: 'statement', title: 'Stress entsteht.' })
    expect(moved.slides.map((s) => s.title)).toEqual(['Zwei', 'Bild', 'Stress entsteht.'])
    expect(ops.slideUpdate({ ...step, slide: 3, at: 0 }).slides.map((s) => s.title)).toEqual(['Stress entsteht.', 'Zwei', 'Bild'])
    // Several at once, given twice counts once.
    const removed = ops.slideRemove({ ...step, slides: [1, one.id!, 3] })
    expect(removed).toMatchObject({ removed: 2, count: 1 })
    expect(removed.slides.map((s) => s.title)).toEqual(['Zwei'])
    expect(() => ops.slideRemove({ ...step })).toThrow(/give the slide/)
    expect(() => ops.slideRemove({ ...step, slides: [] })).toThrow(/give the slide/)
    // slide and slides together: both count.
    ops.slideAdd({ ...step, html: heading('Drei') })
    expect(ops.slideRemove({ ...step, slide: 1, slides: [2] })).toMatchObject({ removed: 2, count: 0 })
  })

  it('edits the slides of library entries, an item alone and one inside a group', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    ops.slideAdd({ workshop: id, item: 'Begrüßung', html: heading('Willkommen') })
    const entry = ops.librarySave(id, { item: 'Begrüßung' })
    expect(ops.slideList({ entry: 'Begrüßung' })).toMatchObject({ entry: 'Begrüßung', count: 1 })
    const added = ops.slideAdd({ entry: entry.id, html: statement, at: 0 })
    expect(added.slides.map((s) => s.title)).toEqual(['Stress entsteht.', 'Willkommen'])
    // The workshop's item is a copy and stays as it was; the library shows the new count.
    expect(ops.slideList({ workshop: id, item: 'Begrüßung' }).count).toBe(1)
    expect(ops.libraryList().find((e) => e.id === entry.id)).toMatchObject({ item: { slides: 2 } })
    // A group entry: the item inside it by title or number.
    ops.groupCreate(id, 1, { title: 'Start', items: ['Begrüßung', 'Erwartungen'] })
    const group = ops.librarySave(id, { group: 'Start' })
    expect(() => ops.slideList({ entry: 'Start' })).toThrow(/is a group: give the item inside it.*1 Begrüßung, 2 Erwartungen/)
    expect(ops.slideList({ entry: 'Start', item: 'Erwartungen' })).toMatchObject({ entry: 'Start', item: 'Erwartungen', count: 0 })
    const inGroup = ops.slideAdd({ entry: group.id, item: '2', html: heading('Erwartungen') })
    expect(inGroup).toMatchObject({ entry: 'Start', item: 'Erwartungen', count: 1 })
    expect(ops.slideGet({ entry: 'Start', item: 'Erwartungen', slide: 1 }).title).toBe('Erwartungen')
    expect(ops.slideList({ entry: 'Start', item: 'Begrüßung' }).count).toBe(1)
    expect(ops.slideSet({ entry: 'Start', item: '1', slides: [] }).count).toBe(0)
    expect(ops.slideList({ entry: 'Start', item: '2' }).count).toBe(1)
    expect(() => ops.slideAdd({ entry: 'Start', item: 'Begrüßung', workshop: id, html: '<p>x</p>' })).toThrow(/not both/)
    expect(() => ops.slideAdd({ html: '<p>x</p>' })).toThrow(/library entry/)
    expect(() => ops.slideAdd({ workshop: id, html: '<p>x</p>' })).toThrow(/give the item/)
  })

  it('takes slides when creating and updating items, and refuses them on markers', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    const [item] = ops.itemCreateMany(id, 1, [{ title: 'Input', duration: 20, slides: [{ html: heading('A') }, { html: heading('B') }] }])
    expect(item.slides).toBe(2)
    expect(ops.slideList({ workshop: id, item: 'Input' }).slides.map((s) => s.title)).toEqual(['A', 'B'])
    ops.itemUpdate(id, 'Input', { slides: [{ html: heading('C') }] })
    expect(ops.slideList({ workshop: id, item: 'Input' }).slides.map((s) => s.title)).toEqual(['C'])
    expect(() => ops.itemCreate(id, 1, { title: 'Foto', kind: 'marker', slides: [{ html: '<p>x</p>' }] })).toThrow(/no slides/)
    expect(() => ops.itemUpdate(id, 'Input', { slides: [{ keep: 1 }] })).toThrow(/html \(markup\) or pool/)
  })

  it('describes the format and knows the themes the server has', () => {
    const { ops } = setup()
    const format = ops.slideFormat()
    expect('layouts' in format ? format.layouts.map((l) => l.layout) : []).toContain('cards')
    expect(ops.slideFormat({ layout: 'Cards' })).toMatchObject({ layout: 'cards' })
    expect(() => ops.slideFormat({ layout: 'poster' })).toThrow(/no layout "poster"/)
    const themesDir = mkdtempSync(path.join(tmpdir(), 'sp-themes-'))
    mkdirSync(path.join(themesDir, 'sr-light'))
    writeFileSync(path.join(themesDir, 'sr-light', 'theme.css'), ':root {}')
    mkdirSync(path.join(themesDir, 'broken'))
    const themed = new Ops(new Repo(openDb(':memory:')), { themesDir, today: () => '2026-11-10' })
    expect(themed.settingsGet()).toMatchObject({ theme: 'default', themes: [{ id: 'default', name: 'default' }, { id: 'sr-light', name: 'sr-light' }] })
    const ws = themed.workshopCreate({ title: 'Klausur', theme: 'sr-light' })
    expect(ws.theme).toBe('sr-light')
    expect(themed.workshopUpdate(ws.id!, { theme: 'default' }).theme).toBe('default')
    expect(themed.workshopUpdate(ws.id!, { theme: null }).theme).toBeUndefined()
    expect(() => themed.workshopUpdate(ws.id!, { theme: 'bfg' })).toThrow(/no theme "bfg" \(default, sr-light\)/)
    expect(themed.deckOutline('Klausur').theme).toBe('default')
    // A refused theme on creation leaves no workshop behind.
    expect(() => themed.workshopCreate({ title: 'Verwaist', theme: 'bfg' })).toThrow(/no theme/)
    expect(themed.workshopList().map((w) => w.title)).toEqual(['Klausur'])
    expect(() => themed.workshopCreate({ title: 'Verwaist', theme: 'Bad Name!' })).toThrow(/no theme/)
  })
})

describe('worksheets and print rules (docs/worksheets.md)', () => {
  const page = (title: string) => `<section class="sheet"><header><h1>${title}</h1></header><div class="block question lines-2"><h3>Frage</h3></div></section>`

  it('adds, reads, changes and removes worksheets of a unit, sanitised, with a new date on each change', () => {
    const { ops } = setup()
    const id = teamDay(ops)
    const step = { workshop: id, item: 'Begrüßung' }
    expect(ops.worksheetList(step)).toEqual({ item: 'Begrüßung', count: 0, worksheets: [] })
    const added = ops.worksheetAdd({ ...step, title: 'Mein Tag', source: `${page('Eins')}<script>x()</script>\n${page('Zwei')}` })
    expect(added.added).toBe(1)
    expect(added.worksheets[0]).toMatchObject({ n: 1, title: 'Mein Tag', paper: 'A4' })
    expect(added.worksheets[0].pages.map((p) => p.blocks)).toEqual(['question', 'question'])
    const got = ops.worksheetGet({ ...step, sheet: 'Mein Tag' })
    expect(got.pages.every((p) => !p.html!.includes('script'))).toBe(true)
    const before = got.updatedAt!
    const changed = ops.worksheetUpdate({ ...step, sheet: 1, replace: [{ find: 'Frage', with: 'Was nehme ich mit?' }], paper: 'A5' })
    expect(changed.updated.paper).toBe('A5')
    expect(changed.updated.pages[1].html).toContain('Was nehme ich mit?')
    expect(changed.updated.updatedAt! >= before).toBe(true)
    // one page more, after the last
    expect(ops.worksheetUpdate({ ...step, sheet: 1, page: 3, html: page('Drei') }).updated.pages).toHaveLength(3)
    expect(() => ops.worksheetUpdate({ ...step, sheet: 1, page: 9, html: page('x') })).toThrow(/no page 9/)
    expect(ops.worksheetRemove({ ...step, sheet: 1 })).toMatchObject({ removed: 1, count: 0 })
    // only units have worksheets
    expect(() => ops.worksheetAdd({ workshop: id, item: 'Pause', title: 'x', source: page('x') })).toThrow(/only units/)
    expect(() => ops.worksheetAdd({ ...step, title: 'leer', source: '' })).toThrow(/at least one page/)
  })

  it('prints a new worksheet once until told otherwise, on a step and in a library entry', () => {
    const { ops, repo } = setup()
    const id = teamDay(ops)
    const step = { workshop: id, item: 'Begrüßung' }
    const rulesOf = () => repo.loadWorkshop(id)!.items.find((i) => i.title === 'Begrüßung')!
    ops.worksheetAdd({ ...step, title: 'Mein Tag', source: page('Eins') })
    const sheetId = rulesOf().worksheets[0].id
    expect(rulesOf().printRules).toEqual({ [sheetId]: { mode: 'once', paper: 'A4', duplex: false } })
    // switched off, it stays off when the sheet changes or another is added
    ops.printRuleSet(id, 'Begrüßung', { file: 'Mein Tag', mode: 'off' })
    ops.worksheetUpdate({ ...step, sheet: 1, replace: [{ find: 'Eins', with: 'Zwei' }] })
    ops.worksheetAdd({ ...step, title: 'Noch eins', source: page('Drei') })
    const now = rulesOf()
    expect(now.printRules).toEqual({ [now.worksheets[1].id]: { mode: 'once', paper: 'A4', duplex: false } })
    // in the library the rule waits with the sheet for the workshop it is inserted into
    const entry = ops.libraryCreate({ title: 'Rückblick', duration: 20 })
    ops.worksheetAdd({ entry: entry.id, title: 'Blatt', source: page('Vier') })
    const data = repo.listLibrary().find((e) => e.id === entry.id)!.data as { worksheets: { id: string }[]; printRules: Record<string, unknown> }
    expect(data.printRules).toEqual({ [data.worksheets[0].id]: { mode: 'once', paper: 'A4', duplex: false } })
  })

  it('reads its format and one block', () => {
    const { ops } = setup()
    expect(ops.worksheetFormat()).toHaveProperty('catalogue')
    expect(ops.worksheetFormat({ block: 'grid' })).toMatchObject({ block: 'grid', group: 'order' })
    expect(() => ops.worksheetFormat({ block: 'nope' })).toThrow(/no block/)
  })

  it('sets participants, groups and the print rule of a step\'s PDF', () => {
    const { ops, repo } = setup()
    const id = teamDay(ops)
    const s = repo.loadWorkshop(id)!
    const item = s.items.find((i) => i.title === 'Erwartungen')!
    repo.addAttachment(id, { id: 'f1', name: 'Handout.pdf', mime: 'application/pdf', size: 3 })
    repo.addAttachment(id, { id: 'f2', name: 'Bild.png', mime: 'image/png', size: 3 })
    repo.applyOps(id, [{ op: 'set', entity: 'item', id: item.id, fields: { attachmentIds: ['f1', 'f2'] } }])
    expect(ops.workshopUpdate(id, { participants: 14 })).toMatchObject({ participants: 14 })
    expect(ops.printRuleSet(id, 'Erwartungen', { file: 'handout.pdf', mode: 'group', groups: 3, duplex: true })).toEqual({ item: 'Erwartungen', printing: ['Handout.pdf: per group (3), A4 double-sided'], participants: 14 })
    expect(() => ops.printRuleSet(id, 'Erwartungen', { file: 'Bild.png', mode: 'once' })).toThrow(/only PDFs and worksheets/)
    expect(() => ops.printRuleSet(id, 'Erwartungen', { file: 'fehlt.pdf', mode: 'once' })).toThrow(/neither a file nor a worksheet/)
    // a worksheet takes a rule too, on its own paper
    ops.worksheetAdd({ workshop: id, item: 'Erwartungen', title: 'Mein Tag', paper: 'A5', source: '<section class="sheet"></section>' })
    expect(ops.printRuleSet(id, 'Erwartungen', { file: 'Mein Tag', mode: 'once', paper: 'A3' }).printing).toContain('Mein Tag (worksheet): once, A5 single-sided')
    const after = repo.loadWorkshop(id)!.items.find((i) => i.title === 'Erwartungen')!
    expect(after.groups).toBe(3)
    expect(after.printRules.f1).toEqual({ mode: 'group', paper: 'A4', duplex: true })
    // groups are a step's, not content: a library item from the agent refuses them quietly by leaving them out
    expect(ops.itemUpdate(id, 'Rollen', { groups: 4 })).toBeTruthy()
    expect(repo.loadWorkshop(id)!.items.find((i) => i.title === 'Rollen')!.groups).toBe(4)
  })
})

describe("a day's title on its way in", () => {
  const day = { id: 'd9', workshopId: 'w', position: 2, date: '2026-11-12', startMin: 540, endMin: null }
  it('is empty for a day created by a window from before it', () => {
    const [op] = validateOps({ clientId: 'c', ops: [{ op: 'create', entity: 'day', record: day }] }).ops
    expect(op).toMatchObject({ record: { title: '' } })
  })
  it('is one trimmed line of at most 200 characters, whoever sends it', () => {
    const set = (title: string) => validateOps({ clientId: 'c', ops: [{ op: 'set', entity: 'day', id: 'd9', fields: { title } }] }).ops[0]
    expect(set('  Tag\nder Themen \t')).toMatchObject({ fields: { title: 'Tag der Themen' } })
    expect(set('   ')).toMatchObject({ fields: { title: '' } })
    expect(() => set('x'.repeat(201))).toThrow(BadRequest)
    expect(validateOps({ clientId: 'c', ops: [{ op: 'create', entity: 'day', record: { ...day, title: ' A\r\nB ' } }] }).ops[0]).toMatchObject({ record: { title: 'A B' } })
  })
})
