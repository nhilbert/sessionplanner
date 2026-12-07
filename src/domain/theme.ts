import { themeUrl } from './addresses.ts'
import { contrast, isDark, isHex, mixHex, parseHex } from './color.ts'
import { familyCss, type FamilyKey } from './families.ts'
import { DEFAULT_THEME_TITLE, logoOnPicture, NO_VARIANT, themeTitle, themeTitleCss, type ThemeTitle, type TitleVariant } from './titleVariants.ts'

export { FAMILY_KEYS, type FamilyKey } from './families.ts'

/**
 * Slide themes as data (docs/slides.md, section 4): a theme names a few colours, two fonts and a handful of
 * choices; everything the stylesheet needs (surfaces, lines, quieter text, the deeper accent) is derived from
 * them here, so the theme editor shows ten colours instead of twenty and every derived tone stays in step when
 * one of them changes. `themeCss` turns a theme into the stylesheet the slides use – on the server when the
 * theme is served, in the browser while it is being edited.
 */

export const THEME_COLOR_KEYS = ['bg', 'fg', 'title', 'accent', 'accent2', 'accent3', 'accent4', 'onAccent', 'field', 'onField'] as const
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number]
export const DERIVED_COLOR_KEYS = ['surface', 'surface2', 'line', 'fg2', 'fg3', 'accentDeep', 'onField2', 'tint'] as const
export type DerivedColorKey = (typeof DERIVED_COLOR_KEYS)[number]

export const FONT_KEYS = ['inter', 'manrope', 'lato', 'source-serif', 'system-sans', 'system-serif', 'mono'] as const
export type FontKey = (typeof FONT_KEYS)[number]

/** The font stacks behind the keys; Inter, Manrope, Lato and the serif are self-hosted by the app. */
export const FONT_STACKS: Record<FontKey, string> = {
  inter: "'Inter Variable', Inter, system-ui, 'Segoe UI', Roboto, sans-serif",
  manrope: "'Manrope Variable', Manrope, 'Inter Variable', system-ui, sans-serif",
  lato: "Lato, 'Inter Variable', system-ui, 'Segoe UI', Roboto, sans-serif",
  'source-serif': "'Source Serif 4 Variable', 'Source Serif 4', Georgia, 'Times New Roman', serif",
  'system-sans': "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  'system-serif': "'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, 'Times New Roman', serif",
  mono: "ui-monospace, Menlo, Consolas, 'Liberation Mono', monospace",
}
/** The fonts the app ships (the others are the viewer's system fonts). */
export const HOSTED_FONTS: FontKey[] = ['inter', 'manrope', 'lato', 'source-serif']

export type LogoPlacement = 'none' | 'title' | 'all'
/** The mark before an unnumbered point: a small square, a circle, or none. */
export type MarkShape = 'square' | 'circle' | 'none'

export interface ThemeTokens {
  colors: Record<ThemeColorKey, string>
  /** Derived tones set by hand (the editor's advanced section); absent = derived. */
  overrides: Partial<Record<DerivedColorKey, string>>
  fonts: { display: FontKey; body: FontKey }
  displayWeight: 500 | 600 | 700 | 800 | 900
  /** Corner radius of the tinted panels (the facts of an exercise), px. */
  radius: number
  /** The host's footer line (deck name, slide number). */
  chrome: boolean
  /** The variant of the title slides that chose none (src/domain/titleVariants.ts): where the picture stands. */
  titleVariant: TitleVariant
  /** The variants a workshop may choose for its title slides; null = all that the family shows. A theme whose own rules set the title names the ones they hold for. */
  titleChoices: TitleVariant[] | null
  /** A picture of the theme's pool (its asset hash) that stands on every title slide without a picture of its own; '' = the pool's pictures in turn. */
  titlePicture: string
  /**
   * Whether the generated agenda, break and divider slides take the pool's pictures in turn (the default). Off, they show
   * a picture only where one was chosen for them by hand: a theme whose decks were made without pictures there keeps them
   * so when its pool fills (`src/domain/pool.ts`).
   */
  poolTurn: boolean
  /** Where the host shows the theme's logo besides the closing slide. */
  logo: LogoPlacement
  /** The mark before an unnumbered point. */
  mark: MarkShape
  /** The template family (docs/slide-design-playful.md): the calm look of the stylesheet, or the playful one laid over it. */
  family: FamilyKey
  /** Worksheets (docs/worksheets.md, section 8): where the logo stands on paper, and a line of the theme's in the footer. */
  paper: PaperProfile
}

export const PAPER_LOGOS = ['foot', 'head', 'head-right', 'none'] as const
export type PaperLogo = (typeof PAPER_LOGOS)[number]
export interface PaperProfile {
  logo: PaperLogo
  footer: string
}

/**
 * What a theme's pool holds: photos (`picture`, the name the kind had before there were illustrations; cropped to
 * columns, bands and backgrounds), illustrations (drawn, shown whole beside the words) and icons (for cards). Which
 * place takes which: `pool.ts`.
 */
export type PoolKind = 'picture' | 'illustration' | 'icon'
export const POOL_KINDS: PoolKind[] = ['picture', 'illustration', 'icon']
/** One asset of a theme's pool: a stored picture with the words it is found by. */
export interface PoolAsset {
  hash: string
  kind: PoolKind
  tags: string[]
  position: number
  createdAt: string
}

export interface ThemeLogo {
  mime: string
  updatedAt: string
}

/** A file of a theme (a font, a picture its own rules use), addressed in those rules relative to the stylesheet: `fonts/x.ttf`. */
export interface ThemeFile {
  path: string
  mime: string
  size: number
  updatedAt: string
}

/** A theme as stored: id (a folder-safe name), display name, tokens, the logos uploaded for it, its own rules and files. */
export interface Theme {
  id: string
  name: string
  tokens: ThemeTokens
  logo: ThemeLogo | null
  /** A light variant of the logo for the field colour (section and closing slides). */
  logoLight: ThemeLogo | null
  /** The theme's own rules, after the generated ones: `:scope` stands for the theme's selector. */
  css: string
  files: ThemeFile[]
  createdAt: string
  updatedAt: string
}

/** What the app lists: the built-in theme, folder themes (data/themes) and data themes, with their names. */
export interface ThemeInfo {
  id: string
  name: string
  kind: 'builtin' | 'folder' | 'data'
  updatedAt?: string
  /**
   * The address of the logo the theme's printouts show, on white paper: the uploaded logo of a light theme, or a logo
   * file beside a folder's theme.css; null or absent without one (a dark theme's logo is made for its dark ground).
   */
  printLogo?: string | null
  /** Worksheets: where the logo stands on paper and the theme's footer line; the accent that reads on white paper, or null. */
  paper?: PaperProfile
  paperAccent?: string | null
  /** Whether the slides' ground is dark: the host then asks for the cut-outs made for a dark ground (docs/slides.md, section 5). */
  dark?: boolean
  /** False where the generated agenda, break and divider slides take no pool pictures in turn (ThemeTokens.poolTurn). */
  poolTurn?: boolean
  /** The template family of a data theme; the playful one shows every figure whole, so its figures are illustrations (`pool.ts`). */
  family?: FamilyKey
  /** The theme's title slides: the default variant, the variants on offer, its title picture; absent = the column, every variant, the pool in turn. */
  title?: ThemeTitle
}

/**
 * What a listed theme says about its title slides. A folder theme is a stylesheet written for the column, so it offers
 * that and the title without a picture. Undefined for a theme not in the list (not loaded yet, or the list failed): then
 * the theme's stylesheet decides, as the deck writes no variant the workshop did not choose.
 */
export const titleOfTheme = (info: ThemeInfo | undefined): ThemeTitle | undefined =>
  !info ? undefined : (info.title ?? (info.kind === 'folder' ? { variant: 'column', choices: ['none', 'column'], picture: '' } : DEFAULT_THEME_TITLE))

/**
 * The branding of a workshop: the theme it is set to ('' follows the settings), the logo its printouts show – the
 * theme's printout logo, or the owner's printout logo when the theme has none (docs/concept.md, section 6) – and
 * where that logo comes from.
 */
export function workshopBrand(workshopTheme: string, settingsTheme: string, themes: ThemeInfo[], ownerLogo: string | null): { theme: string; logo: string | null; source: 'theme' | 'owner' | null } {
  const theme = workshopTheme || settingsTheme || 'default'
  const own = themes.find((x) => x.id === theme)?.printLogo
  return own ? { theme, logo: own, source: 'theme' } : { theme, logo: ownerLogo, source: ownerLogo ? 'owner' : null }
}

/** The neutral default, the same colours as themes/default.css. */
export const DEFAULT_TOKENS: ThemeTokens = {
  colors: { bg: '#FBFAF8', fg: '#22272E', title: '#22272E', accent: '#2F6F8F', accent2: '#B5513D', accent3: '#C99A2E', accent4: '#5B8E7D', onAccent: '#FFFFFF', field: '#2F6F8F', onField: '#FFFFFF' },
  overrides: {},
  fonts: { display: 'manrope', body: 'inter' },
  displayWeight: 800,
  radius: 8,
  chrome: false,
  titleVariant: 'column',
  titleChoices: null,
  titlePicture: '',
  poolTurn: true,
  logo: 'none',
  mark: 'square',
  family: 'calm',
  paper: { logo: 'foot', footer: '' },
}

/** A dark counterpart to the default: what "new dark theme" starts from. */
export const DARK_TOKENS: ThemeTokens = {
  ...DEFAULT_TOKENS,
  colors: { bg: '#15181B', fg: '#E8EAED', title: '#F3F4F6', accent: '#7FB3CF', accent2: '#E08A74', accent3: '#E0B85A', accent4: '#86BDA9', onAccent: '#15181B', field: '#24485A', onField: '#F3F4F6' },
}

/** The derived tones of a theme: tints of the text colour on the background, the deeper accent, the quieter text on the field, the accent's tint for the one panel the format fills. */
export function derivedColors(tokens: ThemeTokens): Record<DerivedColorKey, string> {
  const c = tokens.colors
  const dark = isDark(c.bg)
  const derived: Record<DerivedColorKey, string> = {
    surface: mixHex(c.bg, c.fg, dark ? 0.08 : 0.06),
    surface2: mixHex(c.bg, c.fg, dark ? 0.05 : 0.03),
    line: mixHex(c.bg, c.fg, dark ? 0.18 : 0.14),
    fg2: mixHex(c.fg, c.bg, 0.22),
    fg3: mixHex(c.fg, c.bg, 0.48),
    accentDeep: mixHex(c.accent, dark ? '#FFFFFF' : '#000000', 0.2),
    onField2: mixHex(c.onField, c.field, 0.2),
    tint: mixHex(c.bg, c.accent, dark ? 0.24 : 0.16),
  }
  for (const k of DERIVED_COLOR_KEYS) {
    const o = tokens.overrides[k]
    if (o && isHex(o)) derived[k] = o
  }
  return derived
}

/** Fills a partial token set (older data, an agent's input) with the defaults. */
export function withDefaults(tokens: (Partial<ThemeTokens> & { titleScrim?: boolean }) | undefined, base: ThemeTokens = DEFAULT_TOKENS): ThemeTokens {
  const t = tokens ?? {}
  return {
    colors: { ...base.colors, ...(t.colors ?? {}) },
    // Given overrides replace the base's (that is how one is removed); none given keeps the base's.
    overrides: { ...(t.overrides ?? base.overrides ?? {}) },
    fonts: { ...base.fonts, ...(t.fonts ?? {}) },
    displayWeight: t.displayWeight ?? base.displayWeight,
    radius: t.radius ?? base.radius,
    chrome: t.chrome ?? base.chrome,
    // older data and an app from before the variants say `titleScrim`: on is the background, off takes only that back
    titleVariant: t.titleVariant ?? (t.titleScrim === true ? 'background' : t.titleScrim === false && base.titleVariant === 'background' ? 'column' : base.titleVariant),
    titleChoices: t.titleChoices === undefined ? base.titleChoices : t.titleChoices,
    titlePicture: t.titlePicture ?? base.titlePicture,
    poolTurn: t.poolTurn ?? base.poolTurn ?? true,
    logo: t.logo ?? base.logo,
    mark: t.mark ?? base.mark,
    family: t.family ?? base.family ?? 'calm',
    paper: { ...(base.paper ?? { logo: 'foot', footer: '' }), ...(t.paper ?? {}) },
  }
}

export interface ThemeCssOptions {
  /** The address of the uploaded logo (and its light variant), if any. */
  logoUrl?: string | null
  logoLightUrl?: string | null
  /** The theme's own rules (`:scope` = the theme's selector), laid over everything the tokens generate. */
  css?: string
  /** The addresses of the theme's files by their path, for the `url(…)` of its own rules. */
  fileUrls?: Record<string, string>
}

/** A file path a theme may have: up to three folder-safe parts with a font or picture extension. */
export const THEME_FILE_PATH = /^(?:[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}\/){0,2}[A-Za-z0-9_-][A-Za-z0-9._-]{0,63}\.(?:woff2|woff|ttf|otf|png|jpe?g|webp|svg|gif)$/i

/** The index just past the string that opens at `i` (its quote), or the end of the text when it is not closed. */
function pastString(text: string, i: number): number {
  const quote = text[i]
  for (let j = i + 1; j < text.length; j++) {
    if (text[j] === '\\') j++
    else if (text[j] === quote || text[j] === '\n') return j + 1
  }
  return text.length
}

/** The parts of a selector list, split at the commas outside brackets, parentheses, strings and comments. */
function selectorsOf(prelude: string): string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < prelude.length; i++) {
    const ch = prelude[i]
    if (ch === '/' && prelude[i + 1] === '*') {
      const end = prelude.indexOf('*/', i + 2)
      i = end < 0 ? prelude.length : end + 1
    } else if (ch === '\\') i++
    else if (ch === '"' || ch === "'") i = pastString(prelude, i) - 1
    else if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    else if (ch === ',' && depth === 0) {
      parts.push(prelude.slice(from, i))
      from = i + 1
    }
  }
  parts.push(prelude.slice(from))
  return parts
}

/** A selector of the theme's own: starts at the theme's root (`:scope`, or [data-theme…]) and reaches no further than inside it. */
function staysInTheme(selector: string): boolean {
  if (!/^(?::scope(?![\w-])|\[\s*data-theme\s*[\]=~|^$*])/i.test(selector)) return false
  // the compound it starts with, then the combinator after it: a sibling one (~, +) reaches beside the root
  let depth = 0
  let i = 0
  for (; i < selector.length; i++) {
    const ch = selector[i]
    if (ch === '\\') i++
    else if (ch === '"' || ch === "'") i = pastString(selector, i) - 1
    else if (ch === '(' || ch === '[') depth++
    else if (ch === ')' || ch === ']') depth--
    else if (depth === 0 && /[\s>~+]/.test(ch)) break
  }
  const next = selector.slice(i).trimStart()[0]
  return next !== '~' && next !== '+'
}

/** At-rules whose blocks hold rules again (their selectors are checked too); `keyframes` hold steps, the others declarations. */
const RULE_BLOCKS = /^@(?:-[a-z]+-)?(?:media|supports|layer|container|scope|document|starting-style)\b/i
const KEYFRAMES = /^@(?:-[a-z]+-)?keyframes\b/i

/**
 * A theme's own rules kept to its slides (security review 2026-12-07): the stylesheet is loaded into the page of the
 * app, so a rule like `body { … }` or `button { … }` would restyle, hide or relabel the app around them. A selector
 * that does not start at the theme's root, or reaches beside it (`:scope ~ x`), is put under the root
 * (`[data-theme="id"] body`), where it finds nothing outside the slides; rules written for the theme, from `:scope`,
 * stay as they are. Nested rules follow their parent; @font-face and the like hold no selectors.
 */
export function confineThemeCss(css: string, sel: string): string {
  type Block = 'rules' | 'keyframes' | 'other'
  const stack: Block[] = ['rules']
  let out = ''
  let emitted = 0
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2)
      i = end < 0 ? css.length : end + 1
      continue
    }
    if (ch === '\\') {
      i++
      continue
    }
    if (ch === '"' || ch === "'") {
      i = pastString(css, i) - 1
      continue
    }
    const here = stack[stack.length - 1]
    if (ch === '{') {
      if (here === 'rules') {
        const prelude = css.slice(start, i)
        const head = prelude.replace(/\/\*[\s\S]*?\*\//g, '').trim()
        if (head.startsWith('@')) stack.push(RULE_BLOCKS.test(head) ? 'rules' : KEYFRAMES.test(head) ? 'keyframes' : 'other')
        else {
          const confined = selectorsOf(prelude).map((part) => {
            const selector = part.replace(/\/\*[\s\S]*?\*\//g, '').trim()
            if (!selector || staysInTheme(selector)) return part
            // the root goes after what leads the selector (space, a comment), before the selector itself
            const lead = part.match(/^(?:\s|\/\*[\s\S]*?\*\/)*/)![0]
            return `${lead}${sel} ${part.slice(lead.length)}`
          })
          out += css.slice(emitted, start) + confined.join(',')
          emitted = i
          stack.push('other')
        }
      } else stack.push('other')
      start = i + 1
    } else if (ch === '}') {
      if (stack.length > 1) stack.pop()
      start = i + 1
    } else if (ch === ';' && here !== 'other') start = i + 1
  }
  return out + css.slice(emitted)
}

/**
 * A theme's own rules for its selector, kept to the theme (confineThemeCss): `:scope` becomes the selector,
 * `url(path)` of a known file its address.
 */
export function scopeThemeCss(css: string, sel: string, fileUrls: Record<string, string> = {}): string {
  return confineThemeCss(css, sel).replace(/:scope\b/g, sel).replace(/url\((['"]?)([^'")]+)\1\)/g, (m, q: string, ref: string) => {
    const url = fileUrls[ref.replace(/^\.\//, '')]
    return url ? `url(${q}${url}${q})` : m
  })
}

/**
 * The stylesheet of a theme: the tokens slides.css reads on [data-theme="id"], and the decorations the tokens
 * ask for (the variant of its title slides, the logo on the slides). Literal colours, no color-mix, so the file prints
 * and exports the same everywhere.
 */
export function themeCss(id: string, tokens: ThemeTokens, options: ThemeCssOptions = {}): string {
  const c = tokens.colors
  const d = derivedColors(tokens)
  const sel = `[data-theme="${id.replace(/[^a-zA-Z0-9_-]/g, '')}"]`
  const vars = [
    `--bg: ${c.bg}; --surface: ${d.surface}; --surface-2: ${d.surface2}; --line: ${d.line}; --tint: ${d.tint};`,
    `--fg: ${c.fg}; --fg-2: ${d.fg2}; --fg-3: ${d.fg3};`,
    `--title: ${c.title}; --accent: ${c.accent}; --accent-deep: ${d.accentDeep}; --accent-2: ${c.accent2}; --accent-3: ${c.accent3}; --accent-4: ${c.accent4}; --on-accent: ${c.onAccent};`,
    `--field: ${c.field}; --on-field: ${c.onField}; --on-field-2: ${d.onField2};`,
    `--font-display: ${FONT_STACKS[tokens.fonts.display]}; --font-body: ${FONT_STACKS[tokens.fonts.body]}; --font-mono: ${FONT_STACKS.mono};`,
    `--display-weight: ${tokens.displayWeight}; --radius: ${tokens.radius}px; --chrome: ${tokens.chrome ? 'flex' : 'none'};`,
    `--mark-size: ${tokens.mark === 'none' ? '0px' : '9px'}; --mark-radius: ${tokens.mark === 'circle' ? '50%' : '0'};`,
    // the gradient over a background picture takes a dark theme's own ground
    isDark(c.bg) ? `--scrim: ${(parseHex(c.bg) ?? [31, 36, 40]).join(',')};` : '',
    options.logoUrl ? `--logo: url("${options.logoUrl}");` : '',
    options.logoLightUrl ? `--logo-light: url("${options.logoLightUrl}");` : options.logoUrl ? `--logo-light: url("${options.logoUrl}");` : '',
  ]
  const lines = [`${sel} { ${vars.filter(Boolean).join(' ')} }`]
  // the title slides that chose no variant take the theme's
  const title = themeTitle(tokens)
  lines.push(...themeTitleCss(sel, title.variant))
  if (options.logoUrl && tokens.logo !== 'none') {
    // content slides: top right, where nothing else sits; title and break: bottom right (on the picture, in the light variant)
    const where = tokens.logo === 'title' ? `${sel} .slide.title::after` : `${sel} .slide:not(.section):not(.closing):not(.figure.full)::after`
    lines.push(`${where} { content: ''; position: absolute; right: 64px; top: 56px; width: 150px; height: 40px; background: var(--logo) no-repeat right center / contain; pointer-events: none; z-index: 2; }`)
    lines.push(`${sel} .slide.title::after, ${sel} .slide.break::after { top: auto; bottom: 36px; height: 56px; width: 190px; }`)
    // the light logo where it lies on the picture: on a break, and on a title whose variant puts the picture under it
    const onPicture = `${sel} .slide.title:where(.pic-column, .pic-background${logoOnPicture(title.variant) ? `, ${NO_VARIANT}` : ''}):has(figure)::after`
    lines.push(`${onPicture}, ${sel} .slide.break:has(figure)::after { background-image: var(--logo-light, var(--logo)); }`)
  }
  // the family's decoration after the tokens and the logo, so its rules win where they meet
  const family = familyCss(sel, tokens)
  if (family) lines.push(family)
  // the theme's own rules last: they may change anything above
  if (options.css?.trim()) lines.push(scopeThemeCss(options.css, sel, options.fileUrls))
  return lines.join('\n')
}

/** The address of a theme's uploaded logo (or its light variant), versioned by the upload, or null without one. */
export function themeLogoUrl(theme: Pick<Theme, 'id' | 'logo' | 'logoLight'>, variant: 'logo' | 'logoLight', base?: string): string | null {
  const logo = variant === 'logo' ? theme.logo : theme.logoLight
  return logo ? themeUrl(theme.id, `${variant === 'logo' ? 'logo' : 'logo-light'}?v=${encodeURIComponent(logo.updatedAt)}`, base) : null
}

/** The addresses of a theme's files by their path, versioned by the upload. */
export function themeFileUrls(theme: Pick<Theme, 'id' | 'files'>, base?: string): Record<string, string> {
  return Object.fromEntries(theme.files.map((f) => [f.path, themeUrl(theme.id, `${f.path}?v=${encodeURIComponent(f.updatedAt)}`, base)]))
}

/** The ids a theme may have: the same rule as theme folders (server/themes.ts). */
export const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/

/** A folder-safe id from a name, with a short random tail so two themes of the same name never collide. */
export function themeIdFrom(name: string, random: () => string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
  const tail = random().replace(/[^a-z0-9]/g, '').slice(0, 6)
  return `${slug || 'theme'}-${tail}`.replace(/--+/g, '-').slice(0, 40)
}

/** The contrast pairs a theme must keep readable, for the editor's checks: [what, foreground key, background]. */
export function contrastPairs(tokens: ThemeTokens): { key: string; fg: string; bg: string; large: boolean }[] {
  const c = tokens.colors
  const d = derivedColors(tokens)
  return [
    { key: 'text', fg: c.fg, bg: c.bg, large: false },
    { key: 'text2', fg: d.fg2, bg: c.bg, large: false },
    { key: 'text3', fg: d.fg3, bg: c.bg, large: false },
    { key: 'title', fg: c.title, bg: c.bg, large: true },
    { key: 'accent', fg: c.accent, bg: c.bg, large: true },
    { key: 'onAccent', fg: c.onAccent, bg: c.accent, large: false },
    { key: 'onField', fg: c.onField, bg: c.field, large: true },
    { key: 'onField2', fg: d.onField2, bg: c.field, large: false },
    { key: 'textOnSurface', fg: c.fg, bg: d.surface, large: false },
    { key: 'kicker', fg: d.accentDeep, bg: c.bg, large: false },
    { key: 'textOnTint', fg: c.fg, bg: d.tint, large: false },
    { key: 'kickerOnTint', fg: d.accentDeep, bg: d.tint, large: false },
  ]
}

/**
 * The accent a worksheet may use on white paper (docs/worksheets.md, section 8): the deeper accent, or the accent, where
 * it reaches 3:1 against white (numbers and short headings are large or bold); else none, and the text colour stands in.
 */
export function paperAccent(tokens: ThemeTokens): string | null {
  const white = parseHex('#FFFFFF')!
  const d = derivedColors(tokens)
  for (const c of [d.accentDeep, tokens.colors.accent]) {
    const rgb = parseHex(c)
    if (rgb && contrast(rgb, white) >= 3) return c
  }
  return null
}
