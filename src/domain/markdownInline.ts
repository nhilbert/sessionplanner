import { type Align, type Block, parseBlocks } from './markdown.ts'

/**
 * What a line of the notes' Markdown holds, read into runs: **bold**, *italic*, `code` and [links](https://…). The
 * one reader of it: the page renders from these runs (components/Markdown.tsx), and so do the print views; a reading
 * text leaves for another program as the same runs (server/standalone.ts). Nothing here is HTML, so nothing typed
 * can run as code.
 */

/** A stretch of a line with the formatting it carries. `href` only for web and mail addresses. */
export interface Inline {
  text: string
  bold?: true
  italic?: true
  code?: true
  href?: string
}

type Marks = Omit<Inline, 'text'>

/** Links work only for http(s) and mailto (guests and participants read these texts too); any other is its words. */
const SAFE_LINK = /^(https?:\/\/|mailto:)/i
// *italic*, _italic_ and __bold__ begin and end at the edge of a word, so a gender star ("Kolleg*innen und
// Leiter*innen"), a_name_with_dashes and an address with underscores stay as typed; **bold** may stand inside a word.
const WORD = '[\\p{L}\\p{N}]'
const TOKEN = new RegExp(
  [
    '\\*\\*[^*]+\\*\\*',
    `(?<!${WORD}|_)__[^_]+__(?!${WORD}|_)`,
    `(?<!${WORD}|\\*)\\*[^*\\s](?:[^*]*[^*\\s])?\\*(?!${WORD}|\\*)`,
    `(?<!${WORD}|_)_[^_\\s](?:[^_]*[^_\\s])?_(?!${WORD}|_)`,
    '`[^`]+`',
    '\\[[^\\]]+\\]\\([^)\\s]+\\)',
  ].join('|'),
  'u',
)
const SPLIT = new RegExp(`(${TOKEN.source})`, 'u')

function read(text: string, marks: Marks, out: Inline[]): void {
  const push = (piece: string, m: Marks) => {
    if (piece) out.push({ text: piece, ...m })
  }
  // split by one group: what the pattern found stands at the odd places, the text between at the even ones
  text.split(SPLIT).forEach((part, i) => {
    if (i % 2 === 0) return push(part, marks)
    if (/^(\*\*|__).+\1$/.test(part)) return read(part.slice(2, -2), { ...marks, bold: true }, out)
    if (/^`.+`$/.test(part)) return push(part.slice(1, -1), { ...marks, code: true })
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part)
    // an address that is no link leaves its words, as a run of their own: every run is a piece of the text as typed
    if (link) return push(link[1], SAFE_LINK.test(link[2]) ? { ...marks, href: link[2] } : marks)
    read(part.slice(1, -1), { ...marks, italic: true }, out)
  })
}

/** A line as runs, in order: each a piece of the line as typed, without its signs. An empty line has none. */
export function inlineRuns(text: string): Inline[] {
  const out: Inline[] = []
  read(text, {}, out)
  return out
}

/** An item of a list that is a task ("[ ] open", "[x] done"): whether it is done, and its text. */
export function taskOf(item: string): { done: boolean; text: string } | null {
  const task = /^\[( |x|X)\]\s+(.*)$/.exec(item)
  return task ? { done: task[1] !== ' ', text: task[2] } : null
}
/** The sign a task shows in place of its brackets. */
export const taskSign = (done: boolean): string => (done ? '☑' : '☐')

/** A text's blocks (markdown.ts) with every line read into runs: plain data, for a program that renders it itself. */
export type RichBlock =
  | { type: 'h'; level: 1 | 2 | 3; runs: Inline[] }
  /** The lines of one paragraph. */
  | { type: 'p'; lines: Inline[][] }
  /** A task among the items begins with its sign (☐ or ☑) as plain text. */
  | { type: 'ul' | 'ol'; items: Inline[][] }
  | { type: 'quote'; blocks: RichBlock[] }
  | { type: 'table'; head: Inline[][]; align: Align[]; rows: Inline[][][] }

const rich = (b: Block): RichBlock => {
  if (b.type === 'h') return { type: 'h', level: Math.min(3, Math.max(1, b.level)) as 1 | 2 | 3, runs: inlineRuns(b.text) }
  if (b.type === 'p') return { type: 'p', lines: b.lines.map(inlineRuns) }
  if (b.type === 'quote') return { type: 'quote', blocks: b.blocks.map(rich) }
  if (b.type === 'table') return { type: 'table', head: b.head.map(inlineRuns), align: b.align, rows: b.rows.map((row) => row.map(inlineRuns)) }
  return {
    type: b.type,
    items: b.items.map((item) => {
      const task = taskOf(item)
      return task ? [{ text: `${taskSign(task.done)} ` }, ...inlineRuns(task.text)] : inlineRuns(item)
    }),
  }
}

/** A Markdown text as blocks with their runs, as the app's own page shows it. */
export const richBlocks = (text: string): RichBlock[] => parseBlocks(text).map(rich)
