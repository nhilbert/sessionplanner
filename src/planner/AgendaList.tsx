import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Coffee, Flag, FolderOpen, Plus, StickyNote } from 'lucide-react'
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
 * window changes the value meanwhile, leaving without typing keeps theirs. After Enter or Escape the keyboard stays on
 * the text, closed, so the next Tab goes on from here (not back into the same field); Enter, Space or F2 opens it
 * again, and Alt+Enter, open or closed, opens the details of its row.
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
  onDetails,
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
  /** Opens the details of the row the text stands in (Alt+Enter): the way there without a mouse. */
  onDetails?: () => void
  className?: string
  inputClassName?: string
}) {
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(value)
  const done = useRef(false)
  const original = useRef(value)
  const area = useRef<HTMLTextAreaElement>(null)
  const closed = useRef<HTMLSpanElement>(null)
  /** Closed by Enter or Escape: the focus goes back to the text, and that focus does not open the field again. */
  const stay = useRef(false)
  const ours = useRef(false)
  useEffect(() => {
    if (!editing) setText(value)
  }, [value, editing])
  useEffect(() => {
    if (editing || !stay.current) return
    stay.current = false
    ours.current = true
    closed.current?.focus()
    ours.current = false
  }, [editing])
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
        ref={closed}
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
          if (!ours.current && e.currentTarget.matches(':focus-visible')) begin()
        }}
        // Closed with the keyboard on it (after Enter or Escape): the keys of a button open it again.
        onKeyDown={(e) => {
          if (e.key === 'Enter' && e.altKey) {
            if (!onDetails) return
            e.preventDefault()
            onDetails()
          } else if (e.key === 'Enter' || e.key === ' ' || e.key === 'F2') {
            e.preventDefault()
            begin()
          }
        }}
        className={cx('cursor-text rounded px-1 -mx-1 underline decoration-transparent decoration-dotted underline-offset-2 hover:bg-ink/5 hover:decoration-current', lines && 'whitespace-pre-line', !shown && 'text-ink-3', className)}
      >
        {shown || empty}
      </span>
    )
  const finish = (save: boolean, keep = false) => {
    if (done.current) return
    done.current = true
    stay.current = keep
    setEditing(false)
    if (!save || text === original.current) return
    const parsed = parse ? parse(text) : text.trim()
    if (parsed !== undefined) onSave(parsed)
  }
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === 'Enter' && e.altKey) {
      if (!onDetails) return
      e.preventDefault()
      finish(true, true)
      onDetails()
    } else if (e.key === 'Enter' && !(lines && e.shiftKey)) {
      e.preventDefault()
      finish(true, true)
    } else if (e.key === 'Escape') finish(false, true)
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
        onKeyDown={keys}
        className={cx(shared.className, 'resize-none overflow-hidden')}
      />
    )
  return (
    <input
      {...shared}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={keys}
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
    const details = () => onOpen(id)
    const duration = timed && (
      <Field
        value={String(item.duration)}
        display={formatDuration(item.duration)}
        parse={parseDuration}
        label={t('item.duration')}
        onSave={readOnly ? undefined : (v) => onEditItem(id, { duration: v as number })}
        onDetails={details}
        className="whitespace-nowrap text-[12px] text-ink-2 tnum"
        inputClassName="w-14 text-[12px] tnum"
      />
    )
    return (
      <li
        key={id}
        data-entry={id}
        aria-current={on ? 'true' : undefined}
        onClick={details}
        // Where the texts are fields, Alt+Enter in one of them opens the details, so the row is no stop on the way from
        // field to field. Where they are only shown (the offline copy), the row itself takes the keyboard, as on the timeline.
        tabIndex={readOnly ? 0 : undefined}
        aria-keyshortcuts={readOnly ? undefined : 'Alt+Enter'}
        onKeyDown={readOnly ? (e) => e.key === 'Enter' && e.target === e.currentTarget && details() : undefined}
        // Where the agenda's column is very narrow (both sidebars open in a small window), the time stands above the
        // text instead of beside it, so the text keeps a width it can be read at; the rail runs along both.
        className={cx('grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3 border-b border-line pr-2 transition-colors @xs:grid-cols-[4.75rem_auto_minmax(0,1fr)]', item.kind === 'block' ? 'py-3' : 'py-1.5', indent ? 'pl-5' : 'pl-1', on ? 'bg-accent-soft' : item.kind === 'break' ? 'bg-surface-2/50 hover:bg-surface-2' : 'hover:bg-surface-2/60')}
      >
        <div className="col-start-2 row-start-1 flex items-baseline gap-2 @xs:col-start-1 @xs:block">
          <div className={cx('pt-px text-[13px] tnum', quiet || item.kind === 'note' ? 'text-ink-2' : 'font-bold text-brand-ink')}>{slot ? formatTime(slot.start) : ''}</div>
          {item.kind === 'block' && duration}
        </div>
        <span aria-hidden className="col-start-1 row-span-2 row-start-1 w-1 rounded-full @xs:col-start-2 @xs:row-span-1" style={{ background: item.kind === 'block' ? (colorVar(itemColor(item, categories)) ?? 'var(--line-2)') : 'transparent' }} />
        {/* Wide enough, the fields stand side by side under the day's column heads; narrow, one below the other with their names. */}
        <div className="col-start-2 row-start-2 min-w-0 [overflow-wrap:anywhere] @xs:col-start-3 @xs:row-start-1 @3xl:grid @3xl:gap-x-5" style={{ gridTemplateColumns: columns }}>
          {/* A break, a marker and a note are one quiet line with the sign they have on the timeline; a break's length follows its title. */}
          <div className={cx('flex min-w-0 items-baseline gap-2 text-[14px]', item.kind === 'block' ? 'font-semibold' : 'text-ink-2', item.kind !== 'block' && '@3xl:col-span-full')}>
            {item.kind === 'break' && <Coffee size={14} aria-hidden className="shrink-0 self-center" />}
            {item.kind === 'marker' && <Flag size={14} aria-hidden className="shrink-0 self-center" />}
            {item.kind === 'note' && <StickyNote size={13} aria-hidden className="shrink-0 self-center text-amber" />}
            <div className={cx('min-w-0', item.kind === 'marker' && 'font-semibold text-ink')}>
              <Field value={item.title} empty={t(`kinds.${item.kind}`)} label={t('item.title')} max={MAX.title} onSave={save('title')} onDetails={details} />
            </div>
            {item.kind === 'break' && duration}
          </div>
          {fields.map((f) => {
            const has = shown.includes(f) && (item[f] || !readOnly)
            // A column keeps its place in a row that has nothing for it; narrow, the line is left out.
            if (!has) return item.kind === 'block' ? <div key={f} className="hidden @3xl:block" /> : null
            return (
              <div key={f} className={cx('mt-1 flex min-w-0 items-baseline gap-2 text-[13px] leading-snug', item.kind === 'block' ? '@3xl:mt-0 @3xl:pt-px' : '@3xl:col-span-full', f === 'description' && 'text-ink-2')}>
                {f !== 'description' && <span className="w-16 shrink-0 text-[12px] text-ink-3 @3xl:hidden">{t(`item.${f}`)}</span>}
                <div className="min-w-0 flex-1">
                  <Field value={item[f]} empty={f === 'description' ? t('agendaList.add', { field: t('item.description') }) : '–'} label={t(`item.${f}`)} lines={f !== 'lead'} max={MAX[f]} onSave={save(f)} onDetails={details} inputClassName="text-[13px] leading-snug" />
                </div>
              </div>
            )
          })}
        </div>
      </li>
    )
  }

  // The title's column and one for each chosen field; who leads needs the least room.
  const WIDTH: Record<ListField, string> = { description: 'minmax(0, 1.5fr)', goal: 'minmax(0, 1.2fr)', method: 'minmax(0, 1.2fr)', lead: 'minmax(0, 0.6fr)' }
  const columns = ['minmax(0, 1.4fr)', ...fields.map((f) => WIDTH[f])].join(' ')

  return (
    <div className={cx('mx-auto w-full p-4 md:p-8', fields.length > 2 ? 'max-w-[1280px]' : fields.length > 0 ? 'max-w-[1000px]' : 'max-w-[760px]')}>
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
            {fields.length > 0 && ids.length > 0 && (
              <div aria-hidden className="hidden gap-3 border-b border-line py-1.5 pl-1 pr-2 text-[12px] font-semibold text-ink-3 @3xl:flex">
                <span className="w-[4.75rem] shrink-0" />
                <span className="w-1 shrink-0" />
                <div className="grid min-w-0 flex-1 gap-x-5" style={{ gridTemplateColumns: columns }}>
                  <span>{t('item.title')}</span>
                  {fields.map((f) => (
                    <span key={f}>{t(`item.${f}`)}</span>
                  ))}
                </div>
              </div>
            )}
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
