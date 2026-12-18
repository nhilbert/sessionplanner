import { describe, expect, it } from 'vitest'
import { agendaPages, cjkCodePoints, DECK_DEFAULTS, deckOf, type DeckLabels } from './deck.ts'
import type { DeckPool } from './pool.ts'
import { DEFAULT_THEME_TITLE } from './titleVariants.ts'
import type { Item, WorkshopState } from './types.ts'

const labels: DeckLabels = { untitled: 'Ohne Titel', day: (n) => `Tag ${n}`, agenda: 'Agenda', breakTitle: 'Pause', until: (t) => `bis ${t}`, minutes: (n) => `${n} Minuten`, date: (d) => d }
const item = (id: string, over: Partial<Item>): Item => ({ id, workshopId: 'w', dayId: 'd1', position: 1, groupId: null, kind: 'block', title: id, description: '', duration: 30, fixedStart: null, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], printRules: {}, groups: 1, slides: [], worksheets: [], readings: [], categoryId: null, color: null, ...over })
const state: WorkshopState = {
  workshop: { id: 'w', title: 'Teamtag <A&B>', client: 'Example Ltd', location: 'Bonn', goal: '', notes: '', timezone: 'Europe/Berlin', theme: '', packing: {}, pictures: {}, variants: {}, materials: [], participants: null, archived: false, createdAt: '', updatedAt: '' },
  days: [{ id: 'd1', workshopId: 'w', position: 1, date: '2026-11-10', startMin: 540, endMin: 1020, title: '' }],
  groups: [{ id: 'g', workshopId: 'w', dayId: 'd1', position: 2, title: 'Block A' }],
  items: [
    item('a', { position: 1, slides: [{ id: 's1', html: '<section class="slide list"><p>eins</p></section>' }, { id: 's2', html: '<section class="slide list"><p>zwei</p></section>' }] }),
    item('b', { position: 1, groupId: 'g', duration: 45 }),
    item('pause', { position: 3, kind: 'break', title: '', duration: 15 }),
    item('note', { position: 4, kind: 'note', duration: 0 }),
    item('parked', { dayId: null, slides: [{ id: 's3', html: '<p>x</p>' }] }),
  ],
  attachments: [],
}

describe('deckOf', () => {
  it('generates title, agenda and break slides around the items\' own, in agenda order, parked items left out', () => {
    const deck = deckOf(state, labels)
    expect(deck.map((s) => s.key)).toEqual(['title:d1', 'agenda:d1:0', 'a:s1', 'a:s2', 'break:pause'])
    expect(deck[0].html).toContain('<h1>Teamtag &lt;A&amp;B&gt;</h1>')
    expect(deck[0].html).toContain('2026-11-10')
    expect(deck[1].html).toContain('<span class="when">09:00</span><span>a</span>')
    expect(deck[1].html).toContain('<span class="when">09:30</span><span>Block A</span>')
    expect(deck[1].html).toContain('<span class="when">10:15</span><span class="break">Pause</span>')
    expect(deck[1].html).not.toContain('note')
    expect(deck[4].html).toContain('<h1>Pause</h1>')
    expect(deck[4].html).toContain('15 Minuten')
    expect(deck[4].html).toContain('bis 10:30')
    expect(deck[4].caption).toBe('Pause')
  })
  it('leaves out what is switched off, and a break with slides of its own uses them', () => {
    expect(deckOf(state, labels, { ...DECK_DEFAULTS, agenda: false, breaks: false }).map((s) => s.key)).toEqual(['title:d1', 'a:s1', 'a:s2'])
    const own = { ...state, items: state.items.map((i) => (i.id === 'pause' ? { ...i, slides: [{ id: 'p1', html: '<section class="slide break"><h1>Kaffee</h1></section>' }] } : i)) }
    expect(deckOf(own, labels).map((s) => s.key)).toEqual(['title:d1', 'agenda:d1:0', 'a:s1', 'a:s2', 'pause:p1'])
  })
  it('splits a long day over two agenda slides', () => {
    const many = { ...state, items: [...state.items, ...Array.from({ length: 12 }, (_, i) => item(`m${i}`, { position: 10 + i, duration: 10 }))] }
    const agendas = deckOf(many, labels, { ...DECK_DEFAULTS, agenda: true, breaks: false }).filter((s) => s.generated === 'agenda')
    expect(agendas.map((s) => s.caption)).toEqual(['Agenda 1/2', 'Agenda 2/2'])
    expect(agendas[0].html.match(/<li>/g)).toHaveLength(11)
    expect(agendas[1].html.match(/<li>/g)).toHaveLength(4)
  })
  it('cuts a day with long titles earlier, so no agenda slide holds more than its height', () => {
    const long = 'Arbeitsphase in Kleingruppen: Erwartungen, Rollen und die nächsten Schritte klären'
    const day = (titles: string[]): WorkshopState => ({ ...state, groups: [], items: titles.map((title, i) => item(`i${i}`, { position: i + 1, duration: 10, title })) })
    const agendas = (s: WorkshopState, p: DeckPool | undefined = undefined) => deckOf(s, labels, { ...DECK_DEFAULTS, breaks: false }, p).filter((x) => x.generated === 'agenda')
    const rows = (html: string) => html.match(/<li>/g)?.length ?? 0
    // eleven rows, three of them two lines: nine fit at the compact size, two move on
    const mixed = agendas(day(Array.from({ length: 11 }, (_, i) => ([1, 4, 7].includes(i) ? long : `Schritt ${i + 1}`))))
    expect(mixed.map((s) => rows(s.html))).toEqual([9, 2])
    expect(mixed[0].html).toContain('<ol class="agenda many">')
    expect(mixed[1].html).toContain('<ol class="agenda">')
    // eight rows with a long one no longer fit at the normal size: the slide is set compact instead of running over
    const eight = agendas(day(Array.from({ length: 8 }, (_, i) => (i === 2 ? long : `Schritt ${i + 1}`))))
    expect(eight.map((s) => rows(s.html))).toEqual([8])
    expect(eight[0].html).toContain('<ol class="agenda many">')
    // beside a picture the text column is narrow: a title that fits its line without one takes two there
    const mid = 'Kollegiale Beratung in drei Runden mit Wechsel'
    const eleven = day(Array.from({ length: 11 }, () => mid))
    expect(agendas(eleven).map((s) => rows(s.html))).toEqual([11])
    expect(agendas(eleven, { pictures: ['a'.repeat(64)], illustrations: [], whole: false }).map((s) => rows(s.html))).toEqual([6, 5])
  })
  it('agendaPages: every row is placed once, a slide takes at least one row and at most eleven', () => {
    expect(agendaPages([], () => false)).toEqual([])
    expect(agendaPages(Array.from({ length: 8 }, () => 'kurz'), () => false)).toEqual([{ rows: 8, many: false }])
    expect(agendaPages(Array.from({ length: 9 }, () => 'kurz'), () => false)).toEqual([{ rows: 9, many: true }])
    expect(agendaPages(Array.from({ length: 23 }, () => 'kurz'), () => false)).toEqual([{ rows: 11, many: true }, { rows: 11, many: true }, { rows: 1, many: false }])
    const long = 'x'.repeat(200)
    const pages = agendaPages(Array.from({ length: 30 }, (_, i) => (i % 2 ? long : 'kurz')), (p) => p % 2 === 0)
    expect(pages.reduce((n, p) => n + p.rows, 0)).toBe(30)
    expect(pages.every((p) => p.rows >= 1 && p.rows <= 11)).toBe(true)
  })
  it('names the days when there are several', () => {
    const two = { ...state, days: [...state.days, { id: 'd2', workshopId: 'w', position: 2, date: '2026-11-11', startMin: 540, endMin: null, title: '' }] }
    const deck = deckOf(two, labels, { ...DECK_DEFAULTS, agenda: false, breaks: false })
    expect(deck.filter((s) => s.generated === 'title').map((s) => s.caption)).toEqual(['Tag 1', 'Tag 2'])
    expect(deck[deck.length - 1].html).toContain('Tag 2 · 2026-11-11')
  })
  it('finds the glyphs a standalone file must carry a font for', () => {
    expect([...cjkCodePoints('<div class="glyph">静<small>Ruhe</small></div>')]).toEqual(['静'.codePointAt(0)])
    expect(cjkCodePoints('<p>nur Text – „Zitat“</p>').size).toBe(0)
  })
})

describe('pictures from the pool', () => {
  const pool: DeckPool = { pictures: ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)], illustrations: [], whole: false }
  it('gives the generated title, agenda and break slides a picture each, in turn from a place the workshop decides', () => {
    const deck = deckOf(state, labels, { agenda: true, breaks: true, groups: false, pictures: true, shift: 0 }, pool)
    const pics = deck.filter((s) => s.generated).map((s) => /asset:([a-f]+)/.exec(s.html)?.[1]?.[0])
    expect(pics).toHaveLength(3)
    expect(new Set(pics).size).toBe(3)
    expect(deck[0].html).toMatch(/<\/div><figure><img src="asset:[a-f]{64}" alt=""><\/figure><\/section>$/)
    expect(deck[1].html).toContain('<div class="cols"><ol class="agenda">')
    // the same every time; a shift turns the rotation; another workshop starts elsewhere
    expect(deckOf(state, labels, undefined, pool).map((s) => s.html)).toEqual(deck.map((s) => s.html))
    const shifted = deckOf(state, labels, { agenda: true, breaks: true, groups: false, pictures: true, shift: 1 }, pool).filter((s) => s.generated).map((s) => /asset:([a-f]+)/.exec(s.html)?.[1]?.[0])
    expect(shifted).toEqual([...pics.slice(1), pics[0]])
    const other = deckOf({ ...state, workshop: { ...state.workshop, id: 'w2' } }, labels, undefined, pool).filter((s) => s.generated).map((s) => /asset:([a-f]+)/.exec(s.html)?.[1]?.[0])
    expect(other).not.toEqual(pics)
    // off, or an empty pool: the slides as before
    expect(deckOf(state, labels, { agenda: true, breaks: true, groups: false, pictures: false, shift: 0 }, pool).some((s) => s.html.includes('asset:'))).toBe(false)
    expect(deckOf(state, labels).some((s) => s.html.includes('asset:'))).toBe(false)
  })
})

describe('the section tracker', () => {
  const section = (id: string, title: string) => ({ id, html: `<section class="slide section"><div class="text"><h1>${title}</h1></div></section>` })
  const list = (id: string) => ({ id, html: '<section class="slide list"><p>x</p></section>' })
  it('puts a divider with the group\'s title before the first step of a titled group, when asked for', () => {
    const grouped: WorkshopState = { ...state, groups: [...state.groups, { id: 'empty', workshopId: 'w', dayId: 'd1', position: 5, title: 'Leer' }, { id: 'nameless', workshopId: 'w', dayId: 'd1', position: 6, title: ' ' }], items: [...state.items, item('n', { position: 1, groupId: 'nameless' })] }
    expect(deckOf(grouped, labels).some((s) => s.generated === 'group')).toBe(false)
    const deck = deckOf(grouped, labels, { ...DECK_DEFAULTS, groups: true })
    expect(deck.map((s) => s.key)).toEqual(['title:d1', 'agenda:d1:0', 'a:s1', 'a:s2', 'group:g', 'break:pause'])
    expect(deck[4]).toMatchObject({ generated: 'group', caption: 'Block A', html: '<section class="slide section"><div class="text"><h1>Block A</h1></div></section>' })
    expect(deck[4].part).toBeUndefined()
  })

  it('counts the dividers in the section tracker', () => {
    const two: WorkshopState = { ...state, items: state.items.map((i) => (i.id === 'b' ? { ...i, slides: [{ id: 's', html: '<section class="slide section"><h1>x</h1></section>' }] } : i)) }
    const deck = deckOf(two, labels, { ...DECK_DEFAULTS, groups: true })
    expect(deck.filter((s) => s.part).map((s) => [s.key, s.part!.n, s.part!.of])).toEqual([['group:g', 1, 2], ['b:s', 2, 2], ['break:pause', 2, 2]])
  })

  it('numbers the parts from the first section slide on, once the deck has two sections', () => {
    const two: WorkshopState = { ...state, items: [item('a', { position: 1, slides: [list('s0'), section('s1', 'Eins'), list('s2')] }), item('b', { position: 2, slides: [section('s3', 'Zwei'), list('s4')] })] }
    const deck = deckOf(two, labels, { agenda: true, breaks: false, groups: false, pictures: false, shift: 0 })
    expect(deck.map((s) => (s.part ? `${s.part.n}/${s.part.of}` : '-'))).toEqual(['-', '-', '-', '1/2', '1/2', '2/2', '2/2'])
    const one: WorkshopState = { ...state, items: [item('a', { position: 1, slides: [section('s1', 'Eins'), list('s2')] })] }
    expect(deckOf(one, labels).some((s) => s.part)).toBe(false)
  })
})

describe('pictures chosen by hand', () => {
  const pool: DeckPool = { pictures: ['a'.repeat(64), 'b'.repeat(64)], illustrations: [], whole: false }
  it('a generated slide shows the picture chosen for its key and leaves the pool\'s turn to the others', () => {
    const chosen = { ...state, workshop: { ...state.workshop, pictures: { 'title:d1': 'c'.repeat(64) } } }
    const deck = deckOf(chosen, labels, { agenda: true, breaks: true, groups: false, pictures: true, shift: 0 }, pool)
    expect(deck[0].html).toContain(`asset:${'c'.repeat(64)}`)
    const rest = deck.filter((s) => s.generated && s.key !== 'title:d1').map((s) => /asset:([a-f])/.exec(s.html)?.[1])
    expect([...rest].sort()).toEqual(['a', 'b'])
    // chosen pictures stay when the pool's pictures are switched off
    const off = deckOf(chosen, labels, { agenda: true, breaks: true, groups: false, pictures: false, shift: 0 }, pool)
    expect(off[0].html).toContain(`asset:${'c'.repeat(64)}`)
    expect(off.slice(1).some((s) => s.html.includes('asset:'))).toBe(false)
  })
})

describe('the variant of a title slide', () => {
  const pool: DeckPool = { pictures: ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)], illustrations: [], whole: false }
  const on = { agenda: true, breaks: true, groups: false, pictures: true, shift: 0 }
  const two: WorkshopState = { ...state, days: [...state.days, { id: 'd2', workshopId: 'w', position: 2, date: '2026-11-11', startMin: 540, endMin: 1020, title: '' }] }
  const pictureOf = (deck: ReturnType<typeof deckOf>, key: string) => /asset:([0-9a-f]{64})/.exec(deck.find((s) => s.key === key)!.html)?.[1]

  it('stands on the slide as a class, per day; a slide without a choice carries its theme\'s', () => {
    const chosen = { ...two, workshop: { ...two.workshop, variants: { 'title:d2': 'band' as const } } }
    const deck = deckOf(chosen, labels, on, pool, DEFAULT_THEME_TITLE)
    expect(deck.find((s) => s.key === 'title:d1')!.html).toMatch(/^<section class="slide title pic-column"><div class="text">/)
    expect(deckOf(chosen, labels, on, pool, { variant: 'whole', choices: ['column', 'whole', 'band'], picture: '' }).find((s) => s.key === 'title:d1')!.html).toMatch(/^<section class="slide title pic-whole">/)
    expect(deck.find((s) => s.key === 'title:d2')!.html).toMatch(/^<section class="slide title pic-band"><div class="text">/)
    expect(deck.find((s) => s.key === 'title:d2')!.html).toContain('<figure>')
  })

  it('without a picture has no figure in its markup, and the slides after it keep their pictures', () => {
    const plain = deckOf(two, labels, on, pool, DEFAULT_THEME_TITLE)
    const none = deckOf({ ...two, workshop: { ...two.workshop, variants: { 'title:d1': 'none' as const } } }, labels, on, pool, DEFAULT_THEME_TITLE)
    expect(none[0].html).toBe(plain[0].html.replace('pic-column', 'pic-none').replace(/<figure>.*<\/figure>/, ''))
    expect(none.slice(1).map((s) => s.html)).toEqual(plain.slice(1).map((s) => s.html))
  })

  it('takes the theme\'s variant where none is chosen or the chosen one is not on offer', () => {
    const noPicture = { variant: 'none' as const, choices: ['none' as const], picture: '' }
    const deck = deckOf({ ...state, workshop: { ...state.workshop, variants: { 'title:d1': 'band' as const } } }, labels, on, pool, noPicture)
    expect(deck[0].html).toMatch(/^<section class="slide title pic-none"><div class="text">/)
    expect(deck[0].html).not.toContain('<figure>')
    const playful = { variant: 'column' as const, choices: ['none' as const, 'column' as const], picture: '' }
    expect(deckOf({ ...state, workshop: { ...state.workshop, variants: { 'title:d1': 'none' as const } } }, labels, on, pool, playful)[0].html).toContain('pic-none')
  })

  it('without the theme\'s word (its list has not come) carries only the variant chosen for it, so the theme\'s stylesheet decides the rest', () => {
    const deck = deckOf({ ...two, workshop: { ...two.workshop, variants: { 'title:d2': 'none' as const } } }, labels, on, pool)
    expect(deck.find((s) => s.key === 'title:d1')!.html).toMatch(/^<section class="slide title"><div class="text">.*<figure>/)
    expect(deck.find((s) => s.key === 'title:d2')!.html).toMatch(/^<section class="slide title pic-none"><div class="text">/)
    expect(deck.find((s) => s.key === 'title:d2')!.html).not.toContain('<figure>')
  })

  it('shows the theme\'s title picture on every title slide without one of its own; the other slides keep theirs', () => {
    const fixed = { variant: 'column' as const, choices: ['none' as const, 'column' as const, 'background' as const], picture: 'c'.repeat(64) }
    const plain = deckOf(two, labels, on, pool)
    const deck = deckOf(two, labels, on, pool, fixed)
    expect(pictureOf(deck, 'title:d1')).toBe('c'.repeat(64))
    expect(pictureOf(deck, 'title:d2')).toBe('c'.repeat(64))
    expect(deck.filter((s) => s.generated !== 'title').map((s) => s.html)).toEqual(plain.filter((s) => s.generated !== 'title').map((s) => s.html))
    // a picture chosen for a day's slide stands before the theme's
    const own = deckOf({ ...two, workshop: { ...two.workshop, pictures: { 'title:d2': 'd'.repeat(64) } } }, labels, on, pool, fixed)
    expect(pictureOf(own, 'title:d1')).toBe('c'.repeat(64))
    expect(pictureOf(own, 'title:d2')).toBe('d'.repeat(64))
    // a title picture that left the pool gives way to the pool's turn
    expect(pictureOf(deckOf(two, labels, on, pool, { ...fixed, picture: 'e'.repeat(64) }), 'title:d1')).toBe(pictureOf(plain, 'title:d1'))
  })
})

describe('photos and illustrations', () => {
  const photos = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]
  const drawn = ['1'.repeat(64), '2'.repeat(64)]
  const on = { agenda: true, breaks: true, groups: false, pictures: true, shift: 0 }
  const both: DeckPool = { pictures: photos, illustrations: drawn, whole: false }
  const pictureOf = (deck: ReturnType<typeof deckOf>, key: string) => /asset:([0-9a-f]{64})/.exec(deck.find((s) => s.key === key)!.html)?.[1]
  const withVariant = (variant: 'whole' | 'small' | 'band' | 'background') => ({ ...state, workshop: { ...state.workshop, variants: { 'title:d1': variant } } })

  it('gives a place the kind it shows: a photo where the picture is cropped, an illustration where it stands whole', () => {
    const deck = deckOf(state, labels, on, both, DEFAULT_THEME_TITLE)
    for (const s of deck.filter((x) => x.generated)) expect(photos, s.key).toContain(pictureOf(deck, s.key))
    for (const variant of ['whole', 'small'] as const) {
      const whole = deckOf(withVariant(variant), labels, on, both, DEFAULT_THEME_TITLE)
      expect(drawn, variant).toContain(pictureOf(whole, 'title:d1'))
      // the slides after it keep their pictures, whatever the title shows
      expect(whole.slice(1).map((s) => s.html)).toEqual(deck.slice(1).map((s) => s.html))
    }
    for (const variant of ['band', 'background'] as const) expect(photos, variant).toContain(pictureOf(deckOf(withVariant(variant), labels, on, both, DEFAULT_THEME_TITLE), 'title:d1'))
  })

  it('never lets one kind stand in for the other: a place whose kind the pool lacks stays without a picture', () => {
    const onlyPhotos: DeckPool = { pictures: photos, illustrations: [], whole: false }
    const plain = deckOf(state, labels, on, onlyPhotos, DEFAULT_THEME_TITLE)
    const whole = deckOf(withVariant('whole'), labels, on, onlyPhotos, DEFAULT_THEME_TITLE)
    expect(whole[0].html).toContain('pic-whole')
    expect(whole[0].html).not.toContain('<figure>')
    expect(whole.slice(1).map((s) => s.html)).toEqual(plain.slice(1).map((s) => s.html))
    const onlyDrawn: DeckPool = { pictures: [], illustrations: drawn, whole: false }
    const deck = deckOf(withVariant('whole'), labels, on, onlyDrawn, DEFAULT_THEME_TITLE)
    expect(drawn).toContain(pictureOf(deck, 'title:d1'))
    expect(deck.slice(1).some((s) => s.html.includes('asset:'))).toBe(false)
    // a picture chosen by hand stands wherever it was put
    const chosen = { ...withVariant('whole'), workshop: { ...withVariant('whole').workshop, pictures: { 'title:d1': photos[0] } } }
    expect(pictureOf(deckOf(chosen, labels, on, onlyDrawn, DEFAULT_THEME_TITLE), 'title:d1')).toBe(photos[0])
  })

  it('takes illustrations for every generated slide under a theme that shows its figures whole', () => {
    const deck = deckOf(state, labels, on, { ...both, whole: true }, { variant: 'column', choices: ['none', 'column'], picture: '' })
    const shown = deck.filter((s) => s.generated).map((s) => pictureOf(deck, s.key))
    expect(shown).toHaveLength(3)
    for (const hash of shown) expect(drawn).toContain(hash)
    expect(deckOf(state, labels, on, { pictures: photos, illustrations: [], whole: true }).some((s) => s.html.includes('asset:'))).toBe(false)
  })

  it('shows the theme\'s title picture only where it is of the kind the slide\'s variant takes', () => {
    const fixed = { variant: 'whole' as const, choices: ['column' as const, 'whole' as const], picture: drawn[1] }
    expect(pictureOf(deckOf(state, labels, on, both, fixed), 'title:d1')).toBe(drawn[1])
    const column = { ...state, workshop: { ...state.workshop, variants: { 'title:d1': 'column' as const } } }
    expect(photos).toContain(pictureOf(deckOf(column, labels, on, both, fixed), 'title:d1'))
  })
})

describe('a theme that keeps its generated slides to pictures chosen by hand', () => {
  const photos = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)]
  const on = { agenda: true, breaks: true, groups: false, pictures: true, shift: 0 }
  const two: WorkshopState = { ...state, days: [...state.days, { id: 'd2', workshopId: 'w', position: 2, date: '2026-11-11', startMin: 540, endMin: 1020, title: '' }] }
  const pictureOf = (deck: ReturnType<typeof deckOf>, key: string) => /asset:([0-9a-f]{64})/.exec(deck.find((s) => s.key === key)!.html)?.[1]

  it('shows no pool picture on agenda and break slides, as before the pool had any, and the title slides keep theirs', () => {
    const turning = deckOf(two, labels, on, { pictures: photos, illustrations: [], whole: false }, DEFAULT_THEME_TITLE)
    const kept = deckOf(two, labels, on, { pictures: photos, illustrations: [], whole: false, turn: false }, DEFAULT_THEME_TITLE)
    const empty = deckOf(two, labels, on, { pictures: [], illustrations: [], whole: false }, DEFAULT_THEME_TITLE)
    for (const s of kept.filter((x) => x.generated && x.generated !== 'title')) expect(s.html, s.key).toBe(empty.find((x) => x.key === s.key)!.html)
    for (const key of ['title:d1', 'title:d2']) expect(pictureOf(kept, key)).toBe(pictureOf(turning, key))
    // a picture chosen by hand still stands
    const chosen = deckOf({ ...two, workshop: { ...two.workshop, pictures: { 'agenda:d1:0': photos[1] } } }, labels, on, { pictures: photos, illustrations: [], whole: false, turn: false }, DEFAULT_THEME_TITLE)
    expect(pictureOf(chosen, 'agenda:d1:0')).toBe(photos[1])
  })
})

