import { useDeferredValue, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpenText, Eye, Pencil, Plus, Printer, Trash2 } from 'lucide-react'
import { newId } from '@/domain/ops'
import { plainLine } from '@/domain/markdown'
import { MAX_READING_TEXT, MAX_READING_TITLE, MAX_READINGS } from '@/domain/readings'
import type { Reading } from '@/domain/types'
import Markdown from '@/components/Markdown'
import Menu, { type MenuItem } from '@/components/Menu'
import { Button, cx, Field, Input, Modal, SectionLabel, Segmented } from '@/components/ui'
import { MarkdownEditor } from '@/planner/NotesField'
import './reading.css'

/**
 * The reading texts of a step or library entry (docs/concept.md, section 10, 2026-12-08): a line per text with its
 * title and how it begins; a click reads it, its ⋯ edits, prints and deletes it. A text is written in the notes'
 * Markdown, in the notes' field, with the text as it will read beside it. Without `onChange` the texts are read only.
 */
export function ReadingList({ readings, onChange, onPrint, heading = true }: { readings: Reading[]; onChange?: (next: Reading[]) => void; /** Opens the print view of one text. */ onPrint?: (readingId: string) => void; /** Off where the place names the texts itself (a section of the details that folds). */ heading?: boolean }) {
  const { t } = useTranslation()
  const [reading, setReading] = useState<string | null>(null)
  /** The text in the editor: one of the list, or a new one that joins it when it is saved. */
  const [editing, setEditing] = useState<Reading | null>(null)
  const canEdit = !!onChange
  const full = readings.length >= MAX_READINGS
  if (!readings.length && !canEdit) return null
  const read = readings.find((r) => r.id === reading)
  const name = (r: Reading) => r.title || t('readings.untitled')
  const save = (r: Reading) => onChange?.(readings.some((x) => x.id === r.id) ? readings.map((x) => (x.id === r.id ? r : x)) : [...readings, r])
  const remove = (r: Reading) => {
    if (window.confirm(t('readings.removeConfirm', { title: name(r) }))) onChange?.(readings.filter((x) => x.id !== r.id))
  }

  const menu = (r: Reading): MenuItem[] => [
    { label: t('readings.read'), icon: <Eye size={14} />, onSelect: () => setReading(r.id) },
    ...(canEdit ? [{ label: t('readings.edit'), icon: <Pencil size={14} />, onSelect: () => setEditing(r) }] : []),
    ...(onPrint ? [{ label: t('readings.print'), icon: <Printer size={14} />, onSelect: () => onPrint(r.id) }] : []),
    ...(canEdit ? [{ label: t('readings.remove'), icon: <Trash2 size={14} />, danger: true, separated: true, onSelect: () => remove(r) }] : []),
  ]

  return (
    <div>
      {heading && <SectionLabel>{t('readings.title')}</SectionLabel>}
      {readings.length > 0 && (
        <ul className="divide-y divide-line">
          {readings.map((r) => (
            <li key={r.id} className="flex items-start gap-1 py-1.5 first:pt-0">
              <button type="button" onClick={() => setReading(r.id)} className="group flex min-w-0 flex-1 items-start gap-2 text-left">
                <BookOpenText size={14} strokeWidth={1.75} aria-hidden className="mt-[3px] shrink-0 text-ink-3" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium group-hover:underline" title={name(r)}>
                    {name(r)}
                  </span>
                  <span className="block truncate text-[12px] text-ink-3">{r.text.trim() ? `${t('readings.words', { count: wordCount(r.text) })} · ${plainLine(r.text)}` : t('readings.empty')}</span>
                </span>
              </button>
              <Menu items={menu(r)} label={t('readings.actions', { title: name(r) })} float />
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <button
          type="button"
          disabled={full}
          title={full ? t('readings.full', { max: MAX_READINGS }) : undefined}
          onClick={() => setEditing({ id: newId(), title: '', text: '', updatedAt: '' })}
          className={cx('inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] font-medium text-ink-2 hover:bg-surface-2 disabled:pointer-events-none disabled:opacity-50', readings.length > 0 && 'mt-1.5')}
        >
          <Plus size={13} />
          {t('readings.add')}
        </button>
      )}
      {read && (
        <ReadingReader
          reading={read}
          onClose={() => setReading(null)}
          onPrint={onPrint && (() => onPrint(read.id))}
          onEdit={
            canEdit
              ? () => {
                  setReading(null)
                  setEditing(read)
                }
              : undefined
          }
        />
      )}
      {editing && <ReadingEditor key={editing.id} reading={editing} isNew={!readings.some((r) => r.id === editing.id)} onClose={() => setEditing(null)} onSave={(r) => (save({ ...r, updatedAt: new Date().toISOString() }), setEditing(null))} />}
    </div>
  )
}

/** How many words a text has, to say how long it is. */
const wordCount = (text: string): number => text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length

/** One reading text as it reads. */
export function ReadingReader({ reading, onClose, onPrint, onEdit }: { reading: Reading; onClose: () => void; onPrint?: () => void; onEdit?: () => void }) {
  const { t } = useTranslation()
  return (
    <Modal open onClose={onClose} width="max-w-3xl" top="pt-[max(1rem,env(safe-area-inset-top))] md:pt-[6vh]">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-lg font-medium [overflow-wrap:anywhere]">{reading.title || t('readings.untitled')}</h2>
        {onEdit && (
          <Button size="sm" variant="ghost" onClick={onEdit}>
            <Pencil size={14} />
            {t('readings.edit')}
          </Button>
        )}
        {onPrint && (
          <Button size="sm" variant="ghost" onClick={onPrint}>
            <Printer size={14} />
            {t('readings.print')}
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClose}>
          {t('common.close')}
        </Button>
      </div>
      {reading.text.trim() ? <Markdown text={reading.text} className="reading-body max-w-[68ch] text-[15px] leading-relaxed" /> : <p className="text-[14px] text-ink-2">{t('readings.empty')}</p>}
    </Modal>
  )
}

/**
 * A reading text in its fields: the title, and the text in the notes' field with the text as it will read beside it
 * (on a narrow screen one of the two at a time). Nothing is stored until it is saved; leaving with changes asks first.
 */
function ReadingEditor({ reading, isNew, onClose, onSave }: { reading: Reading; isNew: boolean; onClose: () => void; onSave: (reading: Reading) => void }) {
  const { t } = useTranslation()
  const [title, setTitle] = useState(reading.title)
  const [text, setText] = useState(reading.text)
  /** What a narrow screen shows of the two. */
  const [side, setSide] = useState<'text' | 'preview'>('text')
  const shown = useDeferredValue(text)
  const changed = title !== reading.title || text !== reading.text
  const tooLong = text.length > MAX_READING_TEXT
  const close = () => {
    if (!changed || window.confirm(t('readings.discardConfirm'))) onClose()
  }
  return (
    <Modal open onClose={close} width="max-w-5xl" top="pt-[max(1rem,env(safe-area-inset-top))] md:pt-[4vh]">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (title.trim() && text.trim() && !tooLong) onSave({ ...reading, title: title.trim(), text: text.replace(/\r\n?/g, '\n') })
        }}
      >
        <h2 className="text-lg font-medium">{isNew ? t('readings.newTitle') : t('readings.edit')}</h2>
        <Field label={t('readings.titleField')}>
          <Input autoFocus={isNew} value={title} maxLength={MAX_READING_TITLE} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="md:hidden">
          <Segmented
            value={side}
            onChange={setSide}
            options={[
              { value: 'text', label: t('readings.textField') },
              { value: 'preview', label: t('readings.preview') },
            ]}
          />
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className={cx(side === 'preview' && 'hidden md:block')}>
            <MarkdownEditor big height="h-[46vh] resize-none md:h-[54vh]" value={text} label={t('readings.textField')} onChange={setText} />
          </div>
          {/* as high as the field beside it, whatever the text's length: the text scrolls in its place */}
          <div className={cx('relative h-[calc(46vh+2.3rem)] md:h-auto', side === 'text' && 'hidden md:block')}>
            <div aria-label={t('readings.preview')} className="absolute inset-0 overflow-y-auto rounded-lg border border-line bg-surface-2/40 px-4 py-3">
              {shown.trim() ? <Markdown text={shown} className="reading-body text-[15px] leading-relaxed" /> : <span className="text-[14px] text-ink-3">{t('readings.empty')}</span>}
            </div>
          </div>
        </div>
        <p className="text-[12px] text-ink-3">
          {t('readings.hint')} {t('notes.syntax')}
        </p>
        {tooLong && (
          <p role="alert" className="text-[13px] text-rose">
            {t('readings.tooLong', { max: MAX_READING_TEXT.toLocaleString(), length: text.length.toLocaleString() })}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={close}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" type="submit" disabled={!title.trim() || !text.trim() || tooLong}>
            {t('readings.save')}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
