import type { TitleVariant } from './titleVariants.ts'

export type Locale = 'de' | 'en'

export type ItemKind = 'block' | 'break' | 'marker' | 'note'

/** Kinds that take no time on the timeline (docs/concept.md, section 2). */
export const ZERO_KINDS: readonly ItemKind[] = ['marker', 'note']

/** Muted palette keys (src/index.css, --c-*); stored as keys so light and dark mode each get their shade. */
export const PALETTE = ['slate', 'sage', 'ochre', 'plum', 'clay', 'moss', 'dusk', 'sand', 'neutral'] as const
export type PaletteKey = (typeof PALETTE)[number]

/** A method category with its colour. An empty name shows the translated default (categories.<id>). */
export interface Category {
  id: string
  name: string
  color: PaletteKey
}

export const DEFAULT_CATEGORIES: Category[] = [
  { id: 'input', name: '', color: 'slate' },
  { id: 'exercise', name: '', color: 'sage' },
  { id: 'discussion', name: '', color: 'ochre' },
  { id: 'reflection', name: '', color: 'plum' },
  { id: 'energizer', name: '', color: 'clay' },
  { id: 'organisation', name: '', color: 'neutral' },
]

export interface Settings {
  categories: Category[]
  /** The slide theme of new workshops (docs/slides.md); '' = the built-in default. */
  theme: string
  /** Start and target end of new days, minutes after midnight. */
  dayStart: number
  dayEnd: number | null
  /** Set by the server when a logo is uploaded (GET /api/settings/logo). */
  logo: { mime: string; updatedAt: string } | null
}

export const DEFAULT_SETTINGS: Settings = { categories: DEFAULT_CATEGORIES, theme: '', dayStart: 540, dayEnd: 1020, logo: null }

export interface Material {
  id: string
  label: string
  qty: number
  link?: string
}

/** Per packing-list line (key = normalised label): ticked off, at the venue, overridden quantity. */
export interface PackingState {
  checked?: boolean
  venue?: boolean
  qty?: number
}

export interface Workshop {
  id: string
  title: string
  client: string
  location: string
  goal: string
  notes: string
  timezone: string
  /** Slide theme (a folder in data/themes); '' = the settings' default. */
  theme: string
  packing: Record<string, PackingState>
  /** Material for the workshop as a whole, not tied to an item (added in the packing list). */
  materials: Material[]
  /** Pictures chosen by hand for generated slides: the slide's key (title:<day>, agenda:<day>:<page>, break:<item>) → asset hash; the others take the pool's pictures in turn. */
  pictures: Record<string, string>
  /** The variant chosen by hand for a generated title slide (src/domain/titleVariants.ts): the slide's key (title:<day>) → variant; the others take their theme's. */
  variants: Record<string, TitleVariant>
  /** How many take part, for the print rule "per person" (docs/worksheets.md); null = not known yet. */
  participants: number | null
  archived: boolean
  createdAt: string
  updatedAt: string
}

export interface Day {
  id: string
  workshopId: string
  position: number
  /** YYYY-MM-DD */
  date: string
  /** Minutes after midnight in the workshop's time zone. */
  startMin: number
  endMin: number | null
  /** What the day is about, in a few words; '' = none. Shown under the date, in the planner and on the printouts, where the workshop has several days. */
  title: string
}

/** A heading over consecutive items (a topic or sub-session). */
export interface Group {
  id: string
  workshopId: string
  /** null = parking lot */
  dayId: string | null
  /** Shared with the ungrouped items of the same day. */
  position: number
  title: string
}

export interface Item {
  id: string
  workshopId: string
  /** null = parking lot; members of a group have their group's day. */
  dayId: string | null
  /** Among the day's groups and ungrouped items, or within the group when groupId is set. */
  position: number
  groupId: string | null
  kind: ItemKind
  title: string
  description: string
  /** Minutes; always 0 for markers and notes. */
  duration: number
  /** Minutes after midnight, or null when the item flows. */
  fixedStart: number | null
  goal: string
  method: string
  lead: string
  notes: string
  materials: Material[]
  attachmentIds: string[]
  /** How many copies of each linked file to print, keyed by the attachment's id; a file without one prints nothing (docs/worksheets.md). */
  printRules: Record<string, PrintRule>
  /** The number of groups that work on this step, for the print rule "per group"; 1 unless set by hand. */
  groups: number
  /** Slides shown for this step, in order (docs/slides.md). */
  slides: Slide[]
  /** Worksheets and handouts of this step, in order (docs/worksheets.md). */
  worksheets: Worksheet[]
  /** Reading texts of this step, in order: flowing text for the participants (src/domain/readings.ts). */
  readings: Reading[]
  categoryId: string | null
  /** Overrides the category's colour. */
  color: PaletteKey | null
}

export const PRINT_MODES = ['off', 'person', 'group', 'once', 'count'] as const
export type PrintMode = (typeof PRINT_MODES)[number]
export const PAPERS = ['A4', 'A3', 'A5'] as const
export type Paper = (typeof PAPERS)[number]

/** How many copies of a sheet a workshop needs, and how they are printed (docs/worksheets.md, section 2). */
export interface PrintRule {
  mode: PrintMode
  /** Only for mode 'count'. */
  count?: number
  paper: Paper
  duplex: boolean
}

/** One page of a worksheet: markup in the worksheet format, sanitised on write and on render (src/domain/sheets.ts). */
export interface WorksheetPage {
  id: string
  html: string
}

/** A worksheet or handout of a step: its pages on one paper size; the footer shows when it was last changed. */
export interface Worksheet {
  id: string
  title: string
  paper: Paper
  pages: WorksheetPage[]
  /** ISO time of the last change, set by whoever changes it. */
  updatedAt: string
}

/**
 * A reading text of a step: flowing text the participants read (an introduction to a method, background), in the
 * Markdown of the notes (src/domain/markdown.ts). No pictures, no HTML; printed, it runs over as many pages as it needs.
 */
export interface Reading {
  id: string
  title: string
  text: string
  /** ISO time of the last change, set by whoever changes it. */
  updatedAt: string
}

/** One slide: markup in the slide format, sanitised on write and on render (src/domain/slides.ts). */
export interface Slide {
  id: string
  html: string
}

/** A picture slides show, stored once by content hash (data/files/assets). */
export interface Asset {
  hash: string
  mime: string
  size: number
  createdAt: string
  /** The original this asset is the cut-out of (docs/slides.md): set on a cut-out made at upload. */
  cutoutOf: string | null
}

/** A deck in the slide pool: uploaded once, its slides are picked into items and library entries as copies. */
export interface Deck {
  id: string
  title: string
  theme: string
  /** Where it came from (the file name of the original). */
  source: string
  createdAt: string
  slides: number
}

export interface DeckSlide {
  id: string
  deckId: string
  position: number
  html: string
  /** A short caption for the picker (the slide's title). */
  caption: string
}

/** A named slide to start new slides from (docs/slides.md, section 7), shared by all workshops; inserting makes a copy. */
export interface SlideTemplate {
  id: string
  name: string
  /** The layout of its markup, for grouping in the picker. */
  layout: string
  html: string
  position: number
  createdAt: string
  updatedAt: string
}

export interface Attachment {
  id: string
  workshopId: string
  name: string
  mime: string
  size: number
  createdAt: string
}

/** Everything the planner needs for one workshop. */
export interface WorkshopState {
  /** Where the workshop stands: rises with every change (src/store/usePlanner.ts). */
  revision?: number
  workshop: Workshop
  days: Day[]
  groups: Group[]
  items: Item[]
  attachments: Attachment[]
  /** Set when a guest opens the workshop. */
  access?: Access
}

/** One row of the workshops list. */
export interface WorkshopSummary {
  id: string
  title: string
  client: string
  location: string
  archived: boolean
  firstDate: string | null
  lastDate: string | null
  itemCount: number
  /** Number of days. */
  days: number
  /** Length of the agenda: per day from its start to its computed end (breaks included, parked items not), summed. */
  minutes: number
  createdAt: string
  updatedAt: string
}

/** How long a deleted workshop or library entry waits in the trash before it is deleted for good. */
export const TRASH_DAYS = 30

/** A workshop in the trash, as its list shows it. */
export interface TrashedWorkshop {
  id: string
  title: string
  client: string
  firstDate: string | null
  lastDate: string | null
  deletedAt: string
  /** When it goes for good: TRASH_DAYS after it was deleted. */
  purgeAt: string
}

/** The content of an item without its place in a workshop (library entries, copies). */
/** attachmentIds (and the keys of printRules) name the files of the place the content is in: a workshop's attachments, or the library entry's. */
export type ItemContent = Pick<Item, 'kind' | 'title' | 'description' | 'duration' | 'goal' | 'method' | 'lead' | 'notes' | 'materials' | 'attachmentIds' | 'printRules' | 'slides' | 'worksheets' | 'readings' | 'categoryId' | 'color'>

/** A file of a library entry; inserting the entry gives the workshop a copy of it. */
export type LibraryAttachment = Omit<Attachment, 'workshopId'> & { entryId: string }

export type LibraryEntry =
  | { id: string; kind: 'item'; title: string; data: ItemContent; tags: string[]; attachments: LibraryAttachment[]; createdAt: string; updatedAt: string }
  | { id: string; kind: 'group'; title: string; data: { items: ItemContent[] }; tags: string[]; attachments: LibraryAttachment[]; createdAt: string; updatedAt: string }

/** What a save of a library entry sends: without tags an entry keeps the ones it has. */
export type LibraryEntryInput = Pick<LibraryEntry, 'kind' | 'title' | 'data'> & { tags?: string[] }

/** A change to several library entries at once (the list's selection). Category and colour go to every item of an entry. */
export interface LibraryBatch {
  ids: string[]
  addTags?: string[]
  removeTags?: string[]
  categoryId?: string | null
  color?: PaletteKey | null
  /** Puts the entries into the trash. */
  trash?: boolean
}

/** A library entry in the trash, as its list shows it. */
export interface TrashedLibraryEntry {
  id: string
  kind: LibraryEntry['kind']
  title: string
  tags: string[]
  deletedAt: string
  /** When it goes for good: TRASH_DAYS after it was deleted. */
  purgeAt: string
}

export type MemberRole = 'view' | 'edit'

/** A guest with access to one workshop; e-mail as the login reports it (lower case). */
export interface Member {
  workshopId: string
  email: string
  role: MemberRole
  /** Facilitation notes visible; always true for edit. */
  showNotes: boolean
  /** Reads the library, and inserts from it into this workshop with edit; off unless the owner switched it on. */
  library: boolean
  addedAt: string
  lastSeenAt: string | null
}

/** Who is signed in: the owner sees everything, a guest only the workshops shared with them. */
export interface Me {
  email: string | null
  owner: boolean
  /** Reads the library: the owner, and a guest for whom the owner switched it on in a workshop (read-only). */
  library?: boolean
  /** Changes the library (saves, edits, deletes, the trash). Absent: as `owner`. A host in front of the app can answer false for somebody it lets in as the owner (a workspace member who only reads the library). */
  libraryEdit?: boolean
}

/** A guest's access to the open workshop (absent for the owner). */
export interface Access {
  role: MemberRole
  showNotes: boolean
  /** The library switched on for this guest in this workshop: they read it, and insert from it with edit. */
  library: boolean
}

/** The time zone of a new workshop (the database's default, server/db/migrations/0001_init.sql): its days and "today" are counted there. */
export const DEFAULT_TIMEZONE = 'Europe/Berlin'
