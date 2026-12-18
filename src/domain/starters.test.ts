import { describe, expect, it } from 'vitest'
import { isSampleWord, SAMPLE_SETS, sampleSets } from './sampleSets.ts'
import { layoutSpec, parseSlide } from './slideDoc.ts'
import { normalizeSlideHtml, slideText } from './slides.ts'
import { STARTER_GROUPS, STARTERS, starterDoc, startersFor, starterSlide } from './starters.ts'
import { cardPictureKind, type DeckPool, EMPTY_DECK_POOL, figureKind } from './pool.ts'

const PHOTOS = ['3f2a9c1e5b7d4a6f', '4f2a9c1e5b7d4a6f', '5f2a9c1e5b7d4a6f']
const DRAWN = ['6f2a9c1e5b7d4a6f', '7f2a9c1e5b7d4a6f', '8f2a9c1e5b7d4a6f']
const POOL: DeckPool = { pictures: PHOTOS, illustrations: DRAWN, whole: false }

describe('starter slides', () => {
  it('builds every starter from every sample subject as a slide the fields can hold', () => {
    for (const lang of ['de', 'en'] as const)
      for (const set of SAMPLE_SETS[lang])
        for (const starter of STARTERS)
          for (const pictures of [EMPTY_DECK_POOL, POOL, { ...POOL, whole: true }]) {
            const html = normalizeSlideHtml(starterSlide(starter, set, pictures))
            const doc = parseSlide(html)
            const what = `${starter.id} · ${set.name}`
            expect(doc.raw, what).toBeUndefined()
            expect(doc.layout, what).toBe(starter.layout)
            // nothing over the layout's room
            const max = layoutSpec(doc.layout)?.max
            const count = (doc.points ?? doc.cards ?? doc.steps ?? doc.letters ?? doc.boxes ?? doc.table?.rows ?? []).length
            if (max !== undefined) expect(count, what).toBeLessThanOrEqual(max)
          }
  })
  it('has the same subjects in both languages and a group for every starter', () => {
    expect(SAMPLE_SETS.de).toHaveLength(SAMPLE_SETS.en.length)
    expect(sampleSets('de-CH')).toBe(SAMPLE_SETS.de)
    expect(sampleSets('fr')).toBe(SAMPLE_SETS.en)
    for (const set of [...SAMPLE_SETS.de, ...SAMPLE_SETS.en]) {
      expect(set.points).toHaveLength(6)
      expect(set.steps).toHaveLength(5)
      expect(set.dates).toHaveLength(5)
      expect(set.cells).toHaveLength(4)
      expect(set.boxes).toHaveLength(6)
    }
    expect(new Set(STARTERS.map((s) => s.id)).size).toBe(STARTERS.length)
    for (const s of STARTERS) expect(STARTER_GROUPS).toContain(s.group)
  })
  it('leaves out the starters that need more pictures than the pool has', () => {
    const has = (pool: DeckPool | undefined, id: string) => startersFor(pool).some((s) => s.id === id)
    expect(has(undefined, 'pictureCards')).toBe(false)
    expect(has(POOL, 'pictureCards')).toBe(true)
    expect(has(undefined, 'split')).toBe(true)
    // a text slide with an illustration beside it is offered only where the pool has an illustration
    for (const id of ['listAside', 'questionAside']) {
      expect(has(undefined, id), id).toBe(false)
      expect(has({ ...POOL, illustrations: [] }, id), id).toBe(false)
      expect(has({ ...POOL, pictures: [] }, id), id).toBe(true)
    }
    // picture cards are cropped, so they need photos: illustrations do not stand in
    expect(has({ ...POOL, pictures: [] }, 'pictureCards')).toBe(false)
    expect(has({ ...POOL, pictures: PHOTOS.slice(0, 2) }, 'pictureCards')).toBe(false)
  })
  it('fills every place with a picture of the kind it shows, different ones on one slide', () => {
    const set = SAMPLE_SETS.en[0]
    const of = (id: string, pool = POOL, turn = 0) => starterDoc(STARTERS.find((s) => s.id === id)!, set, pool, turn)
    expect(PHOTOS).toContain(of('split').figure!.image)
    expect(PHOTOS).toContain(of('splitLeft').figure!.image)
    expect(DRAWN).toContain(of('splitWhole').figure!.image)
    expect(DRAWN).toContain(of('figure').figure!.image)
    expect(DRAWN).toContain(of('listAside').figure!.image)
    expect(DRAWN).toContain(of('questionAside').figure!.image)
    expect(starterSlide(STARTERS.find((s) => s.id === 'listAside')!, set, POOL)).toMatch(/<\/ul><figure class="aside"><img src="asset:[0-9a-f]+" alt=""><\/figure><\/section>$/)
    const cards = of('pictureCards', POOL, 2).cards!.map((c) => c.image)
    expect(new Set(cards).size).toBe(3)
    for (const hash of cards) expect(PHOTOS).toContain(hash)
    // the turn moves on through the pool
    expect(of('split', POOL, 1).figure!.image).not.toBe(of('split').figure!.image)
    // a pool without the kind leaves the place empty
    expect(of('splitWhole', { ...POOL, illustrations: [] }).figure!.image).toBe('')
    expect(of('split', { ...POOL, pictures: [] }).figure!.image).toBe('')
    // a theme that shows every figure whole: illustrations in all of them
    for (const id of ['split', 'splitLeft', 'splitWhole', 'figure']) expect(DRAWN, id).toContain(of(id, { ...POOL, whole: true }).figure!.image)
    // and no starter is filled against the rule it is read by
    for (const starter of STARTERS) {
      const doc = starterDoc(starter, set, POOL)
      if (doc.figure?.image) expect(figureKind(doc) === 'illustration' ? DRAWN : PHOTOS, starter.id).toContain(doc.figure.image)
      for (const c of doc.cards ?? []) if (c.image) expect(cardPictureKind(doc) === 'illustration' ? DRAWN : PHOTOS, starter.id).toContain(c.image)
    }
  })
  it('tells sample words from what any workshop says', () => {
    const en = SAMPLE_SETS.en[0]
    expect(isSampleWord(en.question)).toBe(true)
    expect(isSampleWord(` ${en.points[0].text} `)).toBe(true)
    expect(isSampleWord('Risks')).toBe(true)
    // labels a real slide says too
    expect(isSampleWord('Duration')).toBe(false)
    expect(isSampleWord('Monday')).toBe(false)
    expect(isSampleWord('Our real agenda for Thursday')).toBe(false)
    for (const set of [...SAMPLE_SETS.de, ...SAMPLE_SETS.en]) {
      // an exercise's duration and format are said the same way on real slides
      const [duration, format, material] = set.exercise.facts.map(([, value]) => value)
      for (const own of [duration, format]) expect(isSampleWord(own), own).toBe(false)
      // the material of the sample exercise, a figure and the ends of an axis are the sample's own
      for (const sample of [material, ...set.numbers.filter((n) => n.value.length >= 2).map((n) => n.value), ...set.axes.y, ...set.axes.x]) expect(isSampleWord(sample), sample).toBe(true)
    }
  })
  it('fills every starter with words that are selected as a whole when they are edited', () => {
    for (const lang of ['de', 'en'] as const)
      for (const set of SAMPLE_SETS[lang])
        for (const starter of STARTERS) {
          const html = normalizeSlideHtml(starterSlide(starter, set))
          // every stretch of text between two tags is one element's own words
          const texts = html.replace(/<svg[\s\S]*?<\/svg>/g, '<i></i>').split(/<[^>]+>/).map((part) => slideText(part)).filter(Boolean)
          expect(texts.some(isSampleWord), `${starter.id} · ${set.name}`).toBe(true)
        }
  })
})

describe('variants of a sample subject', () => {
  it('draws the same variant for the same seed and other ones for other seeds', async () => {
    const { seeded, variant } = await import('./sampleSets.ts')
    const set = SAMPLE_SETS.de[0]
    const order = (seed: number) => variant(set, seeded(seed)).points.map((p) => p.title).join('|')
    expect(order(7)).toBe(order(7))
    expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map(order)).size).toBeGreaterThan(3)
    const v = variant(set, seeded(3))
    expect([...v.points].sort((a, b) => a.title.localeCompare(b.title))).toEqual([...set.points].sort((a, b) => a.title.localeCompare(b.title)))
    expect(v.steps).toBe(set.steps)
  })
})
