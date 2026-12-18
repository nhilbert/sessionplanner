import { type RefObject, useLayoutEffect, useRef } from 'react'

/**
 * Whether a rendered slide holds more than it shows (docs/slides.md, section 7). The slide hides what leaves its box,
 * and its content block shrinks instead of pushing the box open, so the slide's scroll size alone misses the two
 * cases that matter most: text that runs into the bottom margin, where the footer line and the source stand, and
 * text a list cuts off inside the slide (the agenda). So the text itself is measured:
 *
 *  - a line below the content area (the slide's box less its bottom padding) or above the slide's top edge; a line
 *    counts as high as its line height, not as its glyphs' box, which hangs below the line in tightly set display type,
 *  - a line outside an ancestor that clips its overflow (rows cut at the end of a list, a row cut to two lines),
 *  - and a block of the content that reaches past the slide's right or bottom edge (a picture, a table). The slide's
 *    own scroll size is not asked: a theme's decoration that runs off the edge on purpose (a shape drawn with
 *    ::before below the bottom edge) makes the box scroll on every such slide and is not content.
 *
 * The footer and whatever a layout or a theme places by hand (position: absolute, a diagram's SVG) stand where they
 * are put and are not content that flows, so they are left out; scripts/slides/check.py draws the same line.
 * Works at any scale: the frame scales the slide with a transform, and the rectangles are compared as rendered.
 */
export function slideOverflows(slide: HTMLElement): boolean {
  const box = slide.getBoundingClientRect()
  if (!box.width || !slide.offsetWidth) return false
  const k = box.width / slide.offsetWidth
  const slack = 2 * k
  const floor = box.bottom - parseFloat(getComputedStyle(slide).paddingBottom || '0') * k
  // per element: null = placed by hand (not measured), else the rectangles of the ancestors that clip it
  const known = new Map<Element, DOMRect[] | null>()
  const clipsOf = (el: Element): DOMRect[] | null => {
    if (el === slide) return []
    const had = known.get(el)
    if (had !== undefined) return had
    let out: DOMRect[] | null = null
    const tag = el.tagName.toLowerCase()
    const cs = getComputedStyle(el)
    const up = el.parentElement ? clipsOf(el.parentElement) : null
    if (up && tag !== 'footer' && tag !== 'svg' && cs.position !== 'absolute' && cs.position !== 'fixed' && cs.display !== 'none') {
      out = cs.overflowX !== 'visible' || cs.overflowY !== 'visible' ? [...up, el.getBoundingClientRect()] : up
    }
    known.set(el, out)
    return out
  }
  // blocks past the right or the bottom edge; what stands inside a clipping block is that block's to show
  for (const el of slide.querySelectorAll('*')) {
    const clips = clipsOf(el)
    if (!clips || (el.parentElement && el.parentElement !== slide && clipsOf(el.parentElement)?.length)) continue
    const r = el.getBoundingClientRect()
    if (r.width && r.height && (r.bottom > box.bottom + slack || r.right > box.right + slack)) return true
  }
  const heights = new Map<Element, number>()
  /** The line height of an element's text as rendered, 0 where the browser says "normal". */
  const lineOf = (el: Element): number => {
    let h = heights.get(el)
    if (h === undefined) heights.set(el, (h = (parseFloat(getComputedStyle(el).lineHeight) || 0) * k))
    return h
  }
  const range = slide.ownerDocument.createRange()
  const walker = slide.ownerDocument.createTreeWalker(slide, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue?.trim() || !node.parentElement) continue
    const clips = clipsOf(node.parentElement)
    if (!clips) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (!r.width || !r.height) continue
      const mid = (r.top + r.bottom) / 2
      const half = Math.min(r.height, lineOf(node.parentElement) || r.height) / 2
      if (mid + half > floor + slack || mid - half < box.top - slack) return true
      // the middle of the line decides: a descender that touches a clipping edge is not a cut line
      if (clips.some((c) => mid > c.bottom || mid < c.top)) return true
    }
  }
  return false
}

/**
 * Measures the slide rendered inside `root` whenever `key` changes, again when the fonts are there and twice a moment
 * later (the theme's stylesheet, pictures that set a row's height): `report` hears whether it holds too much.
 */
export function useSlideOverflow(root: RefObject<HTMLElement | null>, key: unknown, report: ((over: boolean) => void) | undefined) {
  const fn = useRef(report)
  fn.current = report
  const on = !!report
  useLayoutEffect(() => {
    if (!on) return
    let alive = true
    const run = () => {
      const slide = alive ? root.current?.querySelector<HTMLElement>('section.slide') : null
      if (slide) fn.current?.(slideOverflows(slide))
    }
    run()
    void document.fonts?.ready.then(run)
    const timers = [setTimeout(run, 300), setTimeout(run, 1500)]
    return () => {
      alive = false
      timers.forEach(clearTimeout)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, on])
}
