# Session Planner – Concept (draft 5, 2026-11-06)

Plan the agenda of a workshop by moving its steps around until the time works, keep the facilitator's notes, material and files with each step, and share the plan with co-facilitators and clients. A third app next to Zendo and the Revenue Tracker, on the same server (`sessions.` subdomain), built the same way as Zendo.

Decisions are in section 10; the stages are in section 9.

## 1. Purpose

- One place per workshop: the agenda with times, what happens in each step and why, who leads it, what is needed, and what to keep in mind while facilitating.
- Planning is hands-on: steps are dragged into place, stretched and shrunk, parked and brought back; the times follow at once, and the app shows where the plan does not fit.
- Several people can work on the same plan at the same time and see each other's changes (your own devices and windows, and invited guests).
- Later: run the workshop against the clock on a laptop or phone (live mode).

## 2. Core concepts

| Concept | Fields | Notes |
|---|---|---|
| **Workshop** | title, client, location, goal, notes, time zone (Europe/Berlin), archived | Has one or more days and one parking lot. |
| **Day** | date, title (optional), start time, target end time (optional) | Ordered by position. Times are minutes after midnight in the workshop's time zone. |
| **Agenda item** | kind, title, short description, duration, fixed start (optional), goal, method, lead, notes, material, attachments | In a day (ordered) or in the parking lot. Start and end are *computed*, never typed (section 4). |
| **Material** | list on an item (or on the workshop as a whole): label, quantity, optional link | Rolls up into the workshop's packing list (section 5). |
| **Group** | title | A heading over consecutive items of a day or the parking lot. Groups and ungrouped items share the day's order; members have their own order inside the group. |
| **Category** | name, colour | Shared by all workshops (settings); an item has one, and may override its colour. |
| **Library entry** | an item's content, or a group with its items, with their files | Shared by all workshops; inserting makes a copy, of the files too. |
| **Reading text** | title, text (the notes' Markdown) | A text the participants read, on a unit or on a library entry's unit, next to its slides and worksheets; copied with them. Printed one at a time; section 10, 2026-12-08. |
| **Attachment** | a file of the workshop (slides, handout, worksheet) | Belongs to the workshop; linked to any number of items. A library entry holds files of its own, per item. |

Item **kinds**:

| Kind | Duration | Shown as |
|---|---|---|
| Block | ≥ 5 min | a card as tall as it is long |
| Break | ≥ 5 min | a quieter card |
| Marker | 0 | a thin line with time and title ("Participants arrive", "Photo", "End") |
| Note | 0 | a short text in the flow of the agenda (a reminder, pre-work, a cue for the co-facilitator); its text takes the same basic Markdown as the facilitation notes |

Goal, method and lead make the printed plan look like a German facilitation plan (Zeit · Inhalt · Ziel · Methode · Wer · Material).

## 3. Interactive planning

The agenda is a vertical timeline per day, each item as high as it is long; several days stand side by side; on a phone they stack. The parking lot, library, packing list, files and details share a foldable sidebar on the right (full screen on a phone).

- **Drag to reorder** within a day, **between days**, and **to and from the parking lot**. While dragging, all times recompute live, so you see the effect before you drop.
- **Drag the lower edge to change the duration**, snapping to 5 minutes (with a mouse; on touch screens a tap on the length opens the time editor, section 10). From the keyboard: select an item, then `+`/`−` changes it by 5 minutes.
- **Fixed start** on any item: lunch at 12:30, the board member at 15:00. The free items around it flow; gaps and overlaps show at once.
- **Insert**: add a block, break, marker or note at the end of a day or in the parking lot, then drag it into place. **Duplicate** an item.
- **Undo/redo** (`Ctrl+Z`, `Ctrl+Shift+Z`/`Ctrl+Y`) for every change made in this window: moves, resizes, edits, deletes.
- Changes made in another window or on another device appear live.

## 4. Time rules

Computing a day (pure function, `src/domain/time.ts`):

1. Items in list order; the cursor starts at the day's start.
2. An item without a fixed start begins at the cursor. An item with a fixed start begins at that time: if the cursor is earlier, the difference is a **gap**; if the cursor is later, the difference is an **overlap** (the items before run into it). A fixed start is hard: the item stays at its time, the problem is shown, never solved silently.
3. The cursor moves to the item's end. Markers and notes take no time.
4. Fixed starts out of order (a 12:30 item below a 15:00 item) need no extra rule: they show as an overlap.
5. **Segments**: the day is cut by its fixed starts into stretches (start → lunch → board member → target end). Each shows *available* and *planned* minutes; an item that ends after the next fixed start or the target end is marked as not fitting.
6. **Day totals**: computed end against the target end, working time, break time, and the longest stretch without a break (warning above 90 minutes).
7. Parked items take no time. Moving an item to the parking lot keeps its fixed start for when it comes back.

## 5. Material and attachments

- Material entries on an item: label, quantity, optional link.
- **Packing list** of the workshop: entries grouped by label (case and spaces ignored). The quantity is the *largest* quantity of any single item, not the sum, because two steps with two flipcharts each need two flipcharts. The quantity can be overridden (e.g. cards are used up), each line can be ticked off, and marked "at the venue".
- **From the packing list to the agenda**: a line says in how many entries the thing is needed; that count opens the entries themselves, each with its own quantity, and a click on one goes there (its details open, the agenda shows it, a folded group unfolds), to see where the thing is used and to change it at its source.
- **Attachments**: PDF, pictures, Word, Excel, PowerPoint and Markdown files (with their open counterparts, plain text and CSV; no macro formats), up to 5 MB each and 500 MB per workshop. The server checks both, by the file's ending; files uploaded before these limits stay as they are. They are uploaded to the workshop or to a step, and every file of the workshop shows in its list of files with the steps that use it, however it arrived. Stored in `data/files/`, delivered only through the API (never as a public path), always as a download (`Content-Disposition: attachment`, `Content-Type: application/octet-stream`, `nosniff`, sandbox CSP), so a file can never run as a page, nor be loaded by one as script or stylesheet.
- **Library files**: a library entry holds files too, each on one of its items (in a group entry on the item they belong to). Files travel as copies, each a file of its own under its own id: inserting an entry gives the workshop copies linked to the new items, saving a step to the library gives the entry copies. A new version in the library, or a file deleted there, leaves existing workshops alone, and the other way round. A new version keeps the file's id, so its links stay.
- **Managing files**, the same in all three places: drop several at once or choose them; what is on its way and what was refused show in the list; per file download, rename (the ending stays), upload a new version, and remove. In a step, removing unlinks; the file stays in the workshop. Guests who may edit can upload and rename; a new version and deleting wipe the old file and are the owner's. Only downloads, no preview in the app.

## 6. Output

Print views (`/w/:id/print/:variant`, browser print, also to PDF), all on A4 portrait with the logo of the workshop's theme (the owner's printout logo from the settings when the theme has none), a running footer (workshop, dates, page x of y) and switches that are remembered per device. Every view has a Markdown twin built from the same switches (copy, or save as `.md`, e.g. for the photo protocol). The field names follow the German facilitation plan (Zeit · Dauer · Inhalt · Ziel · Methode · Wer · Material · Hinweise):

- **Planning overview** (`overview`): one table per day with the columns switched on (time, duration, content with description, goal, method, lead, category, material, files, notes); landscape as an option. The head repeats on every page, a row never splits. For planning and for a co-facilitator who wants everything on a few pages.
- **Moderation plan** (`plan`): built to be worked through during the workshop. Per day first the day at a glance (times, numbered steps, length, lead), then one card per step: the clock time large in the margin with end time and length, a box to tick, the step's number and title, lead and category, description, goal, method, material as a checklist, files, and the facilitation notes in full (Markdown). Breaks hatched with a box, markers as a time line, cue notes shaded, groups as section headings with their time range. Slack before a fixed start and overlaps are printed, so the facilitator sees the buffers. A card never splits across a page. Options: packing list appended, each day on a new page.
- **Client agenda** (`agenda`): clock times, titles, short descriptions and the workshop's goal; groups as sections, breaks and markers quiet; no methods, notes, slack or warnings. Goal per step, lead and durations can be switched on; the steps inside groups can be switched off, so that each group prints as one row with its time range. Days follow each other (one page for most workshops); a page per day as an option.
- **Packing list** (`packing`): a box per line, quantity, which steps need it, link, "at the venue". Files the workshop prints show as lines of their own.
- **A reading text** (`reading?reading=<id>`, and `/library/<entry>/print/reading?reading=<id>` for a library entry's): the title as heading and the text flowing over as many pages as it needs, with the title and the page number at the foot. Opened from the text's ⋯; no switches and no Markdown twin, as the text is Markdown already.
- **Print package** (Output menu, a ZIP): one file per PDF a placed step prints, named after its print job ("30x A4 einseitig – Handout.pdf"), and the print list as Markdown; see [worksheets.md](worksheets.md).

## 7. Working together

- The server is the source of truth. Every change is a small operation (set these fields of this item, create, delete); each window applies its own changes at once and sends them; the server stores them and passes them, as stored, to every open window of the workshop, the sender's included (server-sent events). Each window builds the server's state from that stream in the server's order and shows its own changes still on their way on top of it (`src/domain/sync.ts`).
- Changes are per field, so two people editing different items or different fields never collide. On the same field, the change the server stored last wins, in every window; a field you are typing in is not overwritten by someone else's change while you type, and a field you only visited does not write back what it showed.
- After a lost connection the window reloads the workshop from the server, once the changes it was sending are through. No offline editing in the first stages (co-editing matters more than offline use).
- Without the server a device can show an offline copy, read-only, when the switch is on there (2026-11-22, [offline.md](offline.md)).
- Undo works on your own changes in this window.

## 8. Access model

This section describes the core on its own. The owner's instance of this kind was retired on 2026-11-05: the app now runs as the core of the second instance (section 10), which manages workspaces, members and guests in front of the core and has its own login. The model below still holds for anyone running the core alone.

**Owner (you).** Signs in with Microsoft 365 through the existing login in front of every app (oauth2-proxy, e-mail allow-list). From stage 1, the app additionally requires the e-mail header set by the login (configurable owner list), so a routing mistake fails closed.

**Guests (co-facilitators, clients).** Guests sign in like the owner: the owner invites them as guests in Entra, puts their e-mail on the login's allow-list and shares single workshops with them in the sidebar (Zugriff). A guest sees only the workshops shared with their e-mail.

| Property | Choices |
|---|---|
| E-mail | as the login reports it, in lower case; one entry per person and workshop |
| Role | **View** · **Edit** (agenda, notes, material, slides, uploading and renaming files; not sharing, replacing or deleting files, changing the library, themes or templates) |
| Internal notes | hidden · shown, for a view guest; a guest who may edit always sees them |
| Library | off · on: the guest reads the library, and inserts from it into this workshop with edit |
| Last opened | set when the guest opens the workshop |

How it is enforced:

- One API, `/api/…`, behind the login. The app looks the guest up on every request (table `members`): owner routes refuse guests, and a workshop not shared with them answers as if it did not exist.
- Every route says who may use it, in the route inventory (`server/routes.test.ts`). The test calls each route as every kind of caller and compares the answers with that rule; a route that is not listed fails it.
- A view guest without the notes gets the workshop without facilitation notes and note items. Live updates only tell such a guest that something changed, and the window loads its filtered copy again.
- The library is closed to guests unless the owner switched it on for them in a workshop. Then they read it, read-only, under Library in the navigation (`library-view` in `server/access.ts`): with the notes when they see notes in one of their workshops, else without facilitation notes, note items and the files only note items name, as in a workshop. With the switch on in a workshop they may edit, they insert entries into it from its Library tab. Saving to the library, changing it and its trash stay the owner's (section 10, 2026-11-16).
- Removing a guest takes effect at once, also on an open page: their live-update stream ends. Changed access applies from that moment.
- The reverse proxy strips `X-Auth-Request-Email` from incoming requests; the login sets it. With `SP_PROXY_SECRET` the header counts only on requests that carry the proxy's secret (section 11).
- Guests share the owner's origin, so nothing a guest writes may run as code: notes are rendered as text (or sanitised Markdown), a strict Content-Security-Policy, attachments as downloads only (section 5). What a guest may upload and hold open is limited (section 10, 2026-11-01, slides).

On the owner's retired instance there was no public access, so no share links: every person reached the app through the Microsoft login, guests included. The second instance can share an agenda by link (section 10). Draft 4 planned links without an account (a token per link, with a label, password and expiry); they were dropped for this reason, and guest access went in by signed-in e-mail on 2026-10-29. So a guest needs an invitation at the login, and there is no password or expiry per guest. Only machines come past the login, each with its own credentials: agents over `/mcp` and OAuth, and the CRM's link list (section 11).

## 9. Stages and backlog

1. **Planning core** – done (2026-10-29).
2. **Planning comfort** – done (2026-10-29): layout and settings, categories and colours, editing title, time and duration on the card (any common way of writing a length or time), description switch, groups, library, packing-list additions, logo on printouts, duplicating a workshop with moved dates.
3. **Sharing** – done (2026-10-29): guests sign in and see only the workshops shared with them, as view or edit, with or without the notes; section 8.
4. **Claude connector (MCP)** – done (2026-10-29): Claude reads and edits workshops (draft an agenda from a brief, adjust timings, group and park items, fill the packing list, use the library), over stdio locally and over `/mcp` with OAuth as in Zendo; see [mcp.md](mcp.md).
5. **Import of the owner's sample sessions** into the hosted instance once the feature baseline stands (private material, never in this repository).
6. **Slides** – done (2026-11-01): slides as text in a small HTML subset on items and in the library, a slide pool of translated decks, themes as data, a deck per workshop with generated title, agenda and break slides, presenting from the app, a standalone HTML file and 16:9 print; see [slides.md](slides.md).
7. **Slide editor** – done (2026-11-01): slides edited as content fields next to the live slide, the layout chosen from the catalogue and carrying the content along, themes (colours, fonts, logo) made and edited in the app with contrast checks, template slides as named starting points; see [slides.md](slides.md), section 7. Since 2026-11-17 with a mouse on the slide itself, with formatting by hand that follows the theme (section 10).
8. **Preparing for several workspaces** – in preparation: section 10, 2026-11-05. No change for users.
9. **Worksheets** – stages 0 to 3a done (2026-11-18): print rules and a print package, the worksheet format, sheets on units with library, print view and connector, sheets in the print package printed job by job, the editor with fields, typing on the page and starter sheets; a theme on paper, more blocks and the page kinds (stage 4); see [worksheets.md](worksheets.md).
10. **Slide builds** – stage 1 done (2026-11-26): a slide can come on in stages while it is presented, by one switch in the editor, in every window of the presentation and in the HTML file; adjusting, timed builds and the theme's motion are stages 2 and 3; see [slide-builds.md](slide-builds.md).
11. **Reading texts** – done (2026-12-08): texts for the participants to read on units and library entries, written in the notes' Markdown, printed from their own print view, read and written by agents, and handed to another app as blocks of text by the standalone functions; section 10, 2026-12-08.

**Backlog** (no order):

- Moving several selected items at once, and shortening them by a percentage.
- Day variants: a snapshot before a rework, and going back to it.
- Minimum duration and "optional" per item, with fit suggestions for a stretch that is over.
- Asking before saving the same item to the library twice.
- Live mode on laptop or phone (section 4.2 of draft 2): now line, countdown, ahead/behind, re-forecast, planned against actual. Its first slice is done (2026-11-24): breaks set live in the presenter view, the re-forecast there and the countdown on the break slide. Still open: actual times of other steps, a now line, and keeping planned against actual beyond the day (for real durations in the library).
- Slides: updating placed copies from the library; themes and templates through the connector; moving a slide between items through the connector; selecting several slides to move or remove at once.
- Slide builds beyond stage 1 ([slide-builds.md](slide-builds.md)): saying what comes together and what stands from the start, timed builds, the motion as a choice of the theme, diagram and matrix slides, PowerPoint animations.
- Breakout groups in parallel; real durations from past workshops in the library; a balance view of the categories; link to the CRM project.
- Logos named by their ground instead of by place: "on a light ground" and "on a dark ground" for each theme, chosen by the app by the brightness of what they stand on (slide background, field, white paper), so a dark partner theme can bring its colour logo for the printouts. Existing logos would move by the brightness of their theme's background. Wait for the first dark partner theme.
- Print: a "cut if short on time" / plan B field per step and a per-step timing of the notes, as facilitator guides recommend; a Markdown export through MCP for agents.

## 10. Decisions

**2026-11-06, after a review of the whole code**

- Library files follow their ids through a save, not the place of their items: taking an item out of a group no longer hands its files to the next one. Files of an item taken out go; a file added meanwhile stays with its item.
- A guest places only pictures the workshop holds or has held, what they uploaded to it, what the pool of the workshop's theme offers (until 2026-12-07: any theme's pool) and (since 2026-11-16, with the library switched on for them there) what the library's slides show (`mayPlace`, table `workshop_assets`). Reading still goes by what the slides show, which is safe only because of this check. A workshop remembers what it has held, or undo would fail.
- A build can give a set of data a storage budget (`server/budget.ts`): all files, pictures and theme files count, the trash too, through uploads, copies and duplicates, for agents as well. A write holds its room before it writes, so parallel uploads cannot pass a limit together. The settings show what is used. Without a budget there is no limit.
- A workshop has a `revision` that rises with every change and is kept in the database. Snapshots and live events name it, so a window keeps what comes in before its first snapshot, applies nothing twice and passes over a late snapshot. There is no check for gaps, as guests receive only some events; a reconnect reads the workshop anyway.
- Between two tabs or two people the last save wins, as before, by choice. The revision would be what a conflict check builds on.
- Changes on their way when a workshop is left still go out, and it reads after them when opened again. Settings and agenda choices are saved one after the other, so an older state cannot arrive last. Replacing or deleting a file takes one turn per file.
- The trash removes files before their records, so a file that cannot go is tried again. A workshop in the trash stays as it went in. The exports of all data and media hold it too, apart and marked.
- An exported deck takes only the theme's own pictures and fonts, so a `url()` in a theme cannot reach another address with the rights of whoever exports. A build can leave a theme's own CSS to the real owner (`ownerOnly`, with the check on its server), as those rules apply to the whole page.
- A release passes `npm run check` of the second instance: its tests and the core's under its lockfile, on the pinned commit.

**2026-12-18, the agenda as a list**

- The planner shows the agenda in a second way, chosen in the view menu and remembered on the device: a list of every step with its texts in full. Asked for by a user who wanted to see and change the content of all steps at a glance, which the timeline cannot give: there a row is as high as the step lasts, and dragging needs that. So the two views have two jobs. The timeline is for times and order; the list is for reading and writing.
- In the list every text is changed where it stands: a click, or Tab from the field before, opens it; Enter or leaving saves, Escape discards, Shift+Enter starts a new line. The length stands under the start time and is typed. The start times are computed as everywhere and only shown. A click beside the texts opens the details in the sidebar, as in the timeline.
- Which fields the list shows beside a step's title is chosen in the view menu (short description, goal, method, who) and remembered on the device, like the zoom. Where the list is wide enough the fields are columns side by side under a line of column heads; where it is narrow they stand one below the other with their names. A row of switches always in sight above the list was tried and dropped: a setting made once does not earn a line of the screen. This is the choice of fields considered and dropped for the timeline a few hours before: there it made rows that no longer matched their length; here a row is as high as its text anyway.
- The list has no dragging, no insert marks between entries, no fixed-start editor and no parking lot of its own: those stay with the timeline and the sidebar. A step can be added at the end of a day. Nothing of the list is saved in the workshop, and no other output changes.

**2026-12-18, a day's title, and a description that stays in sight**

- A day of a workshop with several days carries a title: a few words on what the day is about, under its date in the planner, after the date on the printouts, in the Markdown and in the guests' agenda. Asked for by a user who plans several days; a group or a marker at the start of a day said the same only by a detour. A workshop of one day shows no day title anywhere, in the planner or on paper: the workshop's own title says it; a title set before the other days were removed is kept and shows again with a second day. The generated title slides do not show it yet. Agents set it with `day_add` and `day_update`.
- A unit too short for a line of description shows the description's first line beside its title. Until then a description vanished from the agenda when a unit was dragged shorter, which read as lost text. Considered and dropped: a switch that shows descriptions always and gives up rows as high as they last (dragging a unit's edge needs that height), and switches for the fields a row shows (the planning overview is that table already).

**2026-12-08, reading texts**

- Besides slides and worksheets, a unit and a library entry carry reading texts: flowing text the participants read (a summary of a model, a text to prepare with, something to take home). Asked for so that such a text is kept once, in the library; so that another app can show it to participants as a page of its own; and so that it can be printed here.
- A reading text is a title and a text in the Markdown of the notes (headings, lists, task lists, quotes, tables, bold, italic, code, links), read by the one reader the notes have. No second grammar, no pictures, no HTML. A unit carries at most 20, a title has at most 200 characters, a text at most 100 000. Only units (kind block) carry them, as with worksheets; a text without words is kept but shown to nobody outside the app.
- They are copies like everything else: into the library and out of it, and with a duplicated workshop, each copy with ids of its own. A step's guests see its reading texts as they see its worksheets.
- No print rule, and no part of the print package or the packing list: a reading text is printed one at a time, from its own print view through the browser's print (A4 portrait, the printout logo, the title, the text flowing). The browser breaks the pages; there is no PDF writer and no page count to keep. A text handed out to everybody usually goes out through the other app or is printed once and copied.
- What a line holds (bold, italic, code, links) is read in one place, `src/domain/markdownInline.ts`, as runs of text with their marks. The app's Markdown component draws from these runs, and the standalone functions give a reading text as blocks of them (`readingOf`, `libraryReadingOf`, [standalone.md](standalone.md)), so another app shows the same text without reading Markdown a second time and without ever being handed markup. A link is kept only for http(s) and mailto.
- A library entry is saved whole, so its save now takes the room of an operation batch (4 MB) instead of a megabyte: twenty texts at their limit are about 2 MB of German prose. Texts in a script of several bytes a letter, all twenty at the limit, would pass that; such a save is refused as too large, and nothing is cut.
- Agents list, read, add, change and remove reading texts with five tools ([mcp.md](mcp.md)); the texts are written there, the app's own editor is the notes' field with the text as it will read beside it. The facilitator's own notes stay in `notes`.

**2026-11-26, slides that build up: stage 1** ([slide-builds.md](slide-builds.md))

- A slide can come on in stages while it is presented: its header first, then its points, cards or steps on a click each. Asked for as a guided way through the content; the copy of a slide per step, which was the only way until now, has to be kept in step by hand.
- A build is one switch of the slide, written into its markup as the class `build` beside the layout. The layout decides what a stage is; nothing is marked on single elements and nothing is animated object by object. This is the one word a stored slide carries, and renaming it later would mean touching every slide that has it: the vocabulary for more (what comes together, timed) is left open until those stages are built.
- Off unless switched on, and never a setting of a deck: the evidence for revealing content in parts is mixed (slide-builds.md, section 3), so it is a choice per slide.
- Nothing moves its place: what has not come yet keeps its room. With the content at the bottom edge, a slide half built stands with a gap; whether that reads well is to be judged in use.
- The motion is small and the same everywhere (a fade with a short rise), not the fly-in that was asked for first; it becomes a choice of the theme with stage 3.
- Whole everywhere else: thumbnails, the editor, print, PDF and PowerPoint. Only the presentation, the presenter view and the HTML file know stages.
- The stage is part of where a presentation stands, beside the slide, kept by the server like it: every window shows the same stage, whoever pages.
- Counter-argument considered: holding back the lines of a list has also done worse than showing them at once in a study of recorded lectures. Accepted because it is optional, and the format tells an assistant to use it sparingly.

**2026-11-24, breaks set live: the first slice of live mode**

- In the presenter view a chip in the header names the break shown or the next one of the day ("Pause 10:30", "Pause bis 11:30", "Pause · noch 12 Min"); a tap opens its length and end (a sheet on a phone, a dialog on a large screen), with 10, 15, 20 and 30 minutes as one tap, which also stand under the next slide when that is the break. Set one, the other follows. A header chip rather than a card in the side column, because the presenter view mostly runs on a phone, where the column with the notes is short of room anyway.
- The end is kept as a moment, not as a clock time, so every device reads the same one. A length set before the break waits for its slide: the server starts it when the slide goes on screen (a break without a slide starts at once). An end set by hand holds as it is; ± on the end goes to full five minutes, as agreed ends are round.
- Live times are not part of the plan. The server keeps them in memory beside the slide shown (src/domain/live.ts, `POST /api/workshops/:id/live`), for six hours after the last paging or change, and passes them to those who lead the presentation; view guests are not told. The agenda, the agenda slides, the printouts and the exports keep the planned times: participants see the end of their break, not how far the day is behind.
- The presenter view computes the day from the plan and the live times (the re-forecast, the same scheduleDay with the break's real start and end), so the steps after a long break show their new times, the plan beside them, instead of all reading "over". The generated break slide shows the minutes left and the end, then "Es geht weiter"; a break with slides of its own keeps them as they are.
- Break now (asked for in the review of the slice, 2026-11-24): a break that is in no plan, put in from the presenter view as the next slide. Live only, like the rest (Norman's choice over a break item written into the agenda): the server keeps it with the slide it follows and the step it interrupts, every window of the presentation generates its slide there, the re-forecast lengthens the step it interrupts by it, so that step's minutes left stay true and what follows moves (after a planned break or a marker it counts as a break of its own). It starts at 15 minutes with its dialog open, and counts from when its slide goes on screen (his choice over starting at once); until then a second "Break now" moves it rather than adding another.
- Without the server nothing can be set (the offline copy is read-only); what was set before shows on in the windows that are open, not after a reload (the live times come from the server only).
- Counter-argument considered: keeping actual times only in memory means a restart of the server forgets them, and planned against actual cannot be learned from them later. Accepted for now: they matter for one day; keeping them is the next slice, with the same shape.

**2026-11-22, an offline copy** (revises "no offline mode for now" of 2026-10-29, for reading and presenting only)

The app needs the server for everything; at a venue without Wi-Fi, or when the connection breaks during a workshop, the agenda and the slides were gone. The PDF and HTML exports helped only if made beforehand, and the HTML deck has no presenter view.

- A device keeps a copy when the switch is on there (settings, off by default: partners may work on shared laptops). After that it works by itself: no saving beforehand, no file to keep up to date.
- Kept: the workshops with a day from ten days back to thirty days ahead, the last ten opened on the device, and those pinned on it ("Keep on this device"); a workshop stays while one of these reasons holds. The settings list what is kept, why and as of when.
- Without the server the app opens as usual and looks as always: a kept workshop opens in the planner, read-only, with its details, printing, the presenter view and presenting; a bar says as of when. When the connection breaks while a workshop is open, what is shown stays and turns read-only. It answers at once: after one request without an answer the copy answers the rest straight away (revised the same day, after the first use: the guests' agenda shown at first looked like another app, and waiting four to six seconds per request made the list, the theme and the slides come late).
- Read-only by decision: editing offline would mean merging changes made apart, and co-editing still matters more. Following a presentation on a phone needs the server.
- The switch deletes the copy, and so does signing out in a build with a sign-out; another person signing in on the device deletes what was kept for the one before.
- A service worker built with the app; the rules of what it keeps are in `src/offline/policy.ts`, the whole in [offline.md](offline.md). A single offline file per workshop (a snapshot to save by hand) was proposed first and set aside for this.

**2026-11-19, the workshops by time and by client** (revises the workshops list of 2026-10-29 and its sort of 2026-11-06)

The list was built for a handful of workshops: one flat list, newest date first. After some years it holds hundreds; then the next workshop is not on top once several are planned, nothing divides what is coming from what is over, and "what did we do for this client last year" means scrolling.

- Time is the order one works in. Today divides the list: what stands next (large), what is planned (nearest first), what has no date, and what is over, year by year; the years are folded but the latest, and a folded year says how many workshops and days it held and for whom. A workshop that still runs today counts as coming. The sort by title, client or the day of a change is gone: time orders, the search finds.
- The client is a second way to look at the same workshops, not a second place to keep ("By client", remembered per device): the clients as a list (who has a workshop coming first, then who was last worked for; or A to Z), beside it everything done for one of them, with a new workshop for that client and the copy at every line. A client's name in any line leads there too. The clients one worked for once stand together as "single jobs", so they do not fill the list.
- A client is its name, however it was typed (capitals and spaces do not make a second one, `clientKey`), and the client's field suggests the names there are, so one client is typed the same way every time. There is no table of clients, nothing to keep up beside the workshops.
- The search finds both: clients whose name holds what was typed, then workshops of all years by title, client, place or year, the archived ones too. No filters: finding goes by typing or by the client. A year to jump to and a column of filters were drawn and left out.
- Archiving stays (it takes a workshop out of every view until asked for) but is needed less: what is over steps back by itself.
- A line carries the workshop's actions (duplicate, archive, delete), so a copy of an old workshop no longer means opening it. Selecting several is a mode, as in the library.
- The order is `src/domain/workshopsView.ts`, with "today" as an argument; the rules of the look are in [ui.md](ui.md). Three directions were drawn first (by time, a catalogue with filters, by client); this is the first with the third as its second view.

**2026-11-19, the library ordered by category, an entry on a page of its own** (revises "the library opens as a list" and the entry opened inside it, of 2026-11-16)

- The category orders the library: one section per category, then the entries without one, then the groups. While preparing, the question is which input, which exercise; the sections answer it before any filter is touched. The sort orders the entries inside a section.
- The filters stand beside the entries on a wide screen (sections, what an entry holds, tags), each option with the number of entries it would show (`src/domain/libraryView.ts`); they take over what tabs per category would do, so there are none. On a narrow screen the sections are chips under the search field, which stays in reach while the page scrolls, and the other filters open as a sheet.
- The two views have two jobs: lines to scan, cards to browse by the picture. A card shows the entry's first slide; most entries hold slides, and a card that showed text only would say little more than a line does. An entry without slides says in the picture's place what it is.
- An entry opens as a page of its own (`/library/:id`), which reads first and is edited part by part (a pencil per part, the fields saving as they are left; the facts beside the text are fields at once). It replaces the fields that unfolded inside the list and pushed the other entries away. Goal, method, lead and material are edited there too; before, the library showed them without a way to change them. The list's search, filters and place are kept per entry of the browser's history (`libraryListView`, `src/store/useLibrary.ts`): the way back from an entry finds them, a fresh visit of the library does not. An entry's page is told the list it was opened from and pages through it in that order; paging replaces the page in the history, so the step back still leads to the list.
- Selecting several entries is a mode ("Select"), not a tick in front of every line: the lines stay links to their pages.
- Three directions were drawn first (the entry beside the list as in the agenda, a catalogue with a table and large pictures, an index of cards paged through in a dialog); this is the second round's mix of them. The rules are in [ui.md](ui.md).

**2026-11-18, worksheets** (revises "the printouts stay black on white" of 2026-11-04 for worksheets only)

Printed material for steps: worksheets and handouts, with a print rule per sheet (off, per person, per group, once, a count) and one print package per workshop with a file per print job. Sheets belong to steps and are copies like slides and files; no central collection. They are written in the app as building blocks in the slide format's HTML subset; PDFs made elsewhere stay and take the same rule, unread and unmerged. Stage 0 (the rule and the package for attached PDFs) comes first. Decisions, format, blocks and stages: [worksheets.md](worksheets.md).

**2026-11-19, an entry's details in order** (revises the order of the item pane, unchanged since stage 1)

The details had grown field by field into one column about two screens long: the switch of the kind and the colour dots on top, empty fields as large as filled ones, the notes below six fields, and material, files, slides and worksheets out of sight. Three layouts were drawn and compared (lines and folding sections in the sidebar; tabs; a wide two-column view); chosen: the first, with the wide view as its large state. The rules are in docs/ui.md, "The details of an entry".

- Nothing was taken away and no data changed: the same fields, in another order and form. The kind moved into the head, the own colour into the category's menu, a material's link behind a button of its row.
- Folding is a choice per device, not per entry: who never uses worksheets folds them once.
- The large details replace the agenda instead of lying over it, so nothing is hidden behind a layer; the agenda keeps its scroll position and the slim list keeps the entry's place in view. They are not remembered: enlarging is asked for per entry, since most visits to the details are short.
- Not built: tabs inside the details (they hide what an entry has), and a reading view of the notes by default (the field stays the editor it was).

**2026-11-18, one place per kind of thing** (revises the planner header of "phones", 2026-10-29, and the theme in the Slides tab of 2026-11-04)

Functions had been placed one by one as they came: printing in the header, presenting and the slide files in the Slides tab, the ZIP export, duplicating, archiving and deleting at the foot of the details, sharing as a tab of its own; the theme in two places; a step's actions at the foot of its long details, a group's in a ⋯, a day's as an icon that only showed on hover. Now one rule says where a thing is:

- **The header holds the workshop as a whole**: title, the live dot (with the client line), undo and redo, View (descriptions, zoom), Share (the access list, now a dialog), Output (the four printouts and the slides printed; the slides as PowerPoint, PDF or HTML, each with a line on what it gives; the ZIP), Present as the one main button with the presenter view in its arrow, and the workshop's ⋯ (a day more, duplicate, archive, delete apart). On a phone the same groups sit in one ⋯, with undo, Present and the sidebar beside it. The deck is put together when it is saved, so the header does not build it on every change.
- **The sidebar has two modes.** Its tabs are the workshop's tools, labelled under their icons: parking lot ("Speicher" on the tab), library, material (the packing list and the files together), the slides (the deck: its options and sorting) and the details (the theme is chosen there only). A step opened from the agenda is an inspector over them, headed by what it is and when ("Einheit · 10:00–10:30"), with ⋯ and ×; no tab is marked while it is open and choosing a tab closes it. The back button that named the last tab, whatever the step had to do with it, is gone. On a phone, details opened from the agenda show without the tabs and × returns to the agenda.
- **Every object's actions are in its ⋯, in one order**: duplicate, keep in the library, move to the parking lot, then apart and in red: delete. Steps, groups (which can now go to the parking lot from the menu too), days (showing one day alone, deleting it) and slides follow it.
- **The slides area in the navigation is "Folienpool"** (Slide pool), so it is not mistaken for the workshop's Slides tab.
- **Presenter view**: one "Edit slide", next to the current slide; the keys behind a keyboard button instead of across the top bar; "All slides" (G) shows the deck as a grid to jump to any slide, as PowerPoint's presenter view does (added 2026-11-23).

**2026-11-17, slides are edited on the slide** (revises "no contentEditable on the slide" of 2026-11-01)

- With a mouse, a click on a text of a slide types into it, a click on a picture or an entry selects it, and a bar above the selection formats, replaces and removes (docs/slides.md, section 7, "On the slide"). The fields beside the slide stay and follow; both write the same slide document, so nothing can be made on the slide that the fields cannot hold.
- The objection of 2026-11-01 stands where it was strongest: phones and touch screens keep the fields only. On a phone the slide's text is too small to hit, the keyboard covers it, and the system's selection menu cannot be moved out of the way.
- Formatting by hand is allowed, as names: size steps relative to the theme's size and places of the theme's palette, bold, italic, not bold. A slide keeps them through a change of theme, and the theme decides what they look like. Literal colours and pixel sizes stay out (`style` stays forbidden): they would not follow a dark theme, and they are what makes decks drift apart. Counter-argument considered: "the red of the client's logo, in every theme" cannot be written; the theme's accents are where a brand's colours belong.
- Still content, not pixels: nothing is dragged or resized, a layout's fixed places are emptied instead of removed, and a change the layout cannot hold is refused.

**2026-11-17, slides are sorted where they are seen**

- Sorting, removing and moving a slide to another step had been possible only inside the editor, one slide and one place at a time, and moving between steps not at all. Now it happens on the thumbnails: in a step's details and in the workshop's Slides tab a thumbnail is dragged to its place, and its menu moves it to any step, duplicates and removes it (docs/slides.md, section 7).
- A thumbnail dropped on the left half of another goes before it, on the right half after it, in the step of the slide dropped on; a line shows where, and nothing moves before the drop. A list that reshuffles while dragging was considered and dropped: at the edge between two steps it cannot tell the end of one from the start of the next.
- Generated slides (title, agenda, break) stay where the plan puts them and are no targets. A step without slides is not in the deck, so "Move to …" in the menu lists every step that can carry slides, the parking lot's too.
- Dragging is for the mouse. On touch screens the menu does the same, so scrolling a list never starts a drag (as with the agenda cards' length, 2026-10-30).
- In a workshop, removing from a thumbnail does not ask: the planner's undo brings the slide back, and a notice says so. The editor still asks, and so does the library, which has no undo.
- A slide keeps its id when it moves. One slide at a time; a selection of several is left for later.

**2026-11-16, the library for guests, by a switch** (until then it was the owner's alone, section 8)

- The library stays closed to guests. Per guest and workshop the owner can switch on "Reads the library" in the access tab, beside the notes (`library` of the member, off unless set). A first version of the same day opened it to every guest of any workshop; that was a misreading of what was asked and was taken back before any guest existed.
- With the switch on in one of their workshops a guest reads the library, read-only: the list with its search, tags and sort, each entry opened with its fields, files and slides. No ticks, no editing, no trash. The navigation shows Library to them (`/api/me` says so with `library`).
- What such a guest reads follows the notes rule of a workshop: who sees notes in one of their workshops (edit, or view with the notes shown) reads the library with them; the others without facilitation notes, note items (an entry that is one is left out) and the files only note items name. Its pictures and files are served to guests only as far as that view shows them.
- With the switch on in a workshop they may edit, a guest inserts entries into that workshop from its Library tab, as the owner does: the entry's files are copied in (`POST /api/library/:id/copies/:workshopId`) and its slide pictures may be placed (`mayPlace`). In another workshop of theirs without the switch, they cannot.
- Saving a step or a group to the library, changing it and its trash stay the owner's; agents too (section 7).
- A host in front of the app can let somebody in as the owner who only reads the library: `/api/me` may carry `libraryEdit: false`, and the app then shows the library read-only and hides "Save to library" (the second instance does this for workspace members; refusing the changes is the host's).

**2026-11-16, lists to sort and select in, tags and a trash for the library**

- The library and the list of workshops share one way of working (`src/components/collection.tsx`): a sort that is remembered per device, a selection of several rows (Shift-click for a range, "select all" means the rows shown, and a row a search or tag filter hides leaves the selection) with a bar of actions, and the trash at the end. Each list keeps its own rows and actions. Template slides stay as they are for now: their order is the picker's, set by hand.
- The library opens as a list, sorted by title, length, or the day an entry was made or last changed; the cards remain as a second view. Text-heavy entries scan better as lines; the cards show more of one entry.
- Library entries carry tags: free words, stored trimmed and once whatever their capitals (`src/domain/tags.ts`). They filter the library as chips of one size in the order of their names, each with the number of entries it would leave; several chosen tags narrow the list (an entry carries all of them). A cloud that sizes tags by how often they occur was considered and dropped: it reads worse and says little in a library of this size. Workshops and template slides have no tags.
- Selected entries are tagged, given a category or colour, or deleted together (`POST /api/library/batch`); selected workshops are archived or deleted. Titles and texts are not changed in bulk.
- Deleting a library entry puts it into the trash for 30 days, like a workshop, with its files; then it goes for good. It is not asked first: a note offers the way back, and only deleting for good asks. Deleting workshops still asks, because their sharing ends and a restore does not bring it back.
- In the trash an entry is gone for everything else: lists, saves, its files and agents. The exports of all data and media hold it, apart and marked. Agents delete into the trash too (`library_delete`) and set tags (`library_create`, `library_update`).

**2026-11-06, a trash for workshops**

- Deleting a workshop puts it into the trash for 30 days (`TRASH_DAYS`); then it is deleted for good, with its files. Until then the owner restores it from the trash, at the end of the list of workshops, or deletes it for good there.
- A workshop that is being deleted for good cannot be restored at the same moment (2026-11-26): its files go first, which takes a moment, and a restore in between answered "restored" for a workshop that was gone right after. The restore is refused (409) until the deletion has ended.
- In the trash a workshop is gone for everyone at once: its address, files, live updates and agents answer as for a workshop that does not exist, open windows close, and it is left out of every list (the CRM's link list included). Its days, items and files stay as they were, on disk too.
- Sharing ends when it goes into the trash: a restored workshop is shared with nobody. Deleting is also how access is taken away, and a restore should not hand it back unasked.
- The server empties the trash at the start and at every hourly check (with the backup), and before it lists the trash. Backups keep what was in the database on their day, as before.

**2026-11-05, several workspaces later**

- The core should be able to serve several separate workspaces later. A workspace holds everything that belongs together: workshops, library, decks, themes, templates, settings and files. Nothing of one workspace is reachable from another, through any route, export, live update or agent connection.
- Local use and today's hosted instance go on as they are, without choosing a workspace and without moving any data. Several workspaces are for a separate second instance, for invited partners. Nothing is built yet, and users see no change.
- Login and accounts stay outside the core, behind a small interface, so the core depends on no provider.
- Guests of a workshop (section 8) stay a thing of their own, apart from belonging to a workspace. Two roles in a workspace: the owner, who alone invites, and members, who see and edit everything in it.
- One database and files folder per workspace, plus a small central database for people and memberships: nothing of one workspace can be reached by a wrong query in another, and today's queries stay as they are. A new workspace gets copies of a starter pack, nothing shared.
- This holds only while nothing is shared live between workspaces, workshops never move between them and one server runs the app. A feature that breaks one of these reopens the decision.
- An instance can switch on a read-only agenda page per workshop, reachable without signing in: the client agenda and nothing else, revocable, created by owners and members. Off by default, and the owner's hosted instance stays without it.

**2026-11-04, branding per workshop** (revises "only the owner's logo on the printouts" of 2026-10-29)

- A workshop's theme is its branding, called "Branding (theme)" wherever it is chosen: in the workshop's details, in its Slides tab and, for new workshops, in the settings; "Default" there names the theme it stands for. It drives the slides and the printouts alike, and stays with the owner (guests with edit rights may not change it, like archiving).
- A guest sees only the themes their workshops show in (2026-12-07, after a security review: a theme is often a client's branding, and a guest of one client saw every other's): the built-in one, the theme of each workshop shared with them (the settings' default for one without its own), with the library switched on also the settings' default, in which the library shows its slides. Another theme is left out of the list, and its stylesheet, files, logos and pool answer as if it did not exist; of the pools a guest loads and places only the workshop's theme's (`visibleThemes`, `repo.workshopTheme`). The owner, and in the cloud every workspace member, sees all. The settings stay readable for guests: the categories, the default theme and the owner's own logo are needed to show a workshop.
- The printouts show the theme's logo for paper: the uploaded logo of a light theme, or `logo.svg`/`.png`/`.webp`/`.jpg` beside a folder theme's theme.css. A dark theme's logo is made for its dark ground and would vanish on white paper, so a dark theme has none for paper. Without one, the owner's printout logo from the settings stands there. The theme list (`GET /api/themes`) carries each theme's `printLogo`, so guests' printouts show it too.
- Each print view says where its logo comes from (the branding, or the settings and why) and has a switch "Logo", remembered like the others, for a neutral printout without changing the branding. The theme editor says that the logo heads the printouts, and that a dark theme's does not; its logo preview stands on the theme's own ground.
- The printouts stay black on white: the theme gives them its logo, not its colours or fonts, so the rules of section 6 (no colour that carries meaning, readable on any printer) still hold.
- Counter-argument considered: a client agenda for a workshop in a partner's theme now carries the partner's logo instead of the owner's. Wanted, since agenda and slides should look like one set; a workshop that should carry the owner's logo uses a theme without a logo, or the owner's theme.

**2026-11-02, presenting together** (revises "presentation windows load the deck once" from the same day)

- The server keeps the slide each workshop's presentation shows (in memory, forgotten after six hours without paging). Every window of the presentation pages it and follows it over the live stream: the full-screen presentation, the presenter view, a phone as remote. A window opened later joins at that slide, so closing and reopening one no longer drifts. Its own paging wins over news from before it (the server's order decides); without the server, the windows of one browser still page together over a broadcast channel and tell the server where they stand once it is back. Owner and edit guests lead; view guests are not told.
- The presentation and the presenter view run on the planner's live store: a slide changed anywhere shows at once. The presenter view edits the slide shown, the next one or any other through the planner's slide editor on the deck; paging in the editor leaves the audience where it is, "Present from here" there moves it.
- On a phone the presenter view is a remote: large buttons at the thumb, a swipe on the slide, the screen kept on.

**2026-11-02, slides are looked at first**

- A slide opens to look at it: large, without fields, paging by arrows, swipe or thumbnails. Editing is one step away (Edit, E, a double-click on a text, which opens its field); Done or Escape goes back. A slide just added and "Edit slides" open straight into editing; read-only slides stay in the viewer with their note. Undo works in both. "Present from here" in the planner opens the presentation at the slide shown.
- Counter-argument considered: one more click for every change. Accepted because viewing is the common case, and the double-click on a text goes straight to its field.

**2026-11-02, slides throughout the app**

- One way to open a slide: a thumbnail outside a picker opens that slide in the editor, from a step, the slide count on an agenda card, the deck tab, the library, the templates and the pool; the editor pages within what it was opened from and says so in its header. Generated slides in the deck are shown with what they are made of and what can be done instead (details, hide, a slide of its own for a break); pool slides are read-only with "Save as template". Pickers keep selecting.
- The editor has its own history: every change a step (typing in one field one step), Ctrl+Z inside the fields too, buttons in the header; a step changed elsewhere since is dropped, not forced. In the planner the whole editing session is one undo step.
- Dialogs, sheets, menus and the editor take the focus, keep Tab inside and give it back to their opener.
- The pool, the templates and the themes form one navigation entry, Slides, with tabs; a workshop's theme is chosen in its Slides tab; "Manage themes" and "Manage templates" sit wherever a theme or a template is chosen. Owner pages send guests to their workshops.
- Accepted: concurrent changes to different slides of one step resolve by the later save.

**2026-11-02, after a review of the whole code**

- Every window applies the server's stream in order, its own changes included, and shows its pending changes on top (section 7). Before, a window skipped its own changes on the stream, so two windows that changed the same field at nearly the same time could end with different values; and a reload after a lost connection could undo a change that was still on its way.
- A field saves only what was typed in it: a field merely visited no longer writes back the text it showed over a change from another window.
- Typed lengths: whole minutes, or hours with a decimal ("1,5 h"; "1,5" alone is not a length); blocks and breaks take at least 5 minutes, as every other control already enforced. Clock times also as "9 Uhr" or "9h".
- The presenter view and "today" count in the workshop's time zone, not in UTC or the device's zone.
- The connector takes calls as large as an operation batch (4 MB), so a whole agenda or deck fits in one call; a workshop it creates is checked like the app's and is not left half-made when its details are refused.

**2026-11-01, slide editor** (revises "no slide editor" from the same morning)

- Slides are edited in the app after all, but as content, never as pixels: fields for the words next to the live slide, the layout chosen from the catalogue, the appearance from the theme. Research into slide tools pointed the same way (Beautiful.ai's constraint templates, Gamma's cards, Marp's separation of content and style, the theme/master/layout split of PowerPoint and Google Slides); the catalogue of docs/slides.md is this app's constraint, the editor fills it. The source stays reachable for what the fields do not model, and no slide is locked.
- Themes become data the owner edits in the app: ten colours, two hosted fonts, a few choices and the logo; the rest is derived in OKLab, the stylesheet is generated, the text contrast checked against WCAG 2.2. Theme folders stay for a brand that needs more than tokens. The reason to drop "themes live in the private setup": the owner should set a client's colours in minutes, not deploy a stylesheet.
- Template slides are named slides to start from, shared like the library and copied on insert. They are not masters: the catalogue's layouts are the masters, and the stylesheet owns them.
- No contentEditable on the slide. A click on the slide opens the field it shows, the field lights up its element; plain inputs behave the same on phones and with screen readers. *(Revised 2026-11-17 for a mouse: see "slides are edited on the slide" above.)*
- Guests with edit rights edit slides too; templates, themes and the pool stay the owner's.

**2026-11-01, slides**

- Slides are text, not pictures: a small HTML subset with a fixed catalogue of layouts, one stylesheet owned by the app, themes as data chosen per workshop. Pictures collapse too much (no search, no agent access, blurry at scale); PowerPoint objects are too much (merging masters, previews need LibreOffice). The way back to PowerPoint is an export (docs/slides.md, section 5a), not a round trip: the PPTX is written from the laid-out slides and never read back.
- Existing decks are translated once, by Claude with the `deck-translate` skill, against the catalogue; the result is reviewed in a static preview before it is uploaded. The translated decks form a slide pool in the app; slides are copied from the pool into items and library entries, so the pool is a source, not a dependency.
- Slides are item content and travel with the library, copies and duplicates; the library's "no files" rule then read "no attachments" (since 2026-11-05 entries hold attachments too, section 5). Pictures are assets stored once by content hash, served through the API with the workshop's access check.
- Nothing a guest writes may run: slides are sanitised on write and on render with an allowlist, SVG included; assets are raster only.
- Nothing a guest does may fill the server: a guest uploads at most 250 MB a day (files and slide pictures together; a picture the server already has costs nothing) and holds at most 10 live-update streams at once (one per window); the files of a workshop take at most 500 MB, the owner's too. The day's count and the streams are kept in memory, so a restart starts afresh (`QUOTAS` in `server/app.ts`).
- The app generates what the plan knows: title, agenda and break slides with the computed times; the facts panel of an exercise can come from the item later.
- A theme's pool keeps photos, illustrations and icons apart (2026-11-25), because they do different work: a photo can be cropped and carry a surface, an illustration stands whole beside the words and brings a text slide to life. The place decides which kind it takes (cropped: a photo; shown whole: an illustration), one kind never stands in for the other, and a place whose kind the pool lacks stays without a picture; by hand everything stays possible. See [slides.md](slides.md), section 4.
- Glyphs on section slides need a CJK font; Noto Sans JP, sliced, loaded on demand, inlined into the standalone file when used.
- No slide editor. A source field for small fixes; everything else happens outside, or through the connector later. *(Revised the same day: see "slide editor" above.)*


**2026-10-30, after trying it on a phone**

- No drag-resize on touch screens. The grip covered the lower half of a short card; the browser's touch adjustment sent taps there to it, so tapping a card rarely opened its details, and a wiggle of a few pixels changed the length. On touch, the length is changed by tapping it (time editor: common values, ±5, slider). Whether to bring direct resizing back on touch in another form is open.
- Workshops list: a search field (title, client, location; every word must match; it includes archived workshops); the client on its own line; the length of the agenda instead of the number of items (per day from its start to its computed end, breaks included, parked items not, summed over the days); the location.
- Library: cards with what an entry holds (kind, category, description, goal, method, lead, material, notes; a group's items with their lengths), two columns on wide screens; the search also looks through descriptions, goal, method, lead and categories, on the library page and in the planner's library tab.

**2026-10-30, print and Markdown**

- A4 portrait for every view; landscape only as an option of the overview table. The first version printed the plan as a landscape table in which each row forced a page of its own.
- Two views for the facilitator instead of one: the overview table for planning (columns of your choice) and the moderation plan as cards for the workshop itself. What the research into facilitation plans agreed on went into the cards: one step per block that never splits across pages, the clock time largest, a box to tick, numbered steps, goal before method, material as a checklist, the notes (Ablauf, cues) in full, a day-at-a-glance list first, the revision date on the sheet, a running footer with title, date and page x of y, and no colour that carries meaning (hatching and shading instead). Sources: the ZIM grid Ziel–Inhalt–Methode with Zeit, Material and Zuständigkeit (SV-Bildungswerk, Methode des Monats, 2010), the Bertelsmann Stiftung handout "Der Moderationsplan" (2018: Schritt · Ziel · Methodik · Hilfsmittel · Zeit), the Berufsgenossenschaften's Moderationsleitfäden (Dauer · Inhalt/Material · Hinweise für Moderierende), SessionLab's split of description (for everyone) and additional information (facilitators only), and the checklist rules of Gawande and Boorman (2010) and Degani and Wiener (NASA, 1990).
- The client agenda stays lean by default (times, titles, descriptions, goal of the workshop); goal per step, lead and durations are switches. Days follow each other so that most workshops fit one page.
- The Markdown twin is built from the same rows and switches as the printed page (`src/domain/print.ts`), so the file always matches the paper. Tables for the overview and the agenda, a section per step for the moderation plan, a task list for the packing list. No new fields in the data model: the notes hold the Ablauf and the cues.
- Switches are remembered per device and per view (localStorage), not per workshop.
- Overview, moderation plan and client agenda can mark each item with its colour (its own, else its category's) as a thin bar at the left, and name the categories in a legend under the head. Both are off by default and on paper only: the Markdown twin has no colour. The legend lists the categories whose colour is on the page; an item's own colour has no name and stays out of it. The bars are borders in the light palette, so they print without background graphics and from a dark app.

**2026-10-29, MCP**

- The agent acts as the owner (every workshop, notes included); files, sharing and deleting workshops stay in the app. No read-only scopes for now.
- Guests (co-facilitators, clients) never get MCP access: only owners (`SP_OWNERS`) can approve a connection or manage agents; there is no guest-scoped token.
- Tools take ids or titles (days also dates or numbers) and answer with computed times and warnings, so the agent can judge whether the day still works without reading the whole workshop again.
- Every write is a batch of the app's own operations: the same validation, the same transaction, and the open windows see it live through the hub. The stdio server is a separate process and has no hub: there the page is reloaded.
- OAuth is a copy of Zendo's (`server/oauth.ts`): same flow, same token lifecycle; approval is tied to the owner list (`SP_OWNERS`) instead of a separate allow-list.

**2026-10-29, phones**

The same app, not a reduced one; what differs follows the device, consistently:

- A tap on a card opens its details (no inline title editing on phones: there is no hover to tell the two apart; group headings are still renamed in place); start time and length still open their editor right from the card. Dragging is press-and-hold; the hint under the agenda says so instead of the keyboard shortcuts.
- Inserting between entries: no ⊕ stands beside the agenda on a touch screen. One round button at the lower right switches inserting on; then every gap shows as a line with a ⊕ and takes the tap (docs/ui.md, Inserting).
- Secondary choices come up as bottom sheets with labelled rows: the ⋯ menus, the kinds to insert (instead of the radial menu) and the time editor. A tap on the backdrop closes a sheet; for the time editor that saves, like a click elsewhere on desktop.
- The planner header keeps back, title, undo and the sidebar; the rest (redo, descriptions, zoom, add day, print) sits in a ⋯ menu. The day heading uses the short date and drops the focus button (the day tabs do that).
- Details opened from the agenda go back to the agenda; details opened from a sidebar tab go back to that tab.
- The bottom bar holds the pages and the settings; a build that adds to the navigation gets one "More" there instead, a sheet with the settings and the build's parts (docs/ui.md).
- Touch targets: on coarse pointers icon buttons, segmented controls, colour dots and the resize grip are larger, and small controls get an invisible 6px slop (`.tap`), so nothing drops below about 40px without moving the layout. The resize grip blocks page scrolling while it is dragged.
- Safe areas (notch, home indicator) on the shell, the full-screen sidebar, sheets and dialogs; overlays contain their scrolling. The offline state is shown as text next to the dot, on every size.

**2026-10-29, third round**

- Duplicating a workshop belongs to the current scope; the other planning-comfort ideas and live mode go to the backlog.
- Time and duration of every entry are typed directly, in any common form (90, 1:30, 1h30, 1,5 h).
- Sharing next, then the Claude connector.

**2026-10-29, after trying stage 1**

- Layout like Zendo and the Revenue Tracker: navigation on the left (foldable), settings page (language, categories, logo, default day times). Most workshops are one day, some two: one day gets a single wide, centred column, two share the width, more scroll sideways.
- The parking lot (*Themenspeicher*) moves into a foldable sidebar on the right, next to the library, packing list, files and workshop details; item details open there too (as in SessionLab's right sidebar).
- Colour coding by method categories (Input, Übung, Diskussion, Reflexion, Energizer, Organisatorisches – editable), per item overridable, and subtle: a thin bar and the faintest tint.
- Title, start time and duration are edited right on the card; short descriptions can be hidden.
- Groups: a heading over consecutive items (topic or sub-session) with time range and subtotal; collapsible, dragged as a whole; made from a Shift-click selection or by dragging items under a new heading.
- Library shared by all workshops for items and groups; inserting makes a copy (later library edits do not change workshops). Files come along as copies; each workshop keeps its own.
- Material can be added in the packing list, for the workshop in general or for an item.
- Only the owner's logo on the printouts. *(Revised 2026-11-04: see "branding per workshop".)*


**2026-10-29**

- Live mode: laptop or phone, no projector; postponed (stage 4). No separate event log for it.
- Sharing can wait (stage 3); co-editing matters more than offline use, so no offline mode for now.
- Material: packing list *and* attachments.
- UI in German and English, like Zendo. Subdomain `sessions.`.
- Breakout groups only later, if needed.
- Zero-length markers and notes in the agenda.
- Start with a minimal first stage (section 9).

## 11. Architecture

- **Stack** as Zendo: React 19 + Vite + Tailwind 4, Hono on Node 24, SQLite via `node:sqlite` with numbered SQL migrations, TypeScript, Vitest, `@dnd-kit`, i18next.
- **Domain logic** in `src/domain/` without UI or clock (time rules, ordering, packing list, operations), shared by browser and server and tested in isolation.
- **API**: `GET /api/workshops`, `POST /api/workshops`, `GET|DELETE /api/workshops/:id` (delete puts it into the trash), `GET /api/trash`, `POST /api/trash/:id/restore`, `DELETE /api/trash/:id` (for good, owner only), `POST /api/workshops/:id/ops` (a batch of operations, applied in one transaction), `GET /api/workshops/:id/events` (server-sent events), attachments under `/api/workshops/:id/attachments` and `/api/attachments/:id`.
- **Order** by a fractional position per day / parking lot; renumbered when two positions get too close.
- **Guard** as in Zendo: changes only with the app's header, from its own host and origin; hosted, the owner's e-mail header must be present and listed (`SP_OWNERS`), and with `SP_PROXY_SECRET` it counts only on requests that carry the login proxy's secret, so reaching the container port past the proxy is not enough to forge it.
- **MCP** (`/mcp`, outside `/api`, only with `SP_MCP_OAUTH=1` or `SP_MCP_TOKEN`): MCP over Streamable HTTP for AI agents, authenticated with `Authorization: Bearer` (an OAuth access token or the static token). `server/oauth.ts` serves the OAuth discovery and `/oauth/*` endpoints (clients and token hashes in `oauth_clients` / `oauth_tokens`, migration 0004); `GET/DELETE /api/mcp/connections` and `POST /api/mcp/arm` (owner only) back Settings → AI agents; hosted, a new connection can be approved only within 10 minutes after **Connect an agent** there, once, so a consent link someone else sends cannot connect their agent. The tools (`server/mcp.ts`) wrap `server/ops.ts`, which turns an agent's request into a batch of operations, validates it like the browser's, applies it through `Repo.applyOps` and publishes it on the hub. The same tools run over stdio (`npm run mcp`). See [mcp.md](mcp.md).
- **Link list** (`GET /api/link/workshops`, only with `SP_LINK_TOKEN`): the CRM links its deliveries to workshops. It authenticates with `Authorization: Bearer` and its own token, outside the login's guard, and gets id, title, client, first and last date and the archived flag of all workshops – no agendas, notes, people or files, and nothing it could change. Hosted, it is meant to be reachable only inside the server (the reverse proxy serves it on an internal port and refuses it on the public address); the token is a second line, not the only one. The CRM keeps the workshop id and title on the delivery and links to `/w/:id`, which opens behind the login as usual.
- **Order of changes**: `revision` on a workshop, named by snapshots and live events (section 10, 2026-11-06); `src/store/usePlanner.ts` puts them in order.
- **Storage**: `GET /api/storage` (owner) answers what is used and the limit, null without one; `server/budget.ts` holds the room of writes under way.
- **One container**, data in `/data` (`sessions.db`, `files/`, daily copies in `backups/`).
- **Server setup** in a private setup repository, never here (reverse-proxy block, compose file, redirect URI of the login, deploy entry).
- **Privacy**: this repository is public. Workshop data, files and `.env` stay in the gitignored `data/` folder; a pre-commit guard as in Zendo.
