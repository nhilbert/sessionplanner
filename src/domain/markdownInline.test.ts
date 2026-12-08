import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import Markdown, { inline } from '../components/Markdown.tsx'
import { inlineRuns, richBlocks, taskOf } from './markdownInline.ts'

describe('the runs of a line', () => {
  it('reads bold, italic, code and links, each a piece of the line without its signs', () => {
    expect(inlineRuns('**fett** und *kursiv* und `code` und [Link](https://example.com)')).toEqual([
      { text: 'fett', bold: true },
      { text: ' und ' },
      { text: 'kursiv', italic: true },
      { text: ' und ' },
      { text: 'code', code: true },
      { text: ' und ' },
      { text: 'Link', href: 'https://example.com' },
    ])
    expect(inlineRuns('__fett__ und _kursiv_')).toEqual([{ text: 'fett', bold: true }, { text: ' und ' }, { text: 'kursiv', italic: true }])
    expect(inlineRuns('nur Text')).toEqual([{ text: 'nur Text' }])
    expect(inlineRuns('')).toEqual([])
  })

  it('carries the formatting of what stands around a piece', () => {
    // bold holds no star and italic in stars none either, as the notes always read them: inside, the other sign formats
    expect(inlineRuns('**erst _beides_ dann**')).toEqual([{ text: 'erst ', bold: true }, { text: 'beides', bold: true, italic: true }, { text: ' dann', bold: true }])
    expect(inlineRuns('_erst **beides** dann_')).toEqual([{ text: 'erst ', italic: true }, { text: 'beides', bold: true, italic: true }, { text: ' dann', italic: true }])
    expect(inlineRuns('**erst *beides* dann**')).toEqual([{ text: '**erst ' }, { text: 'beides', italic: true }, { text: ' dann**' }])
    expect(inlineRuns('*kursiv mit `code` und [Link](mailto:hallo@example.com)*')).toEqual([
      { text: 'kursiv mit ', italic: true },
      { text: 'code', italic: true, code: true },
      { text: ' und ', italic: true },
      { text: 'Link', italic: true, href: 'mailto:hallo@example.com' },
    ])
    // what stands in code is not read again
    expect(inlineRuns('`**kein** *Format*`')).toEqual([{ text: '**kein** *Format*', code: true }])
  })

  it('makes a link only of a web or mail address; any other is its words', () => {
    expect(inlineRuns('[a](http://example.com) [b](HTTPS://example.com/x_y) [c](mailto:c@example.com)').filter((r) => r.href).map((r) => r.href)).toEqual(['http://example.com', 'HTTPS://example.com/x_y', 'mailto:c@example.com'])
    for (const address of ['javascript:alert`1`', 'data:text/html,x', '/intern', 'ftp://example.com', 'vbscript:x', '//example.com', 'xhttps://example.com']) {
      const runs = inlineRuns(`vor [Wort](${address}) nach`)
      expect(runs).toEqual([{ text: 'vor ' }, { text: 'Wort' }, { text: ' nach' }])
      expect(JSON.stringify(runs)).not.toContain(address)
    }
  })

  it('leaves stars and underscores inside words as typed', () => {
    expect(inlineRuns('Liebe Kolleg*innen und Leiter*innen, *bitte* pünktlich')).toEqual([{ text: 'Liebe Kolleg*innen und Leiter*innen, ' }, { text: 'bitte', italic: true }, { text: ' pünktlich' }])
    expect(inlineRuns('Raum_2_OG und my_board_link, 2*3*4')).toEqual([{ text: 'Raum_2_OG und my_board_link, 2*3*4' }])
    expect(inlineRuns('Teil**nehmer**innen')).toEqual([{ text: 'Teil' }, { text: 'nehmer', bold: true }, { text: 'innen' }])
    expect(inlineRuns('Ein * allein und **fett***')).toEqual([{ text: 'Ein * allein und ' }, { text: 'fett', bold: true }, { text: '*' }])
  })

  it('is what the page renders from: the same words in the same formatting', () => {
    const line = 'Vor **fett mit _beidem_ und [Link](https://example.com)** und `code`, [kein Link](javascript:x)'
    const html = renderToStaticMarkup(createElement('p', null, inline(line)))
    expect(html).toBe('<p>Vor <strong>fett mit <em>beidem</em> und <a href="https://example.com" target="_blank" rel="noreferrer noopener" class="text-accent-strong underline underline-offset-2">Link</a></strong> und <code class="rounded bg-surface-2 px-1 text-[0.92em]">code</code>, kein Link</p>')
    // the words of the page are the words of the runs
    expect(html.replace(/<[^>]+>/g, '')).toBe(inlineRuns(line).map((r) => r.text).join(''))
  })
})

describe('a text as blocks with runs', () => {
  const text = ['# Feedback geben', '', 'Feedback ist ein **Geschenk**.', 'Es braucht *Zeit*.', '', '## Drei Schritte', '1. Wahrnehmung', '2. Wirkung', '', '- [ ] offen', '- [x] erledigt', '- einfach', '', '> Merke: `kurz` bleiben', '> ### Im Zitat', '', '| Schritt | Frage |', '|:--|--:|', '| Wunsch | Was **wünsche** ich mir? |', '| Dank |'].join('\n')

  it('reads headings, paragraphs with their lines, lists, quotes and tables', () => {
    expect(richBlocks(text)).toEqual([
      { type: 'h', level: 1, runs: [{ text: 'Feedback geben' }] },
      { type: 'p', lines: [[{ text: 'Feedback ist ein ' }, { text: 'Geschenk', bold: true }, { text: '.' }], [{ text: 'Es braucht ' }, { text: 'Zeit', italic: true }, { text: '.' }]] },
      { type: 'h', level: 2, runs: [{ text: 'Drei Schritte' }] },
      { type: 'ol', items: [[{ text: 'Wahrnehmung' }], [{ text: 'Wirkung' }]] },
      // a task begins with its sign, as the page shows it
      { type: 'ul', items: [[{ text: '☐ ' }, { text: 'offen' }], [{ text: '☑ ' }, { text: 'erledigt' }], [{ text: 'einfach' }]] },
      { type: 'quote', blocks: [{ type: 'p', lines: [[{ text: 'Merke: ' }, { text: 'kurz', code: true }, { text: ' bleiben' }]] }, { type: 'h', level: 3, runs: [{ text: 'Im Zitat' }] }] },
      { type: 'table', head: [[{ text: 'Schritt' }], [{ text: 'Frage' }]], align: ['left', 'right'], rows: [[[{ text: 'Wunsch' }], [{ text: 'Was ' }, { text: 'wünsche', bold: true }, { text: ' ich mir?' }]], [[{ text: 'Dank' }], []]] },
    ])
    expect(richBlocks('')).toEqual([])
    expect(richBlocks(' \n\n')).toEqual([])
  })

  it('holds the words the page shows, and no markup', () => {
    const words = (blocks: ReturnType<typeof richBlocks>): string =>
      blocks
        .map((b) => (b.type === 'h' ? b.runs : b.type === 'p' ? b.lines.flat() : b.type === 'quote' ? [{ text: words(b.blocks) }] : b.type === 'table' ? [...b.head, ...b.rows.flat()].flat() : b.items.flat()).map((r) => r.text).join(''))
        .join('')
    const shown = renderToStaticMarkup(createElement(Markdown, { text })).replace(/<[^>]+>/g, '')
    expect(words(richBlocks(text)).replace(/\s/g, '')).toBe(shown.replace(/\s/g, ''))
    const hostile = richBlocks('<script>alert(1)</script> und <img src=x onerror=alert(1)> [x](javascript:alert`1`)')
    // what looks like markup is text, for a program that sets it as text; no address that is not a link's
    expect(hostile).toEqual([{ type: 'p', lines: [[{ text: '<script>alert(1)</script> und <img src=x onerror=alert(1)> ' }, { text: 'x' }]] }])
  })

  it('knows a task among the items of a list', () => {
    expect([taskOf('[ ] offen'), taskOf('[x] zu'), taskOf('[X] zu'), taskOf('[y] nicht'), taskOf('[ ]ohne Abstand')]).toEqual([{ done: false, text: 'offen' }, { done: true, text: 'zu' }, { done: true, text: 'zu' }, null, null])
  })
})
