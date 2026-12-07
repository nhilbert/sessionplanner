import { describe, expect, it } from 'vitest'
import { BadRequest, unescapeCss, validatePoolEntry, validatePoolPatch, validateThemePatch } from './validate.ts'
import { DEFAULT_TOKENS } from '../src/domain/theme.ts'

const hash = 'a'.repeat(64)

describe('pool tags', () => {
  // Adding an asset and changing its tags follow one rule: up to 20 tags of up to 40 characters, stored lower-case and once.
  it('stores the tags of a new pool entry as they are stored on a change', () => {
    expect(validatePoolEntry({ hash, kind: 'icon', tags: ['Team', ' team ', 'Feedback'] }).tags).toEqual(['team', 'feedback'])
  })

  it('refuses a tag too long or too many, on adding as on changing', () => {
    const long = ['x'.repeat(41)]
    const many = Array.from({ length: 21 }, (_, i) => `t${i}`)
    expect(() => validatePoolEntry({ hash, kind: 'icon', tags: long })).toThrow(BadRequest)
    expect(() => validatePoolPatch({ tags: long })).toThrow(BadRequest)
    expect(() => validatePoolEntry({ hash, kind: 'icon', tags: many })).toThrow(BadRequest)
    expect(() => validatePoolPatch({ tags: many })).toThrow(BadRequest)
  })
})

describe("a theme's own rules", () => {
  it('reads CSS escapes as the browser does', () => {
    expect(unescapeCss('@\\69mport')).toBe('@import')
    expect(unescapeCss('@\\000069 mport')).toBe('@import')
    expect(unescapeCss('@i\\mport')).toBe('@import')
    expect(unescapeCss("content: '\\2014'")).toBe("content: '\u2014'")
    expect(unescapeCss('\\0 \\110000 \\d800')).toBe('\ufffd\ufffd\ufffd')
  })

  it('refuses @import however it is written, and takes escapes that are not one', () => {
    for (const css of ["@\\69mport 'x.css';", "@IM\\50 ORT 'x.css';"]) expect(() => validateThemePatch({ css }, DEFAULT_TOKENS)).toThrow(BadRequest)
    expect(validateThemePatch({ css: ":scope .x::before { content: '\\2014'; }" }, DEFAULT_TOKENS).css).toBe(":scope .x::before { content: '\\2014'; }")
  })
})
