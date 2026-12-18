import { describe, expect, it } from 'vitest'
import { DEFAULT_LIST_FIELDS, listFields, toggleListField } from './listFields'

describe("the fields of the agenda's list", () => {
  it('a device that has not chosen shows the short description', () => {
    expect(listFields(DEFAULT_LIST_FIELDS)).toEqual(['description'])
  })
  it('keeps its own order and leaves out what it does not know', () => {
    expect(listFields('lead,nonsense,goal,goal')).toEqual(['goal', 'lead'])
    expect(listFields('')).toEqual([])
  })
  it('switches one field on and off', () => {
    expect(toggleListField('description', 'method')).toBe('description,method')
    expect(toggleListField('description,method', 'description')).toBe('method')
    expect(toggleListField('method', 'method')).toBe('')
    expect(toggleListField('', 'lead')).toBe('lead')
  })
})
