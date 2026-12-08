# Standalone files – slides, worksheets, reading texts and agenda for another program (2026-12-07)

A workshop's slides, worksheets, reading texts and agenda, and a library entry's slides, worksheets and reading texts (2026-12-08), built on the server for another program to show: for example a page where the participants of a workshop find what they were shown. The module is `server/standalone.ts`; it adds no route and changes nothing in the app. A host that serves it (an instance with its own access rules) decides who may ask.

## What it builds

- `outlineOf(sources, workshopId)`: what the workshop offers. Its title and dates, its theme, every slide of the deck as the app presents it (title, agenda and break slides included, no divider slides) with its key, its place, its title, its step and day; the worksheets of the placed steps; their reading texts (`readings`: `id`, `title`, `itemId`, `dayId`, `updatedAt`, `version`); the agenda. Each slide and sheet carries a `version`, the agenda an `agendaVersion`, the theme a `themeVersion`: a host tells a change by them without fetching the files.
- `deckFile(sources, workshopId, keys)`: one HTML file of the chosen slides, in the deck's order. Each slide keeps the footer line of its place in the whole deck, so "slide 23" means the same here as in the room.
- `sheetFile(sources, workshopId, worksheetId)`: one HTML file of a worksheet on a placed step, with the host's footer (date of the last change, page numbers, the print logo of the theme or the owner).
- `readingOf(sources, workshopId, readingId)`: one reading text of a placed step, as data for the program's own page (see "Reading texts" below); `null` where there is none.
- `agendaOf(state)`: every day with its computed times; groups with a title and the span of their steps, blocks, breaks and markers with their short descriptions, blocks with their goals, each step under a group marked so; no notes. That is what the public agenda can show; the program that shows it chooses, as a link does. The outline carries the workshop's goal for its head.

## Library entries

The same for an entry of the library, so that its slides, worksheets and reading texts can be handed out without placing it in a workshop first:

- `libraryList(sources)`: the entries in use that have a slide, a worksheet with a page or a reading text with a text, in the library's order: id, title, tags, how many slides, how many worksheets with a page and how many reading texts with a text (`readings`), when it last changed. An entry that holds nothing but a reading text is listed.
- `libraryOutlineOf(sources, entryId)`: title, tags, theme, and every slide (its own id as `key`, its place among the entry's slides, its title, the title of its item, a `version`) and worksheet (id, title, the title of its item, pages, paper, `version`) of the entry's items in their order; its reading texts (`readings`: `id`, `title`, `item` the title of its item, `updatedAt`, `version`); a `themeVersion`. A worksheet without a page is listed with `pages: 0`; there is no file of it.
- `libraryDeckFile(sources, entryId, keys)`: one HTML file of the chosen slides in the entry's order, each with the entry's title and its place among the entry's slides in the footer line. Nothing is generated: no title, agenda or break slides.
- `librarySheetFile(sources, entryId, worksheetId)`: one HTML file of a worksheet of any item of the entry, as `sheetFile` makes it.
- `libraryReadingOf(sources, entryId, readingId)`: one reading text of any item of the entry, as `readingOf` gives one.

An entry has no theme of its own: it shows in the settings' theme, as a workshop without one does. As in a workshop's deck, the slides of a marker and of a note stay out; a note item stays out altogether (its title is a facilitation note). Where two slides, two worksheets or two reading texts of an entry share an id, the first stands for it. An entry in the trash answers as unknown.

## Reading texts

A reading text (docs/concept.md, section 10, 2026-12-08) is no file: it is flowing text, and the program that shows it sets it in its own page, in its own type. So it leaves as data, already read by the app's one Markdown reader (`src/domain/markdown.ts` for the blocks, `src/domain/markdownInline.ts` for what a line holds), and nobody has to read Markdown a second time or is ever handed markup:

```ts
{ id: string; title: string; updatedAt: string; version: string; blocks: Block[] }

type Inline = { text: string; bold?: true; italic?: true; code?: true; href?: string }
type Block =
  | { type: 'h'; level: 1 | 2 | 3; runs: Inline[] }
  | { type: 'p'; lines: Inline[][] }                 // the lines of a paragraph, as typed
  | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'table'; head: Inline[][]; align: ('left' | 'center' | 'right' | null)[]; rows: Inline[][][] }
```

- This shape is a contract: a program that shows reading texts is written against it. A new kind of block or mark is an addition a reader may pass over; nothing that is there changes its meaning.
- `text` is plain text, never markup: what somebody typed as HTML arrives as the letters typed. `href` is there only for a link to `http://`, `https://` or `mailto:`; any other address leaves the words of the link as plain text.
- A run carries the marks that hold for it (`bold` and `italic` together where they nest); neighbouring runs are not joined.
- A task list (`- [ ]`, `- [x]`) is a list whose items start with a run of their own, `☐ ` or `☑ `: the shape has no kind of block for it.
- `version` is a hash of title and text, so a change to either changes it; `updatedAt` is when the text was last saved.
- A reading text without words is not listed and answers `null`. So does one of a note item, of a step in the parking lot, of an entry in the trash, and an id nobody has.

## What never leaves

Facilitation notes, the lead, the method, the material, the members and anything of the parking lot; the goals only in the agenda and the outline's head, never in a file. Of a library entry only its title, its tags, its slides, its worksheets and its reading texts (with the titles of their items): never its notes, lead, method, material, goals, descriptions, files, print rules, categories or colours. The worksheets' facts block names method and material, so it stays empty in a file. Tests: `server/standalone.test.ts`.

## How the files are made

- The markup is the host's (`src/domain/host.ts`): the same functions the app's slide and sheet views call, so a file shows what the app shows.
- Every file stands on its own: the slide or sheet stylesheet, the theme with its logos and files, the hosted fonts the theme names (cut to the characters the text uses) and every picture, all as data. Only pictures and fonts come in from a theme. A picture that is gone stays empty.
- No script. The file names its own policy (`STANDALONE_CSP`: styles and data, nothing else); a host should send the same one and show the file in a sandboxed frame.
- A slide (1280 × 720) or page (its paper at 96 dpi) is laid out at its design size and scaled to its slot's width by container queries in steps of 8 px, always a little under the slot's width. No SVG frame: Safari places boxes inside a `foreignObject` wrongly. No `zoom`: it lays text out again. Measured in Chromium against the same sections unscaled: slides at most 0.6 %, pages at most 1.4 % of pixels off (a half-pixel offset of hairlines).
- Printed, every slide is a 16:9 page and every sheet page a page of its paper, turned for landscape pages.

## Known limits

- Safari on an iPhone is not yet checked against a reference.
- Slides stand whole: builds (`docs/slide-builds.md`) need a script to play.
- A file grows with the fonts the theme names: 150 to 300 KB for a deck of 18 slides.
