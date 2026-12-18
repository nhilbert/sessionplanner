import type { Day, Group, Item, Workshop, WorkshopState } from './types.ts'

/**
 * Changes travel as small operations (docs/concept.md, section 7): set some fields of a record, create a
 * record, delete one. The browser applies them at once and sends them; the server stores them and passes
 * them on to every other open window. Per field, the later change wins.
 */

export const WORKSHOP_FIELDS = ['title', 'client', 'location', 'goal', 'notes', 'packing', 'materials', 'archived', 'theme', 'pictures', 'variants', 'participants'] as const
export const DAY_FIELDS = ['position', 'date', 'startMin', 'endMin', 'title'] as const
export const GROUP_FIELDS = ['dayId', 'position', 'title'] as const
export const ITEM_FIELDS = [
  'dayId',
  'position',
  'groupId',
  'kind',
  'title',
  'description',
  'duration',
  'fixedStart',
  'goal',
  'method',
  'lead',
  'notes',
  'materials',
  'attachmentIds',
  'printRules',
  'groups',
  'slides',
  'worksheets',
  'readings',
  'categoryId',
  'color',
] as const

export type WorkshopFields = Pick<Workshop, (typeof WORKSHOP_FIELDS)[number]>
export type DayFields = Pick<Day, (typeof DAY_FIELDS)[number]>
export type GroupFields = Pick<Group, (typeof GROUP_FIELDS)[number]>
export type ItemFields = Pick<Item, (typeof ITEM_FIELDS)[number]>

export type Op =
  | { op: 'set'; entity: 'workshop'; id: string; fields: Partial<WorkshopFields> }
  | { op: 'set'; entity: 'day'; id: string; fields: Partial<DayFields> }
  | { op: 'set'; entity: 'group'; id: string; fields: Partial<GroupFields> }
  | { op: 'set'; entity: 'item'; id: string; fields: Partial<ItemFields> }
  | { op: 'create'; entity: 'day'; record: Day }
  | { op: 'create'; entity: 'group'; record: Group }
  | { op: 'create'; entity: 'item'; record: Item }
  | { op: 'delete'; entity: 'day' | 'group' | 'item'; id: string }

/** Pushed to open windows (GET /api/workshops/:id/events). */
export type ServerEvent = (
  | { type: 'ops'; clientId: string; ops: Op[] }
  | { type: 'attachment'; attachment: import('./types.ts').Attachment }
  | { type: 'attachment-deleted'; id: string }
  | { type: 'workshop-deleted' }
  /** Guests were added, changed or removed: open guest streams check their access again. */
  | { type: 'members-changed' }
  /** For guests who see the workshop without notes: something changed, load it again. */
  | { type: 'changed' }
  /** For guests: their access to this workshop has ended. */
  | { type: 'revoked' }
  /** The slide a presentation of this workshop shows now, for every window that presents or leads it (docs/slides.md). */
  | ({ type: 'present' } & PresentPosition)
  /** The live times of the presentation (src/domain/live.ts), all of them, whenever one changes. */
  | { type: 'live'; times: import('./live.ts').LiveTimes }
) & {
  /** The revision of the workshop once this happened, on the live stream: what puts it in order with a snapshot. */
  revision?: number
}

/**
 * Where a presentation stands: the deck key of the slide, its number as fallback, the tag of the window that moved it,
 * and the stage of the slide's build that shows (docs/slide-builds.md; none or 0: the slide as it comes on).
 */
export interface PresentPosition {
  key: string
  n: number
  tag: string
  stage?: number
  /** The deck options the presentation runs with (src/slides/presentedOptions.ts): every window builds the same deck from them. */
  deck?: import('./deck.ts').DeckOptions
}

const pick = <T extends object, K extends keyof T>(record: T, keys: K[]): Pick<T, K> => {
  const out = {} as Pick<T, K>
  for (const k of keys) out[k] = record[k]
  return out
}

/** Applies operations to a state; unknown ids are skipped (someone else deleted the record meanwhile). */
export function applyOps(state: WorkshopState, ops: Op[]): WorkshopState {
  let { workshop, days, groups, items } = state
  for (const o of ops) {
    if (o.op === 'set') {
      if (o.entity === 'workshop') {
        if (o.id === workshop.id) workshop = { ...workshop, ...o.fields }
      } else if (o.entity === 'day') days = days.map((d) => (d.id === o.id ? { ...d, ...o.fields } : d))
      else if (o.entity === 'group') groups = groups.map((g) => (g.id === o.id ? { ...g, ...o.fields } : g))
      else items = items.map((i) => (i.id === o.id ? { ...i, ...o.fields } : i))
    } else if (o.op === 'create') {
      if (o.entity === 'day') days = [...days.filter((d) => d.id !== o.record.id), o.record]
      else if (o.entity === 'group') groups = [...groups.filter((g) => g.id !== o.record.id), o.record]
      else items = [...items.filter((i) => i.id !== o.record.id), o.record]
    } else if (o.entity === 'day') days = days.filter((d) => d.id !== o.id)
    else if (o.entity === 'group') groups = groups.filter((g) => g.id !== o.id)
    else items = items.filter((i) => i.id !== o.id)
  }
  return { ...state, workshop, days, groups, items }
}

/** Operations that undo `ops` when applied after them. */
/**
 * The pictures a change names: anywhere in what it writes, as the check of what a workshop shows reads the stored text,
 * in capitals too; and those chosen for generated slides.
 */
export function picturesIn(ops: Op[]): string[] {
  const hashes = new Set<string>()
  for (const o of ops) {
    if (o.op === 'delete') continue
    const written = o.op === 'set' ? o.fields : o.record
    for (const m of JSON.stringify(written).matchAll(/asset:([0-9a-f]{64})/gi)) hashes.add(m[1].toLowerCase())
    for (const hash of Object.values((written as Partial<Workshop>).pictures ?? {})) hashes.add(hash)
  }
  return [...hashes]
}

export function inverseOps(state: WorkshopState, ops: Op[]): Op[] {
  const inverse: Op[] = []
  let current = state
  for (const o of ops) {
    const inv = inverseOf(current, o)
    if (inv) inverse.unshift(inv)
    current = applyOps(current, [o])
  }
  return inverse
}

function inverseOf(state: WorkshopState, o: Op): Op | null {
  if (o.op === 'create') return { op: 'delete', entity: o.entity, id: o.record.id }
  if (o.op === 'delete') {
    if (o.entity === 'day') {
      const day = state.days.find((d) => d.id === o.id)
      return day ? { op: 'create', entity: 'day', record: day } : null
    }
    if (o.entity === 'group') {
      const group = state.groups.find((g) => g.id === o.id)
      return group ? { op: 'create', entity: 'group', record: group } : null
    }
    const item = state.items.find((i) => i.id === o.id)
    return item ? { op: 'create', entity: 'item', record: item } : null
  }
  if (o.entity === 'workshop') return { op: 'set', entity: 'workshop', id: o.id, fields: pick(state.workshop, Object.keys(o.fields) as (keyof WorkshopFields)[]) }
  if (o.entity === 'day') {
    const day = state.days.find((d) => d.id === o.id)
    return day ? { op: 'set', entity: 'day', id: o.id, fields: pick(day, Object.keys(o.fields) as (keyof DayFields)[]) } : null
  }
  if (o.entity === 'group') {
    const group = state.groups.find((g) => g.id === o.id)
    return group ? { op: 'set', entity: 'group', id: o.id, fields: pick(group, Object.keys(o.fields) as (keyof GroupFields)[]) } : null
  }
  const item = state.items.find((i) => i.id === o.id)
  return item ? { op: 'set', entity: 'item', id: o.id, fields: pick(item, Object.keys(o.fields) as (keyof ItemFields)[]) } : null
}

export const newId = (): string => crypto.randomUUID()
