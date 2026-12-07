# Standalone files – slides, worksheets and agenda for another program (2026-12-07)

A workshop's slides, worksheets and agenda, built on the server for another program to show: for example a page where the participants of a workshop find what they were shown. The module is `server/standalone.ts`; it adds no route and changes nothing in the app. A host that serves it (an instance with its own access rules) decides who may ask.

## What it builds

- `outlineOf(sources, workshopId)`: what the workshop offers. Its title and dates, its theme, every slide of the deck as the app presents it (title, agenda and break slides included, no divider slides) with its key, its place, its title, its step and day; the worksheets of the placed steps; the agenda. Each slide and sheet carries a `version`, the agenda an `agendaVersion`, the theme a `themeVersion`: a host tells a change by them without fetching the files.
- `deckFile(sources, workshopId, keys)`: one HTML file of the chosen slides, in the deck's order. Each slide keeps the footer line of its place in the whole deck, so "slide 23" means the same here as in the room.
- `sheetFile(sources, workshopId, worksheetId)`: one HTML file of a worksheet on a placed step, with the host's footer (date of the last change, page numbers, the print logo of the theme or the owner).
- `agendaOf(state)`: every day with its computed times; groups with a title and the span of their steps, blocks, breaks and markers with their short descriptions, blocks with their goals, each step under a group marked so; no notes. That is what the public agenda can show; the program that shows it chooses, as a link does. The outline carries the workshop's goal for its head.

## What never leaves

Facilitation notes, the lead, the method, the material, the members and anything of the parking lot; the goals only in the agenda and the outline's head, never in a file. The worksheets' facts block names method and material, so it stays empty in a file. Tests: `server/standalone.test.ts`.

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
