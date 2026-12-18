import { copyFile, mkdir } from 'node:fs/promises'
import type { Repo } from './repo.ts'
import type { Hub } from './hub.ts'
import { StorageBudget, StorageFull } from './budget.ts'
import { copyEntryFiles, copyToLibrary, removeFiles } from './files.ts'
import { BadRequest, isCalendarDate, MAX_OPS, validateLibraryEntry, validateNewWorkshop, validateOps } from './validate.ts'
import { listThemes, THEME_NAME } from './themes.ts'
import { filePaths } from './storage.ts'
import type { Category, Day, Group, Item, ItemContent, ItemKind, LibraryEntry, LibraryEntryInput, Material, PackingState, PaletteKey, Paper, PrintMode, PrintRule, Reading, Slide, Worksheet, WorkshopState, WorkshopSummary } from '../src/domain/types.ts'
import { DEFAULT_TIMEZONE, TRASH_DAYS, ZERO_KINDS } from '../src/domain/types.ts'
import { changeTags } from '../src/domain/tags.ts'
import { newId, type Op } from '../src/domain/ops.ts'
import { agendaOrder, entriesIn, type Entry, itemsIn, membersOf, placeAt, placeIn, sortedDays } from '../src/domain/order.ts'
import { clockIn, formatTime, LONG_STRETCH, parseTime, scheduleDay } from '../src/domain/time.ts'
import { packingKey, workshopPacking } from '../src/domain/packing.ts'
import { copyPrinted, isPrintable, mapRules, ruleLabel, ruleOf, rulesWithNewSheets, printWords, withRule } from '../src/domain/printing.ts'
import { MAX_SHEET_PAGES, MAX_WORKSHEETS, normalizeSheetHtml, SHEET_BLOCKS, SHEET_FORMAT, sheetBlocks, splitPages, worksheetAssets } from '../src/domain/sheets.ts'
import { firstLines, MAX_READING_TEXT, MAX_READING_TITLE, MAX_READINGS, newReadings } from '../src/domain/readings.ts'
import { slideText as pageText } from '../src/domain/slides.ts'
import { DECK_DEFAULTS, deckOf } from '../src/domain/deck.ts'
import { POOL_KINDS, type PoolKind, type ThemeInfo, titleOfTheme } from '../src/domain/theme.ts'
import { deckPoolOf, matchesTags } from '../src/domain/pool.ts'
import { MAX_SLIDES, normalizeSlideHtml, slideAssets, slideLayout, slideText, slideTitle } from '../src/domain/slides.ts'
import { SLIDE_FORMAT, SLIDE_LAYOUTS } from '../src/domain/slideFormat.ts'

/**
 * Session Planner operations for agents (the MCP tools): reads and writes on the server database with
 * the same rules as the app. Every write is a batch of operations (docs/concept.md, section 7) that
 * passes the same validation as the browser's and goes through Repo.applyOps; in the server process
 * the Hub then passes it to every open window of the workshop, so the change shows at once.
 */

export interface OpsOptions {
  /** Open windows learn about changes at once (server process); absent over stdio, where the page is reloaded by hand. */
  hub?: Hub
  /** Where attachment files live (data/files), so a duplicate, an inserted library entry or one saved from a workshop gets its files too. */
  filesDir?: string
  /** The budget this set of data shares with the app (server/runtime.ts). */
  budget?: StorageBudget
  /** Where the slide themes live (data/themes), so a workshop's theme can be checked and listed. */
  themesDir?: string
  /** Injectable clock for tests. */
  today?: () => string
}

/** A day by id, by date (YYYY-MM-DD) or by number (1 = first day); null = the parking lot. */
export type DayRef = string | number | null

export interface Placement {
  /** 0-based index among the entries of the day (or of the group); default: at the end. */
  at?: number
  /** Put it right after this item or group (id or title) instead. */
  after?: string
}

export interface MaterialInput {
  label: string
  qty?: number
  link?: string
}

export interface ItemInput {
  kind?: ItemKind
  title?: string
  /** Minutes; markers and notes take none. */
  duration?: number
  /** HH:mm, null lets the item flow. */
  fixedStart?: string | null
  description?: string
  goal?: string
  method?: string
  lead?: string
  /** Facilitation notes; null clears. */
  notes?: string | null
  appendNotes?: string
  /** Replaces the material of the item. */
  materials?: MaterialInput[]
  /** Category id or name; null clears. */
  category?: string | null
  color?: PaletteKey | null
  /** Replaces the slides of the item: markup or pool copies (docs/slides.md). */
  slides?: SlideGiven[]
  /** The number of groups working on the step, for the print rule "per group" (a step in a workshop only). */
  groups?: number
}

/** An item of a library entry as an agent gives it: the content fields with a title; no fixed start, which belongs to a place in an agenda. */
export interface LibraryItemInput extends ItemInput {
  title: string
}

export interface WorkshopInput {
  title?: string
  client?: string
  location?: string
  goal?: string
  notes?: string | null
  appendNotes?: string
  archived?: boolean
  /** Slide theme: null or '' follows the settings, 'default' is the built-in one, else a theme the server has. */
  theme?: string | null
  /** How many take part, for the print rule "per person"; null: not known. */
  participants?: number | null
}

export interface PackingLineInput {
  label: string
  /** Overrides the suggested quantity; null goes back to the suggestion. */
  qty?: number | null
  checked?: boolean
  venue?: boolean
}

/** A slide as an agent gives it: markup, a copy of a pool slide, or (slide_set only) one of the existing slides kept. */
export interface SlideGiven {
  html?: string
  pool?: string
  keep?: string | number
}

/** Where slides live: a step of a workshop (workshop + item) or a library entry (entry; for a group entry also item). */
export interface SlideTargetInput {
  workshop?: string
  entry?: string
  item?: string
}

interface SlideTarget {
  /** Names the place in the answer. */
  where: { item?: string; entry?: string }
  slides: Slide[]
  /** Stores the new list (sanitised slides only). */
  save: (slides: Slide[]) => void
}

/** The target part of a slide tool's input, without the slide fields (html there is markup, in slideList a switch). */
const targetOf = (i: SlideTargetInput): SlideTargetInput => ({ workshop: i.workshop, entry: i.entry, item: i.item })

/** The print rules to store with a step's worksheets when one of them is new (it is printed once); nothing otherwise. */
function newRules(c: Pick<ItemContent, 'printRules' | 'worksheets'>, worksheets: Worksheet[]): { printRules?: Record<string, PrintRule> } {
  const printRules = rulesWithNewSheets(c.printRules, c.worksheets, worksheets)
  return printRules === c.printRules || !Object.keys(printRules).length ? {} : { printRules }
}

type GroupEntry = Extract<LibraryEntry, { kind: 'group' }>

const CLIENT_ID = 'mcp'
// Today where the workshops take place, not on the server's clock (a container runs on UTC).
const todayLocal = () => clockIn(new Date(), DEFAULT_TIMEZONE).date

/** Drops undefined, null, empty strings and empty arrays so answers stay short. */
function compact<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0))) as Partial<T>
}

// A day that exists on the calendar, as the HTTP API demands it: Date.parse alone would let 2026-02-30 through.
function checkDate(d: unknown, field: string): void {
  if (d !== undefined && d !== null && (typeof d !== 'string' || !isCalendarDate(d))) throw new BadRequest(`${field} must be a date YYYY-MM-DD`)
}

/** "09:30" → 570; undefined stays undefined, null stays null. */
function minutes(value: string | null | undefined, field: string): number | null | undefined {
  if (value === undefined || value === null) return value
  const m = parseTime(value)
  if (m === null) throw new BadRequest(`${field} must be a time HH:mm`)
  return m
}

const addDays = (date: string, n: number): string => new Date(Date.parse(date) + n * 86_400_000).toISOString().slice(0, 10)

/** Items in one batch: more than any agenda needs, and small enough that placing them does not hold up the other workspaces in this process. */
export const MAX_BATCH_ITEMS = 200

export class Ops {
  private repo: Repo
  private hub?: Hub
  private filesDir?: string
  private budget: StorageBudget
  private themesDir?: string
  private today: () => string

  constructor(repo: Repo, options: OpsOptions = {}) {
    this.repo = repo
    this.hub = options.hub
    this.filesDir = options.filesDir
    this.budget = options.budget ?? new StorageBudget(repo)
    this.themesDir = options.themesDir
    this.today = options.today ?? todayLocal
  }

  // ---------- lookups ----------

  /** A workshop by id, or by title (exact, case-insensitive, current before archived; else a unique partial match). */
  private summary(ref: string): WorkshopSummary {
    const all = this.repo.listWorkshops()
    const byId = all.find((w) => w.id === ref)
    if (byId) return byId
    const q = ref.trim().toLowerCase()
    if (!q) throw new BadRequest('workshop must not be empty')
    const exact = all.filter((w) => w.title.toLowerCase() === q)
    if (exact.length === 1) return exact[0]
    const current = exact.filter((w) => !w.archived)
    if (current.length === 1) return current[0]
    const partial = exact.length ? exact : all.filter((w) => w.title.toLowerCase().includes(q) || w.client.toLowerCase().includes(q))
    if (partial.length === 1) return partial[0]
    if (!partial.length) throw new BadRequest(`no workshop "${ref}"`)
    throw new BadRequest(`"${ref}" matches several workshops: ${partial.map((w) => `${w.title}${w.client ? ` (${w.client})` : ''} [${w.id}]`).join(', ')}`)
  }

  private state(ref: string): WorkshopState {
    // An id is one lookup; only a title needs the list (which computes every workshop's length).
    const direct = this.repo.loadWorkshop(ref)
    if (direct) return direct
    const state = this.repo.loadWorkshop(this.summary(ref).id)
    if (!state) throw new BadRequest(`no workshop "${ref}"`)
    return state
  }

  private day(s: WorkshopState, ref: DayRef): Day | null {
    if (ref === null || ref === undefined) return null
    const days = sortedDays(s.days)
    if (typeof ref === 'number') {
      const day = days[ref - 1]
      if (!day) throw new BadRequest(`no day ${ref} (the workshop has ${days.length})`)
      return day
    }
    const found = days.find((d) => d.id === ref) ?? days.filter((d) => d.date === ref)
    if (Array.isArray(found)) {
      if (found.length === 1) return found[0]
      if (found.length > 1) throw new BadRequest(`several days on ${ref}: give the id (${found.map((d) => d.id).join(', ')})`)
      throw new BadRequest(`no day "${ref}" (give its id, date or number; null = parking lot)`)
    }
    return found
  }

  private byTitle<T extends { id: string; title: string }>(records: T[], ref: string, what: string): T {
    const byId = records.find((r) => r.id === ref)
    if (byId) return byId
    const q = ref.trim().toLowerCase()
    if (!q) throw new BadRequest(`${what} must not be empty`)
    const exact = records.filter((r) => r.title.toLowerCase() === q)
    if (exact.length === 1) return exact[0]
    const partial = exact.length ? exact : records.filter((r) => r.title.toLowerCase().includes(q))
    if (partial.length === 1) return partial[0]
    if (!partial.length) throw new BadRequest(`no ${what} "${ref}"`)
    throw new BadRequest(`"${ref}" matches several ${what}s: ${partial.map((r) => `${r.title} [${r.id}]`).join(', ')}`)
  }

  private item(s: WorkshopState, ref: string): Item {
    return this.byTitle(s.items, ref, 'item')
  }

  private group(s: WorkshopState, ref: string): Group {
    return this.byTitle(s.groups, ref, 'group')
  }

  /** A category by id or name (the app's default names are the ids: input, exercise, discussion, reflection, energizer, organisation). */
  private category(ref: string | null | undefined): string | null | undefined {
    if (ref === undefined || ref === null) return ref
    const categories = this.repo.getSettings().categories
    const q = ref.trim().toLowerCase()
    const hit = categories.find((c) => c.id === ref) ?? categories.find((c) => c.name.trim().toLowerCase() === q) ?? categories.find((c) => c.id.toLowerCase() === q)
    if (!hit) throw new BadRequest(`no category "${ref}" (${categories.map((c) => c.name.trim() || c.id).join(', ')})`)
    return hit.id
  }

  // ---------- writing ----------

  /** Validates the batch like the browser's, stores it and tells the open windows. */
  private apply(workshopId: string, ops: Op[]): void {
    if (!ops.length) return
    const stored = this.repo.applyOps(workshopId, validateOps({ clientId: CLIENT_ID, ops }).ops)
    if (!stored) throw new BadRequest('no such workshop')
    if (stored.length) this.hub?.publish(workshopId, { type: 'ops', clientId: CLIENT_ID, ops: stored })
  }

  /**
   * Where a record goes: its position among the entries of a day/parking lot (or the members of a group),
   * plus the neighbours' new positions when the list is renumbered. `moving` is left out of the siblings.
   */
  private place(s: WorkshopState, dayId: string | null, groupId: string | null, moving: string, p: Placement): { position: number; ops: Op[] } {
    const siblings: { id: string; position: number; type: 'item' | 'group' }[] = groupId
      ? membersOf(s.items, groupId).map((i) => ({ id: i.id, position: i.position, type: 'item' as const }))
      : entriesIn(s, dayId).map((e) => ({ id: e.id, position: e.position, type: e.type }))
    const list = siblings.filter((x) => x.id !== moving)
    let index = list.length
    if (p.after !== undefined) {
      const target = this.byTitle(
        list.map((x) => ({ id: x.id, title: x.type === 'item' ? s.items.find((i) => i.id === x.id)!.title : s.groups.find((g) => g.id === x.id)!.title })),
        p.after,
        'entry',
      )
      index = list.findIndex((x) => x.id === target.id) + 1
    } else if (p.at !== undefined) index = p.at
    return placeIn(s, list.map((x) => x.id), moving, index)
  }

  private materials(input: MaterialInput[] | undefined): Material[] | undefined {
    return input?.map((m) => compact({ id: newId(), label: m.label.trim(), qty: Math.max(0, Math.round(m.qty ?? 1)), link: m.link?.trim() }) as Material)
  }

  /** The item fields from an agent's input (for creating and updating); `current` supplies kind and notes for appends. */
  private itemFields(input: ItemInput, current?: ItemContent): Partial<Item> {
    const f: Partial<Item> = {}
    const kind = input.kind ?? current?.kind ?? 'block'
    if (input.kind !== undefined) f.kind = input.kind
    if (input.title !== undefined) f.title = input.title
    if (ZERO_KINDS.includes(kind)) {
      if (input.kind !== undefined || input.duration !== undefined) f.duration = 0
    } else if (input.duration !== undefined) f.duration = Math.round(input.duration)
    else if (input.kind !== undefined && !current?.duration) f.duration = kind === 'break' ? 15 : 30
    if (input.fixedStart !== undefined) f.fixedStart = minutes(input.fixedStart, 'fixedStart') ?? null
    for (const k of ['description', 'goal', 'method', 'lead'] as const) if (input[k] !== undefined) f[k] = input[k]
    if (input.notes !== undefined) f.notes = input.notes ?? ''
    if (input.appendNotes) f.notes = [f.notes ?? current?.notes ?? '', input.appendNotes].filter(Boolean).join('\n\n')
    if (input.materials !== undefined) f.materials = this.materials(input.materials)
    if (input.category !== undefined) f.categoryId = this.category(input.category) ?? null
    if (input.color !== undefined) f.color = input.color
    if (input.groups !== undefined) f.groups = Math.min(500, Math.max(1, Math.round(input.groups)))
    if (input.slides !== undefined) {
      if (ZERO_KINDS.includes(kind)) throw new BadRequest('markers and notes have no slides')
      if (input.slides.length > MAX_SLIDES) throw new BadRequest(`at most ${MAX_SLIDES} slides`)
      f.slides = input.slides.map((g) => this.slideFrom(g))
    }
    return f
  }

  /** The content fields for a library entry: as itemFields, without the fixed start (which belongs to a place in an agenda). */
  private contentFields(input: ItemInput, current?: ItemContent): Partial<ItemContent> {
    // the number of groups belongs to a step in a workshop, as a fixed start does, not to its content
    return this.itemFields({ ...input, fixedStart: undefined, groups: undefined }, current)
  }

  /** Fresh content with the defaults for the kind (itemFields lays the agent's fields over it, a duration included). */
  private blankContent(kind: ItemKind = 'block'): ItemContent {
    return { kind, title: '', description: '', duration: ZERO_KINDS.includes(kind) ? 0 : kind === 'break' ? 15 : 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], printRules: {}, slides: [], worksheets: [], readings: [], categoryId: null, color: null }
  }

  /** The content fields an input carries, title aside: whether the agent meant to change an item's content. */
  private hasContent(input: ItemInput): boolean {
    return Object.keys(this.contentFields({ ...input, title: undefined })).length > 0
  }

  /** A library item from the agent's fields; its title trimmed like the entry's. */
  private newContent(input: ItemInput): ItemContent {
    return { ...this.blankContent(input.kind), ...this.contentFields({ ...input, title: input.title?.trim() }) }
  }

  private newItem(workshopId: string, dayId: string | null, groupId: string | null, position: number, input: ItemInput): Item {
    return { id: newId(), workshopId, dayId, position, groupId, fixedStart: null, groups: 1, ...this.blankContent(input.kind), ...this.itemFields(input) }
  }

  // ---------- views ----------

  private itemView(s: WorkshopState, i: Item, slot?: { start: number; end: number; gap: number; overlap: number; late: boolean }, categories: Category[] = []) {
    const category = categories.find((c) => c.id === i.categoryId)
    return compact({
      id: i.id,
      kind: i.kind,
      title: i.title,
      start: slot ? formatTime(slot.start) : undefined,
      end: slot && !ZERO_KINDS.includes(i.kind) ? formatTime(slot.end) : undefined,
      duration: ZERO_KINDS.includes(i.kind) ? undefined : i.duration,
      fixedStart: i.fixedStart === null ? undefined : formatTime(i.fixedStart),
      gap: slot?.gap || undefined,
      overlap: slot?.overlap || undefined,
      late: slot?.late || undefined,
      description: i.description,
      goal: i.goal,
      method: i.method,
      lead: i.lead,
      notes: i.notes,
      materials: i.materials.map((m) => compact({ label: m.label, qty: m.qty, link: m.link })),
      category: category ? category.name.trim() || category.id : undefined,
      color: i.color,
      attachments: i.attachmentIds.map((id) => s.attachments.find((a) => a.id === id)?.name).filter(Boolean),
      // what the step prints (docs/worksheets.md): per file its rule, and the number of groups when it is more than one
      printing: this.printingView(s, i),
      groups: (i.groups ?? 1) > 1 ? i.groups : undefined,
      slides: i.slides.length || undefined,
      worksheets: (i.worksheets ?? []).length ? i.worksheets.map((w) => `${w.title} (${w.pages.length} ${w.pages.length === 1 ? 'page' : 'pages'}, ${w.paper})`) : undefined,
      // the reading texts by title; the reading_* tools read and change them
      readings: (i.readings ?? []).map((r) => r.title),
    })
  }

  private entriesView(s: WorkshopState, dayId: string | null, slots: Record<string, { start: number; end: number; gap: number; overlap: number; late: boolean }>, categories: Category[]) {
    return entriesIn(s, dayId).map((e: Entry) =>
      e.type === 'item' ? this.itemView(s, e.item, slots[e.item.id], categories) : { group: e.group.id, title: e.group.title, items: e.items.map((i) => this.itemView(s, i, slots[i.id], categories)) },
    )
  }

  private dayView(s: WorkshopState, d: Day, n: number, categories: Category[]) {
    const items = itemsIn(s, d.id)
    const sched = scheduleDay(d.startMin, d.endMin, items)
    const warnings: string[] = []
    if (sched.overTarget !== null && sched.overTarget > 0) warnings.push(`ends ${sched.overTarget} min after the target end`)
    if (sched.longestStretch > LONG_STRETCH) warnings.push(`${sched.longestStretch} min without a break`)
    for (const i of items) {
      const slot = sched.slots[i.id]
      if (slot.overlap) warnings.push(`"${i.title}" (fixed ${formatTime(slot.start)}): the items before run ${slot.overlap} min into it`)
      if (slot.late) warnings.push(`"${i.title}" ends after the next fixed start or the target end`)
    }
    return compact({
      id: d.id,
      day: n,
      date: d.date,
      // as on the printouts and in agendaOf: a workshop of one day shows no day title
      title: (s.days.length > 1 && d.title) || undefined,
      start: formatTime(d.startMin),
      end: d.endMin === null ? undefined : formatTime(d.endMin),
      computedEnd: formatTime(sched.end),
      overTarget: sched.overTarget === null ? undefined : sched.overTarget,
      workMinutes: sched.workMinutes,
      breakMinutes: sched.breakMinutes,
      longestStretch: sched.longestStretch,
      segments: sched.segments.length > 1 ? sched.segments.map((seg) => compact({ from: formatTime(seg.start), to: seg.end === null ? undefined : formatTime(seg.end), available: seg.available, planned: seg.planned })) : undefined,
      warnings,
      entries: this.entriesView(s, d.id, sched.slots, categories),
    })
  }

  private workshopView(s: WorkshopState) {
    const categories = this.repo.getSettings().categories
    const w = s.workshop
    return compact({
      id: w.id,
      title: w.title,
      client: w.client,
      location: w.location,
      goal: w.goal,
      notes: w.notes,
      theme: w.theme || undefined,
      participants: w.participants ?? undefined,
      archived: w.archived || undefined,
      days: sortedDays(s.days).map((d, n) => this.dayView(s, d, n + 1, categories)),
      parkingLot: this.entriesView(s, null, {}, categories),
      packing: this.packingView(s),
      attachments: s.attachments.map((a) => ({ id: a.id, name: a.name, size: a.size })),
    })
  }

  private packingView(s: WorkshopState) {
    // As in the app: placed items only, in agenda order; parked items pack nothing.
    return workshopPacking(s).map((l) =>
      compact({
        label: l.label,
        qty: l.qty,
        suggested: l.suggested !== l.qty ? l.suggested : undefined,
        checked: l.state.checked || undefined,
        venue: l.state.venue || undefined,
        items: l.itemIds.map((id) => s.items.find((i) => i.id === id)?.title).filter(Boolean),
        links: l.links,
      }),
    )
  }

  /** An entry as the agent sees it: in the list compact (slides as a count); in full with notes, colour and the slides (number, id, layout, title). */
  private libraryView(e: LibraryEntry, full = false) {
    const content = (c: ItemContent) =>
      compact({
        kind: c.kind,
        title: c.title,
        duration: ZERO_KINDS.includes(c.kind) ? undefined : c.duration,
        description: c.description,
        goal: c.goal,
        method: c.method,
        lead: c.lead,
        notes: full ? c.notes : undefined,
        materials: c.materials.map((m) => compact({ label: m.label, qty: m.qty, link: m.link })),
        attachments: c.attachmentIds.map((id) => e.attachments.find((a) => a.id === id)?.name).filter(Boolean),
        category: c.categoryId,
        color: full ? c.color : undefined,
        slides: full ? (c.slides ?? []).map((x, i) => ({ n: i + 1, id: x.id, layout: slideLayout(x.html), title: slideTitle(x.html) })) : c.slides?.length || undefined,
        // the reading texts by title (in full with id and length); the reading_* tools read and change them
        readings: full ? (c.readings ?? []).map((r, i) => ({ n: i + 1, id: r.id, title: r.title, length: r.text.length })) : (c.readings ?? []).map((r) => r.title),
      })
    return compact({ id: e.id, kind: e.kind, title: e.title, tags: e.tags.length ? e.tags : undefined, item: e.kind === 'item' ? content(e.data) : undefined, items: e.kind === 'group' ? e.data.items.map(content) : undefined })
  }

  // ---------- workshops ----------

  workshopList(filter: { includeArchived?: boolean; query?: string } = {}) {
    const q = filter.query?.trim().toLowerCase()
    return this.repo
      .listWorkshops()
      .filter((w) => (filter.includeArchived || !w.archived) && (!q || w.title.toLowerCase().includes(q) || w.client.toLowerCase().includes(q)))
      .map((w) => compact({ id: w.id, title: w.title, client: w.client, firstDate: w.firstDate, lastDate: w.lastDate !== w.firstDate ? w.lastDate : undefined, items: w.itemCount, archived: w.archived || undefined }))
  }

  workshopGet(ref: string) {
    return this.workshopView(this.state(ref))
  }

  workshopCreate(input: WorkshopInput & { date?: string; days?: number; start?: string; end?: string | null }) {
    checkDate(input.date, 'date')
    const start = minutes(input.start, 'start')
    const end = minutes(input.end, 'end')
    const first = input.date ?? this.today()
    const theme = this.theme(input.theme)
    // The same limits as the app's "new workshop"; the rest is checked with the batch below.
    validateNewWorkshop({ title: input.title, client: input.client, date: first })
    const state = this.repo.createWorkshop({ title: input.title, client: input.client, date: first })
    const id = state.workshop.id
    const ops: Op[] = []
    const fields = compact({ location: input.location, goal: input.goal, notes: input.notes ?? undefined, archived: input.archived }) as Record<string, unknown>
    if (theme) fields.theme = theme
    if (Object.keys(fields).length) ops.push({ op: 'set', entity: 'workshop', id, fields })
    const dayFields: Record<string, unknown> = {}
    if (start !== undefined && start !== null) dayFields.startMin = start
    if (end !== undefined) dayFields.endMin = end
    if (Object.keys(dayFields).length) ops.push({ op: 'set', entity: 'day', id: state.days[0].id, fields: dayFields })
    const count = Math.min(Math.max(1, Math.round(input.days ?? 1)), 14)
    for (let n = 1; n < count; n++) {
      ops.push({ op: 'create', entity: 'day', record: { id: newId(), workshopId: id, position: n + 1, date: addDays(first, n), startMin: start ?? state.days[0].startMin, endMin: end === undefined ? state.days[0].endMin : end, title: '' } })
    }
    try {
      this.apply(id, ops)
    } catch (err) {
      // Refused details (notes too long, …): no half-made workshop stays behind.
      this.repo.deleteWorkshop(id)
      throw err
    }
    return this.workshopView(this.repo.loadWorkshop(id)!)
  }

  workshopUpdate(ref: string, input: WorkshopInput) {
    const s = this.state(ref)
    const fields = compact({ title: input.title, client: input.client, location: input.location, goal: input.goal, archived: input.archived }) as Record<string, unknown>
    if (input.notes !== undefined) fields.notes = input.notes ?? ''
    if (input.appendNotes) fields.notes = [(fields.notes as string | undefined) ?? s.workshop.notes, input.appendNotes].filter(Boolean).join('\n\n')
    if (input.theme !== undefined) fields.theme = this.theme(input.theme)
    if (input.participants !== undefined) fields.participants = input.participants === null ? null : Math.min(10_000, Math.max(1, Math.round(input.participants)))
    this.apply(s.workshop.id, Object.keys(fields).length ? [{ op: 'set', entity: 'workshop', id: s.workshop.id, fields }] : [])
    const w = this.repo.loadWorkshop(s.workshop.id)!.workshop
    return compact({ id: w.id, title: w.title, client: w.client, location: w.location, goal: w.goal, notes: w.notes, theme: w.theme || undefined, participants: w.participants ?? undefined, archived: w.archived || undefined })
  }

  async workshopDuplicate(ref: string, input: { title: string; firstDate?: string }) {
    checkDate(input.firstDate, 'firstDate')
    const s = this.state(ref)
    const room = this.budget.hold(this.repo.attachmentBytes(s.workshop.id))
    if (typeof room === 'string') throw new StorageFull()
    try {
      const result = this.repo.duplicateWorkshop(s.workshop.id, input)!
      if (this.filesDir && Object.keys(result.files).length) {
        await mkdir(this.filesDir, { recursive: true })
        const { file } = filePaths(this.filesDir)
        await Promise.all(Object.entries(result.files).map(([from, to]) => copyFile(file(from), file(to)).catch(() => undefined)))
      }
      return this.workshopView(result.state)
    } finally {
      room.release()
    }
  }

  // ---------- days ----------

  dayAdd(ref: string, input: { date: string; title?: string; start?: string; end?: string | null; at?: number }) {
    checkDate(input.date, 'date')
    const s = this.state(ref)
    const settings = this.repo.getSettings()
    const days = sortedDays(s.days)
    const id = newId()
    const placed = placeAt(days, id, input.at ?? days.length)
    const ops: Op[] = placed.filter((p) => p.id !== id).map((p) => ({ op: 'set', entity: 'day', id: p.id, fields: { position: p.position } }))
    const start = minutes(input.start, 'start') ?? days[0]?.startMin ?? settings.dayStart
    const end = input.end === undefined ? (days[0]?.endMin ?? settings.dayEnd) : (minutes(input.end, 'end') ?? null)
    ops.push({ op: 'create', entity: 'day', record: { id, workshopId: s.workshop.id, position: placed.find((p) => p.id === id)!.position, date: input.date, startMin: start, endMin: end, title: (input.title ?? '').trim() } })
    this.apply(s.workshop.id, ops)
    return this.workshopView(this.repo.loadWorkshop(s.workshop.id)!)
  }

  dayUpdate(ref: string, dayRef: DayRef, input: { date?: string; title?: string | null; start?: string; end?: string | null }) {
    checkDate(input.date, 'date')
    const s = this.state(ref)
    const day = this.day(s, dayRef)
    if (!day) throw new BadRequest('give the day to change')
    const fields = compact({ date: input.date, startMin: minutes(input.start, 'start') ?? undefined }) as Record<string, unknown>
    if (input.end !== undefined) fields.endMin = minutes(input.end, 'end')
    if (input.title !== undefined) fields.title = (input.title ?? '').trim()
    this.apply(s.workshop.id, Object.keys(fields).length ? [{ op: 'set', entity: 'day', id: day.id, fields }] : [])
    const after = this.repo.loadWorkshop(s.workshop.id)!
    return this.dayView(after, after.days.find((d) => d.id === day.id)!, sortedDays(after.days).findIndex((d) => d.id === day.id) + 1, this.repo.getSettings().categories)
  }

  dayRemove(ref: string, dayRef: DayRef) {
    const s = this.state(ref)
    const day = this.day(s, dayRef)
    if (!day) throw new BadRequest('give the day to remove')
    const parked = itemsIn(s, day.id).length
    this.apply(s.workshop.id, [{ op: 'delete', entity: 'day', id: day.id }])
    return { removed: day.date, parkedItems: parked, days: sortedDays(this.repo.loadWorkshop(s.workshop.id)!.days).map((d) => d.date) }
  }

  // ---------- items ----------

  itemCreate(ref: string, dayRef: DayRef, input: ItemInput & Placement & { group?: string | null }) {
    return this.itemCreateMany(ref, dayRef, [input], { group: input.group, at: input.at, after: input.after })[0]
  }

  /** Several items in order, placed one after the other at the given place (default: the end of the day). */
  itemCreateMany(ref: string, dayRef: DayRef, inputs: ItemInput[], where: Placement & { group?: string | null } = {}) {
    if (inputs.length > MAX_BATCH_ITEMS) throw new BadRequest(`at most ${MAX_BATCH_ITEMS} items at a time`)
    const s = this.state(ref)
    const day = this.day(s, dayRef)
    const group = where.group ? this.group(s, where.group) : null
    if (group && day?.id !== group.dayId && !(day === null && group.dayId === null)) throw new BadRequest(`group "${group.title}" is not on that day`)
    const dayId = group ? group.dayId : (day?.id ?? null)
    const ops: Op[] = []
    let working = s
    const created: Item[] = []
    let placement: Placement = where
    for (const input of inputs) {
      const id = newId()
      const { position, ops: moved } = this.place(working, dayId, group?.id ?? null, id, placement)
      const record = { ...this.newItem(s.workshop.id, dayId, group?.id ?? null, position, input), id }
      ops.push(...moved, { op: 'create', entity: 'item', record })
      // Placing can renumber the whole day each time: stopped here, not after all of it, when the batch could not be stored anyway.
      if (ops.length > MAX_OPS) throw new BadRequest('too many changes at once: place these items in smaller batches')
      created.push(record)
      const positions = new Map(moved.flatMap((o) => (o.op === 'set' && (o.entity === 'item' || o.entity === 'group') && o.fields.position !== undefined ? [[o.id, o.fields.position] as const] : [])))
      working = {
        ...working,
        items: [...working.items.map((i) => (positions.has(i.id) ? { ...i, position: positions.get(i.id)! } : i)), record],
        groups: working.groups.map((g) => (positions.has(g.id) ? { ...g, position: positions.get(g.id)! } : g)),
      }
      placement = { after: id }
    }
    this.apply(s.workshop.id, ops)
    const after = this.repo.loadWorkshop(s.workshop.id)!
    return this.itemsResult(after, created.map((i) => i.id), dayId)
  }

  /** The created or changed items with their computed times, plus the day's warnings. */
  private itemsResult(s: WorkshopState, ids: string[], dayId: string | null) {
    const categories = this.repo.getSettings().categories
    const day = dayId ? s.days.find((d) => d.id === dayId) : undefined
    const sched = day ? scheduleDay(day.startMin, day.endMin, itemsIn(s, day.id)) : undefined
    const items = ids.map((id) => s.items.find((i) => i.id === id)).filter((i): i is Item => !!i)
    const view = items.map((i) => ({ ...this.itemView(s, i, sched?.slots[i.id], categories), day: day?.date ?? 'parking lot', group: i.groupId ? s.groups.find((g) => g.id === i.groupId)?.title : undefined }))
    const dayInfo = day ? this.dayView(s, day, sortedDays(s.days).findIndex((d) => d.id === day.id) + 1, categories) : undefined
    return view.map((v) => compact({ ...v, dayEnd: dayInfo?.computedEnd, dayWarnings: dayInfo?.warnings }))
  }

  itemUpdate(ref: string, itemRef: string, input: ItemInput) {
    const s = this.state(ref)
    const item = this.item(s, itemRef)
    const fields = this.itemFields(input, item)
    this.apply(s.workshop.id, Object.keys(fields).length ? [{ op: 'set', entity: 'item', id: item.id, fields }] : [])
    return this.itemsResult(this.repo.loadWorkshop(s.workshop.id)!, [item.id], item.dayId)[0]
  }

  itemMove(ref: string, itemRef: string, where: { day?: DayRef; group?: string | null } & Placement) {
    const s = this.state(ref)
    const item = this.item(s, itemRef)
    let group = where.group === undefined ? (item.groupId ? (s.groups.find((g) => g.id === item.groupId) ?? null) : null) : where.group === null ? null : this.group(s, where.group)
    const currentDay = group ? group.dayId : item.dayId
    const day = where.day === undefined ? (s.days.find((d) => d.id === currentDay) ?? null) : this.day(s, where.day)
    // Moved to another day without naming a group, the item leaves its group.
    if (group && where.group === undefined && (day?.id ?? null) !== group.dayId) group = null
    if (group && (day?.id ?? null) !== group.dayId) throw new BadRequest(`group "${group.title}" is not on that day`)
    const dayId = day?.id ?? null
    const { position, ops } = this.place(s, dayId, group?.id ?? null, item.id, where)
    this.apply(s.workshop.id, [...ops, { op: 'set', entity: 'item', id: item.id, fields: { dayId, groupId: group?.id ?? null, position } }])
    return this.itemsResult(this.repo.loadWorkshop(s.workshop.id)!, [item.id], dayId)[0]
  }

  itemDelete(ref: string, itemRef: string) {
    const s = this.state(ref)
    const item = this.item(s, itemRef)
    this.apply(s.workshop.id, [{ op: 'delete', entity: 'item', id: item.id }])
    return { deleted: item.title || item.id }
  }

  // ---------- groups ----------

  /** A heading over items; the given items (in that order) move into it. */
  groupCreate(ref: string, dayRef: DayRef, input: { title: string; items?: string[] } & Placement) {
    const s = this.state(ref)
    const day = this.day(s, dayRef)
    const dayId = day?.id ?? null
    const id = newId()
    const members = (input.items ?? []).map((r) => this.item(s, r))
    const isMember = (x: { id: string }) => members.some((m) => m.id === x.id)
    const placement: Placement = { at: input.at, after: input.after }
    // Without a place, the group stands where its first member was.
    if (placement.at === undefined && placement.after === undefined && members[0]?.dayId === dayId && !members[0].groupId) {
      const entries = entriesIn(s, dayId)
      placement.at = entries.slice(0, entries.findIndex((e) => e.id === members[0].id)).filter((e) => !isMember(e)).length
    }
    const without: WorkshopState = { ...s, items: s.items.filter((i) => !isMember(i)) }
    const { position, ops } = this.place(without, dayId, null, id, placement)
    ops.push({ op: 'create', entity: 'group', record: { id, workshopId: s.workshop.id, dayId, position, title: input.title } })
    members.forEach((m, n) => ops.push({ op: 'set', entity: 'item', id: m.id, fields: { dayId, groupId: id, position: n + 1 } }))
    this.apply(s.workshop.id, ops)
    const after = this.repo.loadWorkshop(s.workshop.id)!
    return this.groupView(after, after.groups.find((g) => g.id === id)!)
  }

  private groupView(s: WorkshopState, g: Group) {
    const categories = this.repo.getSettings().categories
    const day = g.dayId ? s.days.find((d) => d.id === g.dayId) : undefined
    const sched = day ? scheduleDay(day.startMin, day.endMin, itemsIn(s, day.id)) : undefined
    return compact({ id: g.id, title: g.title, day: day?.date ?? 'parking lot', items: membersOf(s.items, g.id).map((i) => this.itemView(s, i, sched?.slots[i.id], categories)) })
  }

  groupUpdate(ref: string, groupRef: string, input: { title?: string; day?: DayRef } & Placement) {
    const s = this.state(ref)
    const group = this.group(s, groupRef)
    const ops: Op[] = []
    const fields: Partial<Group> = {}
    if (input.title !== undefined) fields.title = input.title
    if (input.day !== undefined || input.at !== undefined || input.after !== undefined) {
      const dayId = input.day === undefined ? group.dayId : (this.day(s, input.day)?.id ?? null)
      const { position, ops: moved } = this.place(s, dayId, null, group.id, input)
      ops.push(...moved)
      fields.dayId = dayId
      fields.position = position
      for (const m of membersOf(s.items, group.id)) if (m.dayId !== dayId) ops.push({ op: 'set', entity: 'item', id: m.id, fields: { dayId } })
    }
    if (Object.keys(fields).length) ops.push({ op: 'set', entity: 'group', id: group.id, fields })
    this.apply(s.workshop.id, ops)
    const after = this.repo.loadWorkshop(s.workshop.id)!
    return this.groupView(after, after.groups.find((g) => g.id === group.id)!)
  }

  /** Removes the heading; its items stay where they are, ungrouped. */
  groupDelete(ref: string, groupRef: string) {
    const s = this.state(ref)
    const group = this.group(s, groupRef)
    const members = membersOf(s.items, group.id)
    const ops: Op[] = []
    // The members take the group's place in the day's order, in their order; the whole day is renumbered.
    const entries = entriesIn(s, group.dayId)
    const index = entries.findIndex((e) => e.id === group.id)
    const order = [...entries.slice(0, index), ...members.map((m): Entry => ({ type: 'item', id: m.id, position: m.position, item: m })), ...entries.slice(index + 1)]
    order.forEach((e, n) => {
      if (e.type === 'group') ops.push({ op: 'set', entity: 'group', id: e.id, fields: { position: n + 1 } })
      else ops.push({ op: 'set', entity: 'item', id: e.id, fields: members.some((m) => m.id === e.id) ? { groupId: null, position: n + 1 } : { position: n + 1 } })
    })
    ops.push({ op: 'delete', entity: 'group', id: group.id })
    this.apply(s.workshop.id, ops)
    return { deleted: group.title || group.id, ungroupedItems: members.map((m) => m.title) }
  }

  // ---------- packing list ----------

  packingList(ref: string) {
    const s = this.state(ref)
    return { workshop: s.workshop.title, lines: this.packingView(s) }
  }

  /** Ticks, venue marks and quantity overrides per line; `add` puts material on the workshop as a whole, `remove` takes such material off again. */
  packingUpdate(ref: string, input: { lines?: PackingLineInput[]; add?: MaterialInput[]; remove?: string[] }) {
    const s = this.state(ref)
    const packing: Record<string, PackingState> = { ...s.workshop.packing }
    // The lines are the ones packing_list shows: placed steps and the workshop's own material (parked steps pack nothing).
    const placed = agendaOrder(s.days, s)
    const known = new Set(workshopPacking(s).map((l) => l.key))
    let materials = s.workshop.materials
    if (input.add?.length) materials = [...materials, ...this.materials(input.add)!]
    for (const label of input.remove ?? []) {
      const key = packingKey(label)
      if (!known.has(key)) throw new BadRequest(`no line "${label}" in the packing list`)
      if (!materials.some((m) => packingKey(m.label) === key)) throw new BadRequest(`"${label}" is material of a step, not of the workshop as a whole: change it on the item`)
      materials = materials.filter((m) => packingKey(m.label) !== key)
      // The line goes only when no placed step needs the material any more; otherwise it stays with its tick.
      if (!placed.some((i) => i.materials.some((m) => packingKey(m.label) === key))) delete packing[key]
    }
    for (const line of input.lines ?? []) {
      const key = packingKey(line.label)
      if (!known.has(key) && !materials.some((m) => packingKey(m.label) === key)) throw new BadRequest(`no line "${line.label}" in the packing list (use add for new material)`)
      const state: PackingState = { ...packing[key] }
      if (line.checked !== undefined) state.checked = line.checked
      if (line.venue !== undefined) state.venue = line.venue
      if (line.qty !== undefined) {
        if (line.qty === null) delete state.qty
        else state.qty = Math.max(0, Math.round(line.qty))
      }
      packing[key] = state
    }
    this.apply(s.workshop.id, [{ op: 'set', entity: 'workshop', id: s.workshop.id, fields: { packing, materials } }])
    return this.packingList(s.workshop.id)
  }

  // ---------- slides (docs/slides.md) ----------

  /** The slide themes: the built-in default, the folders in data/themes that hold a theme.css, and the themes kept as data. */
  themes(): { id: string; name: string }[] {
    return listThemes(this.themesDir, this.repo.listThemes()).map((t) => ({ id: t.id, name: t.name }))
  }

  /** A workshop's theme from the agent's input: null or '' follows the settings, 'default' is the built-in one, any other name must be a theme the server has. */
  private theme(ref: string | null | undefined): string | undefined {
    if (ref === undefined) return undefined
    const name = (ref ?? '').trim().toLowerCase()
    if (!name) return ''
    if (!THEME_NAME.test(name)) throw new BadRequest(`no theme "${ref}"`)
    if (name !== 'default') {
      const themes = this.themes().map((t) => t.id)
      if (!themes.includes(name)) throw new BadRequest(`no theme "${ref}" (${themes.join(', ')})`)
    }
    return name
  }

  private slideView(slide: Slide, n: number, html: boolean) {
    return compact({ n, id: slide.id, layout: slideLayout(slide.html), title: slideTitle(slide.html), text: slideText(slide.html).slice(0, 400), html: html ? slide.html : undefined })
  }

  /**
   * Where slides live: a step of a workshop (workshop + item), or a library entry (entry; for a group entry
   * also the item inside it, by title or number). Writing refuses markers and notes, which have no slides.
   */
  private slideTarget(input: SlideTargetInput, write = false): SlideTarget {
    const check = (kind: ItemKind) => {
      if (write && ZERO_KINDS.includes(kind)) throw new BadRequest('markers and notes have no slides')
    }
    if (input.workshop !== undefined && input.entry !== undefined) throw new BadRequest('give either workshop and item or entry, not both')
    if (input.workshop !== undefined) {
      if (input.item === undefined) throw new BadRequest('give the item of the workshop')
      const s = this.state(input.workshop)
      const item = this.item(s, input.item)
      check(item.kind)
      return { where: { item: item.title || item.id }, slides: item.slides, save: (slides) => this.apply(s.workshop.id, [{ op: 'set', entity: 'item', id: item.id, fields: { slides } }]) }
    }
    if (input.entry === undefined) throw new BadRequest('give a workshop and its item, or a library entry')
    const entry = this.entry(input.entry)
    if (entry.kind === 'item') {
      check(entry.data.kind)
      return { where: { entry: entry.title }, slides: entry.data.slides ?? [], save: (slides) => void this.saveEntry(entry.id, { kind: 'item', title: entry.title, data: { ...entry.data, slides } }) }
    }
    if (input.item === undefined) throw new BadRequest(`"${entry.title}" is a group: give the item inside it, by title or number (${this.memberNames(entry)})`)
    const index = this.member(entry, input.item)
    const content = entry.data.items[index]
    check(content.kind)
    return {
      where: { entry: entry.title, item: content.title || String(index + 1) },
      slides: content.slides ?? [],
      save: (slides) => void this.saveEntry(entry.id, { kind: 'group', title: entry.title, data: { items: entry.data.items.map((c, n) => (n === index ? { ...c, slides } : c)) } }),
    }
  }

  /** The index of a slide given by id or number (1 = first; digits count as a number, since ids never are digits only). */
  private slideIndex(t: SlideTarget, ref: string | number): number {
    const n = typeof ref === 'number' ? ref : /^\d+$/.test(ref) ? Number(ref) : null
    const index = n !== null ? n - 1 : t.slides.findIndex((x) => x.id === ref)
    if (index < 0 || index >= t.slides.length) throw new BadRequest(`no slide "${ref}" (${t.where.entry ? 'the entry' : 'the item'} has ${t.slides.length})`)
    return index
  }

  /** A slide to store from what the agent gave: markup, a copy of a pool slide, or (with `existing`) one of the slides kept, by id or number. */
  private slideFrom(given: SlideGiven, existing?: Slide[]): Slide {
    const kinds = [given.html !== undefined, given.pool !== undefined, given.keep !== undefined].filter(Boolean).length
    if (kinds !== 1 || (given.keep !== undefined && !existing)) throw new BadRequest(existing ? 'give exactly one of html, pool or keep per slide' : 'give exactly one of html (markup) or pool (a pool slide id) per slide')
    if (given.html !== undefined) return { id: newId(), html: normalizeSlideHtml(given.html) }
    if (given.pool !== undefined) {
      const slide = this.repo.getDeckSlide(given.pool)
      if (!slide) throw new BadRequest(`no pool slide "${given.pool}" (pool_search lists ids)`)
      return { id: newId(), html: slide.html }
    }
    const kept = typeof given.keep === 'number' || /^\d+$/.test(String(given.keep)) ? existing![Number(given.keep) - 1] : existing!.find((x) => x.id === given.keep)
    if (!kept) throw new BadRequest(`no slide "${given.keep}" to keep`)
    return kept
  }

  /** The slide format: the rules and every layout with purpose, structure and an example; `layout` narrows it to one. */
  slideFormat(input: { layout?: string } = {}) {
    if (input.layout) {
      const key = input.layout.trim().toLowerCase()
      const layout = SLIDE_LAYOUTS.find((l) => l.layout === key)
      if (!layout) throw new BadRequest(`no layout "${input.layout}" (${SLIDE_LAYOUTS.map((l) => l.layout).join(', ')})`)
      return layout
    }
    return { ...SLIDE_FORMAT, layouts: SLIDE_LAYOUTS }
  }

  /** The slides of a step or library entry: number, id, layout, title and text; the markup only when asked for. */
  slideList(input: SlideTargetInput & { html?: boolean }) {
    const t = this.slideTarget(input)
    return { ...t.where, count: t.slides.length, slides: t.slides.map((x, i) => this.slideView(x, i + 1, !!input.html)) }
  }

  /** One slide with its markup and the pictures it shows: of a step or library entry, or of the pool. */
  slideGet(input: SlideTargetInput & { slide?: string | number; pool?: string }) {
    if (input.pool !== undefined) {
      const slide = this.repo.getDeckSlide(input.pool)
      if (!slide) throw new BadRequest(`no pool slide "${input.pool}" (pool_search lists ids)`)
      return compact({ pool: slide.id, deck: this.repo.listDecks().find((d) => d.id === slide.deckId)?.title, n: slide.position, layout: slideLayout(slide.html), title: slide.caption || slideTitle(slide.html), assets: slideAssets(slide.html), html: slide.html })
    }
    if (input.slide === undefined) throw new BadRequest('give the slide (id or number) or a pool slide id')
    const t = this.slideTarget(input)
    const index = this.slideIndex(t, input.slide)
    return { ...t.where, ...this.slideView(t.slides[index], index + 1, true), assets: slideAssets(t.slides[index].html) }
  }

  /** Replaces the slides with the given list (markup, pool copies, kept slides in a new order). */
  slideSet(input: SlideTargetInput & { slides: SlideGiven[] }) {
    const t = this.slideTarget(input, true)
    if (input.slides.length > MAX_SLIDES) throw new BadRequest(`at most ${MAX_SLIDES} slides`)
    t.save(input.slides.map((g) => this.slideFrom(g, t.slides)))
    return this.slideList(targetOf(input))
  }

  /** Adds one slide (html or pool) or several (slides), by default at the end; answers with the numbers added. */
  slideAdd(input: SlideTargetInput & SlideGiven & { slides?: SlideGiven[]; at?: number }) {
    const t = this.slideTarget(input, true)
    if (input.slides && (input.html !== undefined || input.pool !== undefined)) throw new BadRequest('give one slide (html or pool) or several (slides), not both')
    const given = input.slides ?? [{ html: input.html, pool: input.pool }]
    if (!given.length) throw new BadRequest('nothing to add')
    if (t.slides.length + given.length > MAX_SLIDES) throw new BadRequest(`at most ${MAX_SLIDES} slides (there are ${t.slides.length})`)
    const added = given.map((g) => this.slideFrom(g))
    const at = input.at === undefined ? t.slides.length : Math.min(Math.max(input.at, 0), t.slides.length)
    t.save([...t.slides.slice(0, at), ...added, ...t.slides.slice(at)])
    return { ...this.slideList(targetOf(input)), added: added.map((_, i) => at + i + 1) }
  }

  /** Changes one slide: new markup (the id stays), exact text replacements in the markup (every occurrence), or a new position. */
  slideUpdate(input: SlideTargetInput & { slide: string | number; html?: string; replace?: { find: string; with: string }[]; at?: number }) {
    const t = this.slideTarget(input, true)
    const index = this.slideIndex(t, input.slide)
    if (input.html !== undefined && input.replace !== undefined) throw new BadRequest('give html or replace, not both')
    if (input.html === undefined && input.replace === undefined && input.at === undefined) throw new BadRequest('nothing to change: give html, replace or at')
    let html = t.slides[index].html
    if (input.html !== undefined) html = normalizeSlideHtml(input.html)
    for (const r of input.replace ?? []) {
      if (!r.find) throw new BadRequest('find must not be empty')
      if (!html.includes(r.find)) throw new BadRequest(`"${r.find}" does not occur in slide ${index + 1} (slide_get shows the markup as stored)`)
      html = html.split(r.find).join(r.with)
    }
    if (input.replace) html = normalizeSlideHtml(html)
    const slide: Slide = { id: t.slides[index].id, html }
    const rest = t.slides.filter((_, i) => i !== index)
    const at = input.at === undefined ? index : Math.min(Math.max(input.at, 0), rest.length)
    t.save([...rest.slice(0, at), slide, ...rest.slice(at)])
    return { ...this.slideList(targetOf(input)), updated: this.slideView(slide, at + 1, true) }
  }

  /** Removes one slide (slide) or several (slides), by id or number. */
  slideRemove(input: SlideTargetInput & { slide?: string | number; slides?: (string | number)[] }) {
    const t = this.slideTarget(input, true)
    const refs = [...(input.slides ?? []), ...(input.slide !== undefined ? [input.slide] : [])]
    if (!refs.length) throw new BadRequest('give the slide (id or number) or slides to remove')
    const gone = new Set(refs.map((r) => t.slides[this.slideIndex(t, r)].id))
    t.save(t.slides.filter((x) => !gone.has(x.id)))
    return { ...this.slideList(targetOf(input)), removed: gone.size }
  }

  // ---------- print rules (docs/worksheets.md, stage 0) ----------

  private printingView(s: WorkshopState, i: Item) {
    const w = printWords('en')
    const line = (name: string, id: string, paper?: Paper) => {
      const rule = ruleOf(i, id)
      return rule.mode === 'off' ? [] : [`${name}: ${ruleLabel({ rule, groups: i.groups ?? 1 }, w)}, ${paper ?? rule.paper} ${rule.duplex ? w.twoSided : w.oneSided}`]
    }
    const lines = [
      ...i.attachmentIds.flatMap((id) => {
        const file = s.attachments.find((a) => a.id === id)
        return file && isPrintable(file.name) ? line(file.name, id) : []
      }),
      ...(i.worksheets ?? []).flatMap((ws) => line(`${ws.title} (worksheet)`, ws.id, ws.paper)),
    ]
    return lines.length ? lines : undefined
  }

  /** How many copies of a PDF or worksheet of a step the workshop prints: the rule, and for "group" the step's number of groups. */
  printRuleSet(ref: string, itemRef: string, input: { file: string; mode: PrintMode; count?: number; paper?: Paper; duplex?: boolean; groups?: number }) {
    const s = this.state(ref)
    const item = this.item(s, itemRef)
    const files = item.attachmentIds.map((id) => s.attachments.find((a) => a.id === id)).filter((a) => !!a)
    const wanted = input.file.trim().toLowerCase()
    const sheet = (item.worksheets ?? []).find((w) => w.id === input.file || w.title.toLowerCase() === wanted)
    const file = files.find((a) => a.id === input.file) ?? files.find((a) => a.name.toLowerCase() === wanted)
    if (!file && !sheet) throw new BadRequest(`"${input.file}" is neither a file nor a worksheet of this step (${[...files.map((a) => a.name), ...(item.worksheets ?? []).map((w) => w.title)].join(', ') || 'it has none'})`)
    if (file && !sheet && !isPrintable(file.name)) throw new BadRequest(`only PDFs and worksheets take a print rule ("${file.name}" is not one)`)
    const key = sheet && !file ? sheet.id : file!.id
    const before = ruleOf(item, key)
    const rule = { mode: input.mode, count: input.count ?? before.count, paper: input.paper ?? before.paper, duplex: input.duplex ?? before.duplex }
    // a worksheet's paper is its own
    if (sheet && !file) rule.paper = sheet.paper
    const fields: Partial<Item> = { printRules: withRule(item.printRules ?? {}, key, rule) }
    if (input.groups !== undefined) fields.groups = Math.min(500, Math.max(1, Math.round(input.groups)))
    this.apply(s.workshop.id, [{ op: 'set', entity: 'item', id: item.id, fields }])
    const after = this.repo.loadWorkshop(s.workshop.id)!
    return { item: item.title, printing: this.printingView(after, after.items.find((x) => x.id === item.id)!) ?? [], participants: after.workshop.participants ?? undefined }
  }

  // ---------- worksheets (docs/worksheets.md, stage 2) ----------

  /** Where worksheets live: a unit of a workshop (workshop + item) or of a library entry; only units have them. */
  private sheetTarget(input: SlideTargetInput, write = false): { where: Record<string, string>; sheets: Worksheet[]; save: (sheets: Worksheet[]) => void } {
    const check = (kind: ItemKind) => {
      if (write && kind !== 'block') throw new BadRequest('only units (kind block) have worksheets')
    }
    if (input.workshop !== undefined && input.entry !== undefined) throw new BadRequest('give either workshop and item or entry, not both')
    if (input.workshop !== undefined) {
      if (input.item === undefined) throw new BadRequest('give the item of the workshop')
      const s = this.state(input.workshop)
      const item = this.item(s, input.item)
      check(item.kind)
      return { where: { item: item.title || item.id }, sheets: item.worksheets ?? [], save: (worksheets) => this.apply(s.workshop.id, [{ op: 'set', entity: 'item', id: item.id, fields: { worksheets, ...newRules(item, worksheets) } }]) }
    }
    if (input.entry === undefined) throw new BadRequest('give a workshop and its item, or a library entry')
    const entry = this.entry(input.entry)
    if (entry.kind === 'item') {
      check(entry.data.kind)
      return { where: { entry: entry.title }, sheets: entry.data.worksheets ?? [], save: (worksheets) => void this.saveEntry(entry.id, { kind: 'item', title: entry.title, data: { ...entry.data, worksheets, ...newRules(entry.data, worksheets) } }) }
    }
    if (input.item === undefined) throw new BadRequest(`"${entry.title}" is a group: give the item inside it, by title or number (${this.memberNames(entry)})`)
    const index = this.member(entry, input.item)
    const content = entry.data.items[index]
    check(content.kind)
    return {
      where: { entry: entry.title, item: content.title || String(index + 1) },
      sheets: content.worksheets ?? [],
      save: (worksheets) => void this.saveEntry(entry.id, { kind: 'group', title: entry.title, data: { items: entry.data.items.map((c, n) => (n === index ? { ...c, worksheets, ...newRules(c, worksheets) } : c)) } }),
    }
  }

  private sheetIndex(t: { where: Record<string, string>; sheets: Worksheet[] }, ref: string | number): number {
    const n = typeof ref === 'number' ? ref : /^\d+$/.test(ref) ? Number(ref) : null
    const index = n !== null ? n - 1 : t.sheets.findIndex((x) => x.id === ref || x.title.toLowerCase() === String(ref).trim().toLowerCase())
    if (index < 0 || index >= t.sheets.length) throw new BadRequest(`no worksheet "${ref}" (${t.where.entry ? 'the entry' : 'the item'} has ${t.sheets.length})`)
    return index
  }

  /** The pages of a sheet from what the agent gave: a list of pages, or one source with a section.sheet per page. */
  private sheetPages(input: { pages?: string[]; source?: string }, keep: { id: string }[] = []) {
    if (input.pages !== undefined && input.source !== undefined) throw new BadRequest('give pages or source, not both')
    const raw = input.pages ?? splitPages(input.source ?? '')
    if (!raw.length) throw new BadRequest('a worksheet needs at least one page')
    if (raw.length > MAX_SHEET_PAGES) throw new BadRequest(`at most ${MAX_SHEET_PAGES} pages per worksheet`)
    return raw.map((html, i) => ({ id: keep[i]?.id ?? newId(), html: normalizeSheetHtml(html) }))
  }

  private sheetView(w: Worksheet, n: number, html: boolean) {
    return compact({
      n,
      id: w.id,
      title: w.title,
      paper: w.paper,
      updatedAt: w.updatedAt,
      pages: w.pages.map((p, i) => compact({ n: i + 1, blocks: sheetBlocks(p.html).join(', '), text: html ? undefined : pageText(p.html).slice(0, 300), html: html ? p.html : undefined })),
    })
  }

  /** The worksheet format: its rules and the block catalogue with examples; block narrows it to one block. */
  worksheetFormat(input: { block?: string } = {}) {
    if (input.block) {
      const b = SHEET_BLOCKS.find((x) => x.block === input.block!.trim().toLowerCase())
      if (!b) throw new BadRequest(`no block "${input.block}" (${SHEET_BLOCKS.map((x) => x.block).join(', ')})`)
      return b
    }
    return { ...SHEET_FORMAT, catalogue: SHEET_BLOCKS }
  }

  worksheetList(input: SlideTargetInput & { html?: boolean }) {
    const t = this.sheetTarget(input)
    return { ...t.where, count: t.sheets.length, worksheets: t.sheets.map((w, i) => this.sheetView(w, i + 1, !!input.html)) }
  }

  worksheetGet(input: SlideTargetInput & { sheet: string | number }) {
    const t = this.sheetTarget(input)
    const index = this.sheetIndex(t, input.sheet)
    return { ...t.where, ...this.sheetView(t.sheets[index], index + 1, true), assets: worksheetAssets([t.sheets[index]]) }
  }

  worksheetAdd(input: SlideTargetInput & { title: string; paper?: Paper; pages?: string[]; source?: string; at?: number }) {
    const t = this.sheetTarget(input, true)
    if (t.sheets.length >= MAX_WORKSHEETS) throw new BadRequest(`at most ${MAX_WORKSHEETS} worksheets on a step`)
    const sheet: Worksheet = { id: newId(), title: input.title.trim(), paper: input.paper ?? 'A4', pages: this.sheetPages(input), updatedAt: new Date().toISOString() }
    const at = input.at === undefined ? t.sheets.length : Math.min(Math.max(input.at, 0), t.sheets.length)
    t.save([...t.sheets.slice(0, at), sheet, ...t.sheets.slice(at)])
    return { ...this.worksheetList(targetOf(input)), added: at + 1 }
  }

  /** Changes one sheet: title, paper, all pages (pages or source), one page (page + html), exact replacements in its pages, or its position. */
  worksheetUpdate(input: SlideTargetInput & { sheet: string | number; title?: string; paper?: Paper; pages?: string[]; source?: string; page?: number; html?: string; replace?: { find: string; with: string }[]; at?: number }) {
    const t = this.sheetTarget(input, true)
    const index = this.sheetIndex(t, input.sheet)
    const before = t.sheets[index]
    let pages = before.pages
    const whole = input.pages !== undefined || input.source !== undefined
    if (whole && (input.html !== undefined || input.replace !== undefined)) throw new BadRequest('give pages/source, or page + html, or replace – one of them')
    if (whole) pages = this.sheetPages(input, before.pages)
    if (input.html !== undefined) {
      if (input.page === undefined) throw new BadRequest('give the page (1 = first) the html replaces, or pages/source for all of them')
      if (input.page < 1 || input.page > pages.length + 1 || input.page > MAX_SHEET_PAGES) throw new BadRequest(`no page ${input.page} (the sheet has ${pages.length}; ${pages.length + 1} adds one)`)
      const html = normalizeSheetHtml(input.html)
      pages = input.page === pages.length + 1 ? [...pages, { id: newId(), html }] : pages.map((p, i) => (i === input.page! - 1 ? { ...p, html } : p))
    }
    for (const r of input.replace ?? []) {
      if (!r.find) throw new BadRequest('find must not be empty')
      if (!pages.some((p) => p.html.includes(r.find))) throw new BadRequest(`"${r.find}" does not occur in the sheet (worksheet_get shows the markup as stored)`)
      pages = pages.map((p) => ({ ...p, html: normalizeSheetHtml(p.html.split(r.find).join(r.with)) }))
    }
    const changed = whole || input.html !== undefined || !!input.replace?.length || input.title !== undefined || input.paper !== undefined
    if (!changed && input.at === undefined) throw new BadRequest('nothing to change: give title, paper, pages, source, page + html, replace or at')
    const sheet: Worksheet = { ...before, title: input.title?.trim() || before.title, paper: input.paper ?? before.paper, pages, updatedAt: changed ? new Date().toISOString() : before.updatedAt }
    const rest = t.sheets.filter((_, i) => i !== index)
    const at = input.at === undefined ? index : Math.min(Math.max(input.at, 0), rest.length)
    t.save([...rest.slice(0, at), sheet, ...rest.slice(at)])
    return { ...this.worksheetList(targetOf(input)), updated: this.sheetView(sheet, at + 1, true) }
  }

  worksheetRemove(input: SlideTargetInput & { sheet?: string | number; sheets?: (string | number)[] }) {
    const t = this.sheetTarget(input, true)
    const refs = [...(input.sheets ?? []), ...(input.sheet !== undefined ? [input.sheet] : [])]
    if (!refs.length) throw new BadRequest('give the worksheet (id, title or number) or worksheets to remove')
    const gone = new Set(refs.map((r) => t.sheets[this.sheetIndex(t, r)].id))
    t.save(t.sheets.filter((x) => !gone.has(x.id)))
    return { ...this.worksheetList(targetOf(input)), removed: gone.size }
  }

  // ---------- reading texts (src/domain/readings.ts) ----------

  /** Where reading texts live: a unit of a workshop (workshop + item) or of a library entry; only units have them. */
  private readingTarget(input: SlideTargetInput, write = false): { where: Record<string, string>; readings: Reading[]; save: (readings: Reading[]) => void } {
    const check = (kind: ItemKind) => {
      if (write && kind !== 'block') throw new BadRequest('only units (kind block) have reading texts')
    }
    if (input.workshop !== undefined && input.entry !== undefined) throw new BadRequest('give either workshop and item or entry, not both')
    if (input.workshop !== undefined) {
      if (input.item === undefined) throw new BadRequest('give the item of the workshop')
      const s = this.state(input.workshop)
      const item = this.item(s, input.item)
      check(item.kind)
      return { where: { item: item.title || item.id }, readings: item.readings ?? [], save: (readings) => this.apply(s.workshop.id, [{ op: 'set', entity: 'item', id: item.id, fields: { readings } }]) }
    }
    if (input.entry === undefined) throw new BadRequest('give a workshop and its item, or a library entry')
    const entry = this.entry(input.entry)
    if (entry.kind === 'item') {
      check(entry.data.kind)
      return { where: { entry: entry.title }, readings: entry.data.readings ?? [], save: (readings) => void this.saveEntry(entry.id, { kind: 'item', title: entry.title, data: { ...entry.data, readings } }) }
    }
    if (input.item === undefined) throw new BadRequest(`"${entry.title}" is a group: give the item inside it, by title or number (${this.memberNames(entry)})`)
    const index = this.member(entry, input.item)
    const content = entry.data.items[index]
    check(content.kind)
    return {
      where: { entry: entry.title, item: content.title || String(index + 1) },
      readings: content.readings ?? [],
      save: (readings) => void this.saveEntry(entry.id, { kind: 'group', title: entry.title, data: { items: entry.data.items.map((c, n) => (n === index ? { ...c, readings } : c)) } }),
    }
  }

  /** The index of a reading given by id, title or number (1 = first). */
  private readingIndex(t: { where: Record<string, string>; readings: Reading[] }, ref: string | number): number {
    const n = typeof ref === 'number' ? ref : /^\d+$/.test(ref) ? Number(ref) : null
    const index = n !== null ? n - 1 : t.readings.findIndex((x) => x.id === ref || x.title.toLowerCase() === String(ref).trim().toLowerCase())
    if (index < 0 || index >= t.readings.length) throw new BadRequest(`no reading text "${ref}" (${t.where.entry ? 'the entry' : 'the item'} has ${t.readings.length})`)
    return index
  }

  /** A reading's title as it is stored: trimmed, not empty, within the limit. */
  private readingTitle(title: string): string {
    const trimmed = title.trim()
    if (!trimmed) throw new BadRequest('a reading text needs a title')
    if (trimmed.length > MAX_READING_TITLE) throw new BadRequest(`the title of a reading text has at most ${MAX_READING_TITLE} characters (this one has ${trimmed.length})`)
    return trimmed
  }

  /** A reading's text as it is stored: Markdown as given, with plain line ends; it has to say something. */
  private readingText(text: string): string {
    const plain = text.replace(/\r\n?/g, '\n')
    if (!plain.trim()) throw new BadRequest('a reading text needs its text (Markdown as in the notes)')
    if (plain.length > MAX_READING_TEXT) throw new BadRequest(`a reading text has at most ${MAX_READING_TEXT} characters (this one has ${plain.length}): split it into several`)
    return plain
  }

  /** A reading in a list: its length and first lines; `full` gives the whole text instead. */
  private readingView(r: Reading, n: number, full: boolean) {
    return compact({ n, id: r.id, title: r.title, updatedAt: r.updatedAt, length: r.text.length, firstLines: full ? undefined : firstLines(r.text), text: full ? r.text : undefined })
  }

  /** The reading texts of a unit or library entry: number, id, title, length and first lines. */
  readingList(input: SlideTargetInput) {
    const t = this.readingTarget(input)
    return { ...t.where, count: t.readings.length, readings: t.readings.map((r, i) => this.readingView(r, i + 1, false)) }
  }

  /** One reading text in full. */
  readingGet(input: SlideTargetInput & { reading: string | number }) {
    const t = this.readingTarget(input)
    const index = this.readingIndex(t, input.reading)
    return { ...t.where, ...this.readingView(t.readings[index], index + 1, true) }
  }

  /** Adds a reading text at the end; answers with its id and the list. */
  readingAdd(input: SlideTargetInput & { title: string; text: string }) {
    const t = this.readingTarget(input, true)
    if (t.readings.length >= MAX_READINGS) throw new BadRequest(`at most ${MAX_READINGS} reading texts on a step`)
    const reading: Reading = { id: newId(), title: this.readingTitle(input.title), text: this.readingText(input.text), updatedAt: new Date().toISOString() }
    t.save([...t.readings, reading])
    return { ...this.readingList(targetOf(input)), added: t.readings.length + 1, id: reading.id }
  }

  /** Changes one reading text: its title, its whole text, or exact pieces of the text (replace, every occurrence). Its date changes with it. */
  readingUpdate(input: SlideTargetInput & { reading: string | number; title?: string; text?: string; replace?: { find: string; with: string }[] }) {
    const t = this.readingTarget(input, true)
    const index = this.readingIndex(t, input.reading)
    const before = t.readings[index]
    if (input.text !== undefined && input.replace !== undefined) throw new BadRequest('give text (the whole text) or replace (pieces of it), not both')
    if (input.title === undefined && input.text === undefined && !input.replace?.length) throw new BadRequest('nothing to change: give title, text or replace')
    let text = input.text === undefined ? before.text : input.text
    for (const r of input.replace ?? []) {
      if (!r.find) throw new BadRequest('find must not be empty')
      if (!text.includes(r.find)) throw new BadRequest(`"${r.find}" does not occur in the text (reading_get shows it as stored)`)
      text = text.split(r.find).join(r.with)
    }
    const reading: Reading = { ...before, title: input.title === undefined ? before.title : this.readingTitle(input.title), text: text === before.text ? before.text : this.readingText(text), updatedAt: new Date().toISOString() }
    t.save(t.readings.map((r, i) => (i === index ? reading : r)))
    return { ...this.readingList(targetOf(input)), updated: this.readingView(reading, index + 1, true) }
  }

  readingRemove(input: SlideTargetInput & { reading?: string | number; readings?: (string | number)[] }) {
    const t = this.readingTarget(input, true)
    const refs = [...(input.readings ?? []), ...(input.reading !== undefined ? [input.reading] : [])]
    if (!refs.length) throw new BadRequest('give the reading text (id, title or number) or reading texts to remove')
    const gone = new Set(refs.map((r) => t.readings[this.readingIndex(t, r)].id))
    t.save(t.readings.filter((x) => !gone.has(x.id)))
    return { ...this.readingList(targetOf(input)), removed: gone.size }
  }

  /** The decks of the pool, and the slides whose deck, caption or text match every word of the query (all of them without one), at most 60. */
  poolSearch(input: { query?: string; deck?: string; layout?: string } = {}) {
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    const deckRef = input.deck?.trim()
    const deck = deckRef?.toLowerCase()
    const layout = input.layout?.trim().toLowerCase()
    const hits = this.repo.listDeckSlides().filter((x) => {
      if (deck && x.deckId !== deckRef && !x.deck.toLowerCase().includes(deck)) return false
      if (layout && slideLayout(x.html) !== layout) return false
      const text = `${x.deck} ${x.caption} ${slideText(x.html)}`.toLowerCase()
      return words.every((w) => text.includes(w))
    })
    return {
      decks: this.repo.listDecks().map((d) => compact({ id: d.id, title: d.title, slides: d.slides, theme: d.theme })),
      total: hits.length,
      slides: hits.slice(0, 60).map((x) => ({ id: x.id, deck: x.deck, n: x.position, layout: slideLayout(x.html), title: x.caption || slideTitle(x.html), text: slideText(x.html).slice(0, 200) })),
    }
  }

  /**
   * The pool of a theme (the settings' default without one), by kind, each entry with its tags: photos for the places
   * that crop a picture, illustrations for those that show it whole, icons for cards (src/domain/pool.ts). `pictures`
   * are the photos, under the name the list had before there were illustrations. `kind` answers with that list alone,
   * `query` with the entries whose tags begin with every word of it, as the picker finds them; the answer then says how
   * many the pool holds in all.
   */
  themePool(ref?: string, filter: { kind?: PoolKind; query?: string } = {}) {
    const theme = this.theme(ref) ?? this.repo.getSettings().theme ?? ''
    const id = theme || 'default'
    const pool = this.repo.listPool(id)
    if (filter.kind !== undefined && !POOL_KINDS.includes(filter.kind)) throw new BadRequest(`kind is one of ${POOL_KINDS.join(', ')}`)
    const query = filter.query?.trim() ?? ''
    const list = { picture: 'pictures', illustration: 'illustrations', icon: 'icons' } as const
    const all = (kind: PoolKind) => pool.filter((e) => e.kind === kind)
    const out: Record<string, unknown> = { theme: id }
    // a pool can hold hundreds of entries: a kind narrows the answer to one list, a query to what its tags answer
    for (const kind of filter.kind ? [filter.kind] : POOL_KINDS) out[list[kind]] = all(kind).filter((e) => !query || matchesTags(e, query)).map((e) => ({ asset: e.hash, tags: e.tags }))
    // narrowed: how much the pool holds of each kind, so nothing found is told from nothing there
    if (filter.kind || query) out.total = { pictures: all('picture').length, illustrations: all('illustration').length, icons: all('icon').length }
    return out
  }

  /** What a theme says about its title slides, as the app reads it from the list of themes (a folder theme offers the column and no picture). */
  private themeInfo(id: string): ThemeInfo | undefined {
    return listThemes(this.themesDir, this.repo.listThemes()).find((t) => t.id === id)
  }

  /** The deck of a workshop as it would be shown: generated slides and the items' own, in order; agenda and break slides can be left out and the groups' divider slides put in, as in the app. */
  deckOutline(ref: string, options: { agenda?: boolean; breaks?: boolean; groups?: boolean } = {}) {
    const s = this.state(ref)
    const labels = { untitled: 'Workshop', day: (n: number) => `Tag ${n}`, agenda: 'Agenda', breakTitle: 'Pause', until: (t: string) => `bis ${t}`, minutes: (n: number) => `${n} Minuten`, date: (d: string) => d }
    const theme = s.workshop.theme || this.repo.getSettings().theme || 'default'
    const info = this.themeInfo(theme)
    const deck = deckOf(s, labels, { ...DECK_DEFAULTS, ...compact(options) }, deckPoolOf(this.repo.listPool(theme), info), titleOfTheme(info))
    return {
      theme,
      slides: deck.length,
      deck: deck.map((d, i) => compact({ n: i + 1, generated: d.generated, item: d.itemId ? s.items.find((x) => x.id === d.itemId)?.title : undefined, title: d.generated ? d.caption : slideTitle(d.html), layout: slideLayout(d.html) })),
    }
  }

  // ---------- library ----------

  /** A library entry by id (one row), else by title (the whole list). */
  private entry(ref: string): LibraryEntry {
    return this.repo.getLibraryEntry(ref) ?? this.byTitle(this.repo.listLibrary(), ref, 'library entry')
  }

  /** The index of an item inside a group entry, by title or number (1 = first). */
  private member(entry: GroupEntry, ref: string | number): number {
    const members = entry.data.items.map((c, n) => ({ id: String(n + 1), title: c.title }))
    return Number(this.byTitle(members, String(ref), 'item of the entry').id) - 1
  }

  private memberNames(entry: GroupEntry): string {
    return entry.data.items.map((c, n) => `${n + 1} ${c.title}`).join(', ')
  }

  /** Validates like the app's library editor (field limits, link schemes) and stores; answers with the entry in full. */
  private saveEntry(id: string | null, entry: LibraryEntryInput) {
    const saved = this.repo.saveLibraryEntry(id, validateLibraryEntry(entry))
    if (!saved) throw new BadRequest('no such library entry')
    // Items taken out of a group take their files with them.
    const gone = this.repo.pruneLibraryAttachments(saved.id)
    removeFiles(this.filesDir, gone)
    return this.libraryView(gone.length ? this.repo.getLibraryEntry(saved.id)! : saved, true)
  }

  /** A workshop's copies of an entry's files, which the open windows learn about: library attachment id → the copy's id. */
  private copyFiles(entry: LibraryEntry, workshopId: string): Record<string, string> {
    const copies = copyEntryFiles(this.repo, this.filesDir, entry, workshopId, this.budget)
    if (copies === 'quota') throw new BadRequest('the files of this entry do not fit the workshop: its files may take up 500 MB together')
    if (copies === 'storage_full') throw new StorageFull()
    for (const attachment of Object.values(copies)) this.hub?.publish(workshopId, { type: 'attachment', attachment })
    return Object.fromEntries(Object.entries(copies).map(([from, a]) => [from, a.id]))
  }

  /** A workshop's item as a new entry's content: its file list names the workshop's attachments, and the entry gets copies. */
  private saveCopy(entry: Pick<LibraryEntry, 'kind' | 'title' | 'data'>) {
    const { entry: stored, files } = copyToLibrary(this.repo, this.filesDir, validateLibraryEntry(entry), this.budget)
    return this.libraryView(this.repo.saveLibraryEntry(null, stored, files)!, true)
  }

  libraryList() {
    return this.repo.listLibrary().map((e) => this.libraryView(e))
  }

  /** One entry in full (notes, colour, the slides, the reading texts by title), to read before changing it. */
  libraryGet(ref: string) {
    return this.libraryView(this.entry(ref), true)
  }

  /** A new entry from the agent's fields: a single item, or with `items` a group with those items in order. */
  libraryCreate(input: LibraryItemInput & { items?: LibraryItemInput[]; tags?: string[] }) {
    const title = input.title.trim()
    if (!title) throw new BadRequest('title must not be empty')
    if (input.items) {
      if (this.hasContent(input)) throw new BadRequest('a group entry takes its fields per item: put them into items')
      if (!input.items.length) throw new BadRequest('a group entry needs at least one item')
      return this.saveEntry(null, { kind: 'group', title, tags: input.tags, data: { items: input.items.map((i) => this.newContent(i)) } })
    }
    return this.saveEntry(null, { kind: 'item', title, tags: input.tags, data: this.newContent({ ...input, title }) })
  }

  /**
   * Changes an entry; copies placed in workshops stay as they are. An item entry: title and fields change its item
   * (entry and item share the title, as in the app's editor). A group entry: title alone renames the heading; with
   * `item` the title and fields change that item and `at` moves it; `addItems` adds (at `addAt`, default the end),
   * `removeItems` takes items out. Items are named as the entry was before the call (title or number); the positions
   * `at` and `addAt` count in the list after `removeItems` (`at` without the moved item itself). An item cannot be
   * changed and removed in one call.
   */
  libraryUpdate(ref: string, input: ItemInput & { item?: string | number; at?: number; addItems?: LibraryItemInput[]; addAt?: number; removeItems?: (string | number)[]; tags?: string[]; addTags?: string[]; removeTags?: string[] }) {
    const entry = this.entry(ref)
    const title = input.title?.trim()
    if (title !== undefined && !title) throw new BadRequest('title must not be empty')
    // tags replaces the entry's tags; addTags and removeTags change the ones it has. Without any of them they stay.
    const tags = input.tags || input.addTags || input.removeTags ? changeTags(input.tags ?? entry.tags, input.addTags, input.removeTags) : undefined
    if (entry.kind === 'item') {
      if (input.item !== undefined || input.at !== undefined || input.addItems || input.removeItems) throw new BadRequest(`"${entry.title}" is a single item, not a group: leave item, at, addItems and removeItems out`)
      return this.saveEntry(entry.id, { kind: 'item', title: title ?? entry.title, tags, data: { ...entry.data, ...this.contentFields({ ...input, title }, entry.data) } })
    }
    const index = input.item === undefined ? null : this.member(entry, input.item)
    if (index === null && (this.hasContent(input) || input.at !== undefined)) throw new BadRequest(`"${entry.title}" is a group: give the item inside it whose fields change, by title or number (${this.memberNames(entry)})`)
    const removed = new Set((input.removeItems ?? []).map((r) => this.member(entry, r)))
    if (index !== null && removed.has(index)) throw new BadRequest(`"${entry.data.items[index].title || index + 1}" is both changed (item) and removed (removeItems): leave one out`)
    const edited = index === null ? null : { ...entry.data.items[index], ...this.contentFields({ ...input, title }, entry.data.items[index]) }
    let items = entry.data.items.map((c, n) => (n === index ? edited! : c)).filter((_, n) => !removed.has(n))
    if (edited && input.at !== undefined) {
      items = items.filter((c) => c !== edited)
      items.splice(Math.min(Math.max(0, input.at), items.length), 0, edited)
    }
    const added = (input.addItems ?? []).map((i) => this.newContent(i))
    items.splice(Math.min(Math.max(0, input.addAt ?? items.length), items.length), 0, ...added)
    if (!items.length) throw new BadRequest('a group entry needs at least one item; to drop the entry use library_delete')
    return this.saveEntry(entry.id, { kind: 'group', title: index === null && title !== undefined ? title : entry.title, tags, data: { items } })
  }

  /** Puts an entry into the trash, where the owner can bring it back for TRASH_DAYS days; copies placed in workshops stay. */
  libraryDelete(ref: string) {
    const entry = this.entry(ref)
    this.repo.trashLibraryEntry(entry.id)
    return { deleted: entry.title, kind: entry.kind, note: `In the trash for ${TRASH_DAYS} days; the owner can restore it in the app.` }
  }

  private content(i: Item | ItemContent): ItemContent {
    return { kind: i.kind, title: i.title, description: i.description, duration: i.duration, goal: i.goal, method: i.method, lead: i.lead, notes: i.notes, materials: i.materials.map((m) => ({ ...m, id: newId() })), attachmentIds: i.attachmentIds, slides: (i.slides ?? []).map((s) => ({ ...s, id: newId() })), readings: newReadings(i.readings, newId), ...copyPrinted(i, (id) => id, newId), categoryId: i.categoryId, color: i.color }
  }

  /** Saves an item, or a group with its items, of a workshop to the library: a copy, its files too. */
  librarySave(ref: string, input: { item?: string; group?: string; title?: string }) {
    const s = this.state(ref)
    if (input.item) {
      const item = this.item(s, input.item)
      return this.saveCopy({ kind: 'item', title: (input.title ?? item.title).trim() || item.title, data: this.content(item) })
    }
    if (input.group) {
      const group = this.group(s, input.group)
      const items = membersOf(s.items, group.id)
      if (!items.length) throw new BadRequest('the group has no items')
      return this.saveCopy({ kind: 'group', title: (input.title ?? group.title).trim() || group.title, data: { items: items.map((i) => this.content(i)) } })
    }
    throw new BadRequest('give an item or a group to save')
  }

  /** Inserts a copy of a library entry into a day (or the parking lot). */
  libraryInsert(ref: string, entryRef: string, dayRef: DayRef, where: Placement = {}) {
    const entry = this.entry(entryRef)
    const s = this.state(ref)
    const day = this.day(s, dayRef)
    const dayId = day?.id ?? null
    const copyOf = (c: ItemContent, files: Record<string, string>) => {
      const content = this.content(c)
      // the sheets' rules are keyed by their new ids already; the files' follow their copies
      const sheets = new Set(content.worksheets.map((w) => w.id))
      return { ...content, attachmentIds: c.attachmentIds.flatMap((id) => (files[id] ? [files[id]] : [])), printRules: mapRules(content.printRules, (id) => files[id] ?? (sheets.has(id) ? id : undefined)) }
    }
    if (entry.kind === 'item') {
      const { position, ops } = this.place(s, dayId, null, 'new', where)
      const files = this.copyFiles(entry, s.workshop.id)
      const record: Item = { ...this.newItem(s.workshop.id, dayId, null, position, {}), ...copyOf(entry.data, files) }
      this.applyOrDrop(s.workshop.id, [...ops, { op: 'create', entity: 'item', record }], files)
      return this.itemsResult(this.repo.loadWorkshop(s.workshop.id)!, [record.id], dayId)
    }
    const groupId = newId()
    const { position, ops } = this.place(s, dayId, null, groupId, where)
    ops.push({ op: 'create', entity: 'group', record: { id: groupId, workshopId: s.workshop.id, dayId, position, title: entry.title } })
    const ids: string[] = []
    const files = this.copyFiles(entry, s.workshop.id)
    entry.data.items.forEach((c, n) => {
      const record: Item = { ...this.newItem(s.workshop.id, dayId, groupId, n + 1, {}), ...copyOf(c, files) }
      ids.push(record.id)
      ops.push({ op: 'create', entity: 'item', record })
    })
    this.applyOrDrop(s.workshop.id, ops, files)
    return this.itemsResult(this.repo.loadWorkshop(s.workshop.id)!, ids, dayId)
  }

  /** Stores the items a library entry becomes; when that fails, the copies of its files made for them go again, so none is left without a step. */
  private applyOrDrop(workshopId: string, ops: Op[], files: Record<string, string>) {
    try {
      this.apply(workshopId, ops)
    } catch (err) {
      for (const id of Object.values(files)) {
        if (!this.repo.deleteAttachment(id)) continue
        removeFiles(this.filesDir, [id])
        this.hub?.publish(workshopId, { type: 'attachment-deleted', id })
      }
      throw err
    }
  }

  // ---------- settings ----------

  settingsGet() {
    const settings = this.repo.getSettings()
    return {
      categories: settings.categories.map((c) => ({ id: c.id, name: c.name.trim() || c.id, color: c.color })),
      dayStart: formatTime(settings.dayStart),
      dayEnd: settings.dayEnd === null ? null : formatTime(settings.dayEnd),
      theme: settings.theme || 'default',
      themes: this.themes(),
      kinds: { block: 'a step with a duration (≥ 5 min)', break: 'a pause', marker: 'a point in time without duration ("Participants arrive", "End")', note: 'a cue in the flow of the agenda, no duration' },
    }
  }
}
