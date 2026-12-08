import { plainLine } from './markdown.ts'
import type { Reading } from './types.ts'

/**
 * Reading texts (docs/concept.md, section 10, 2026-12-08): flowing text a step gives its participants to read, kept
 * next to its slides and worksheets and copied with them (into the library and out of it). The text is the Markdown of
 * the notes, read by the one reader the notes have (markdown.ts, markdownInline.ts). A reading has no print rule and
 * is no part of the print package: it is printed one at a time from its print view.
 */

export const MAX_READINGS = 20
export const MAX_READING_TITLE = 200
export const MAX_READING_TEXT = 100_000

/** Readings copied with ids of their own (into a workshop, into the library, a duplicate). */
export const newReadings = (readings: Reading[] | undefined, newId: () => string): Reading[] => (readings ?? []).map((r) => ({ ...r, id: newId() }))

/** Whether a reading says something: one without text is not shown to participants. */
export const hasText = (reading: Pick<Reading, 'text'>): boolean => !!reading.text.trim()

/** The first lines of a text that say something, as typed, cut at `max` characters: what a list shows of a reading. */
export function firstLines(text: string, lines = 3, max = 300): string {
  const said = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, lines)
    .join('\n')
  return said.length > max ? `${said.slice(0, max).trimEnd()}…` : said
}

/** One line that stands for a reading where it has no title: its first line without the Markdown signs. */
export const readingLine = (reading: Pick<Reading, 'title' | 'text'>): string => reading.title.trim() || plainLine(reading.text)
