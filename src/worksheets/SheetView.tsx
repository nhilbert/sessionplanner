import { type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isLandscape, normalizeSheetHtml, stepFacts } from '@/domain/sheets'
import { formatDuration } from '@/domain/time'
import { hostSheetPage, MM, pageSize, type PaperLook, paperAccentOf, paperClasses, PLAIN_PAPER, type SheetChrome } from '@/domain/host'
import { workshopBrand } from '@/domain/theme'
import type { Paper, Worksheet } from '@/domain/types'
import { type AssetScope, api, assetUrl } from '@/api'
import { cx } from '@/components/ui'
import { useSettings } from '@/store/useSettings'
import { useThemes } from '@/store/useThemes'
import { useTheme } from '@/slides/SlideView'
import './sheets.css'

/**
 * Worksheet pages in the app (docs/worksheets.md, stage 2): sanitised again, pictures resolved, the host's footer
 * added – the date of the sheet's last change, the page number on sheets of several pages, the logo of the
 * workshop's theme – and scaled to the frame they stand in. Sizes are millimetres of the paper; at 96 dpi.
 */

export type { PaperLook, SheetChrome }
export { pageSize, PLAIN_PAPER }

export function hostSheetHtml(html: string, scope: AssetScope, chrome?: SheetChrome, paper: PaperLook = PLAIN_PAPER): string {
  return hostSheetPage(html, (hash) => assetUrl(scope, hash, 'light'), chrome, paper)
}

/** The paper of a theme, from the list of themes: built-in and folder themes print plain, logo at the foot. */
export function usePaper(theme: string): PaperLook {
  const info = useThemes((st) => st.themes.find((x) => x.id === theme))
  return useMemo(() => ({ logo: info?.paper?.logo ?? 'foot', footer: info?.paper?.footer ?? '', dark: !!info?.dark, accent: info?.paperAccent }), [info])
}

/**
 * The classes and style of the element around a page: the paper size, a dark theme turned light for paper, black and
 * white, and the accent that reads on white (else the text colour).
 */
export function paperFrame(size: string, paper: PaperLook, bw = false): { className: string; style: React.CSSProperties } {
  const accent = paperAccentOf(paper)
  return { className: paperClasses(size, paper, bw), style: accent ? ({ '--paper-accent': accent } as React.CSSProperties) : {} }
}

/** The theme and logo sheets are printed with: the workshop's (or, in the library, the settings' default) and its printout logo. */
export function useSheetBrand(workshopTheme: string): { theme: string; logo: string | null } {
  const settings = useSettings((s) => s.settings)
  const themes = useThemes((s) => s.themes)
  const brand = workshopBrand(workshopTheme, settings.theme, themes, api.logoUrl(settings))
  return { theme: brand.theme, logo: brand.logo }
}

/** "Stand 18.11.2026": when a sheet was last changed. */
export function useSheetDate(): (iso: string) => string {
  const { t, i18n } = useTranslation()
  return (iso: string) => {
    const d = new Date(iso)
    const date = Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat(i18n.language, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d)
    return t('sheets.asOf', { date })
  }
}

/** The chrome of each page of a sheet. */
export function useSheetChrome(sheet: Worksheet, logo: string | null, facts?: string): (n: number) => SheetChrome {
  const date = useSheetDate()(sheet.updatedAt)
  return (n: number) => ({ date, n, total: sheet.pages.length, logo, facts })
}

/** The facts line of a step, for the facts block of its sheets. */
export function useStepFacts(): (step: { duration: number; method: string; materials: { label: string; qty: number }[] } | undefined) => string | undefined {
  const { t } = useTranslation()
  return (step) => (step ? stepFacts(step, { duration: t('sheets.factDuration'), method: t('sheets.factMethod'), material: t('sheets.factMaterial') }, formatDuration) || undefined : undefined)
}

/**
 * How far the blocks of a rendered page run past its bottom margin, in mm, by their place among the page's blocks.
 * Nothing flows to a next page: what runs over is cut in print, so wherever a page is shown this says so.
 */
export function sheetOverflow(section: HTMLElement): Record<number, number> {
  const bottom = section.clientHeight - parseFloat(getComputedStyle(section).paddingBottom)
  const found: Record<number, number> = {}
  ;[...section.children]
    .filter((c) => c.tagName !== 'HEADER' && !c.classList.contains('sheet-foot') && !c.classList.contains('sheet-head'))
    .forEach((c, i) => {
      const el = c as HTMLElement
      const over = el.offsetTop + el.offsetHeight - bottom
      if (over > 1) found[i] = over / MM
    })
  return found
}

/**
 * Measures the pages rendered inside `root` whenever `key` changes, again when the fonts are there and a moment
 * later (pictures): `measure` gets every page's section.
 */
export function useSheetMeasure(root: RefObject<HTMLElement | null>, key: unknown, measure: (sections: HTMLElement[]) => void) {
  const fn = useRef(measure)
  fn.current = measure
  useLayoutEffect(() => {
    let alive = true
    const run = () => {
      if (alive && root.current) fn.current([...root.current.querySelectorAll<HTMLElement>('section.sheet:not(.blank-leaf)')])
    }
    run()
    void document.fonts?.ready.then(run)
    const t = setTimeout(run, 300)
    return () => {
      alive = false
      clearTimeout(t)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
}

/**
 * One page in a frame that scales it to the frame's width: a thumbnail, a page in the viewer. The frame keeps the
 * page's proportions; nothing in the page knows about its size.
 */
export function SheetPage({ html, paper, theme, scope, chrome, className, onClick, label }: { html: string; paper: Paper; theme: string; scope: AssetScope; chrome?: SheetChrome; className?: string; onClick?: () => void; label?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [over, setOver] = useState(false)
  const { t } = useTranslation()
  useTheme(theme)
  const scopeKey = scope === 'library' ? 'library' : scope.workshopId
  const look = usePaper(theme)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rendered = useMemo(() => hostSheetHtml(html, scope, chrome, look), [html, scopeKey, chrome?.date, chrome?.n, chrome?.total, chrome?.logo, chrome?.facts, look])
  const frame = paperFrame(paper, look)
  const landscape = useMemo(() => isLandscape(normalizeSheetHtml(html)), [html])
  const size = pageSize(paper, landscape)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setWidth(el.clientWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // a page whose content runs past its bottom margin shows it: a red lower edge
  useSheetMeasure(ref, `${rendered}|${paper}|${look.logo}`, ([section]) => setOver(!!section && Object.keys(sheetOverflow(section)).length > 0))
  const scale = width / size.w
  const button = !!onClick
  return (
    <div
      ref={ref}
      className={cx('relative w-full overflow-hidden bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08),0_2px_8px_rgba(0,0,0,0.08)]', button && 'cursor-zoom-in', className)}
      style={{ aspectRatio: `${size.w} / ${size.h}` }}
      onClick={onClick}
      onKeyDown={button ? (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onClick?.()) : undefined}
      role={button ? 'button' : undefined}
      tabIndex={button ? 0 : undefined}
      aria-label={label}
    >
      <div className={cx('absolute left-0 top-0 origin-top-left', frame.className)} data-theme={theme} style={{ ...frame.style, transform: `scale(${scale || 0.0001})` }} dangerouslySetInnerHTML={{ __html: rendered }} />
      {over && <span className="absolute inset-x-0 bottom-0 h-[3px] min-h-[2px] bg-rose" role="img" aria-label={t('sheets.overflow')} title={t('sheets.overflow')} />}
    </div>
  )
}
