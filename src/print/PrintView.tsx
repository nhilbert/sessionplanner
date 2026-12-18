import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Category, WorkshopState } from '@/domain/types'
import { sortedDays } from '@/domain/order'
import { dateRange, dayRows, legendCategories, type PrintVariant, workshopMarkdown } from '@/domain/print'
import { formatDate } from '@/i18n'
import { cx } from '@/components/ui'
import { DayHeading, Head, Legend, LONG_DATE } from './common'
import { OverviewTable } from './Overview'
import { Cards, Glance } from './Cards'
import { AgendaList } from './Agenda'
import { PackingSheet } from './Packing'
import { Toolbar } from './Toolbar'
import { downloadText, fileSlug, printLabels, usePrintOptions } from './options'
import { pageCss } from './page'
import './print.css'

/** One print view of a workshop with its switches; keyed by variant by the page, so the switches reload when it changes. */
export default function PrintView({ data, variant, logo, logoSource, themeName, categories, owner, onVariant }: { data: WorkshopState; variant: PrintVariant; logo: string | null; logoSource: 'theme' | 'owner' | null; themeName: string; categories: Category[]; /** Whether the reader may change the logos (the toolbar then shows the ways to them). */ owner: boolean; onVariant: (v: PrintVariant) => void }) {
  const { t } = useTranslation()
  const { options, update, reset, changed } = usePrintOptions(variant)
  const [copied, setCopied] = useState(false)
  const days = sortedDays(data.days)
  const title = data.workshop.title || t('workshops.untitled')
  const landscape = variant === 'overview' && options.landscape
  const perDay = days.map((day) => dayRows(data, day, variant, options))

  const markdown = () => workshopMarkdown(data, variant, options, printLabels(t, variant, categories), (date, long) => formatDate(date, long ? LONG_DATE : undefined))
  const fileName = `${fileSlug(title)}-${variant}.md`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown())
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      downloadText(fileName, markdown())
    }
  }

  return (
    <div className="print-root">
      <style>{pageCss(landscape, [title, dateRange(days, formatDate)].filter(Boolean).join(' · '), t('print.pageLabel'), t('print.pageOf'))}</style>
      <Toolbar variant={variant} onVariant={onVariant} options={options} update={update} reset={reset} changed={changed} onPrint={() => window.print()} onCopy={() => void copy()} onDownload={() => downloadText(fileName, markdown())} copied={copied} logoSource={logoSource} themeName={themeName} owner={owner} />
      <main className={cx('print-sheet mx-auto my-6 px-[12mm] py-[14mm] text-[12.5px] leading-[1.4] print:m-0 print:w-auto print:max-w-none print:p-0', landscape ? 'max-w-[297mm]' : 'max-w-[210mm]')}>
        <Head data={data} variant={variant} options={options} logo={options.logo ? logo : null} />
        {options.colorBars && options.legend && variant !== 'packing' && <Legend categories={legendCategories(perDay.flatMap((d) => d.rows), categories)} />}
        {variant === 'packing' ? (
          <PackingSheet data={data} />
        ) : (
          days.map((day, i) => {
            const { schedule, rows } = perDay[i]
            return (
              <section key={day.id} className={cx(i > 0 && (options.pageBreakDays ? 'page-break mt-10 print:mt-0' : 'mt-10'))}>
                <DayHeading day={day} index={i} count={days.length} schedule={schedule} rows={rows} variant={variant} />
                {variant === 'overview' && <OverviewTable data={data} rows={rows} options={options} categories={categories} />}
                {variant === 'plan' && (
                  <>
                    {options.dayOverview && <Glance rows={rows} options={options} categories={categories} />}
                    <Cards data={data} rows={rows} options={options} categories={categories} />
                  </>
                )}
                {variant === 'agenda' && <AgendaList rows={rows} options={options} categories={categories} />}
              </section>
            )
          })
        )}
        {variant === 'plan' && options.appendPacking && (
          <section className="page-break mt-10 print:mt-0">
            <h2 className="keep-next mb-2 border-b border-black/60 pb-1 text-[15px] font-semibold">{t('print.packing')}</h2>
            <PackingSheet data={data} />
          </section>
        )}
      </main>
    </div>
  )
}
