/**
 * The fields the agenda's list shows beside each step's title. Which of them are on is a choice of this device, kept
 * like the zoom (docs/ui.md); the list is a second view of the same agenda, so nothing of it is saved in the workshop.
 */
export const LIST_FIELDS = ['description', 'goal', 'method', 'lead'] as const
export type ListField = (typeof LIST_FIELDS)[number]

/** What a device shows that has not chosen yet: the short description, as the timeline does. */
export const DEFAULT_LIST_FIELDS = 'description'

const known = (x: string): x is ListField => (LIST_FIELDS as readonly string[]).includes(x)

/** The stored choice as the fields to show, in the list's own order; anything else in it is left out. */
export function listFields(raw: string): ListField[] {
  const chosen = new Set(raw.split(',').filter(known))
  return LIST_FIELDS.filter((f) => chosen.has(f))
}

/** The stored choice with one field switched. */
export function toggleListField(raw: string, field: ListField): string {
  const now = listFields(raw)
  return (now.includes(field) ? now.filter((f) => f !== field) : LIST_FIELDS.filter((f) => f === field || now.includes(f))).join(',')
}
