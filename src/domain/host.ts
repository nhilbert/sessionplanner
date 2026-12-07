import { buildOf } from './build.ts'
import { normalizeSheetHtml } from './sheets.ts'
import { esc, normalizeSlideHtml, renderSlideHtml } from './slides.ts'
import type { PaperLogo } from './theme.ts'
import type { Paper } from './types.ts'

/**
 * The markup a host renders for a slide or a worksheet page, without the browser: the app's views and the server's
 * standalone files (server/standalone.ts) both take it from here, so a file shows what the app shows. `resolve` turns
 * a picture's asset hash into the address (or the data) it is shown from.
 */

/** The footer line of a slide, for themes that show one. */
export interface Chrome {
  label: string
  n: number
  /** The section tracker ("Teil 2 von 5"), when the deck has parts. */
  part?: string
}

/**
 * A slide as the host renders it: sanitised again and cut to its one root (slides stored before the cut may carry
 * more), pictures resolved, the footer line of themes that show one. `staged` numbers the units of a slide that is
 * shown stage by stage (src/domain/build.ts); elsewhere it stands whole.
 */
export function hostSlide(html: string, resolve: (hash: string) => string, chrome?: Chrome, staged = false): string {
  const clean = normalizeSlideHtml(html)
  let out = renderSlideHtml(staged ? buildOf(clean).html : clean, resolve)
  if (chrome) {
    const footer = `<footer class="chrome"><span>${esc(chrome.label)}</span>${chrome.part ? `<span class="part">${esc(chrome.part)}</span>` : ''}<span>${chrome.n}</span></footer>`
    const at = out.lastIndexOf('</section>')
    out = at === -1 ? out + footer : out.slice(0, at) + footer + out.slice(at)
  }
  return out
}

export const MM = 96 / 25.4
const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], A3: [297, 420], A5: [148, 210] }

/** A page's size in px at 96 dpi, turned for landscape pages. Sizes inside a page are millimetres of the paper. */
export function pageSize(paper: Paper, landscape: boolean): { w: number; h: number } {
  const [a, b] = PAPER_MM[paper] ?? PAPER_MM.A4
  return landscape ? { w: b * MM, h: a * MM } : { w: a * MM, h: b * MM }
}

export interface SheetChrome {
  /** "Stand 18.11.2026" */
  date: string
  n: number
  total: number
  logo: string | null
  /** The facts of the step the sheet is on, for its facts block. */
  facts?: string
}

/** How a theme prints (docs/worksheets.md, section 8): where its logo stands, its footer line, its ground, its accent on white. */
export interface PaperLook {
  logo: PaperLogo
  footer: string
  dark: boolean
  accent: string | null | undefined
}
export const PLAIN_PAPER: PaperLook = { logo: 'foot', footer: '', dark: false, accent: undefined }

/**
 * A worksheet page as the host renders it: sanitised again, pictures resolved, the host's footer added (the date of
 * the sheet's last change, the page number on sheets of several pages, the logo of the workshop's theme) and the
 * step's facts in its facts block, where it has one.
 */
export function hostSheetPage(html: string, resolve: (hash: string) => string, chrome?: SheetChrome, paper: PaperLook = PLAIN_PAPER): string {
  let out = renderSlideHtml(normalizeSheetHtml(html), resolve)
  // the facts block shows the step's facts; outside a step it stays empty
  if (chrome?.facts) out = out.replace(/<p class="block facts([^"]*)"><\/p>/g, (_m, more: string) => `<p class="block facts${more}">${esc(chrome.facts!)}</p>`)
  if (chrome) {
    const logo = chrome.logo && paper.logo !== 'none' ? `<img src="${esc(chrome.logo)}" alt="">` : ''
    const footer = paper.footer.trim() ? ` · ${esc(paper.footer.trim())}` : ''
    const foot = `<div class="sheet-foot"><span class="date">${esc(chrome.date)}${footer}</span>${chrome.total > 1 ? `<span class="page">${chrome.n}/${chrome.total}</span>` : ''}${logo && paper.logo === 'foot' ? logo : '<span></span>'}</div>`
    const head = logo && paper.logo !== 'foot' ? `<div class="sheet-head${paper.logo === 'head-right' ? ' right' : ''}">${logo}</div>` : ''
    // a logo at the head needs room above the page's content
    if (head) out = out.replace(/^<section class="sheet/, '<section class="sheet logo-head')
    const at = out.lastIndexOf('</section>')
    out = at === -1 ? out + head + foot : out.slice(0, at) + head + foot + out.slice(at)
  }
  return out
}

/** The accent a page prints with: the theme's accent that reads on white, else the text colour (a dark theme's turned light); none where the theme says nothing. */
export function paperAccentOf(paper: PaperLook): string | undefined {
  return paper.accent === undefined ? undefined : (paper.accent ?? (paper.dark ? '#22272E' : 'var(--fg)'))
}

/** The classes of the element around a page: the paper size, a dark theme turned light for paper, black and white. */
export function paperClasses(size: string, paper: PaperLook, bw = false): string {
  return [`paper-${size.toLowerCase()}`, paper.dark && 'paper-ink', bw && 'paper-bw'].filter(Boolean).join(' ')
}
