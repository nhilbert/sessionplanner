import { Hono } from 'hono'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { z } from 'zod'
import type { Repo } from './repo.ts'
import { BadRequest } from './validate.ts'
import { MAX_BATCH_ITEMS, Ops, type OpsOptions } from './ops.ts'
import type { OAuthServer } from './oauth.ts'
import { bearerToken, sameToken } from './guard.ts'
import { PALETTE } from '../src/domain/types.ts'
import { MAX_SLIDES } from '../src/domain/slides.ts'
import { MAX_READING_TEXT, MAX_READING_TITLE, MAX_READINGS } from '../src/domain/readings.ts'
import { SLIDE_LAYOUTS } from '../src/domain/slideFormat.ts'

/**
 * MCP server: lets an AI agent (Claude, Claude Code, …) read workshops with their computed times, draft
 * and rework agendas, move and group items, keep notes and material, and use the library. Tools are
 * thin wrappers around Ops. Served over Streamable HTTP at /mcp (bearer token, see mcpRoutes) and over
 * stdio (server/mcp-stdio.ts).
 */

const INSTRUCTIONS = `Session Planner holds workshop agendas: a workshop has days (date, start, target end and, where there are several days, a short title of what the day is about) and a parking lot; each day is an ordered list of items (block, break, marker, note), optionally under group headings. Start and end times are computed from the order and the durations, never typed: an item with a fixed start stays at that time, and the tool answers show gaps, overlaps and items that no longer fit.
- Read workshop_get before changing an agenda; it returns every day with computed times and warnings. Report the day's computed end after your changes.
- Workshops, days, items, groups and library entries may be given by id or by title; days also by date or number (1 = first day). Clock times are HH:mm, durations are minutes.
- Drafting from a brief: workshop_create, then item_create_many per day in order, with goal, method and lead where known. Use kind "break" for pauses, "marker" for points in time (arrival, end) and "note" for cues. Keep stretches without a break under 90 minutes.
- Facilitation notes (notes) are the facilitator's own; appendNotes adds to them instead of replacing.
- The packing list is computed from the material of all placed items (largest quantity per label, not the sum); packing_update ticks lines, overrides quantities and adds workshop-wide material.
- Library entries carry tags (library_list shows them; set them with library_create and library_update), and a deleted entry waits 30 days in the trash.
- The library holds reusable items and groups shared by all workshops, as copies both ways: library_insert copies an entry with its files into an agenda, and changing or deleting an entry leaves the placed copies alone. Read library_get before library_update.
- Worksheets: a unit (or a library entry) carries printed sheets, each with pages in the worksheet format (blocks in the slides' HTML subset). Call worksheet_format before writing pages; the app adds logo, footer and date. Nothing flows to a next page: write what fits, split into pages yourself. Pictures on a sheet are asset references the unit already shows or ones of the theme's pool (theme_pool with kind illustration: paper shows a picture whole).
- Reading texts: a unit of a workshop (or a library entry) carries texts for the participants to read (an introduction to a method, background), each a title and flowing text in the Markdown of the notes (headings, lists, quotes, tables, bold, italic, links; no pictures, no HTML). reading_list shows them, reading_add writes one; read a text with reading_get before reading_update. A text kept for reuse belongs to a library entry: library_create makes the entry (a title is enough), reading_add with entry puts the text on it; library_list and library_get name an entry's reading texts by title. Facilitation notes stay in notes: a reading text holds only what participants may read. What participants fill in is a worksheet. Write for a reader: whole sentences, headings that say what follows.
- Printing: print_rule says how many copies of a step's PDF or worksheet the workshop needs (per person uses the workshop's participants, set with workshop_update; per group the step's groups). A worksheet you add is printed once until you say otherwise: set per person or per group where the room needs it.
- Slides: a step (or a library entry) carries slides as markup in a small HTML subset, one layout per slide; the app generates the title, agenda and break slides itself (deck_outline). Call slide_format before writing or changing markup, read a slide with slide_get before editing it, and reuse translated slides from the pool (pool_search) where they fit. Pictures cannot be uploaded: use only asset references that pool slides or other slides already show, or the theme's pool (theme_pool, narrowed by kind and query: photos for places that crop the picture, illustrations for places that show it whole, icons for cards; never one kind in the place of another).
- Prefer small, reversible changes and say what you changed. Workshops cannot be deleted through these tools; archive instead.`

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD')
const dayTitle = z.string().max(200).describe('What the day is about, in a few words ("Taking stock"), one line, shown under its date where the workshop has several days (a workshop of one day shows and returns none)')
// Same rule as parseTime (src/domain/time.ts), spelled as a pattern so it shows in the tool's JSON schema.
const time = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'HH:mm')
const kind = z.enum(['block', 'break', 'marker', 'note'])
const color = z.enum(PALETTE)
const workshopRef = z.string().describe('Workshop id or title')
const itemRef = z.string().describe('Item id or title')
const groupRef = z.string().describe('Group id or title')
const entryRef = z.string().describe('Library entry id or title')
const entryTags = z.array(z.string().min(1).max(50)).max(30)
const dayRef = z.union([z.string(), z.number().int().positive(), z.null()]).describe('Day id, date (YYYY-MM-DD) or number (1 = first day); null = parking lot')

const material = z.object({ label: z.string().min(1), qty: z.number().int().min(0).optional().describe('Default 1'), link: z.string().optional().describe('http(s) or mailto link') })
const placement = {
  at: z.number().int().min(0).optional().describe('0-based index among the entries of the day (or group); default: at the end'),
  after: z.string().optional().describe('Place it right after this item or group (id or title) instead'),
}
const slideGiven = z.object({ html: z.string().optional().describe('Markup in the slide format (slide_format)'), pool: z.string().optional().describe('Id of a pool slide to copy (pool_search)') })
const itemFields = {
  kind: kind.optional().describe('Default block'),
  duration: z.number().int().min(0).max(1440).optional().describe('Minutes (default 30, breaks 15); markers and notes take none'),
  fixedStart: time.nullable().optional().describe('Fixed start HH:mm (lunch at 12:30); null lets it flow'),
  description: z.string().optional().describe('Short description, shown to the client'),
  goal: z.string().optional(),
  method: z.string().optional(),
  lead: z.string().optional().describe('Who leads it'),
  notes: z.string().nullable().optional().describe('Facilitation notes; null clears'),
  appendNotes: z.string().optional().describe('Adds a paragraph to the notes'),
  materials: z.array(material).optional().describe('Replaces the item\'s material'),
  category: z.string().nullable().optional().describe('Category id or name (settings_get lists them); null clears'),
  color: color.nullable().optional().describe('Overrides the category colour'),
  slides: z.array(slideGiven).max(MAX_SLIDES).optional().describe('Replaces the item\'s slides: markup or pool copies, in order (the slide_* tools change single slides)'),
  groups: z.number().int().min(1).max(500).optional().describe('How many groups work on this step, for the print rule "per group" (default 1)'),
}
// Library content has no fixed start: that belongs to a place in an agenda.
const { fixedStart: _fixedStart, groups: _groups, ...contentFields } = itemFields
// A new item has no notes to add to.
const { appendNotes: _appendNotes, ...newContentFields } = contentFields
const libraryItem = z.object({ title: z.string().min(1), ...newContentFields })
const memberRef = z.union([z.string(), z.number().int().min(1)])
const workshopFields = {
  participants: z.number().int().min(1).max(10_000).nullable().optional().describe('How many take part, for print rules "per person"; null: not known'),
  client: z.string().optional(),
  location: z.string().optional(),
  goal: z.string().optional(),
  notes: z.string().nullable().optional().describe('Notes on the workshop as a whole; null clears'),
  theme: z.string().nullable().optional().describe('Slide theme and branding (settings_get lists them): the slides and the logo on the printouts; "default" is the built-in one, null follows the settings'),
}

type Input = Record<string, unknown>

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] }
}

/** Runs a tool body; validation errors go back to the agent as a tool error instead of failing the call. */
async function run(fn: () => unknown) {
  try {
    return result(await fn())
  } catch (err) {
    if (err instanceof BadRequest) return { ...result({ error: err.message }), isError: true }
    throw err
  }
}

export function createMcpServer(repo: Repo, { product, ...options }: OpsOptions & { product?: string } = {}): McpServer {
  const ops = new Ops(repo, options)
  const server = new McpServer({ name: product?.toLowerCase().replace(/[^a-z0-9]+/g, '-') ?? 'sessionplanner', version: '0.1.0' }, { instructions: product ? INSTRUCTIONS.replaceAll('Session Planner', product) : INSTRUCTIONS })
  /** `destructive`: may delete or overwrite what the user wrote, so clients should ask first; `write` only adds or reversibly changes. */
  const tool = (name: string, description: string, inputSchema: z.ZodRawShape, fn: (a: Input) => unknown, kind: 'read' | 'write' | 'destructive' = 'write') =>
    server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: kind === 'read', destructiveHint: kind === 'destructive' } }, (a: Input) => run(() => fn(a)))

  // ---------- workshops ----------
  tool(
    'workshop_list',
    'List workshops (title, client, dates, item count), newest first. Default: current ones.',
    { includeArchived: z.boolean().optional(), query: z.string().optional().describe('Text in title or client') },
    (a) => ops.workshopList(a as never),
    'read',
  )
  tool(
    'workshop_get',
    'Everything about one workshop: details, every day with computed times (start/end per item, gaps, overlaps, items that do not fit, totals, warnings), groups, parking lot, packing list, files; per item its worksheets and reading texts by title.',
    { workshop: workshopRef },
    (a) => ops.workshopGet(a.workshop as string),
    'read',
  )
  tool(
    'workshop_create',
    'Set up a workshop with one or more consecutive days (times default to the settings). Add the agenda with item_create_many afterwards.',
    {
      title: z.string().min(1),
      ...workshopFields,
      date: date.optional().describe('First day; default today'),
      days: z.number().int().min(1).max(14).optional().describe('Number of consecutive days, default 1'),
      start: time.optional().describe('Day start HH:mm'),
      end: time.nullable().optional().describe('Target end HH:mm; null = open end'),
    },
    (a) => ops.workshopCreate(a as never),
  )
  tool(
    'workshop_update',
    'Change workshop details. Only given fields change; notes replaces (null clears), appendNotes adds a paragraph. archived true/false archives or restores.',
    { workshop: workshopRef, title: z.string().optional(), ...workshopFields, appendNotes: z.string().optional(), archived: z.boolean().optional() },
    (a) => ops.workshopUpdate(a.workshop as string, a as never),
    'destructive',
  )
  tool(
    'workshop_duplicate',
    'Copy a workshop under a new title with its days moved so the first one falls on firstDate; agenda, material and files come along, ticks in the packing list are cleared.',
    { workshop: workshopRef, title: z.string().min(1), firstDate: date.optional() },
    (a) => ops.workshopDuplicate(a.workshop as string, a as never),
  )

  // ---------- days ----------
  tool(
    'day_add',
    'Add a day to a workshop (times default to the first day\'s).',
    { workshop: workshopRef, date, title: dayTitle.optional(), start: time.optional(), end: time.nullable().optional(), at: z.number().int().min(0).optional().describe('0-based position among the days; default last') },
    (a) => ops.dayAdd(a.workshop as string, a as never),
  )
  tool(
    'day_update',
    'Change the date, title, start or target end of a day. The items keep their order; times recompute.',
    { workshop: workshopRef, day: dayRef, date: date.optional(), title: dayTitle.nullable().optional().describe('What the day is about, in a few words, shown under its date; null or "" clears'), start: time.optional(), end: time.nullable().optional().describe('null = open end') },
    (a) => ops.dayUpdate(a.workshop as string, a.day as never, a as never),
    'destructive',
  )
  tool('day_remove', 'Remove a day; its items and groups move to the parking lot.', { workshop: workshopRef, day: dayRef }, (a) => ops.dayRemove(a.workshop as string, a.day as never), 'destructive')

  // ---------- items ----------
  tool(
    'item_create',
    'Add one item to a day (or the parking lot), by default at the end. Returns it with its computed times and the day\'s warnings.',
    { workshop: workshopRef, day: dayRef, title: z.string().min(1), ...itemFields, group: groupRef.optional().describe('Put it into this group of the day'), ...placement },
    (a) => ops.itemCreate(a.workshop as string, a.day as never, a as never),
  )
  tool(
    'item_create_many',
    'Add several items in order, e.g. a whole agenda drafted from a brief. They are placed one after the other at the given place (default: the end of the day).',
    {
      workshop: workshopRef,
      day: dayRef,
      items: z.array(z.object({ title: z.string().min(1), ...itemFields })).min(1).max(MAX_BATCH_ITEMS),
      group: groupRef.optional().describe('Put them into this group of the day'),
      ...placement,
    },
    (a) => ops.itemCreateMany(a.workshop as string, a.day as never, a.items as never, a as never),
  )
  tool(
    'item_update',
    'Change an item. Only given fields change; null clears a field. Changing the kind to marker or note drops the duration.',
    { workshop: workshopRef, item: itemRef, title: z.string().optional(), ...itemFields },
    (a) => ops.itemUpdate(a.workshop as string, a.item as string, a as never),
    'destructive',
  )
  tool(
    'item_move',
    'Move an item within its day, to another day, into or out of a group, or to the parking lot (day null). Without at/after it goes to the end.',
    { workshop: workshopRef, item: itemRef, day: dayRef.optional().describe('Default: stays on its day'), group: groupRef.nullable().optional().describe('Group to join; null leaves the group'), ...placement },
    (a) => ops.itemMove(a.workshop as string, a.item as string, a as never),
  )
  tool('item_delete', 'Delete an item for good. Prefer item_move to the parking lot unless the user asks to delete.', { workshop: workshopRef, item: itemRef }, (a) => ops.itemDelete(a.workshop as string, a.item as string), 'destructive')

  // ---------- groups ----------
  tool(
    'group_create',
    'Put a heading over items (a topic or sub-session). The named items move into the group in the given order; without a place the group stands where its first item was.',
    { workshop: workshopRef, day: dayRef, title: z.string(), items: z.array(itemRef).optional(), ...placement },
    (a) => ops.groupCreate(a.workshop as string, a.day as never, a as never),
  )
  tool(
    'group_update',
    'Rename a group or move it (with its items) within the day, to another day or to the parking lot.',
    { workshop: workshopRef, group: groupRef, title: z.string().optional(), day: dayRef.optional(), ...placement },
    (a) => ops.groupUpdate(a.workshop as string, a.group as string, a as never),
    'destructive',
  )
  tool('group_delete', 'Remove a heading; its items stay in place, ungrouped.', { workshop: workshopRef, group: groupRef }, (a) => ops.groupDelete(a.workshop as string, a.group as string), 'destructive')

  // ---------- packing list ----------
  tool('packing_list', 'The packing list: per material the quantity to pack (largest of any single item, or the override), which items need it, ticked off, at the venue.', { workshop: workshopRef }, (a) => ops.packingList(a.workshop as string), 'read')
  tool(
    'packing_update',
    'Tick lines off, mark them as at the venue or override quantities; add material for the workshop as a whole (not tied to an item); remove such material.',
    {
      workshop: workshopRef,
      lines: z.array(z.object({ label: z.string().min(1), qty: z.number().int().min(0).nullable().optional().describe('Override; null back to the suggestion'), checked: z.boolean().optional(), venue: z.boolean().optional() })).optional(),
      add: z.array(material).optional().describe('Workshop-wide material to add'),
      remove: z.array(z.string()).optional().describe('Labels of workshop-wide material to remove (their ticks go too)'),
    },
    (a) => ops.packingUpdate(a.workshop as string, a as never),
  )

  // ---------- library ----------
  tool('library_list', 'Reusable items and groups shared by all workshops, each with its tags and the titles of its reading texts.', {}, () => ops.libraryList(), 'read')
  tool(
    'library_save',
    'Save an item, or a group with its items, of a workshop to the library (a copy with copies of its files; later edits do not affect the workshop).',
    { workshop: workshopRef, item: itemRef.optional(), group: groupRef.optional(), title: z.string().optional().describe('Library title; default the item\'s or group\'s') },
    (a) => ops.librarySave(a.workshop as string, a as never),
  )
  tool(
    'library_insert',
    'Insert a copy of a library entry (item or group) into a day or the parking lot; its files arrive as copies of the workshop.',
    { workshop: workshopRef, entry: entryRef, day: dayRef, ...placement },
    (a) => ops.libraryInsert(a.workshop as string, a.entry as string, a.day as never, a as never),
  )
  tool(
    'library_get',
    'One library entry in full: its item, or the items of a group, with notes, material, category, colour, the slides (number, id, layout, title) and the reading texts (number, id, title, length). Read it before changing an entry.',
    { entry: entryRef },
    (a) => ops.libraryGet(a.entry as string),
    'read',
  )
  tool(
    'library_create',
    'Add a library entry from scratch: a single item with the given fields, or with items a group entry (title is its heading) with those items in order. Entries are shared by all workshops; library_insert places copies. Slides, worksheets and reading texts are added to the entry afterwards (slide_add, worksheet_add, reading_add).',
    { title: z.string().min(1).describe('Title of the item, or heading of the group'), ...contentFields, tags: entryTags.optional().describe('Tags of the entry, to filter the library by'), items: z.array(libraryItem).min(1).max(100).optional().describe('Makes it a group entry with these items; the fields then go per item') },
    (a) => ops.libraryCreate(a as never),
  )
  tool(
    'library_update',
    'Change a library entry; copies already placed in workshops stay as they are. Only given fields change, null clears. An item entry: title and the fields change its item. A group entry: title alone renames the heading; with item (the item inside, by title or number) title and the fields change that item and at moves it; addItems adds items (at addAt, default the end), removeItems takes items out.',
    {
      entry: entryRef,
      title: z.string().optional(),
      item: memberRef.optional().describe('Group entries: the item inside, by title or number (1 = first)'),
      ...contentFields,
      at: z.number().int().min(0).optional().describe('With item: its new 0-based position in the group (counted after removeItems)'),
      addItems: z.array(libraryItem).max(100).optional().describe('Group entries: items to add, in order'),
      addAt: z.number().int().min(0).optional().describe('0-based position for addItems, counted after removeItems; default the end'),
      removeItems: z.array(memberRef).max(100).optional().describe('Group entries: items to take out, by title or number as the entry was before the call; not the item being changed'),
      tags: entryTags.optional().describe('Replaces the tags of the entry; an empty list clears them'),
      addTags: entryTags.optional().describe('Tags to add to the ones the entry has'),
      removeTags: entryTags.optional().describe('Tags to take away'),
    },
    (a) => ops.libraryUpdate(a.entry as string, a as never),
    'destructive',
  )
  tool('library_delete', 'Delete a library entry: it goes into the trash, where the owner can restore it in the app for 30 days, then it is deleted for good. Copies placed in workshops stay.', { entry: entryRef }, (a) => ops.libraryDelete(a.entry as string), 'destructive')

  // ---------- slides (docs/slides.md) ----------
  // Slides, worksheets and reading texts live on a step of a workshop (workshop + item) or on a library entry (entry; for a group entry also item).
  const target = {
    workshop: workshopRef.optional().describe('With item: the step of this workshop'),
    item: itemRef.optional().describe('The step of the workshop; for a library group entry the item inside it (title or number)'),
    entry: z.string().optional().describe('A library entry (id or title) instead of a workshop step'),
  }
  const slideRef = z.union([z.string(), z.number().int().min(1)]).describe('Slide id or number (1 = first)')
  const slideAt = z.number().int().min(0).optional().describe('0-based position; default at the end')
  tool(
    'slide_format',
    'The slide format for writing markup: the rules, the common classes and every layout with its purpose, structure and a complete example. Read it before writing or changing slides; layout narrows the answer to one layout.',
    { layout: z.string().optional().describe(`One layout (${SLIDE_LAYOUTS.map((l) => l.layout).join(', ')})`) },
    (a) => ops.slideFormat(a as never),
    'read',
  )
  tool('slide_list', 'The slides of a step or library entry: number, id, layout, title and text; html: true adds the markup.', { ...target, html: z.boolean().optional() }, (a) => ops.slideList(a as never), 'read')
  tool(
    'slide_get',
    'One slide with its full markup and the pictures (asset hashes) it shows: a slide of a step or library entry (slide), or a pool slide (pool).',
    { ...target, slide: slideRef.optional(), pool: z.string().optional().describe('Id of a pool slide (pool_search) instead') },
    (a) => ops.slideGet(a as never),
    'read',
  )
  tool(
    'slide_add',
    'Add slides to a step or library entry: one (html or pool) or several (slides), at a 0-based position, default at the end. Answers with the list and the numbers added.',
    { ...target, ...slideGiven.shape, slides: z.array(slideGiven).min(1).max(MAX_SLIDES).optional().describe('Several slides in order, instead of html/pool'), at: slideAt },
    (a) => ops.slideAdd(a as never),
  )
  tool(
    'slide_update',
    'Change one slide: html replaces its markup (the id stays), replace swaps exact pieces of the stored markup (every occurrence; slide_get shows it), at moves the slide to a 0-based position. Answers with the list and the slide as stored.',
    {
      ...target,
      slide: slideRef,
      html: z.string().optional().describe('New markup for the whole slide'),
      replace: z.array(z.object({ find: z.string().min(1), with: z.string() })).max(50).optional().describe('Exact text replacements in the markup, applied in order'),
      at: slideAt.describe('New 0-based position'),
    },
    (a) => ops.slideUpdate(a as never),
    'destructive',
  )
  tool('slide_remove', 'Remove one slide (slide) or several (slides) of a step or library entry, by id or number (1 = first).', { ...target, slide: slideRef.optional(), slides: z.array(slideRef).max(MAX_SLIDES).optional() }, (a) => ops.slideRemove(a as never), 'destructive')
  tool(
    'slide_set',
    'Replace the slides of a step or library entry with the given list, in order: each entry is markup (html), a copy of a pool slide (pool), or one of the existing slides kept (keep: id or number). Reorder by listing kept slides in the new order; an empty list removes all.',
    { ...target, slides: z.array(slideGiven.extend({ keep: slideRef.optional().describe('Keep this existing slide') })).max(MAX_SLIDES) },
    (a) => ops.slideSet(a as never),
    'destructive',
  )
  // ---------- print rules and worksheets (docs/worksheets.md) ----------
  tool(
    'print_rule',
    'How many copies of a PDF attached to a step, or of one of its worksheets, the workshop prints: mode off, person (the workshop\'s participants), group (the step\'s groups), once or count; paper A4/A3/A5 (a worksheet keeps its own) and duplex. groups sets the step\'s number of groups. The print package in the app turns the rules into print jobs.',
    {
      workshop: workshopRef,
      item: itemRef,
      file: z.string().describe('The PDF (name or id) or worksheet (title or id), as the item lists it'),
      mode: z.enum(['off', 'person', 'group', 'once', 'count']),
      count: z.number().int().min(0).max(10_000).optional().describe('For mode count'),
      paper: z.enum(['A4', 'A3', 'A5']).optional(),
      duplex: z.boolean().optional(),
      groups: z.number().int().min(1).max(500).optional(),
    },
    (a) => ops.printRuleSet(a.workshop as string, a.item as string, a as never),
  )
  const sheetRef = z.union([z.string(), z.number().int().min(1)]).describe('Worksheet id, title or number (1 = first)')
  const paper = z.enum(['A4', 'A3', 'A5'])
  tool(
    'worksheet_format',
    'The worksheet format for writing pages: the rules and every building block with its use, modifiers and an example. Read it before writing or changing worksheets; block narrows it to one block.',
    { block: z.string().optional() },
    (a) => ops.worksheetFormat(a as never),
    'read',
  )
  tool('worksheet_list', 'The worksheets of a unit or library entry: number, id, title, paper, and per page its blocks and text; html: true adds the markup.', { ...target, html: z.boolean().optional() }, (a) => ops.worksheetList(a as never), 'read')
  tool('worksheet_get', 'One worksheet with the markup of every page and the pictures (asset hashes) it shows.', { ...target, sheet: sheetRef }, (a) => ops.worksheetGet(a as never), 'read')
  tool(
    'worksheet_add',
    'Add a worksheet to a unit (kind block) or library entry: a title, the paper (default A4) and its pages, as a list (pages) or one text with a <section class="sheet"> per page (source). The app adds logo, footer and date. A new worksheet is printed once until print_rule says otherwise. Answers with the list.',
    { ...target, title: z.string().min(1), paper: paper.optional(), pages: z.array(z.string()).min(1).max(8).optional(), source: z.string().optional(), at: z.number().int().min(0).optional() },
    (a) => ops.worksheetAdd(a as never),
  )
  tool(
    'worksheet_update',
    'Change one worksheet: title, paper, all its pages (pages or source), one page (page + html; the number after the last adds a page), exact replacements in its markup (replace, every occurrence), or its position (at). Its date changes with its content.',
    {
      ...target,
      sheet: sheetRef,
      title: z.string().optional(),
      paper: paper.optional(),
      pages: z.array(z.string()).min(1).max(8).optional(),
      source: z.string().optional(),
      page: z.number().int().min(1).optional(),
      html: z.string().optional(),
      replace: z.array(z.object({ find: z.string().min(1), with: z.string() })).max(50).optional(),
      at: z.number().int().min(0).optional(),
    },
    (a) => ops.worksheetUpdate(a as never),
    'destructive',
  )
  tool('worksheet_remove', 'Remove one worksheet (sheet) or several (sheets) of a unit or library entry.', { ...target, sheet: sheetRef.optional(), sheets: z.array(sheetRef).max(10).optional() }, (a) => ops.worksheetRemove(a as never), 'destructive')
  // ---------- reading texts (src/domain/readings.ts) ----------
  // Every tool says what a reading text is: an agent may meet one of them without the others.
  const READING = 'A reading text is text for the participants to read (an introduction to a method, background): a title and flowing text in the Markdown of the notes (headings, lists, quotes, tables, bold, italic, links; no pictures, no HTML). Facilitation notes stay in notes.'
  const readingRef = z.union([z.string(), z.number().int().min(1)]).describe('Reading text id, title or number (1 = first)')
  // The limits are checked by Ops, whose answer says what to do about a text that is too long.
  const readingTitle = z.string().min(1).describe(`The title participants see above the text; at most ${MAX_READING_TITLE} characters`)
  const readingText = z
    .string()
    .min(1)
    .describe(`The text for the participants, in the Markdown of the notes: # ## ### headings, - and 1. lists, > quotes, tables (| a | b | over |---|---|), paragraphs (a blank line between them), **bold**, *italic*, \`code\`, [links](https://…). No pictures, no HTML. At most ${MAX_READING_TEXT} characters.`)
  tool('reading_list', `The reading texts of a unit of a workshop or of a library entry: number, id, title, length in characters and the first lines of each; reading_get gives one in full. ${READING}`, { ...target }, (a) => ops.readingList(a as never), 'read')
  tool('reading_get', `One reading text of a unit or library entry in full: its title and its Markdown text as stored. Read it before changing it. ${READING}`, { ...target, reading: readingRef }, (a) => ops.readingGet(a as never), 'read')
  tool(
    'reading_add',
    `Add a reading text to a unit (kind block) of a workshop or to a library entry (for a group entry: to the item inside it); at most ${MAX_READINGS} per unit. Answers with the new text's id and the list. ${READING} What participants fill in is a worksheet, not a reading text.`,
    { ...target, title: readingTitle, text: readingText },
    (a) => ops.readingAdd(a as never),
  )
  tool(
    'reading_update',
    `Change one reading text of a unit or library entry: title, text (replaces the whole text) or replace (swaps exact pieces of the stored text, every occurrence). Only what is given changes. Read the text with reading_get first. Answers with the list and the text as stored. ${READING}`,
    {
      ...target,
      reading: readingRef,
      title: readingTitle.optional(),
      text: readingText.optional(),
      replace: z.array(z.object({ find: z.string().min(1), with: z.string() })).max(50).optional().describe('Exact text replacements in the stored text, applied in order, instead of text'),
    },
    (a) => ops.readingUpdate(a as never),
    'destructive',
  )
  tool('reading_remove', `Remove one reading text (reading) or several (readings) of a unit or library entry, for good. ${READING}`, { ...target, reading: readingRef.optional(), readings: z.array(readingRef).max(MAX_READINGS).optional() }, (a) => ops.readingRemove(a as never), 'destructive')
  tool(
    'pool_search',
    'The slide pool (translated decks): the decks, and the slides whose deck, caption or text contain every word of query; deck (title or id) and layout narrow it. Returns ids for slide_get, slide_add and slide_set.',
    { query: z.string().optional(), deck: z.string().optional(), layout: z.string().optional() },
    (a) => ops.poolSearch(a as never),
    'read',
  )
  tool(
    'theme_pool',
    "The picture pool of a theme (the default theme without one), by kind, each entry an asset hash with its tags, used as <img src=\"asset:<hash>\">. pictures are photos: for places that crop the picture (a split's column, figure.full, picture cards, the title, section and break slides). illustrations are drawn and shown whole: split.contain, a figure with its caption, cards.plain.contain, a title slide pic-whole or pic-small, beside the text of a list, statement or quote (figure.aside, only where its tags fit what the slide says), worksheets. icons are img.icon on a card. A photo does not go where an illustration belongs, nor the other way round: where the pool has none of the kind, write the slide without a picture. A pool can hold hundreds of entries: ask with kind and query (e.g. kind illustration, query team) instead of reading all of it; a narrowed answer adds total, how many the pool holds of each kind.",
    {
      theme: z.string().optional().describe('Theme id (settings_get lists them); default: the settings\' theme'),
      kind: z.enum(['picture', 'illustration', 'icon']).optional().describe('Only this list: picture (the photos), illustration or icon'),
      query: z.string().max(200).optional().describe('Only entries whose tags begin with every word given, e.g. "team" or "zeit"; tags are in the workspace\'s language, mostly German, so ask for one idea at a time'),
    },
    (a) => ops.themePool(a.theme as string | undefined, { kind: a.kind as never, query: a.query as string | undefined }),
    'read',
  )
  tool(
    'deck_outline',
    'The deck of a workshop as it is presented: the generated title, agenda and break slides and the items\' own slides, in order, with the theme. agenda/breaks false leave the generated agenda or break slides out, groups true adds a divider slide with the group\'s title before the first item of every titled group, as the app can.',
    { workshop: workshopRef, agenda: z.boolean().optional(), breaks: z.boolean().optional(), groups: z.boolean().optional() },
    (a) => ops.deckOutline(a.workshop as string, a as never),
    'read',
  )

  // ---------- settings ----------
  tool('settings_get', 'The categories (id, name, colour), the default day times, the slide themes (and the default one) and what the item kinds mean.', {}, () => ops.settingsGet(), 'read')
  return server
}

export interface McpAuth {
  /** Static bearer token (SP_MCP_TOKEN), for clients configured by hand. */
  token?: string
  /** OAuth (server/oauth.ts), for Claude's connectors: access tokens it issued are accepted. */
  oauth?: OAuthServer
}

/**
 * Streamable HTTP endpoint, stateless: a fresh server and transport per request (the tools keep no
 * session state). Every request needs `Authorization: Bearer` with the static token or an OAuth access
 * token; without either configured the route is not mounted at all (see index.ts). The 401 points
 * OAuth clients to the protected resource metadata, which starts their sign-in.
 */
export function mcpRoutes(repo: Repo, auth: McpAuth, options: OpsOptions & { product?: string } = {}): Hono {
  const app = new Hono()
  app.all('/', async (c) => {
    const given = bearerToken(c.req.raw.headers)
    const ok = given !== null && ((auth.token !== undefined && sameToken(given, auth.token)) || auth.oauth?.verifyAccess(given) != null)
    if (!ok) {
      const challenge = auth.oauth ? `Bearer resource_metadata="${auth.oauth.resourceMetadataUrl}", scope="sessionplanner"` : 'Bearer'
      return c.json({ error: 'unauthorized' }, 401, { 'WWW-Authenticate': challenge })
    }
    const server = createMcpServer(repo, options)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    await server.connect(transport)
    try {
      return await transport.handleRequest(c.req.raw)
    } finally {
      void server.close()
    }
  })
  return app
}
