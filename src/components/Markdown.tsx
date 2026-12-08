import { Fragment, type ReactNode, type Ref } from 'react'
import { type Block, oneLine, parseBlocks } from '@/domain/markdown'
import { type Inline, inlineRuns, taskOf, taskSign } from '@/domain/markdownInline'

/**
 * Basic Markdown for notes: headings (#, ##, ###), lists (-, *, 1.), task lists (- [ ] / - [x]), quotes (>),
 * tables (| a | b | over |---|---|), **bold**, *italic*, `code` and [links](https://…). Built from React elements only – never HTML – so nothing typed can
 * run as code, and links work only for http(s) and mailto (guests read notes too). What a line holds is read in
 * domain/markdownInline.ts, for this page and for whoever else shows such a text.
 */
export default function Markdown({ text, className, ref }: { text: string; className?: string; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className={className}>
      {blocks(parseBlocks(text))}
    </div>
  )
}

/**
 * A note item's title and text where they stand together (the guests' agenda, the printed views). The text is
 * Markdown like the facilitation notes: one plain line follows the title after a dash, anything longer (several
 * lines, a list, a heading) stands below it. Where the place sets its words in italics, give it `[&_em]:not-italic`,
 * so that emphasis still shows.
 */
export function NoteText({ title, text, titleClassName, className }: { title: string; text: string; titleClassName?: string; className?: string }) {
  const line = oneLine(text)
  if (line !== null || !text.trim())
    return (
      <>
        {title && <span className={titleClassName}>{title}</span>}
        {title && line !== null && ' – '}
        {line !== null && inline(line)}
      </>
    )
  return (
    <>
      {title && <div className={titleClassName}>{title}</div>}
      <Markdown text={text} className={className} />
    </>
  )
}

// Lines of a table and of a quote in the text's own colour, thinned: they hold on every ground (the dark theme, the
// amber of a note, paper).
const LINE = 'border-[color-mix(in_oklab,currentColor_18%,transparent)]'
const LINE_STRONG = 'border-[color-mix(in_oklab,currentColor_45%,transparent)]'
// A long word breaks (with a hyphen where the language is known) before the table grows wider than its place: the
// details' sidebar is narrow, and German words are long. A column keeps the width of a short word, so the long
// texts of one column do not press the others into single syllables; a table of many columns is moved sideways.
const CELL = 'min-w-[5em] px-2.5 py-1 first:pl-0 last:pr-0 hyphens-auto [overflow-wrap:anywhere]'

function blocks(parsed: Block[]): ReactNode {
  return parsed.map((b, i) => {
    if (b.type === 'h') {
      const cls = b.level === 1 ? 'mt-2 text-[15px] font-semibold first:mt-0' : b.level === 2 ? 'mt-2 text-[14px] font-semibold first:mt-0' : 'mt-1.5 font-semibold first:mt-0'
      return (
        <div key={i} className={cls} role="heading" aria-level={b.level + 2}>
          {inline(b.text)}
        </div>
      )
    }
    if (b.type === 'quote')
      return (
        <blockquote key={i} className={`my-1.5 border-l-2 pl-3 first:mt-0 last:mb-0 ${LINE_STRONG}`}>
          {blocks(b.blocks)}
        </blockquote>
      )
    if (b.type === 'table')
      return (
        // a table wider than its place is moved sideways in it, the notes around it stay
        <div key={i} className="md-table my-1.5 overflow-x-auto first:mt-0 last:mb-0">
          <table className="border-collapse text-left">
            <thead>
              <tr>
                {b.head.map((cell, j) => (
                  <th key={j} style={{ textAlign: b.align[j] ?? undefined }} className={`${CELL} border-b align-bottom font-semibold ${LINE_STRONG}`}>
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, j) => (
                    <td key={j} style={{ textAlign: b.align[j] ?? undefined }} className={`${CELL} border-b align-top ${LINE}`}>
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    if (b.type !== 'p') {
      const List = b.type
      return (
        <List key={i} className={b.type === 'ul' ? 'my-1 list-disc pl-5' : 'my-1 list-decimal pl-5'}>
          {b.items.map((item, j) => {
            const task = taskOf(item)
            return (
              <li key={j} className={task ? '-ml-5 list-none' : undefined}>
                {task ? (
                  <>
                    <span aria-hidden className="mr-1.5">
                      {taskSign(task.done)}
                    </span>
                    {inline(task.text)}
                  </>
                ) : (
                  inline(item)
                )}
              </li>
            )
          })}
        </List>
      )
    }
    return (
      <p key={i} className="my-1 first:mt-0 last:mb-0">
        {b.lines.map((l, j) => (
          <Fragment key={j}>
            {j > 0 && <br />}
            {inline(l)}
          </Fragment>
        ))}
      </p>
    )
  })
}

/**
 * A line with what it holds: bold, italic, code and links, as the one reader of them reads it (domain/markdownInline.ts).
 * Runs that stand together in bold are one <strong>, those in italics one <em>; of the two, the one that reaches
 * further is the outer one, as it was typed.
 */
export function inline(text: string): ReactNode[] {
  return nested(inlineRuns(text), ['bold', 'italic'])
}

type Mark = 'bold' | 'italic'
const TAG = { bold: 'strong', italic: 'em' } as const

function nested(runs: Inline[], marks: Mark[]): ReactNode[] {
  const out: ReactNode[] = []
  for (let i = 0; i < runs.length; ) {
    /** How many runs from here on carry the mark. */
    const reach = (mark: Mark) => {
      let end = i
      while (end < runs.length && runs[end][mark]) end++
      return end - i
    }
    const mark = marks.reduce<Mark | null>((best, m) => (reach(m) > (best ? reach(best) : 0) ? m : best), null)
    if (!mark) {
      out.push(leaf(runs[i], i))
      i++
      continue
    }
    const Tag = TAG[mark]
    const length = reach(mark)
    out.push(<Tag key={i}>{nested(runs.slice(i, i + length), marks.filter((m) => m !== mark))}</Tag>)
    i += length
  }
  return out
}

function leaf(run: Inline, i: number): ReactNode {
  if (run.code)
    return (
      <code key={i} className="rounded bg-surface-2 px-1 text-[0.92em]">
        {run.text}
      </code>
    )
  if (run.href)
    return (
      <a key={i} href={run.href} target="_blank" rel="noreferrer noopener" className="text-accent-strong underline underline-offset-2">
        {run.text}
      </a>
    )
  return <Fragment key={i}>{run.text}</Fragment>
}
