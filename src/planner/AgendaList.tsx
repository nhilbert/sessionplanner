import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen, Plus } from 'lucide-react'
import type { Category, Day, Group, Item } from '@/domain/types'
import { type DaySchedule, formatDuration, formatTime, parseDuration } from '@/domain/time'
import { formatDate } from '@/i18n'
import { colorVar, itemColor } from '@/store/useSettings'
import { cx } from '@/components/ui'
import { inner, type Lists } from './board'
import type { ListField } from './listFields'

/** How long each field may get, as the server allows it (server/validate.ts). */
const MAX: Record<'title' | ListField, number> = { title: 300, description: 5000, goal: 2000, method: 2000, lead: 300 }

/**
 * Text of the list that turns into a field on click, or when the keyboard reaches it: Enter or leaving saves, Escape
 * cancels, and Tab goes on to the next one. Several lines take Shift+Enter. Only what was typed is saved: if another
 * window changes the value meanwhile, leaving without typing keeps theirs.
 */
function Field({
  value,
  display,
  empty,
  label,
  lines,
  max,
  parse,
  onSave,
  className,
  inputClassName,
}: {
  value: string
  /** What stands for the value while it is not edited (a length written out); the value itself otherwise. */
  display?: string
  /** What an empty field says, so there is something to click. */
  empty?: string
  label: string
  /** The text may have several lines. */
  lines?: boolean
  max?: number
  parse?: (v: string) => unknown | undefined
  /** Without it the text is only shown (the offline copy). */
  onSave?: (v: unknown) => void
  className?: string
  inputClassName?: string
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(value)
  const done = useRef(false)
  const original = useRef(value)
  const area = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!editing) setText(value)
  }, [value, editing])
  // The field is as high as its text, so nothing scrolls inside a row.
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [text, editing])

  const shown = display ?? value
  if (!onSave) return shown ? <span className={cx(lines && 'whitespace-pre-line', className)}>{shown}</span> : null
  const begin = () => {
    done.current = false
    original.current = value
    setText(value)
    setEditing(true)
  }
  if (!editing)
    return (
      <span
        role="button"
        tabIndex={0}
        title={label}
        aria-label={shown ? `${label}: ${shown}` : label}
        onClick={(e) => {
          e.stopPropagation()
          begin()
        }}
        // Reached with Tab, the field opens at once: so the keyboard goes from field to field, typing all the way.
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) begin()
        }}
        className={cx('cursor-text rounded px-1 -mx-1 underline decoration-transparent decoration-dotted underline-offset-2 outline-none hover:bg-ink/5 hover:decoration-current', lines && 'whitespace-pre-line', !shown && 'text-ink-3', className)}
      >
        {shown || empty}
      </span>
    )
  const finish = (save: boolean) => {
    if (done.current) return
    done.current = true
    setEditing(false)
    if (!save || text === original.current) return
    const parsed = parse ? parse(text) : text.trim()
    if (parsed !== undefined) onSave(parsed)
  }
  const shared = {
    autoFocus: true,
    'aria-label': label,
    value: text,
    maxLength: max,
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
    onBlur: () => finish(true),
    className: cx('block w-full min-w-0 rounded border border-line-2 bg-surface px-1 -mx-1 -my-px py-0 outline-none focus:border-brand', inputClassName),
  }
  if (lines)
    return (
      <textarea
        {...shared}
        ref={area}
        rows={1}
        onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault()
            finish(true)
          }
          if (e.key === 'Escape') finish(false)
        }}
        className={cx(shared.className, 'resize-none overflow-hidden')}
      />
    )
  return (
    <input
      {...shared}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
    />
  )
}

/**
 * The agenda as a list: every step with its texts in full, each of them changed where it stands. The second view of
 * the planner beside the timeline (docs/ui.md): the timeline is for times and order, with rows as high as they last;
 * the list is for reading and writing the content, so it has no dragging and a row is as high as its text.
 */
export function AgendaList({
  days,
  count,
  numberOf,
  lists,
  items,
  groups,
  schedules,
  categories,
  fields,
  currentId,
  readOnly,
  onEditItem,
  onRenameGroup,
  onOpen,
  onAdd,
}: {
  /** The days shown: all of them, or the one that is opened on its own. */
  days: Day[]
  /** How many days the workshop has. */
  count: number
  /** A day's number among all days, from 1. */
  numberOf: (dayId: string) => number
  lists: Lists
  items: Record<string, Item>
  groups: Record<string, Group>
  schedules: Record<string, DaySchedule>
  categories: Category[]
  /** The fields to show under each step's title, as this device chose them. */
  fields: ListField[]
  /** The entry whose details are open beside the list. */
  currentId: string | null
  readOnly?: boolean
  onEditItem: (itemId: string, fields: Partial<Item>) => void
  onRenameGroup: (groupId: string, title: string) => void
  onOpen: (itemId: string) => void
  onAdd: (dayId: string) => void
}) {
  const { t } = useTranslation()

  const row = (id: string, dayId: string, indent: boolean) => {
    const item = items[id]
    if (!item) return null
    const slot = schedules[dayId]?.slots[id]
    const timed = item.kind === 'block' || item.kind === 'break'
    const quiet = item.kind === 'break' || item.kind === 'marker'
    const save = (field: 'title' | ListField) => (readOnly ? undefined : (v: unknown) => onEditItem(id, { [field]: v as string }))
    // A step shows the chosen fields; a note is its text; a break or a marker is its title alone.
    const shown = item.kind === 'block' ? fields : item.kind === 'note' ? fields.filter((f) => f === 'description') : []
    const on = id === currentId
    return (
      <li
        key={id}
        data-entry={id}
        aria-current={on ? 'true' : undefined}
        onClick={() => onOpen(id)}
        className={cx('flex cursor-pointer gap-3 border-b border-line py-2.5 pr-2 transition-colors', indent ? 'pl-5' : 'pl-1', on ? 'bg-accent-soft' : 'hover:bg-surface-2/60')}
      >
        <span className={cx('w-11 shrink-0 pt-px text-[13px] tnum', quiet || item.kind === 'note' ? 'text-ink-2' : 'font-bold text-brand-ink')}>{slot ? formatTime(slot.start) : ''}</span>
        <span aria-hidden className="w-1 shrink-0 self-stretch rounded-full" style={{ background: item.kind === 'block' ? (colorVar(itemColor(item, categories)) ?? 'var(--line-2)') : 'transparent' }} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <div className={cx('min-w-0 flex-1 text-[14px]', quiet ? 'text-ink-2' : item.kind === 'note' ? 'font-medium italic' : 'font-semibold')}>
              <Field value={item.title} empty={t(`kinds.${item.kind}`)} label={t('item.title')} max={MAX.title} onSave={save('title')} />
            </div>
            {timed && (
              <Field
                value={String(item.duration)}
                display={formatDuration(item.duration)}
                parse={parseDuration}
                label={t('item.duration')}
                onSave={readOnly ? undefined : (v) => onEditItem(id, { duration: v as number })}
                className="shrink-0 text-[13px] text-ink-2 tnum"
                inputClassName="w-16 text-right text-[13px] tnum"
              />
            )}
          </div>
          {shown.map((f) =>
            f === 'description' ? (
              (item.description || !readOnly) && (
                <div key={f} className="mt-0.5 text-[13px] leading-snug text-ink-2">
                  <Field value={item.description} empty={t('agendaList.add', { field: t('item.description') })} label={t('item.description')} lines max={MAX.description} onSave={save('description')} inputClassName="text-[13px] leading-snug" />
                </div>
              )
            ) : (
              (item[f] || !readOnly) && (
                <div key={f} className="mt-1 flex items-baseline gap-2 text-[13px] leading-snug">
                  <span className="w-16 shrink-0 text-[12px] text-ink-3">{t(`item.${f}`)}</span>
                  <div className="min-w-0 flex-1">
                    <Field value={item[f]} empty="–" label={t(`item.${f}`)} lines={f !== 'lead'} max={MAX[f]} onSave={save(f)} inputClassName="text-[13px] leading-snug" />
                  </div>
                </div>
              )
            ),
          )}
        </div>
      </li>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[860px] p-4 md:p-8">
      {days.map((d) => {
        const schedule = schedules[d.id]
        const ids = lists[d.id] ?? []
        return (
          <section key={d.id} className="mb-10">
            <h2 className="flex flex-wrap items-baseline gap-x-3 border-b border-ink pb-1.5">
              <span className="app-title text-[17px]">
                {count > 1 && <span className="mr-2 text-ink-2">{t('agendaList.day', { n: numberOf(d.id) })}</span>}
                {formatDate(d.date, { weekday: 'long', day: 'numeric', month: 'long' })}
              </span>
              {count > 1 && d.title && <span className="min-w-0 truncate text-[14px] text-ink-2">{d.title}</span>}
              <span className="ml-auto text-[13px] text-ink-2 tnum">
                {formatTime(d.startMin)}–{formatTime(schedule?.end ?? d.startMin)}
              </span>
            </h2>
            <ul>
              {ids.map((id) =>
                groups[id] ? (
                  <li key={id}>
                    <div className="flex items-center gap-2 border-b border-line bg-surface-2/50 py-1.5 pl-1 pr-2 text-[13px] font-semibold text-ink-2">
                      <FolderOpen size={13} className="shrink-0" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <Field value={groups[id].title} empty={t('group.untitled')} label={t('group.title')} max={300} onSave={readOnly ? undefined : (v) => onRenameGroup(id, v as string)} />
                      </div>
                    </div>
                    <ul>{(lists[inner(id)] ?? []).map((member) => row(member, d.id, true))}</ul>
                  </li>
                ) : (
                  row(id, d.id, false)
                ),
              )}
            </ul>
            {ids.length === 0 && <p className="py-3 text-[13px] text-ink-3">{t('agendaList.emptyDay')}</p>}
            {!readOnly && (
              <button type="button" onClick={() => onAdd(d.id)} className="tap mt-2 inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[13px] font-semibold text-brand-ink transition-colors hover:bg-surface-2">
                <Plus size={13} />
                {t('agendaList.addStep')}
              </button>
            )}
          </section>
        )
      })}
      <p className="no-print pb-24 text-center text-[12px] text-ink-3 md:pb-6">{t('agendaList.keys')}</p>
    </div>
  )
}
