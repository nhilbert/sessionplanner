import type { DatabaseSync, SQLInputValue } from 'node:sqlite'
import { type Asset, type Attachment, type Day, type Deck, type DeckSlide, DEFAULT_SETTINGS, type Group, type Item, type ItemContent, type LibraryAttachment, type LibraryBatch, type LibraryEntry, type LibraryEntryInput, type TrashedLibraryEntry, type Member, type MemberRole, type Settings, type SlideTemplate, type Workshop, type WorkshopState, type WorkshopSummary, DEFAULT_TIMEZONE, type TrashedWorkshop, TRASH_DAYS } from '../src/domain/types.ts'
import { type PoolAsset, type PoolKind, type Theme, type ThemeFile, type ThemeLogo, type ThemeTokens, withDefaults } from '../src/domain/theme.ts'
import { newId, type Op, picturesIn } from '../src/domain/ops.ts'
import { entryItems } from '../src/domain/copy.ts'
import { copyPrinted, printKeys, rulesOfLinked } from '../src/domain/printing.ts'
import { newReadings } from '../src/domain/readings.ts'
import { changeTags, normalizeTags } from '../src/domain/tags.ts'
import { itemsIn } from '../src/domain/order.ts'
import { clockIn, scheduleDay } from '../src/domain/time.ts'
import { BadRequest } from './validate.ts'

/** A file about to join a library entry. */
export type LibraryFile = Pick<LibraryAttachment, 'id' | 'name' | 'mime' | 'size'>

type Codec = 'text' | 'num' | 'bool' | 'json'
type Columns = Record<string, [column: string, codec: Codec]>

const WORKSHOP_COLS: Columns = {
  title: ['title', 'text'],
  client: ['client', 'text'],
  location: ['location', 'text'],
  goal: ['goal', 'text'],
  notes: ['notes', 'text'],
  packing: ['packing', 'json'],
  materials: ['materials', 'json'],
  pictures: ['pictures', 'json'],
  variants: ['variants', 'json'],
  archived: ['archived', 'bool'],
  theme: ['theme', 'text'],
  participants: ['participants', 'num'],
}
const DAY_COLS: Columns = {
  position: ['position', 'num'],
  date: ['date', 'text'],
  startMin: ['start_min', 'num'],
  endMin: ['end_min', 'num'],
  title: ['title', 'text'],
}
const GROUP_COLS: Columns = {
  dayId: ['day_id', 'text'],
  position: ['position', 'num'],
  title: ['title', 'text'],
}
const ITEM_COLS: Columns = {
  dayId: ['day_id', 'text'],
  position: ['position', 'num'],
  groupId: ['group_id', 'text'],
  kind: ['kind', 'text'],
  title: ['title', 'text'],
  description: ['description', 'text'],
  duration: ['duration', 'num'],
  fixedStart: ['fixed_start', 'num'],
  goal: ['goal', 'text'],
  method: ['method', 'text'],
  lead: ['lead', 'text'],
  notes: ['notes', 'text'],
  materials: ['materials', 'json'],
  attachmentIds: ['attachment_ids', 'json'],
  printRules: ['print_rules', 'json'],
  groups: ['groups', 'num'],
  slides: ['slides', 'json'],
  worksheets: ['worksheets', 'json'],
  readings: ['readings', 'json'],
  categoryId: ['category_id', 'text'],
  color: ['color', 'text'],
}

const encode = (value: unknown, codec: Codec): SQLInputValue => {
  if (value === null || value === undefined) return null
  if (codec === 'json') return JSON.stringify(value)
  if (codec === 'bool') return value ? 1 : 0
  return value as SQLInputValue
}

type Row = Record<string, SQLInputValue>

const toWorkshop = (r: Row): Workshop => ({
  id: r.id as string,
  title: r.title as string,
  client: r.client as string,
  location: r.location as string,
  goal: r.goal as string,
  notes: r.notes as string,
  timezone: r.timezone as string,
  theme: (r.theme as string | null) ?? '',
  packing: JSON.parse(r.packing as string),
  materials: JSON.parse(r.materials as string),
  pictures: JSON.parse((r.pictures as string | null) ?? '{}'),
  variants: JSON.parse((r.variants as string | null) ?? '{}'),
  participants: (r.participants as number | null) ?? null,
  archived: r.archived === 1,
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
})

const toDay = (r: Row): Day => ({
  id: r.id as string,
  workshopId: r.workshop_id as string,
  position: r.position as number,
  date: r.date as string,
  startMin: r.start_min as number,
  endMin: (r.end_min as number | null) ?? null,
  title: (r.title as string | null) ?? '',
})

const toGroup = (r: Row): Group => ({
  id: r.id as string,
  workshopId: r.workshop_id as string,
  dayId: (r.day_id as string | null) ?? null,
  position: r.position as number,
  title: r.title as string,
})

const toItem = (r: Row): Item => ({
  id: r.id as string,
  workshopId: r.workshop_id as string,
  dayId: (r.day_id as string | null) ?? null,
  position: r.position as number,
  groupId: (r.group_id as string | null) ?? null,
  kind: r.kind as Item['kind'],
  title: r.title as string,
  description: r.description as string,
  duration: r.duration as number,
  fixedStart: (r.fixed_start as number | null) ?? null,
  goal: r.goal as string,
  method: r.method as string,
  lead: r.lead as string,
  notes: r.notes as string,
  materials: JSON.parse(r.materials as string),
  attachmentIds: JSON.parse(r.attachment_ids as string),
  printRules: JSON.parse((r.print_rules as string | null) ?? '{}'),
  groups: (r.groups as number | null) ?? 1,
  slides: JSON.parse((r.slides as string | null) ?? '[]'),
  worksheets: JSON.parse((r.worksheets as string | null) ?? '[]'),
  readings: JSON.parse((r.readings as string | null) ?? '[]'),
  categoryId: (r.category_id as string | null) ?? null,
  color: (r.color as Item['color']) ?? null,
})

const toAttachment = (r: Row): Attachment => ({
  id: r.id as string,
  workshopId: r.workshop_id as string,
  name: r.name as string,
  mime: r.mime as string,
  size: r.size as number,
  createdAt: r.created_at as string,
})

const toDeck = (r: Row): Deck => ({ id: r.id as string, title: r.title as string, theme: r.theme as string, source: r.source as string, createdAt: r.created_at as string, slides: (r.n as number | null) ?? 0 })
const toDeckSlide = (r: Row): DeckSlide => ({ id: r.id as string, deckId: r.deck_id as string, position: r.position as number, html: r.html as string, caption: r.caption as string })

const toTheme = (r: Row): Theme => ({
  id: r.id as string,
  name: r.name as string,
  tokens: withDefaults(JSON.parse((r.tokens as string) || '{}')),
  logo: r.logo ? (JSON.parse(r.logo as string) as ThemeLogo) : null,
  logoLight: r.logo_light ? (JSON.parse(r.logo_light as string) as ThemeLogo) : null,
  css: (r.css as string | null) ?? '',
  files: JSON.parse((r.files as string | null) || '[]') as ThemeFile[],
  createdAt: r.created_at as string,
  updatedAt: r.updated_at as string,
})
const toTemplate = (r: Row): SlideTemplate => ({ id: r.id as string, name: r.name as string, layout: r.layout as string, html: r.html as string, position: r.position as number, createdAt: r.created_at as string, updatedAt: r.updated_at as string })

const toAsset = (r: Row): Asset => ({ hash: r.hash as string, mime: r.mime as string, size: r.size as number, createdAt: r.created_at as string, cutoutOf: (r.cutout_of as string | null) ?? null })
const toPoolAsset = (r: Row): PoolAsset => ({ hash: r.hash as string, kind: r.kind as PoolKind, tags: JSON.parse(r.tags as string) as string[], position: r.position as number, createdAt: r.created_at as string })

const toLibraryAttachment = (r: Row): LibraryAttachment => ({ id: r.id as string, entryId: r.entry_id as string, name: r.name as string, mime: r.mime as string, size: r.size as number, createdAt: r.created_at as string })

const toLibraryEntry = (r: Row, attachments: LibraryAttachment[]): LibraryEntry =>
  ({
    id: r.id as string,
    kind: r.kind as LibraryEntry['kind'],
    title: r.title as string,
    data: entryDefaults(JSON.parse(r.data as string)),
    tags: JSON.parse((r.tags as string | null) || '[]') as string[],
    attachments,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  }) as unknown as LibraryEntry

/** Entries saved before slides, files, print rules, worksheets and reading texts existed get empty ones. */
function entryDefaults(data: { items?: Record<string, unknown>[] } & Record<string, unknown>) {
  if (Array.isArray(data.items)) return { ...data, items: data.items.map((i) => ({ slides: [], worksheets: [], readings: [], attachmentIds: [], printRules: {}, ...i })) }
  return { slides: [], worksheets: [], readings: [], attachmentIds: [], printRules: {}, ...data }
}

const toMember = (r: Row): Member => ({
  workshopId: r.workshop_id as string,
  email: r.email as string,
  role: r.role as MemberRole,
  showNotes: r.show_notes === 1,
  library: r.library === 1,
  addedAt: r.added_at as string,
  lastSeenAt: (r.last_seen_at as string | null) ?? null,
})

const now = () => new Date().toISOString()

export class Repo {
  private db: DatabaseSync

  constructor(db: DatabaseSync) {
    this.db = db
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  /** All workshops, or only those shared with `guest` (an e-mail). */
  listWorkshops(guest?: string): WorkshopSummary[] {
    // Workshops in the trash are left out everywhere but in the trash's own list.
    const only = `WHERE workshop_id IN (SELECT id FROM workshops WHERE deleted_at IS NULL${guest !== undefined ? ' AND id IN (SELECT workshop_id FROM members WHERE email = ?)' : ''})`
    const args = guest !== undefined ? [guest] : []
    const rows = this.db
      .prepare(
        `SELECT w.id, w.title, w.client, w.location, w.archived, w.created_at, w.updated_at,
           (SELECT MIN(date) FROM days WHERE workshop_id = w.id) AS first_date,
           (SELECT MAX(date) FROM days WHERE workshop_id = w.id) AS last_date,
           (SELECT COUNT(*) FROM items WHERE workshop_id = w.id) AS item_count
         FROM workshops w WHERE w.deleted_at IS NULL ${guest !== undefined ? 'AND w.id IN (SELECT workshop_id FROM members WHERE email = ?)' : ''}
         ORDER BY COALESCE(first_date, w.created_at) DESC`,
      )
      .all(...args) as Row[]
    // The length needs the computed times: days, groups and placed items of the listed workshops, three queries in all.
    const byWorkshop = <T extends { workshopId: string }>(list: T[]) => {
      const map = new Map<string, T[]>()
      for (const x of list) map.set(x.workshopId, [...(map.get(x.workshopId) ?? []), x])
      return map
    }
    const days = byWorkshop((this.db.prepare(`SELECT * FROM days ${only}`).all(...args) as Row[]).map(toDay))
    const groups = byWorkshop((this.db.prepare(`SELECT * FROM groups ${only}`).all(...args) as Row[]).map(toGroup))
    const items = byWorkshop((this.db.prepare(`SELECT * FROM items ${only} AND day_id IS NOT NULL`).all(...args) as Row[]).map(toItem))
    const minutes = (id: string) => {
      const structure = { groups: groups.get(id) ?? [], items: items.get(id) ?? [] }
      return (days.get(id) ?? []).reduce((sum, d) => {
        const placed = itemsIn(structure, d.id)
        return sum + (placed.length ? Math.max(0, scheduleDay(d.startMin, d.endMin, placed).end - d.startMin) : 0)
      }, 0)
    }
    return rows.map((r) => ({
      id: r.id as string,
      title: r.title as string,
      client: r.client as string,
      location: r.location as string,
      archived: r.archived === 1,
      firstDate: (r.first_date as string | null) ?? null,
      lastDate: (r.last_date as string | null) ?? null,
      itemCount: r.item_count as number,
      days: days.get(r.id as string)?.length ?? 0,
      minutes: minutes(r.id as string),
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    }))
  }

  /** A new workshop with one day (times from the settings) on `date`, or today in the workshops' time zone. */
  createWorkshop(input: { title?: string; client?: string; date?: string }): WorkshopState {
    const id = newId()
    const t = now()
    this.tx(() => {
      this.db
        .prepare('INSERT INTO workshops (id, title, client, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, input.title ?? '', input.client ?? '', t, t)
      this.db
        .prepare('INSERT INTO days (id, workshop_id, position, date, start_min, end_min) VALUES (?, ?, 1, ?, ?, ?)')
        .run(newId(), id, input.date ?? clockIn(new Date(t), DEFAULT_TIMEZONE).date, this.getSettings().dayStart, this.getSettings().dayEnd)
    })
    return this.loadWorkshop(id)!
  }

  /** Whether a workshop is in use: one in the trash counts as gone, for everyone. */
  hasWorkshop(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM workshops WHERE id = ? AND deleted_at IS NULL').get(id)
  }

  /** The theme a workshop shows in: its own, else the settings' default, else the built-in one (src/slides/SlideView.tsx, themeOf). */
  workshopTheme(id: string): string {
    const r = this.db.prepare('SELECT theme FROM workshops WHERE id = ?').get(id) as Row | undefined
    return (r?.theme as string | null) || this.getSettings().theme || 'default'
  }

  /** The themes the workshops shared with `guest` (an e-mail) show in; those in the trash left out. */
  guestThemes(guest: string): string[] {
    const rows = this.db.prepare('SELECT DISTINCT theme FROM workshops WHERE deleted_at IS NULL AND id IN (SELECT workshop_id FROM members WHERE email = ?)').all(guest) as Row[]
    const fallback = this.getSettings().theme || 'default'
    return [...new Set(rows.map((r) => (r.theme as string | null) || fallback))]
  }

  loadWorkshop(id: string): WorkshopState | null {
    return this.hasWorkshop(id) ? this.workshopState(id) : null
  }

  /** A workshop in the trash, for the exports of all data: nothing else may read it. */
  loadTrashedWorkshop(id: string): WorkshopState | null {
    return this.inTrash(id) ? this.workshopState(id) : null
  }

  /** Where a workshop stands; undefined once it is gone. */
  revisionOf(id: string): number | undefined {
    return (this.db.prepare('SELECT revision FROM workshops WHERE id = ?').get(id) as { revision: number } | undefined)?.revision
  }

  private nextRevision(id: string): void {
    this.db.prepare('UPDATE workshops SET revision = revision + 1 WHERE id = ?').run(id)
  }

  private workshopState(id: string): WorkshopState {
    const w = this.db.prepare('SELECT * FROM workshops WHERE id = ?').get(id) as Row
    return {
      revision: w.revision as number,
      workshop: toWorkshop(w),
      days: (this.db.prepare('SELECT * FROM days WHERE workshop_id = ? ORDER BY position').all(id) as Row[]).map(toDay),
      groups: (this.db.prepare('SELECT * FROM groups WHERE workshop_id = ? ORDER BY position').all(id) as Row[]).map(toGroup),
      items: (this.db.prepare('SELECT * FROM items WHERE workshop_id = ? ORDER BY position').all(id) as Row[]).map(toItem),
      attachments: (this.db.prepare('SELECT * FROM attachments WHERE workshop_id = ? ORDER BY created_at').all(id) as Row[]).map(toAttachment),
    }
  }

  /**
   * Puts a workshop in use into the trash: from now on it answers as gone, and whom it was shared with ends with it
   * (a restored workshop is shared with nobody). Its days, items and files stay until the trash lets go of it.
   */
  trashWorkshop(id: string, at = now()): boolean {
    if (!this.hasWorkshop(id)) return false
    return this.tx(() => {
      this.db.prepare('DELETE FROM members WHERE workshop_id = ?').run(id)
      return this.db.prepare('UPDATE workshops SET deleted_at = ? WHERE id = ?').run(at, id).changes > 0
    })
  }

  /** The workshops in the trash, the most recently deleted first. */
  listTrash(): TrashedWorkshop[] {
    const rows = this.db
      .prepare(
        `SELECT w.id, w.title, w.client, w.deleted_at,
           (SELECT MIN(date) FROM days WHERE workshop_id = w.id) AS first_date,
           (SELECT MAX(date) FROM days WHERE workshop_id = w.id) AS last_date
         FROM workshops w WHERE w.deleted_at IS NOT NULL ORDER BY w.deleted_at DESC`,
      )
      .all() as Row[]
    return rows.map((r) => {
      const deletedAt = r.deleted_at as string
      return {
        id: r.id as string,
        title: r.title as string,
        client: r.client as string,
        firstDate: (r.first_date as string | null) ?? null,
        lastDate: (r.last_date as string | null) ?? null,
        deletedAt,
        purgeAt: new Date(Date.parse(deletedAt) + TRASH_DAYS * 86_400_000).toISOString(),
      }
    })
  }

  /** Takes a workshop out of the trash, as it was when it went in (without its guests). */
  restoreWorkshop(id: string): boolean {
    return this.db.prepare('UPDATE workshops SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').run(id).changes > 0
  }

  /** The workshops that have been in the trash for TRASH_DAYS days by `at`. */
  expiredTrash(at = new Date()): string[] {
    const before = new Date(at.getTime() - TRASH_DAYS * 86_400_000).toISOString()
    return (this.db.prepare('SELECT id FROM workshops WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(before) as Row[]).map((r) => r.id as string)
  }

  /** The ids of a workshop's attachments, in use or in the trash. Its files go first and its records after: only the records say what is left to remove. */
  attachmentIdsOf(workshopId: string): string[] {
    return (this.db.prepare('SELECT id FROM attachments WHERE workshop_id = ?').all(workshopId) as Row[]).map((r) => r.id as string)
  }

  /** Whether a workshop is in the trash. */
  inTrash(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM workshops WHERE id = ? AND deleted_at IS NOT NULL').get(id)
  }

  /** Deletes the workshop for good (in use or in the trash) with its days, items and attachment records; returns the attachment ids (files to remove). */
  deleteWorkshop(id: string): string[] | null {
    if (!this.db.prepare('SELECT 1 FROM workshops WHERE id = ?').get(id)) return null
    const files = this.attachmentIdsOf(id)
    this.db.prepare('DELETE FROM workshops WHERE id = ?').run(id)
    return files
  }

  private owner(table: 'days' | 'groups' | 'items', id: string): string | undefined {
    return (this.db.prepare(`SELECT workshop_id FROM ${table} WHERE id = ?`).get(id) as Row | undefined)?.workshop_id as string | undefined
  }

  /** A day id that may hold items of this workshop: null when it is gone (the item is parked instead). */
  private validDay(workshopId: string, dayId: string | null): string | null {
    if (dayId === null) return null
    return this.owner('days', dayId) === workshopId ? dayId : null
  }

  /** A group id that may hold items of this workshop: null when it is gone (the item becomes ungrouped). */
  private validGroup(workshopId: string, groupId: string | null): string | null {
    if (groupId === null) return null
    return this.owner('groups', groupId) === workshopId ? groupId : null
  }

  private update(table: string, cols: Columns, id: string, fields: Record<string, unknown>): void {
    const keys = Object.keys(fields)
    if (!keys.length) return
    const sets = keys.map((k) => `${cols[k][0]} = ?`).join(', ')
    this.db.prepare(`UPDATE ${table} SET ${sets} WHERE id = ?`).run(...keys.map((k) => encode(fields[k], cols[k][1])), id)
  }

  private insert(table: string, cols: Columns, record: Record<string, unknown>): void {
    const keys = Object.keys(cols)
    const columns = ['id', 'workshop_id', ...keys.map((k) => cols[k][0])]
    this.db
      .prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(record.id as string, record.workshopId as string, ...keys.map((k) => encode(record[k], cols[k][1])))
  }

  /**
   * Applies a batch in one transaction and returns the operations as stored, for the other windows:
   * operations on records that are gone are dropped, items whose day is gone are parked, and the items
   * of a deleted day are parked too. Records of another workshop are refused.
   */
  applyOps(workshopId: string, ops: Op[]): Op[] | null {
    if (!this.hasWorkshop(workshopId)) return null
    return this.tx(() => {
      const stored: Op[] = []
      for (const o of ops) {
        if (o.op === 'set' && o.entity === 'workshop') {
          if (o.id !== workshopId) throw new BadRequest('workshop mismatch')
          this.update('workshops', WORKSHOP_COLS, o.id, o.fields)
          stored.push(o)
        } else if (o.op === 'set' || o.op === 'delete') {
          const table = o.entity === 'day' ? 'days' : o.entity === 'group' ? 'groups' : 'items'
          const owner = this.owner(table, o.id)
          if (owner === undefined) continue
          if (owner !== workshopId) throw new BadRequest('record of another workshop')
          if (o.op === 'delete') {
            if (o.entity === 'day') {
              for (const r of this.db.prepare('SELECT id FROM groups WHERE day_id = ?').all(o.id) as Row[]) {
                this.update('groups', GROUP_COLS, r.id as string, { dayId: null })
                stored.push({ op: 'set', entity: 'group', id: r.id as string, fields: { dayId: null } })
              }
              for (const r of this.db.prepare('SELECT id FROM items WHERE day_id = ?').all(o.id) as Row[]) {
                this.update('items', ITEM_COLS, r.id as string, { dayId: null })
                stored.push({ op: 'set', entity: 'item', id: r.id as string, fields: { dayId: null } })
              }
            }
            if (o.entity === 'group') {
              // Members left in a deleted group stay where they are, ungrouped.
              for (const r of this.db.prepare('SELECT id FROM items WHERE group_id = ?').all(o.id) as Row[]) {
                this.update('items', ITEM_COLS, r.id as string, { groupId: null })
                stored.push({ op: 'set', entity: 'item', id: r.id as string, fields: { groupId: null } })
              }
            }
            this.db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(o.id)
            stored.push(o)
          } else if (o.entity === 'day') {
            this.update('days', DAY_COLS, o.id, o.fields)
            stored.push(o)
          } else if (o.entity === 'group') {
            const fields = { ...o.fields }
            if ('dayId' in fields) fields.dayId = this.validDay(workshopId, fields.dayId ?? null)
            this.update('groups', GROUP_COLS, o.id, fields)
            stored.push({ ...o, fields })
          } else {
            const fields = { ...o.fields }
            if ('dayId' in fields) fields.dayId = this.validDay(workshopId, fields.dayId ?? null)
            if ('groupId' in fields) fields.groupId = this.validGroup(workshopId, fields.groupId ?? null)
            this.update('items', ITEM_COLS, o.id, fields)
            stored.push({ ...o, fields })
          }
        } else {
          const existing = this.owner(o.entity === 'day' ? 'days' : o.entity === 'group' ? 'groups' : 'items', o.record.id)
          if (existing !== undefined && existing !== workshopId) throw new BadRequest('record of another workshop')
          if (o.entity === 'day') {
            const record = { ...o.record, workshopId }
            this.insert('days', DAY_COLS, record)
            stored.push({ ...o, record })
          } else if (o.entity === 'group') {
            const record = { ...o.record, workshopId, dayId: this.validDay(workshopId, o.record.dayId) }
            this.insert('groups', GROUP_COLS, record)
            stored.push({ ...o, record })
          } else {
            const record = { ...o.record, workshopId, dayId: this.validDay(workshopId, o.record.dayId), groupId: this.validGroup(workshopId, o.record.groupId) }
            this.insert('items', ITEM_COLS, record)
            stored.push({ ...o, record })
          }
        }
      }
      this.db.prepare('UPDATE workshops SET updated_at = ? WHERE id = ?').run(now(), workshopId)
      if (stored.length) this.nextRevision(workshopId)
      this.rememberAssets(workshopId, picturesIn(stored))
      return stored
    })
  }

  /**
   * A copy of a workshop under a new title, its days moved so the first one falls on `firstDate`. Groups,
   * items, material and files come along (file contents are copied by the caller with the returned id map);
   * ticks in the packing list are cleared.
   */
  duplicateWorkshop(id: string, input: { title: string; firstDate?: string }): { state: WorkshopState; files: Record<string, string> } | null {
    const src = this.loadWorkshop(id)
    if (!src) return null
    const newWs = newId()
    const t = now()
    const days = [...src.days].sort((a, b) => a.position - b.position)
    // A stored date that never was one (older data, from before the API checked calendar dates) cannot be shifted: it stays as it is.
    const parsed = (date: string) => Date.parse(date)
    const shift = input.firstDate && days.length && Number.isFinite(parsed(days[0].date)) ? Math.round((parsed(input.firstDate) - parsed(days[0].date)) / 86_400_000) : 0
    const moved = (date: string) => (shift && Number.isFinite(parsed(date)) ? new Date(parsed(date) + shift * 86_400_000).toISOString().slice(0, 10) : date)
    const dayIds = new Map(days.map((d) => [d.id, newId()]))
    const groupIds = new Map(src.groups.map((g) => [g.id, newId()]))
    const files = Object.fromEntries(src.attachments.map((a) => [a.id, newId()]))
    const packing = Object.fromEntries(Object.entries(src.workshop.packing).map(([k, v]) => [k, { ...v, checked: false }]))
    const w = src.workshop
    const itemIds = new Map(src.items.map((i) => [i.id, newId()]))
    // What was chosen by hand for a generated slide is kept under the slide's key, which names a day, a step or a group: the copy's own.
    const rekey = <T>(chosen: Record<string, T> | undefined): Record<string, T> =>
      Object.fromEntries(
        Object.entries(chosen ?? {}).map(([key, value]) => {
          const [kind, id, ...rest] = key.split(':')
          const to = dayIds.get(id) ?? itemIds.get(id) ?? groupIds.get(id)
          return [to ? [kind, to, ...rest].join(':') : key, value]
        }),
      )
    this.tx(() => {
      this.db
        .prepare('INSERT INTO workshops (id, title, client, location, goal, notes, timezone, theme, packing, materials, pictures, variants, participants, archived, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)')
        .run(newWs, input.title, w.client, w.location, w.goal, w.notes, w.timezone, w.theme, JSON.stringify(packing), JSON.stringify(w.materials.map((m) => ({ ...m, id: newId() }))), JSON.stringify(rekey(w.pictures)), JSON.stringify(rekey(w.variants)), w.participants, t, t)
      for (const d of days) this.insert('days', DAY_COLS, { ...d, id: dayIds.get(d.id)!, workshopId: newWs, date: moved(d.date) })
      for (const g of src.groups) this.insert('groups', GROUP_COLS, { ...g, id: groupIds.get(g.id)!, workshopId: newWs, dayId: g.dayId ? (dayIds.get(g.dayId) ?? null) : null })
      for (const a of src.attachments)
        this.db.prepare('INSERT INTO attachments (id, workshop_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(files[a.id], newWs, a.name, a.mime, a.size, t)
      for (const i of src.items)
        this.insert('items', ITEM_COLS, {
          ...i,
          id: itemIds.get(i.id)!,
          workshopId: newWs,
          dayId: i.dayId ? (dayIds.get(i.dayId) ?? null) : null,
          groupId: i.groupId ? (groupIds.get(i.groupId) ?? null) : null,
          materials: i.materials.map((m) => ({ ...m, id: newId() })),
          slides: i.slides.map((s) => ({ ...s, id: newId() })),
          readings: newReadings(i.readings, newId),
          attachmentIds: i.attachmentIds.filter((x) => files[x]).map((x) => files[x]),
          ...copyPrinted(i, (x) => files[x], newId),
        })
    })
    return { state: this.loadWorkshop(newWs)!, files }
  }

  addAttachment(workshopId: string, file: { id: string; name: string; mime: string; size: number }): Attachment | null {
    if (!this.hasWorkshop(workshopId)) return null
    const createdAt = now()
    this.db
      .prepare('INSERT INTO attachments (id, workshop_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(file.id, workshopId, file.name, file.mime, file.size, createdAt)
    this.nextRevision(workshopId)
    return { ...file, workshopId, createdAt }
  }

  /** The bytes of everything a set of data keeps on disk, each logo counting as `logoBytes`. */
  storedBytes(logoBytes: number): number {
    const sum = (sql: string) => Number((this.db.prepare(sql).get() as Row).n)
    return (
      sum('SELECT COALESCE(SUM(size), 0) AS n FROM attachments') +
      sum('SELECT COALESCE(SUM(size), 0) AS n FROM library_attachments') +
      sum('SELECT COALESCE(SUM(size), 0) AS n FROM assets') +
      sum("SELECT COALESCE(SUM(json_extract(f.value, '$.size')), 0) AS n FROM themes, json_each(themes.files) f") +
      logoBytes * sum('SELECT COUNT(logo) + COUNT(logo_light) AS n FROM themes') +
      (this.getSettings().logo ? logoBytes : 0)
    )
  }

  /** What the files of a workshop take up together, in bytes. */
  attachmentBytes(workshopId: string): number {
    return Number((this.db.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM attachments WHERE workshop_id = ?').get(workshopId) as Row).n)
  }

  getAttachment(id: string): Attachment | null {
    const r = this.db.prepare('SELECT * FROM attachments WHERE id = ?').get(id) as Row | undefined
    return r ? toAttachment(r) : null
  }

  /** A new name, or (with a new file under the same id) new facts; the links to items stay. */
  updateAttachment(id: string, fields: { name: string; mime?: string; size?: number }): Attachment | null {
    const att = this.getAttachment(id)
    if (!att) return null
    this.db.prepare('UPDATE attachments SET name = ?, mime = ?, size = ? WHERE id = ?').run(fields.name, fields.mime ?? att.mime, fields.size ?? att.size, id)
    this.nextRevision(att.workshopId)
    return this.getAttachment(id)
  }

  /** Removes the attachment and unlinks it from its items; returns those changes for the other windows. */
  deleteAttachment(id: string): { workshopId: string; ops: Op[] } | null {
    const att = this.getAttachment(id)
    if (!att) return null
    return this.tx(() => {
      const ops: Op[] = []
      const linked = this.db.prepare(`SELECT id, attachment_ids, print_rules, worksheets FROM items WHERE workshop_id = ? AND attachment_ids LIKE ?`).all(att.workshopId, `%${id}%`) as Row[]
      for (const r of linked) {
        const attachmentIds = (JSON.parse(r.attachment_ids as string) as string[]).filter((x) => x !== id)
        // The file's print rule goes with it.
        const printRules = rulesOfLinked(JSON.parse((r.print_rules as string | null) ?? '{}'), printKeys({ attachmentIds, worksheets: JSON.parse((r.worksheets as string | null) ?? '[]') }))
        this.update('items', ITEM_COLS, r.id as string, { attachmentIds, printRules })
        ops.push({ op: 'set', entity: 'item', id: r.id as string, fields: { attachmentIds, printRules } })
      }
      this.db.prepare('DELETE FROM attachments WHERE id = ?').run(id)
      this.nextRevision(att.workshopId)
      return { workshopId: att.workshopId, ops }
    })
  }

  listMembers(workshopId: string): Member[] {
    return (this.db.prepare('SELECT * FROM members WHERE workshop_id = ? ORDER BY added_at').all(workshopId) as Row[]).map(toMember)
  }

  /** A guest's access in every workshop shared with them that is not in the trash. */
  memberships(email: string): Member[] {
    return (this.db.prepare('SELECT * FROM members WHERE email = ? AND workshop_id IN (SELECT id FROM workshops WHERE deleted_at IS NULL)').all(email) as Row[]).map(toMember)
  }

  getMember(workshopId: string, email: string): Member | null {
    const r = this.db.prepare('SELECT * FROM members WHERE workshop_id = ? AND email = ?').get(workshopId, email) as Row | undefined
    return r ? toMember(r) : null
  }

  /** Adds a guest or changes their access; edit always includes the notes. */
  setMember(workshopId: string, email: string, role: MemberRole, showNotes: boolean, library = false): Member | null {
    if (!this.hasWorkshop(workshopId)) return null
    this.db
      .prepare(
        `INSERT INTO members (workshop_id, email, role, show_notes, library, added_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(workshop_id, email) DO UPDATE SET role = excluded.role, show_notes = excluded.show_notes, library = excluded.library`,
      )
      .run(workshopId, email, role, role === 'edit' || showNotes ? 1 : 0, library ? 1 : 0, now())
    return this.getMember(workshopId, email)
  }

  removeMember(workshopId: string, email: string): boolean {
    return this.db.prepare('DELETE FROM members WHERE workshop_id = ? AND email = ?').run(workshopId, email).changes > 0
  }

  touchMember(workshopId: string, email: string): void {
    this.db.prepare('UPDATE members SET last_seen_at = ? WHERE workshop_id = ? AND email = ?').run(now(), workshopId, email)
  }

  /** Everyone any workshop is shared with, and in how many workshops. */
  sharedEmails(): { email: string; workshops: number }[] {
    return (this.db.prepare('SELECT email, COUNT(*) AS n FROM members GROUP BY email ORDER BY email').all() as Row[]).map((r) => ({ email: r.email as string, workshops: r.n as number }))
  }

  getSettings(): Settings {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = 'settings'").get() as Row | undefined
    return r ? { ...DEFAULT_SETTINGS, ...JSON.parse(r.value as string) } : DEFAULT_SETTINGS
  }

  saveSettings(settings: Settings): Settings {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('settings', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(settings))
    return settings
  }

  private entryAttachments(entryId: string): LibraryAttachment[] {
    return (this.db.prepare('SELECT * FROM library_attachments WHERE entry_id = ? ORDER BY created_at').all(entryId) as Row[]).map(toLibraryAttachment)
  }

  /** An entry in use: one in the trash answers as gone, to everything but the trash's own list. */
  getLibraryEntry(id: string): LibraryEntry | null {
    const r = this.db.prepare('SELECT * FROM library WHERE id = ? AND deleted_at IS NULL').get(id) as Row | undefined
    return r ? toLibraryEntry(r, this.entryAttachments(id)) : null
  }

  listLibrary(): LibraryEntry[] {
    const files = new Map<string, LibraryAttachment[]>()
    for (const r of this.db.prepare('SELECT * FROM library_attachments ORDER BY created_at').all() as Row[]) {
      const a = toLibraryAttachment(r)
      files.set(a.entryId, [...(files.get(a.entryId) ?? []), a])
    }
    return (this.db.prepare('SELECT * FROM library WHERE deleted_at IS NULL ORDER BY title COLLATE NOCASE').all() as Row[]).map((r) => toLibraryEntry(r, files.get(r.id as string) ?? []))
  }

  /**
   * Stores an entry, with the records of files that came along with a new one (their ids are in its attachmentIds).
   * Without tags a stored entry keeps the ones it has.
   */
  saveLibraryEntry(id: string | null, entry: LibraryEntryInput, files: LibraryFile[] = []): LibraryEntry | null {
    const t = now()
    const tags = entry.tags && JSON.stringify(normalizeTags(entry.tags))
    const saved = this.tx(() => {
      if (id === null) {
        id = newId()
        this.db.prepare('INSERT INTO library (id, kind, title, data, tags, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, entry.kind, entry.title, JSON.stringify(entry.data), tags ?? '[]', t, t)
      } else if (!this.db.prepare('UPDATE library SET kind = ?, title = ?, data = ?, tags = COALESCE(?, tags), updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(entry.kind, entry.title, JSON.stringify(entry.data), tags ?? null, t, id).changes) return false
      for (const f of files) this.insertLibraryFile(id, f, t)
      return true
    })
    return saved ? this.getLibraryEntry(id!) : null
  }

  /**
   * Changes several entries at once: tags added and removed, category and colour set on every item of an entry, or
   * all of them put into the trash. Entries that are gone are passed over; answers with the ids it changed.
   */
  changeLibraryEntries(batch: LibraryBatch, at = now()): string[] {
    return this.tx(() =>
      batch.ids.filter((id) => {
        const entry = this.getLibraryEntry(id)
        if (!entry) return false
        if (batch.trash) return this.trashLibraryEntry(id, at)
        const look = (c: ItemContent): ItemContent => ({ ...c, ...(batch.categoryId !== undefined ? { categoryId: batch.categoryId } : {}), ...(batch.color !== undefined ? { color: batch.color } : {}) })
        const items = entryItems(entry).map(look)
        const data = entry.kind === 'group' ? { ...entry.data, items } : items[0]
        this.db.prepare('UPDATE library SET data = ?, tags = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(data), JSON.stringify(changeTags(entry.tags, batch.addTags, batch.removeTags)), at, id)
        return true
      }),
    )
  }

  /** Puts an entry in use into the trash: it answers as gone, and keeps its content and files until the trash lets go of it. */
  trashLibraryEntry(id: string, at = now()): boolean {
    return this.db.prepare('UPDATE library SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(at, id).changes > 0
  }

  /** The library entries in the trash, the most recently deleted first. */
  listLibraryTrash(): TrashedLibraryEntry[] {
    return (this.db.prepare('SELECT id, kind, title, tags, deleted_at FROM library WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC').all() as Row[]).map((r) => ({
      id: r.id as string,
      kind: r.kind as LibraryEntry['kind'],
      title: r.title as string,
      tags: JSON.parse((r.tags as string | null) || '[]') as string[],
      deletedAt: r.deleted_at as string,
      purgeAt: new Date(Date.parse(r.deleted_at as string) + TRASH_DAYS * 86_400_000).toISOString(),
    }))
  }

  /** An entry in the trash in full, for the exports of all data: nothing else may read it. */
  loadTrashedLibraryEntry(id: string): LibraryEntry | null {
    const r = this.db.prepare('SELECT * FROM library WHERE id = ? AND deleted_at IS NOT NULL').get(id) as Row | undefined
    return r ? toLibraryEntry(r, this.entryAttachments(id)) : null
  }

  /** Takes an entry out of the trash, as it was when it went in. */
  restoreLibraryEntry(id: string): boolean {
    return this.db.prepare('UPDATE library SET deleted_at = NULL WHERE id = ? AND deleted_at IS NOT NULL').run(id).changes > 0
  }

  /** The library entries that have been in the trash for TRASH_DAYS days by `at`. */
  expiredLibraryTrash(at = new Date()): string[] {
    const before = new Date(at.getTime() - TRASH_DAYS * 86_400_000).toISOString()
    return (this.db.prepare('SELECT id FROM library WHERE deleted_at IS NOT NULL AND deleted_at <= ?').all(before) as Row[]).map((r) => r.id as string)
  }

  /** Whether a library entry is in the trash. */
  libraryInTrash(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM library WHERE id = ? AND deleted_at IS NOT NULL').get(id)
  }

  /** The ids of an entry's files, in use or in the trash. Its files go first and its records after, as with a workshop. */
  libraryAttachmentIdsOf(entryId: string): string[] {
    return this.entryAttachments(entryId).map((a) => a.id)
  }

  private insertLibraryFile(entryId: string, file: LibraryFile, createdAt: string): void {
    this.db.prepare('INSERT INTO library_attachments (id, entry_id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(file.id, entryId, file.name, file.mime, file.size, createdAt)
  }

  /** Writes a change to the items of an entry. */
  private setEntryItems(entry: LibraryEntry, change: (item: ItemContent, n: number) => ItemContent): void {
    const items = entryItems(entry).map(change)
    this.db.prepare('UPDATE library SET data = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(entry.kind === 'group' ? { ...entry.data, items } : items[0]), now(), entry.id)
  }

  /** Attaches a file to an entry's item (`item`: the position in a group, else 0); null when there is no such item. */
  addLibraryAttachment(entryId: string, item: number, file: LibraryFile): LibraryEntry | null {
    const entry = this.getLibraryEntry(entryId)
    if (!entry || !entryItems(entry)[item]) return null
    this.tx(() => {
      this.insertLibraryFile(entryId, file, now())
      this.setEntryItems(entry, (c, n) => (n === item ? { ...c, attachmentIds: [...c.attachmentIds, file.id] } : c))
    })
    return this.getLibraryEntry(entryId)
  }

  /** A file of an entry in use: with its entry in the trash it answers as gone. */
  getLibraryAttachment(id: string): LibraryAttachment | null {
    const r = this.db.prepare('SELECT * FROM library_attachments WHERE id = ? AND entry_id IN (SELECT id FROM library WHERE deleted_at IS NULL)').get(id) as Row | undefined
    return r ? toLibraryAttachment(r) : null
  }

  /** A new name, or (with a new file under the same id) new facts; answers with the entry. */
  updateLibraryAttachment(id: string, fields: { name: string; mime?: string; size?: number }): LibraryEntry | null {
    const att = this.getLibraryAttachment(id)
    if (!att) return null
    this.db.prepare('UPDATE library_attachments SET name = ?, mime = ?, size = ? WHERE id = ?').run(fields.name, fields.mime ?? att.mime, fields.size ?? att.size, id)
    return this.getLibraryEntry(att.entryId)
  }

  /** Removes the file from its entry; answers with the entry. */
  deleteLibraryAttachment(id: string): LibraryEntry | null {
    const att = this.getLibraryAttachment(id)
    const entry = att && this.getLibraryEntry(att.entryId)
    if (!entry) return null
    this.tx(() => {
      this.setEntryItems(entry, (c) => {
        const attachmentIds = c.attachmentIds.filter((x) => x !== id)
        return { ...c, attachmentIds, printRules: rulesOfLinked(c.printRules ?? {}, printKeys({ attachmentIds, worksheets: c.worksheets })) }
      })
      this.db.prepare('DELETE FROM library_attachments WHERE id = ?').run(id)
    })
    return this.getLibraryEntry(entry.id)
  }

  /** Forgets the files no item of the entry names any more (its items were cut down); returns their ids, whose files can go. */
  pruneLibraryAttachments(entryId: string): string[] {
    const entry = this.getLibraryEntry(entryId)
    if (!entry) return []
    const named = new Set(entryItems(entry).flatMap((c) => c.attachmentIds))
    const gone = entry.attachments.filter((a) => !named.has(a.id)).map((a) => a.id)
    for (const id of gone) this.db.prepare('DELETE FROM library_attachments WHERE id = ?').run(id)
    return gone
  }

  /** Deletes the entry for good (in use or in the trash) with its file records; returns their ids (files to remove), or null without such an entry. */
  deleteLibraryEntry(id: string): string[] | null {
    const files = this.entryAttachments(id).map((a) => a.id)
    return this.db.prepare('DELETE FROM library WHERE id = ?').run(id).changes > 0 ? files : null
  }

  // ---- assets: pictures of slides, once per content hash ----------------------------------------------

  addAsset(asset: { hash: string; mime: string; size: number; cutoutOf?: string | null }): Asset {
    this.db.prepare('INSERT OR IGNORE INTO assets (hash, mime, size, created_at, cutout_of) VALUES (?, ?, ?, ?, ?)').run(asset.hash, asset.mime, asset.size, now(), asset.cutoutOf ?? null)
    return this.getAsset(asset.hash)!
  }

  /** The cut-out made from this asset, if any; the latest when the routine made a new one (server/cutout.ts). */
  getCutout(hash: string): Asset | null {
    const r = this.db.prepare('SELECT * FROM assets WHERE cutout_of = ? ORDER BY created_at DESC, rowid DESC LIMIT 1').get(hash) as Row | undefined
    return r ? toAsset(r) : null
  }

  /** An asset with its original and its cut-out: the pair a picture field may switch between. */
  assetPair(hash: string): { original: string; cutout: string | null } | null {
    const asset = this.getAsset(hash)
    if (!asset) return null
    const original = asset.cutoutOf && this.getAsset(asset.cutoutOf) ? asset.cutoutOf : asset.hash
    return { original, cutout: original === asset.hash ? (this.getCutout(hash)?.hash ?? null) : asset.hash }
  }

  /** The asset with its original or cut-out, the hashes a slide may name it by. */
  pairOf(hash: string): string[] {
    const pair = this.assetPair(hash)
    return pair ? [pair.original, ...(pair.cutout ? [pair.cutout] : [])] : [hash]
  }

  getAsset(hash: string): Asset | null {
    const r = this.db.prepare('SELECT * FROM assets WHERE hash = ?').get(hash) as Row | undefined
    return r ? toAsset(r) : null
  }

  /** Every picture the server keeps, oldest first (the media export). */
  listAssets(): Asset[] {
    return (this.db.prepare('SELECT * FROM assets ORDER BY created_at, hash').all() as Row[]).map(toAsset)
  }

  /**
   * Whether a slide of this workshop shows the asset (or its original or cut-out), or a theme's pool holds it: what a
   * guest of the workshop may load. `pool` narrows the pools to one theme's (a guest: the workshop's own); without it any pool counts.
   */
  assetInWorkshop(workshopId: string, hash: string, pool?: string): boolean {
    const pair = this.assetPair(hash)
    const hashes = pair ? [pair.original, ...(pair.cutout ? [pair.cutout] : [])] : [hash]
    return hashes.some((h) => !!this.db.prepare('SELECT 1 FROM items WHERE workshop_id = ? AND (slides LIKE ? OR worksheets LIKE ?) LIMIT 1').get(workshopId, `%asset:${h}%`, `%asset:${h}%`) || !!this.db.prepare('SELECT 1 FROM workshops WHERE id = ? AND pictures LIKE ? LIMIT 1').get(workshopId, `%${h}%`) || this.assetInPool(h, pool))
  }

  /** Notes the pictures as held by the workshop. */
  rememberAssets(workshopId: string, hashes: string[]): void {
    for (const hash of hashes) this.db.prepare('INSERT OR IGNORE INTO workshop_assets (workshop_id, hash) VALUES (?, ?)').run(workshopId, hash)
  }

  /** Whether a guest of the workshop may place the picture: it shows it now, has held it or its original or cut-out, or a theme's pool offers it (`pool`: as in assetInWorkshop). */
  assetKnownTo(workshopId: string, hash: string, pool?: string): boolean {
    const pair = this.assetPair(hash)
    const hashes = pair ? [pair.original, ...(pair.cutout ? [pair.cutout] : [])] : [hash]
    return this.assetInWorkshop(workshopId, hash, pool) || hashes.some((h) => !!this.db.prepare('SELECT 1 FROM workshop_assets WHERE workshop_id = ? AND hash = ?').get(workshopId, h))
  }

  /** Whether a theme's pool holds the asset: that theme's, or any. */
  assetInPool(hash: string, theme?: string): boolean {
    return theme === undefined ? !!this.db.prepare('SELECT 1 FROM theme_assets WHERE hash = ? LIMIT 1').get(hash) : !!this.db.prepare('SELECT 1 FROM theme_assets WHERE hash = ? AND theme_id = ? LIMIT 1').get(hash, theme)
  }

  /**
   * Removes the records of assets no slide shows any more (in a workshop, the library, the pool or a template) and no
   * theme's pool holds; an original and its cut-out stay together while one of them is used. Returns their hashes,
   * whose files the caller removes.
   */
  sweepAssets(): string[] {
    const used = (hash: string): boolean => {
      const like = `%asset:${hash}%`
      return !!(this.db.prepare('SELECT 1 FROM items WHERE slides LIKE ? OR worksheets LIKE ? LIMIT 1').get(like, like) || this.db.prepare('SELECT 1 FROM library WHERE data LIKE ? LIMIT 1').get(like) || this.db.prepare('SELECT 1 FROM deck_slides WHERE html LIKE ? LIMIT 1').get(like) || this.db.prepare('SELECT 1 FROM slide_templates WHERE html LIKE ? LIMIT 1').get(like) || this.db.prepare('SELECT 1 FROM workshops WHERE pictures LIKE ? LIMIT 1').get(`%${hash}%`) || this.assetInPool(hash))
    }
    const gone: string[] = []
    for (const r of this.db.prepare('SELECT hash FROM assets').all() as Row[]) {
      const hash = r.hash as string
      const pair = this.assetPair(hash)
      if (used(hash) || (pair && [pair.original, pair.cutout].some((h) => h && h !== hash && used(h)))) continue
      this.db.prepare('DELETE FROM assets WHERE hash = ?').run(hash)
      gone.push(hash)
    }
    return gone
  }

  /**
   * Passes the markup of every stored slide and worksheet page – the steps of all workshops, the library, the pool, the templates –
   * through `change` and keeps what it changed, in one transaction. Returns how many slides changed. The stamps
   * of workshops and library entries are left alone: the content is the same, only its pictures moved.
   */
  rewriteSlides(change: (html: string) => string): number {
    let n = 0
    const slides = (list: unknown): boolean => {
      if (!Array.isArray(list)) return false
      let any = false
      for (const s of list as { html?: unknown }[]) {
        if (typeof s?.html !== 'string') continue
        const next = change(s.html)
        if (next !== s.html) {
          s.html = next
          any = true
          n++
        }
      }
      return any
    }
    return this.tx(() => {
      // Not a workshop in the trash: it comes back as it went in.
      for (const r of this.db.prepare('SELECT id, slides, worksheets FROM items WHERE workshop_id NOT IN (SELECT id FROM workshops WHERE deleted_at IS NOT NULL)').all() as Row[]) {
        const list = JSON.parse((r.slides as string | null) ?? '[]')
        if (slides(list)) this.db.prepare('UPDATE items SET slides = ? WHERE id = ?').run(JSON.stringify(list), r.id as string)
        // the pages of its worksheets show pictures the same way
        const sheets = JSON.parse((r.worksheets as string | null) ?? '[]') as { pages?: unknown }[]
        if (sheets.map((w) => slides(w?.pages)).some(Boolean)) this.db.prepare('UPDATE items SET worksheets = ? WHERE id = ?').run(JSON.stringify(sheets), r.id as string)
      }
      for (const r of this.db.prepare('SELECT id, data FROM library').all() as Row[]) {
        const data = JSON.parse(r.data as string) as { slides?: unknown; worksheets?: { pages?: unknown }[]; items?: { slides?: unknown; worksheets?: { pages?: unknown }[] }[] }
        const sheets = (list: { pages?: unknown }[] | undefined) => (Array.isArray(list) ? list.map((w) => slides(w?.pages)).some(Boolean) : false)
        let any = slides(data.slides)
        any = sheets(data.worksheets) || any
        // both are rewritten in place: neither may be skipped because the other changed
        for (const i of Array.isArray(data.items) ? data.items : []) {
          const inSheets = sheets(i?.worksheets)
          const inSlides = slides(i?.slides)
          any = inSheets || inSlides || any
        }
        if (any) this.db.prepare('UPDATE library SET data = ? WHERE id = ?').run(JSON.stringify(data), r.id as string)
      }
      for (const table of ['deck_slides', 'slide_templates']) {
        for (const r of this.db.prepare(`SELECT id, html FROM ${table}`).all() as Row[]) {
          const next = change(r.html as string)
          if (next === r.html) continue
          this.db.prepare(`UPDATE ${table} SET html = ? WHERE id = ?`).run(next, r.id as string)
          n++
        }
      }
      return n
    })
  }

  // ---- the slide pool -----------------------------------------------------------------------------------

  listDecks(): Deck[] {
    return (this.db.prepare('SELECT d.*, (SELECT COUNT(*) FROM deck_slides s WHERE s.deck_id = d.id) AS n FROM decks d ORDER BY title COLLATE NOCASE').all() as Row[]).map(toDeck)
  }

  getDeck(id: string): { deck: Deck; slides: DeckSlide[] } | null {
    const r = this.db.prepare('SELECT d.*, (SELECT COUNT(*) FROM deck_slides s WHERE s.deck_id = d.id) AS n FROM decks d WHERE id = ?').get(id) as Row | undefined
    if (!r) return null
    return { deck: toDeck(r), slides: (this.db.prepare('SELECT * FROM deck_slides WHERE deck_id = ? ORDER BY position').all(id) as Row[]).map(toDeckSlide) }
  }

  createDeck(input: { title: string; theme: string; source: string; slides: { html: string; caption: string }[] }): { deck: Deck; slides: DeckSlide[] } {
    const id = newId()
    this.tx(() => {
      this.db.prepare('INSERT INTO decks (id, title, theme, source, created_at) VALUES (?, ?, ?, ?, ?)').run(id, input.title, input.theme, input.source, now())
      const insert = this.db.prepare('INSERT INTO deck_slides (id, deck_id, position, html, caption) VALUES (?, ?, ?, ?, ?)')
      input.slides.forEach((s, i) => insert.run(newId(), id, i + 1, s.html, s.caption))
    })
    return this.getDeck(id)!
  }

  updateDeck(id: string, patch: { title?: string; theme?: string }): Deck | null {
    const sets = Object.entries(patch).filter(([, v]) => v !== undefined)
    if (sets.length && !this.db.prepare(`UPDATE decks SET ${sets.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...sets.map(([, v]) => v as string), id).changes) return null
    return this.getDeck(id)?.deck ?? null
  }

  getDeckSlide(id: string): DeckSlide | null {
    const r = this.db.prepare('SELECT * FROM deck_slides WHERE id = ?').get(id) as Row | undefined
    return r ? toDeckSlide(r) : null
  }

  /** Every slide of the pool, deck by deck, in order. */
  listDeckSlides(): (DeckSlide & { deck: string })[] {
    return (this.db.prepare('SELECT s.*, d.title AS deck FROM deck_slides s JOIN decks d ON d.id = s.deck_id ORDER BY d.title COLLATE NOCASE, s.position').all() as Row[]).map((r) => ({ ...toDeckSlide(r), deck: r.deck as string }))
  }

  deleteDeck(id: string): boolean {
    return this.db.prepare('DELETE FROM decks WHERE id = ?').run(id).changes > 0
  }

  // ---- slide themes as data -----------------------------------------------------------------------------------

  listThemes(): Theme[] {
    return (this.db.prepare('SELECT * FROM themes ORDER BY name COLLATE NOCASE, created_at').all() as Row[]).map(toTheme)
  }

  getTheme(id: string): Theme | null {
    const r = this.db.prepare('SELECT * FROM themes WHERE id = ?').get(id) as Row | undefined
    return r ? toTheme(r) : null
  }

  createTheme(input: { id: string; name: string; tokens: ThemeTokens; css?: string }): Theme {
    const t = now()
    this.db.prepare('INSERT INTO themes (id, name, tokens, css, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(input.id, input.name, JSON.stringify(input.tokens), input.css ?? '', t, t)
    return this.getTheme(input.id)!
  }

  updateTheme(id: string, patch: { name?: string; tokens?: ThemeTokens; css?: string }): Theme | null {
    const current = this.getTheme(id)
    if (!current) return null
    this.db.prepare('UPDATE themes SET name = ?, tokens = ?, css = ?, updated_at = ? WHERE id = ?').run(patch.name ?? current.name, JSON.stringify(patch.tokens ?? current.tokens), patch.css ?? current.css, now(), id)
    return this.getTheme(id)
  }

  /** Records an uploaded file of a theme (one with the same path is replaced) or its removal with null; the file itself is the caller's. */
  setThemeFile(id: string, filePath: string, file: Omit<ThemeFile, 'path'> | null): Theme | null {
    const current = this.getTheme(id)
    if (!current) return null
    const files = current.files.filter((f) => f.path !== filePath)
    if (file) files.push({ path: filePath, ...file })
    files.sort((a, b) => a.path.localeCompare(b.path))
    this.db.prepare('UPDATE themes SET files = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(files), now(), id)
    return this.getTheme(id)
  }

  /** Records an uploaded logo (or its removal with null); the file itself is the caller's. */
  setThemeLogo(id: string, variant: 'logo' | 'logoLight', logo: ThemeLogo | null): Theme | null {
    if (!this.getTheme(id)) return null
    this.db.prepare(`UPDATE themes SET ${variant === 'logo' ? 'logo' : 'logo_light'} = ?, updated_at = ? WHERE id = ?`).run(logo ? JSON.stringify(logo) : null, now(), id)
    return this.getTheme(id)
  }

  /**
   * Deletes a theme. Workshops that used it fall back to the settings' default (and the settings to the built-in
   * theme); the ids of those workshops come back so the open windows can be told.
   */
  deleteTheme(id: string): { workshops: string[] } | null {
    if (!this.getTheme(id)) return null
    return this.tx(() => {
      const workshops = (this.db.prepare('SELECT id FROM workshops WHERE theme = ?').all(id) as Row[]).map((r) => r.id as string)
      this.db.prepare("UPDATE workshops SET theme = '' WHERE theme = ?").run(id)
      const settings = this.getSettings()
      if (settings.theme === id) this.saveSettings({ ...settings, theme: '' })
      this.db.prepare("UPDATE decks SET theme = '' WHERE theme = ?").run(id)
      this.db.prepare('DELETE FROM theme_assets WHERE theme_id = ?').run(id)
      this.db.prepare('DELETE FROM themes WHERE id = ?').run(id)
      return { workshops }
    })
  }

  // ---- the asset pool of a theme: pictures for the generated slides, icons for cards ------------------------------

  listPool(themeId: string): PoolAsset[] {
    return (this.db.prepare('SELECT * FROM theme_assets WHERE theme_id = ? ORDER BY kind, position, created_at').all(themeId) as Row[]).map(toPoolAsset)
  }

  getPoolAsset(themeId: string, hash: string): PoolAsset | null {
    const r = this.db.prepare('SELECT * FROM theme_assets WHERE theme_id = ? AND hash = ?').get(themeId, hash) as Row | undefined
    return r ? toPoolAsset(r) : null
  }

  /** Puts a stored asset into a theme's pool (at the end of its kind); one already there keeps its place and takes the tags. */
  addPoolAsset(themeId: string, input: { hash: string; kind: PoolKind; tags: string[] }): PoolAsset | null {
    if (!this.getTheme(themeId) || !this.getAsset(input.hash)) return null
    const current = this.getPoolAsset(themeId, input.hash)
    if (current) return this.updatePoolAsset(themeId, input.hash, { tags: input.tags.length ? input.tags : current.tags })
    const last = (this.db.prepare('SELECT MAX(position) AS p FROM theme_assets WHERE theme_id = ? AND kind = ?').get(themeId, input.kind) as Row).p as number | null
    this.db.prepare('INSERT INTO theme_assets (theme_id, hash, kind, tags, position, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(themeId, input.hash, input.kind, JSON.stringify(input.tags), (last ?? 0) + 1, now())
    this.touchTheme(themeId)
    return this.getPoolAsset(themeId, input.hash)
  }

  updatePoolAsset(themeId: string, hash: string, patch: { tags?: string[]; position?: number; kind?: PoolKind }): PoolAsset | null {
    const current = this.getPoolAsset(themeId, hash)
    if (!current) return null
    // moved to another kind (a photo filed as an illustration): to the end of that kind, unless a place is named
    let position = patch.position ?? current.position
    if (patch.kind && patch.kind !== current.kind && patch.position === undefined) {
      const last = (this.db.prepare('SELECT MAX(position) AS p FROM theme_assets WHERE theme_id = ? AND kind = ?').get(themeId, patch.kind) as Row).p as number | null
      position = (last ?? 0) + 1
    }
    this.db.prepare('UPDATE theme_assets SET tags = ?, position = ?, kind = ? WHERE theme_id = ? AND hash = ?').run(JSON.stringify(patch.tags ?? current.tags), position, patch.kind ?? current.kind, themeId, hash)
    this.touchTheme(themeId)
    return this.getPoolAsset(themeId, hash)
  }

  removePoolAsset(themeId: string, hash: string): boolean {
    const gone = this.db.prepare('DELETE FROM theme_assets WHERE theme_id = ? AND hash = ?').run(themeId, hash).changes > 0
    if (gone) this.touchTheme(themeId)
    return gone
  }

  /** The pool of one theme copied to another (a new theme made from it). */
  copyPool(fromId: string, toId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO theme_assets (theme_id, hash, kind, tags, position, created_at) SELECT ?, hash, kind, tags, position, ? FROM theme_assets WHERE theme_id = ?').run(toId, now(), fromId)
  }

  /** A changed pool is a changed theme: the windows that show it learn of it through the themes list. */
  private touchTheme(id: string): void {
    this.db.prepare('UPDATE themes SET updated_at = ? WHERE id = ?').run(now(), id)
  }

  // ---- template slides -----------------------------------------------------------------------------------------

  listSlideTemplates(): SlideTemplate[] {
    return (this.db.prepare('SELECT * FROM slide_templates ORDER BY position, name COLLATE NOCASE').all() as Row[]).map(toTemplate)
  }

  saveSlideTemplate(id: string | null, input: { name: string; layout: string; html: string; position?: number }): SlideTemplate | null {
    const t = now()
    if (id === null) {
      id = newId()
      const last = (this.db.prepare('SELECT MAX(position) AS p FROM slide_templates').get() as Row).p as number | null
      this.db.prepare('INSERT INTO slide_templates (id, name, layout, html, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, input.name, input.layout, input.html, input.position ?? (last ?? 0) + 1, t, t)
    } else {
      const current = this.db.prepare('SELECT position FROM slide_templates WHERE id = ?').get(id) as Row | undefined
      if (!current) return null
      this.db.prepare('UPDATE slide_templates SET name = ?, layout = ?, html = ?, position = ?, updated_at = ? WHERE id = ?').run(input.name, input.layout, input.html, input.position ?? (current.position as number), t, id)
    }
    return toTemplate(this.db.prepare('SELECT * FROM slide_templates WHERE id = ?').get(id) as Row)
  }

  deleteSlideTemplate(id: string): boolean {
    return this.db.prepare('DELETE FROM slide_templates WHERE id = ?').run(id).changes > 0
  }
}
