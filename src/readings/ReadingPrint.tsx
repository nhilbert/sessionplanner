import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Printer } from 'lucide-react'
import type { Reading } from '@/domain/types'
import Markdown from '@/components/Markdown'
import { Button } from '@/components/ui'
import { pageCss } from '@/print/page'
import '@/print/print.css'
import './reading.css'

/**
 * One reading text on paper (docs/concept.md, section 10, 2026-12-08), for the browser's print: A4 portrait, the
 * printout logo, the title as heading, the text flowing over as many pages as it needs, with the title and the page
 * number at the foot. The browser breaks the pages; the page's title is the text's, which the browser offers as the
 * PDF's name. `null` is a text that does not exist (any more).
 */
export default function ReadingPrint({ reading, logo }: { reading: Reading | null; logo: string | null }) {
  const { t } = useTranslation()
  const title = reading ? reading.title || t('readings.untitled') : t('readings.title')
  useEffect(() => {
    document.title = title
  }, [title])
  return (
    <div className="print-root reading-paper">
      <style>{pageCss(false, title, t('print.pageLabel'), t('print.pageOf'))}</style>
      <div className="no-print sticky top-0 z-10 border-b border-black/10 bg-[#fff8ee]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[210mm] items-center gap-3 px-4 py-2.5 text-[13px]">
          <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
          <Button size="sm" variant="primary" disabled={!reading} onClick={() => window.print()}>
            <Printer size={13} />
            {t('print.print')}
          </Button>
        </div>
      </div>
      {!reading ? (
        <p className="p-8 text-black/70">{t('readings.printMissing')}</p>
      ) : (
        <main className="print-sheet mx-auto my-6 max-w-[210mm] px-[6vw] py-[14mm] sm:px-[22mm] print:m-0 print:w-auto print:max-w-none print:px-[10mm] print:py-0">
          <header className="mb-7 flex items-start justify-between gap-6 border-b-2 border-black pb-3">
            <h1 className="min-w-0 flex-1 text-[24px] font-semibold leading-tight [overflow-wrap:anywhere]">{title}</h1>
            {logo && <img src={logo} alt="" className="max-h-12 max-w-[46mm] shrink-0 object-contain object-right" />}
          </header>
          <Markdown text={reading.text} className="reading-body" />
        </main>
      )}
    </div>
  )
}
