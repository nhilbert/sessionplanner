import { describe, expect, it } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { Hub } from './hub.ts'
import { createApp } from './app.ts'
import { DEFAULT_TOKENS } from '../src/domain/theme.ts'
import { mcpRoutes } from './mcp.ts'
import { MAX_BATCH_ITEMS } from './ops.ts'

const TOKEN = 'test-token'

function connect(app: ReturnType<typeof createApp>, token = TOKEN) {
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:5175/mcp'), {
    requestInit: { headers: { authorization: `Bearer ${token}` } },
    fetch: (url, init) => app.request(String(url), init as RequestInit),
  })
  const client = new Client({ name: 'test', version: '1' })
  return { client, ready: client.connect(transport) }
}

const json = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0].text)

describe('MCP endpoint', () => {
  const repo = new Repo(openDb(':memory:'))
  const hub = new Hub()
  const app = createApp({ repo, hub, filesDir: mkdtempSync(path.join(tmpdir(), 'sp-files-')), owners: [], ownerHeader: 'x-auth-request-email', mcp: mcpRoutes(repo, { token: TOKEN }, { hub }) })

  it('rejects requests without the token', async () => {
    const res = await app.request('/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toBe('Bearer')
    const { ready } = connect(app, 'wrong')
    await expect(ready).rejects.toThrow()
  })

  it('takes calls as large as an operation batch, refuses larger bodies, and checks a new workshop like the app', async () => {
    const call = (title: string) =>
      app.request('/mcp', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workshop_create', arguments: { title } } }),
      })
    expect((await call('x'.repeat(4.5 * 1024 * 1024))).status).toBe(413)
    // Within the limit the body is read, and the title is refused as too long for a workshop.
    const res = await call('x'.repeat(1.5 * 1024 * 1024))
    expect(res.status).toBe(200)
    expect(JSON.stringify(await res.json())).toContain('isError')
  })

  it('lists the tools, creates a workshop and drafts an agenda with computed times', async () => {
    const { client, ready } = connect(app)
    await ready
    const names = (await client.listTools()).tools.map((t) => t.name)
    expect(names).toEqual(expect.arrayContaining(['workshop_list', 'workshop_get', 'workshop_create', 'item_create_many', 'item_move', 'group_create', 'packing_update', 'library_insert', 'library_create', 'library_update', 'library_delete', 'settings_get']))
    const tools = (await client.listTools()).tools
    expect(tools.find((t) => t.name === 'workshop_get')?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === 'item_delete')?.annotations?.destructiveHint).toBe(true)
    const ws = json(await client.callTool({ name: 'workshop_create', arguments: { title: 'Strategietag', client: 'Beispiel GmbH', date: '2026-12-01', start: '09:30', end: '16:00' } }))
    expect(ws.days[0]).toMatchObject({ date: '2026-12-01', start: '09:30', end: '16:00' })
    const items = json(await client.callTool({ name: 'item_create_many', arguments: { workshop: 'Strategietag', day: 1, items: [{ title: 'Check-in', duration: 20 }, { title: 'Lagebild', duration: 70, method: 'Input + Fragen' }] } }))
    expect(items.map((i: { title: string; start: string; end: string }) => [i.title, i.start, i.end])).toEqual([
      ['Check-in', '09:30', '09:50'],
      ['Lagebild', '09:50', '11:00'],
    ])
    expect(repo.listWorkshops()[0]).toMatchObject({ title: 'Strategietag', itemCount: 2 })
    await client.close()
  })

  it('refuses a batch over the limit before it does any work', async () => {
    const { client, ready } = connect(app)
    await ready
    const items = Array.from({ length: MAX_BATCH_ITEMS + 1 }, (_, i) => ({ title: `Punkt ${i}` }))
    const before = repo.listWorkshops()[0].itemCount
    const r = await client.callTool({ name: 'item_create_many', arguments: { workshop: 'Strategietag', day: 1, items } })
    expect(r.isError).toBe(true)
    expect(repo.listWorkshops()[0].itemCount).toBe(before)
    await client.close()
  })

  it('returns validation problems as tool errors', async () => {
    const { client, ready } = connect(app)
    await ready
    const r = await client.callTool({ name: 'item_create', arguments: { workshop: 'does not exist', day: 1, title: 'x' } })
    expect(r.isError).toBe(true)
    expect(json(r).error).toMatch(/no workshop/)
    const bad = await client.callTool({ name: 'item_create', arguments: { workshop: 'Strategietag', day: 1, title: 'x', materials: [{ label: 'x', link: 'javascript:alert(1)' }] } })
    expect(bad.isError).toBe(true)
    expect(json(bad).error).toMatch(/invalid ops/)
    await client.close()
  })

  it('reads the slide format and writes, edits and reads the slides of a step', async () => {
    const { client, ready } = connect(app)
    await ready
    const tools = (await client.listTools()).tools
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(['slide_format', 'slide_list', 'slide_get', 'slide_add', 'slide_update', 'slide_remove', 'slide_set', 'pool_search', 'theme_pool', 'deck_outline']))
    expect(tools.find((t) => t.name === 'slide_update')?.annotations?.destructiveHint).toBe(true)
    const format = json(await client.callTool({ name: 'slide_format', arguments: { layout: 'statement' } }))
    expect(format.example).toMatch(/^<section class="slide statement">/)
    const added = json(await client.callTool({ name: 'slide_add', arguments: { workshop: 'Strategietag', item: 'Check-in', html: format.example } }))
    expect(added).toMatchObject({ item: 'Check-in', count: 1, added: [1] })
    const edited = json(await client.callTool({ name: 'slide_update', arguments: { workshop: 'Strategietag', item: 'Check-in', slide: 1, replace: [{ find: 'Leitfrage', with: 'Einstieg' }] } }))
    expect(edited.updated.html).toContain('<div class="eyebrow">Einstieg</div>')
    const one = json(await client.callTool({ name: 'slide_get', arguments: { workshop: 'Strategietag', item: 'Check-in', slide: 1 } }))
    expect(one).toMatchObject({ n: 1, layout: 'statement', html: edited.updated.html })
    const outline = json(await client.callTool({ name: 'deck_outline', arguments: { workshop: 'Strategietag', agenda: false } }))
    expect(outline.deck.map((d: { generated?: string; item?: string }) => d.generated ?? d.item)).toEqual(['title', 'Check-in'])
    expect(json(await client.callTool({ name: 'settings_get', arguments: {} })).themes).toEqual([{ id: 'default', name: 'default' }])
    // the picture pool of a theme: empty for the built-in one, the entries with their tags for a data theme
    expect(json(await client.callTool({ name: 'theme_pool', arguments: {} }))).toEqual({ theme: 'default', pictures: [], illustrations: [], icons: [] })
    repo.createTheme({ id: 'sr', name: 'SR', tokens: DEFAULT_TOKENS })
    repo.addAsset({ hash: 'a'.repeat(64), mime: 'image/png', size: 1 })
    repo.addPoolAsset('sr', { hash: 'a'.repeat(64), kind: 'icon', tags: ['team', 'gespräch'] })
    repo.addAsset({ hash: 'b'.repeat(64), mime: 'image/png', size: 1 })
    repo.addPoolAsset('sr', { hash: 'b'.repeat(64), kind: 'illustration', tags: ['zuhören'] })
    expect(json(await client.callTool({ name: 'theme_pool', arguments: { theme: 'sr' } }))).toEqual({ theme: 'sr', pictures: [], illustrations: [{ asset: 'b'.repeat(64), tags: ['zuhören'] }], icons: [{ asset: 'a'.repeat(64), tags: ['team', 'gespräch'] }] })
    // narrowed to a kind and a search: that list, what the tags answer, and how much the pool holds
    expect(json(await client.callTool({ name: 'theme_pool', arguments: { theme: 'sr', kind: 'icon', query: 'gesp' } }))).toEqual({ theme: 'sr', icons: [{ asset: 'a'.repeat(64), tags: ['team', 'gespräch'] }], total: { pictures: 0, illustrations: 1, icons: 1 } })
    expect((await client.callTool({ name: 'theme_pool', arguments: { theme: 'sr', kind: 'drawing' } })).isError).toBe(true)
    await client.close()
  })

  it('adds, changes and deletes library entries', async () => {
    const { client, ready } = connect(app)
    await ready
    const tools = (await client.listTools()).tools
    expect(tools.find((t) => t.name === 'library_get')?.annotations?.readOnlyHint).toBe(true)
    expect(tools.find((t) => t.name === 'library_update')?.annotations?.destructiveHint).toBe(true)
    const created = json(await client.callTool({ name: 'library_create', arguments: { title: 'Einstieg', items: [{ title: 'Check-in', duration: 20, category: 'energizer' }, { title: 'Erwartungen', duration: 45, materials: [{ label: 'Karten', qty: 100 }] }] } }))
    expect(created).toMatchObject({ kind: 'group', title: 'Einstieg', items: [{ title: 'Check-in', category: 'energizer' }, { title: 'Erwartungen', materials: [{ label: 'Karten', qty: 100 }] }] })
    const changed = json(await client.callTool({ name: 'library_update', arguments: { entry: 'Einstieg', item: 2, duration: 60, category: null, notes: 'Karten an die Pinnwand', at: 0 } }))
    expect(changed.items.map((i: { title: string; duration: number }) => [i.title, i.duration])).toEqual([
      ['Erwartungen', 60],
      ['Check-in', 20],
    ])
    expect(json(await client.callTool({ name: 'library_get', arguments: { entry: 'Einstieg' } })).items[0]).toMatchObject({ notes: 'Karten an die Pinnwand' })
    const bad = await client.callTool({ name: 'library_update', arguments: { entry: 'Einstieg', duration: 5 } })
    expect(bad.isError).toBe(true)
    expect(json(bad).error).toMatch(/give the item inside it/)
    expect(json(await client.callTool({ name: 'library_delete', arguments: { entry: 'Einstieg' } }))).toMatchObject({ deleted: 'Einstieg', kind: 'group' })
    expect(repo.listLibrary()).toEqual([])
    await client.close()
  })
  it('writes, reads, changes and removes reading texts: on a unit of a workshop, on a library entry and on an item of a group entry', async () => {
    const { client, ready } = connect(app)
    await ready
    const tools = (await client.listTools()).tools
    const reading = ['reading_list', 'reading_get', 'reading_add', 'reading_update', 'reading_remove']
    expect(tools.map((t) => t.name)).toEqual(expect.arrayContaining(reading))
    expect(reading.map((name) => tools.find((t) => t.name === name)?.annotations)).toEqual([
      { readOnlyHint: true, destructiveHint: false },
      { readOnlyHint: true, destructiveHint: false },
      { readOnlyHint: false, destructiveHint: false },
      { readOnlyHint: false, destructiveHint: true },
      { readOnlyHint: false, destructiveHint: true },
    ])
    // every one of them says what a reading text is, and so do the server's instructions
    for (const name of reading) {
      const description = tools.find((t) => t.name === name)!.description!
      for (const said of ['for the participants to read', 'Markdown of the notes', 'headings, lists, quotes, tables, bold, italic, links', 'no pictures, no HTML', 'Facilitation notes stay in notes']) expect(description, name).toContain(said)
    }
    const instructions = client.getInstructions()!
    for (const said of ['Reading texts:', 'for the participants to read', 'Markdown of the notes', 'headings, lists, quotes, tables, bold, italic, links', 'no pictures, no HTML', 'Facilitation notes stay in notes', 'reading_get before reading_update', 'library_create']) expect(instructions).toContain(said)
    // each takes a unit of a workshop or a library entry, as the worksheet tools do
    for (const name of reading) expect(Object.keys((tools.find((t) => t.name === name)!.inputSchema as { properties: object }).properties)).toEqual(expect.arrayContaining(['workshop', 'item', 'entry']))
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args })
      expect(r.isError, JSON.stringify(r.content)).toBeFalsy()
      return json(r)
    }
    const TEXT = '# Feedback geben\n\nFeedback ist ein **Geschenk**.\n\n| Schritt | Frage |\n|---|---|\n| Wunsch | Was wünsche ich mir? |'

    // a unit of a workshop
    const step = { workshop: 'Strategietag', item: 'Lagebild' }
    expect(await call('reading_list', step)).toEqual({ item: 'Lagebild', count: 0, readings: [] })
    const added = await call('reading_add', { ...step, title: 'Feedback geben', text: TEXT })
    expect(added).toMatchObject({ item: 'Lagebild', count: 1, added: 1 })
    expect(added.id).toBe(repo.loadWorkshop(repo.listWorkshops()[0].id)!.items.find((i) => i.title === 'Lagebild')!.readings[0].id)
    expect(added.readings[0]).toMatchObject({ n: 1, id: added.id, title: 'Feedback geben', length: TEXT.length, firstLines: '# Feedback geben\nFeedback ist ein **Geschenk**.\n| Schritt | Frage |' })
    expect(await call('reading_get', { ...step, reading: added.id })).toMatchObject({ item: 'Lagebild', n: 1, title: 'Feedback geben', text: TEXT })
    expect((await call('reading_update', { ...step, reading: 'Feedback geben', title: 'Feedback geben und nehmen', replace: [{ find: 'Geschenk', with: 'Angebot' }] })).updated).toMatchObject({ id: added.id, title: 'Feedback geben und nehmen', text: TEXT.replace('Geschenk', 'Angebot') })
    expect((await call('reading_update', { ...step, reading: 1, text: 'Ganz neu.' })).updated).toMatchObject({ title: 'Feedback geben und nehmen', text: 'Ganz neu.' })
    // workshop_get names the step's reading texts by title, without their text
    const got = await call('workshop_get', { workshop: 'Strategietag' })
    expect(got.days[0].entries.find((e: { title: string }) => e.title === 'Lagebild').readings).toEqual(['Feedback geben und nehmen'])
    expect(JSON.stringify(got)).not.toContain('Ganz neu.')
    expect(await call('reading_remove', { ...step, reading: 1 })).toMatchObject({ removed: 1, count: 0 })

    // a library entry that holds nothing but a reading text: made with the tools there are
    const entry = await call('library_create', { title: 'Lesetext Feedback', tags: ['Lesetext'] })
    expect(await call('reading_add', { entry: entry.id, title: 'Feedback geben', text: TEXT })).toMatchObject({ entry: 'Lesetext Feedback', count: 1, added: 1 })
    expect(await call('reading_add', { entry: 'Lesetext Feedback', title: 'Hintergrund', text: 'Woher das Modell kommt.' })).toMatchObject({ count: 2, added: 2 })
    const listed = (await call('library_list', {})).find((e: { id: string }) => e.id === entry.id)
    expect(listed).toMatchObject({ kind: 'item', title: 'Lesetext Feedback', tags: ['Lesetext'], item: { title: 'Lesetext Feedback', readings: ['Feedback geben', 'Hintergrund'] } })
    const full = await call('library_get', { entry: entry.id })
    expect(full.item.readings.map((r: { n: number; title: string; length: number }) => [r.n, r.title, r.length])).toEqual([[1, 'Feedback geben', TEXT.length], [2, 'Hintergrund', 23]])
    expect(JSON.stringify([listed, full])).not.toContain('Geschenk')
    expect(await call('reading_list', { entry: entry.id })).toMatchObject({ entry: 'Lesetext Feedback', count: 2, readings: [{ n: 1, id: full.item.readings[0].id, title: 'Feedback geben' }, { n: 2, title: 'Hintergrund', firstLines: 'Woher das Modell kommt.' }] })
    expect(await call('reading_get', { entry: entry.id, reading: 'Feedback geben' })).toMatchObject({ entry: 'Lesetext Feedback', text: TEXT })
    expect((await call('reading_update', { entry: entry.id, reading: 2, text: 'Aus der Praxis.' })).updated).toMatchObject({ n: 2, title: 'Hintergrund', text: 'Aus der Praxis.' })
    expect(await call('reading_remove', { entry: entry.id, reading: 'Hintergrund' })).toMatchObject({ removed: 1, count: 1 })
    const stored = repo.getLibraryEntry(entry.id)!
    expect(stored.kind === 'item' && stored.data.readings.map((r) => [r.title, r.text])).toEqual([['Feedback geben', TEXT]])
    // placed in a workshop, the copy carries the text
    await call('library_insert', { workshop: 'Strategietag', entry: entry.id, day: 1 })
    expect(await call('reading_get', { workshop: 'Strategietag', item: 'Lesetext Feedback', reading: 1 })).toMatchObject({ title: 'Feedback geben', text: TEXT })

    // an item of a group entry
    const group = await call('library_create', { title: 'Einstieg', items: [{ title: 'Ankommen' }, { title: 'Runde' }] })
    expect(await call('reading_add', { entry: group.id, item: 'Runde', title: 'Warum eine Runde', text: 'Weil alle zu Wort kommen.' })).toMatchObject({ entry: 'Einstieg', item: 'Runde', count: 1 })
    // the item inside by its title, or by its number written as text (the tools' item is text, as for slides and worksheets)
    expect(await call('reading_list', { entry: 'Einstieg', item: '2' })).toMatchObject({ count: 1, readings: [{ title: 'Warum eine Runde' }] })
    expect(await call('reading_get', { entry: group.id, item: 'Runde', reading: 1 })).toMatchObject({ entry: 'Einstieg', item: 'Runde', text: 'Weil alle zu Wort kommen.' })
    expect((await call('reading_update', { entry: group.id, item: 'Runde', reading: 1, title: 'Wozu eine Runde' })).updated).toMatchObject({ title: 'Wozu eine Runde', text: 'Weil alle zu Wort kommen.' })
    expect((await call('library_get', { entry: group.id })).items.map((i: { title: string; readings?: { title: string }[] }) => [i.title, i.readings?.map((r) => r.title)])).toEqual([['Ankommen', undefined], ['Runde', ['Wozu eine Runde']]])
    expect(await call('reading_remove', { entry: group.id, item: '2', reading: 1 })).toMatchObject({ removed: 1, count: 0 })

    // what the model refuses comes back as a tool error that says why
    const refused = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args })
      expect(r.isError).toBe(true)
      return json(r).error as string
    }
    expect(await refused('reading_add', { entry: group.id, title: 'x', text: 'y' })).toMatch(/is a group: give the item inside it/)
    expect(await refused('reading_add', { ...step, title: 'x', text: 'y'.repeat(100_001) })).toMatch(/at most 100000 characters/)
    expect(await refused('reading_get', { ...step, reading: 1 })).toMatch(/no reading text/)
    expect(await refused('reading_update', { entry: entry.id, reading: 1 })).toMatch(/nothing to change/)
    // a text of the full length goes through
    expect(await call('reading_add', { ...step, title: 'Lang', text: 'y'.repeat(100_000) })).toMatchObject({ count: 1 })
    await client.close()
  })
})
