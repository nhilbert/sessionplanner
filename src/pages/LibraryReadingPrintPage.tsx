import { useEffect } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { useTranslation } from 'react-i18next'
import { entryItems } from '@/domain/copy'
import { useLibrary } from '@/store/useLibrary'
import { useSettings } from '@/store/useSettings'
import { useThemes } from '@/store/useThemes'
import { useSheetBrand } from '@/worksheets/SheetView'
import ReadingPrint from '@/readings/ReadingPrint'

/**
 * The print view of one reading text of a library entry (`/library/<entry>/print/reading?reading=<id>`), with the
 * logo a new workshop would print with: the one of the theme of the settings, or the owner's printout logo.
 */
export default function LibraryReadingPrintPage() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const { t } = useTranslation()
  const { entries, loaded, failed, load } = useLibrary()
  const { loaded: settingsLoaded, load: loadSettings } = useSettings()
  const loadThemes = useThemes((s) => s.load)
  const brand = useSheetBrand('')
  useEffect(() => void load(), [load])
  useEffect(() => {
    if (!settingsLoaded) void loadSettings()
  }, [settingsLoaded, loadSettings])
  useEffect(() => void loadThemes(), [loadThemes])

  if (failed) return <p className="p-8 text-rose">{t('readings.printMissing')}</p>
  if (!loaded) return <p className="p-8 text-ink-2">{t('common.loading')}</p>
  const entry = entries.find((e) => e.id === id)
  const reading = (entry ? entryItems(entry) : []).flatMap((i) => i.readings ?? []).find((r) => r.id === params.get('reading')) ?? null
  return <ReadingPrint reading={reading} logo={brand.logo} />
}
