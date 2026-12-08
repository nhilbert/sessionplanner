import { describe, expect, it, vi } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { Hub } from './hub.ts'
import { createApp, MAX_LOGO, PRESENT_HOURS, type QUOTAS } from './app.ts'
import { MAX_ATTACHMENT } from '../src/domain/attachments.ts'
import { decodePng, encodePng } from './cutout.ts'
import { createHash } from 'node:crypto'
import { DEFAULT_TOKENS } from '../src/domain/theme.ts'
import type { Op, ServerEvent } from '../src/domain/ops.ts'
import { type Attachment, type Item, type ItemContent, type LibraryEntry, type Me, TRASH_DAYS, type TrashedLibraryEntry, type TrashedWorkshop, type WorkshopState } from '../src/domain/types.ts'
import { emptyTrash } from './files.ts'

const BASE = 'http://127.0.0.1'
const H = { 'content-type': 'application/json', 'x-sp': '1' }

function setup(opts: { owners?: string[]; publicUrl?: URL; staticDir?: string; db?: DatabaseSync; linkToken?: string; proxySecret?: string; quotas?: Partial<typeof QUOTAS>; pingSeconds?: number } = {}) {
  const db = opts.db ?? openDb(':memory:')
  const repo = new Repo(db)
  const hub = new Hub((id) => repo.revisionOf(id))
  const filesDir = mkdtempSync(path.join(tmpdir(), 'sp-files-'))
  const app = createApp({
    repo,
    hub,
    filesDir,
    owners: opts.owners ?? [],
    ownerHeader: 'x-auth-request-email',
    publicUrl: opts.publicUrl,
    staticDir: opts.staticDir,
    linkToken: opts.linkToken,
    proxySecret: opts.proxySecret,
    quotas: opts.quotas,
    pingSeconds: opts.pingSeconds,
  })
  return { app, repo, hub, db, filesDir }
}

/** Uploads a small file; the answer of the route (an attachment, or a library entry). */
async function attach(app: ReturnType<typeof setup>['app'], route: string, name: string, text: string, fields: Record<string, string> = {}): Promise<any> {
  const form = new FormData()
  form.append('file', new File([text], name))
  for (const [k, v] of Object.entries(fields)) form.append(k, v)
  return (await app.request(`${BASE}${route}`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).json()
}

const item = (id: string, workshopId: string, dayId: string | null, over: Partial<Item> = {}): Item => ({
  id,
  workshopId,
  dayId,
  position: 1,
  groupId: null,
  kind: 'block',
  title: id,
  description: '',
  duration: 30,
  fixedStart: null,
  goal: '',
  method: '',
  lead: '',
  notes: '',
  materials: [],
  attachmentIds: [],
  slides: [],
  categoryId: null,
  color: null,
  ...over,
})

async function create(app: ReturnType<typeof setup>['app'], title = 'Teamtag'): Promise<WorkshopState> {
  const res = await app.request(`${BASE}/api/workshops`, { method: 'POST', headers: H, body: JSON.stringify({ title, date: '2026-11-10' }) })
  expect(res.status).toBe(201)
  return (await res.json()) as WorkshopState
}

const ops = (app: ReturnType<typeof setup>['app'], id: string, body: unknown) =>
  app.request(`${BASE}/api/workshops/${id}/ops`, { method: 'POST', headers: H, body: JSON.stringify(body) })

describe('guard', () => {
  it('refuses changes without the app header, foreign origins and foreign hosts', async () => {
    const { app } = setup()
    expect((await app.request(`${BASE}/api/workshops`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status).toBe(403)
    expect((await app.request(`${BASE}/api/workshops`, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await app.request('http://evil.example/api/workshops')).status).toBe(403)
    expect((await app.request(`${BASE}/api/workshops`)).status).toBe(200)
  })

  it('hosted, requires the login e-mail of an owner', async () => {
    const publicUrl = new URL('https://sessions.example.com')
    const { app } = setup({ owners: ['me@example.com'], publicUrl })
    const url = 'https://sessions.example.com/api/workshops'
    expect((await app.request(url)).status).toBe(401)
    // signed in, but not the owner: a guest who sees only what is shared with them (here: nothing)
    const guest = await app.request(url, { headers: { 'x-auth-request-email': 'other@example.com' } })
    expect(guest.status).toBe(200)
    expect(await guest.json()).toEqual([])
    expect((await app.request(url, { headers: { 'x-auth-request-email': 'Me@Example.com' } })).status).toBe(200)
  })

  it('hosted with a proxy secret, trusts the login e-mail only together with it', async () => {
    const secret = 'a'.repeat(64)
    const { app } = setup({ owners: ['me@example.com'], publicUrl: new URL('https://sessions.example.com'), proxySecret: secret, linkToken: 'link-token' })
    const url = 'https://sessions.example.com/api/workshops'
    const me = { 'x-auth-request-email': 'me@example.com' }
    // someone who reaches the port without the proxy can set the e-mail header, but not the secret
    expect((await app.request(url, { headers: me })).status).toBe(403)
    expect((await app.request(url, { headers: { ...me, 'x-sp-proxy-secret': 'b'.repeat(64) } })).status).toBe(403)
    expect((await app.request(url, { headers: { ...me, 'x-sp-proxy-secret': secret } })).status).toBe(200)
    // the health check (from inside the container) and the CRM's link list (its own token) do not need it
    expect((await app.request('https://sessions.example.com/api/health')).status).toBe(200)
    expect((await app.request('https://sessions.example.com/api/link/workshops', { headers: { authorization: 'Bearer link-token' } })).status).toBe(200)
  })
})

describe('workshops and operations', () => {
  it('creates a workshop with one day and lists it', async () => {
    const { app } = setup()
    const ws = await create(app)
    expect(ws.days).toHaveLength(1)
    expect(ws.days[0]).toMatchObject({ date: '2026-11-10', startMin: 540, endMin: 1020 })
    const list = await (await app.request(`${BASE}/api/workshops`)).json()
    expect(list[0]).toMatchObject({ title: 'Teamtag', firstDate: '2026-11-10', itemCount: 0 })
  })

  it('applies a batch, passes it to other windows and stores it', async () => {
    const { app, hub } = setup()
    const ws = await create(app)
    const day = ws.days[0].id
    const seen: ServerEvent[] = []
    hub.subscribe(ws.workshop.id, (e) => seen.push(e))
    const res = await ops(app, ws.workshop.id, {
      clientId: 'c1',
      ops: [
        { op: 'create', entity: 'item', record: item('a', ws.workshop.id, day, { materials: [{ id: 'm', label: 'Flipchart', qty: 2 }] }) },
        { op: 'set', entity: 'item', id: 'a', fields: { duration: 45, fixedStart: 600 } },
        { op: 'set', entity: 'workshop', id: ws.workshop.id, fields: { packing: { flipchart: { checked: true } } } },
      ],
    })
    expect(res.status).toBe(200)
    expect(seen[0]).toMatchObject({ type: 'ops', clientId: 'c1' })
    const state = (await (await app.request(`${BASE}/api/workshops/${ws.workshop.id}`)).json()) as WorkshopState
    expect(state.items[0]).toMatchObject({ id: 'a', duration: 45, fixedStart: 600, dayId: day, materials: [{ label: 'Flipchart', qty: 2 }] })
    expect(state.workshop.packing).toEqual({ flipchart: { checked: true } })
  })

  it('parks the items of a deleted day and items sent to a day that is gone', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const day = ws.days[0].id
    await ops(app, id, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('a', id, day) }] })
    const res = await ops(app, id, { clientId: 'c', ops: [{ op: 'delete', entity: 'day', id: day }, { op: 'create', entity: 'item', record: item('b', id, day) }] })
    const body = await res.json()
    expect(body.ops[0]).toEqual({ op: 'set', entity: 'item', id: 'a', fields: { dayId: null } })
    const state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.items.map((i) => i.dayId)).toEqual([null, null])
  })

  it('refuses records of another workshop and invalid fields', async () => {
    const { app } = setup()
    const a = await create(app, 'A')
    const b = await create(app, 'B')
    await ops(app, a.workshop.id, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('x', a.workshop.id, null) }] })
    expect((await ops(app, b.workshop.id, { clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'x', fields: { title: 'stolen' } }] })).status).toBe(400)
    expect((await ops(app, b.workshop.id, { clientId: 'c', ops: [{ op: 'set', entity: 'day', id: a.days[0].id, fields: { startMin: 1 } }] })).status).toBe(400)
    expect((await ops(app, a.workshop.id, { clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'x', fields: { secret: 1 } }] })).status).toBe(400)
    const badLink = { materials: [{ id: 'm', label: 'x', qty: 1, link: 'javascript:alert(1)' }] }
    expect((await ops(app, a.workshop.id, { clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'x', fields: badLink }] })).status).toBe(400)
  })

  it('passes every batch on as stored, with the sender\'s tag, so each window takes the server\'s version', async () => {
    const { app, hub } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const seen: ServerEvent[] = []
    hub.subscribe(id, (e) => seen.push(e))
    const parked: Op[] = [{ op: 'create', entity: 'item', record: item('b', id, 'gone-day') }]
    const stored = ((await (await ops(app, id, { clientId: 'window.7', ops: parked })).json()) as { ops: Op[] }).ops
    expect(stored).toMatchObject([{ op: 'create', record: { id: 'b', dayId: null } }])
    expect(seen).toEqual([{ type: 'ops', clientId: 'window.7', ops: stored }])
    // A batch that changes nothing (its record is gone) is answered with no ops and passed to nobody.
    const none = ((await (await ops(app, id, { clientId: 'window.8', ops: [{ op: 'set', entity: 'item', id: 'gone', fields: { title: 'x' } }] })).json()) as { ops: Op[] }).ops
    expect(none).toEqual([])
    expect(seen).toHaveLength(1)
  })

  it('refuses dates that are not calendar dates', async () => {
    const { app } = setup()
    const post = (date: string) => app.request(`${BASE}/api/workshops`, { method: 'POST', headers: H, body: JSON.stringify({ date }) })
    expect((await post('2026-99-99')).status).toBe(400)
    expect((await post('2026-02-29')).status).toBe(400)
    expect((await post('2028-02-29')).status).toBe(201)
    const ws = await create(app)
    const id = ws.workshop.id
    expect((await ops(app, id, { clientId: 'c', ops: [{ op: 'set', entity: 'day', id: ws.days[0].id, fields: { date: '2026-13-01' } }] })).status).toBe(400)
    expect((await ops(app, id, { clientId: 'c', ops: [{ op: 'create', entity: 'day', record: { id: 'd2', workshopId: id, position: 2, date: '2026-04-31', startMin: 540, endMin: null } }] })).status).toBe(400)
  })

  it('ignores changes to records that are gone', async () => {
    const { app } = setup()
    const ws = await create(app)
    const res = await ops(app, ws.workshop.id, { clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'gone', fields: { title: 'x' } }] })
    expect((await res.json()).ops).toEqual([])
  })
})

describe('cut-outs on a dark ground', () => {
  it('serves a cut-out turned over for a dark ground on ?ground=dark, and every other picture as it is', async () => {
    const { app } = setup({ owners: ['me@example.com'] })
    const owner = { 'x-sp': '1', 'x-auth-request-email': 'me@example.com' }
    // paper with a dark square: the upload makes the cut-out
    const w = 40
    const h = 30
    const rgba = new Uint8Array(w * h * 4)
    for (let i = 0; i < w * h; i++) {
      const x = i % w
      const y = (i - x) / w
      rgba.set(x >= 10 && x < 20 && y >= 10 && y < 20 ? [20, 30, 40, 255] : [220, 218, 214, 255], i * 4)
    }
    const form = new FormData()
    form.append('file', new File([encodePng({ width: w, height: h, rgba })], 'ink.png', { type: 'image/png' }))
    const up = (await (await app.request(`${BASE}/api/library/assets`, { method: 'POST', headers: owner, body: form })).json()) as { hash: string; cutout: string | null }
    expect(up.cutout).toBeTruthy()
    const get = async (hash: string, ground?: string) => {
      const res = await app.request(`${BASE}/api/library/assets/${hash}${ground ? `?ground=${ground}` : ''}`, { headers: owner })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      return Buffer.from(await res.arrayBuffer())
    }
    const cut = await get(up.cutout!)
    const dark = await get(up.cutout!, 'dark')
    expect(dark.equals(cut)).toBe(false)
    // the square's ink is light now with its hue kept, its surroundings transparent as before
    const pixel = (png: Buffer, x: number, y: number) => {
      const image = decodePng(png)!
      return [...image.rgba.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)]
    }
    const { width, height } = decodePng(dark)!
    const c = pixel(cut, width >> 1, height >> 1)
    const d = pixel(dark, width >> 1, height >> 1)
    expect(Math.max(...c.slice(0, 3))).toBeLessThan(40)
    expect(Math.min(...d.slice(0, 3))).toBe(255 - Math.max(...c.slice(0, 3)))
    expect([d[0] - d[1], d[1] - d[2]]).toEqual([c[0] - c[1], c[1] - c[2]])
    expect(d[3]).toBe(Math.round(((c[3] - 72) / 183) * 255))
    expect(pixel(dark, 0, 0)[3]).toBe(0)
    // the same bytes the second time (kept), the original untouched by the ground, an unknown ground ignored
    expect((await get(up.cutout!, 'dark')).equals(dark)).toBe(true)
    expect((await get(up.hash, 'dark')).equals(await get(up.hash))).toBe(true)
    expect((await get(up.cutout!, 'light')).equals(cut)).toBe(true)
  })
})

describe('attachments', () => {
  it('uploads, downloads as attachment only, and unlinks on delete', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const form = new FormData()
    form.append('file', new File(['<script>alert(1)</script>'], 'evil.svg', { type: 'image/svg+xml' }))
    const up = await app.request(`${BASE}/api/workshops/${id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })
    expect(up.status).toBe(201)
    const att = await up.json()
    await ops(app, id, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('a', id, null, { attachmentIds: [att.id] }) }] })

    const down = await app.request(`${BASE}/api/attachments/${att.id}`)
    expect(down.headers.get('content-disposition')).toContain('attachment')
    expect(down.headers.get('content-security-policy')).toBe('sandbox')
    expect(down.headers.get('content-type')).toBe('application/octet-stream')
    expect(down.headers.get('x-content-type-options')).toBe('nosniff')
    expect(await down.text()).toBe('<script>alert(1)</script>')

    expect((await app.request(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    const state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.attachments).toEqual([])
    expect(state.items[0].attachmentIds).toEqual([])
  })

  it('never serves a file as something a page could run or style itself with', async () => {
    const { app } = setup()
    const ws = await create(app)
    for (const [name, type] of [['x.txt', 'text/javascript'], ['x.md', 'text/css'], ['x.svg', 'image/svg+xml'], ['x.pdf', 'application/pdf']]) {
      const form = new FormData()
      form.append('file', new File(['x'], name, { type }))
      const att = (await (await app.request(`${BASE}/api/workshops/${ws.workshop.id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).json()) as { id: string; mime: string }
      expect(att.mime).toBe(type) // listed as what it is
      const down = await app.request(`${BASE}/api/attachments/${att.id}`)
      expect(down.headers.get('content-type')).toBe('application/octet-stream')
      expect(down.headers.get('content-disposition')).toBe(`attachment; filename*=UTF-8''${name}`)
    }
  })

  it('keeps only a well-formed media type, as sent or as stored', async () => {
    const { app, db } = setup()
    const ws = await create(app)
    const upload = async (type: string) => {
      const form = new FormData()
      form.append('file', new File(['x'], 'a.pdf', { type }))
      return (await (await app.request(`${BASE}/api/workshops/${ws.workshop.id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).json()) as { id: string; mime: string }
    }
    expect((await upload('application/pdf')).mime).toBe('application/pdf')
    expect((await upload('text/plain; charset="utf-8"')).mime).toBe('text/plain; charset="utf-8"')
    expect((await upload('')).mime).toBe('application/octet-stream')
    const odd = await upload('text/plain; charset=utf-8; ' + 'x'.repeat(5000))
    expect(odd.mime).toBe('application/octet-stream')
    // stored before the check
    db.prepare('UPDATE attachments SET mime = ? WHERE id = ?').run('text/html; ' + 'y'.repeat(300), odd.id)
    expect((await app.request(`${BASE}/api/attachments/${odd.id}`)).headers.get('content-type')).toBe('application/octet-stream')
  })

  it('takes the allowed types up to 5 MB and refuses the rest, whatever the browser calls them', async () => {
    const { app } = setup()
    const ws = await create(app)
    const status = async (name: string, bytes = 1, type = '') => {
      const form = new FormData()
      form.append('file', new File([new Uint8Array(bytes)], name, { type }))
      const res = await app.request(`${BASE}/api/workshops/${ws.workshop.id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })
      return res.status
    }
    for (const name of ['a.pdf', 'a.PNG', 'a.jpeg', 'a.docx', 'a.md', 'a.xlsx', 'a.pptx', 'a.csv']) expect(await status(name)).toBe(201)
    for (const name of ['a.exe', 'a.html', 'a.js', 'a.zip', 'a.docm', 'a.pdf.exe', 'noending']) expect(await status(name, 1, 'application/pdf')).toBe(415)
    expect(await status('a.pdf', MAX_ATTACHMENT)).toBe(201)
    expect(await status('a.pdf', MAX_ATTACHMENT + 1)).toBe(413)
  })

  it('renames a file within its type, and replaces it keeping the links; guests may rename but not replace', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'plan.pdf', 'one')
    await ops(app, id, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('a', id, null, { attachmentIds: [att.id] }) }] })
    const rename = (name: string) => app.request(`${BASE}/api/attachments/${att.id}`, { method: 'PATCH', headers: H, body: JSON.stringify({ name }) })
    expect(((await (await rename('Ablauf.pdf')).json()) as { name: string }).name).toBe('Ablauf.pdf')
    for (const name of ['Ablauf.exe', 'Ablauf', 'a/b.pdf', '  ']) expect((await rename(name)).status).toBe(400)

    const form = new FormData()
    form.append('file', new File(['two!'], 'plan v2.docx'))
    const replaced = await (await app.request(`${BASE}/api/attachments/${att.id}/file`, { method: 'PUT', headers: { 'x-sp': '1' }, body: form })).json()
    expect(replaced).toMatchObject({ id: att.id, name: 'plan v2.docx', size: 4 })
    expect(await (await app.request(`${BASE}/api/attachments/${att.id}`)).text()).toBe('two!')
    const state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.items[0].attachmentIds).toEqual([att.id])
  })

  it('puts a deleted workshop into the trash: gone for everyone, its files kept until it goes for good', async () => {
    const { app, filesDir } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    expect((await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect((await app.request(`${BASE}/api/workshops/${id}`)).status).toBe(404)
    expect((await app.request(`${BASE}/api/attachments/${att.id}`)).status).toBe(404)
    expect((await (await app.request(`${BASE}/api/workshops`)).json()) as unknown[]).toEqual([])
    expect((await ops(app, id, { clientId: 'c', ops: [{ op: 'set', entity: 'workshop', id, fields: { title: 'x' } }] })).status).toBe(404)
    expect((await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status, 'not twice').toBe(404)
    expect(existsSync(path.join(filesDir, att.id))).toBe(true)
    const trash = (await (await app.request(`${BASE}/api/trash`)).json()) as TrashedWorkshop[]
    expect(trash).toHaveLength(1)
    expect(trash[0]).toMatchObject({ id, title: ws.workshop.title })
    expect(Date.parse(trash[0].purgeAt) - Date.parse(trash[0].deletedAt)).toBe(TRASH_DAYS * 86_400_000)
  })

  it('restores a workshop from the trash as it was, files included', async () => {
    const { app } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect((await app.request(`${BASE}/api/trash/${id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect((await app.request(`${BASE}/api/trash/${id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status, 'only from the trash').toBe(404)
    const state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.attachments.map((a) => a.id)).toEqual([att.id])
    expect(await (await app.request(`${BASE}/api/attachments/${att.id}`)).text()).toBe('x')
    expect((await (await app.request(`${BASE}/api/trash`)).json()) as unknown[]).toEqual([])
  })

  it('deletes from the trash for good, with the files, and only what is in it', async () => {
    const { app, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    expect((await app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status, 'a workshop in use is not in the trash').toBe(404)
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect((await app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect(existsSync(path.join(filesDir, att.id))).toBe(false)
    expect((await app.request(`${BASE}/api/trash/${id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status).toBe(404)
    expect((await (await app.request(`${BASE}/api/trash`)).json()) as unknown[]).toEqual([])
  })

  it('tells of a deleted file before a change stored while the file is removed, each with its own revision', async () => {
    const { app, hub, repo } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const a = item('a', id, ws.days[0].id)
    await app.request(`${BASE}/api/workshops/${id}/ops`, { method: 'POST', headers: H, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: a }] }) })
    const one = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x', { itemId: 'a' })
    const two = await attach(app, `/api/workshops/${id}/attachments`, 'b.txt', 'y', { itemId: 'a' })
    const told: { type: string; revision: number | undefined; links?: unknown }[] = []
    hub.subscribe(id, (event, revision) => told.push({ type: event.type, revision, links: event.type === 'ops' ? (event.ops[0] as { fields?: { attachmentIds?: string[] } }).fields?.attachmentIds : undefined }))
    // the file's removal is waited for; meanwhile another change is stored and told
    const gone = app.request(`${BASE}/api/attachments/${one.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    // (the record goes within the same turn of the event loop, the file only in a later one)
    for (let k = 0; k < 1000 && repo.getAttachment(one.id); k++) await Promise.resolve()
    expect(repo.getAttachment(one.id)).toBeNull()
    const edit = app.request(`${BASE}/api/workshops/${id}/ops`, { method: 'POST', headers: H, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'a', fields: { title: 'meanwhile' } }] }) })
    await Promise.all([gone, edit])
    // the deletion was stored first, so it is told first, with the revision it was stored at: before the fix it went
    // out after the edit and carried the edit's revision
    const deleted = told.findIndex((e) => e.type === 'attachment-deleted')
    const edited = told.findLastIndex((e) => e.type === 'ops')
    expect(deleted).toBe(0)
    expect(edited).toBeGreaterThan(deleted)
    expect(told[deleted].revision).toBeLessThan(told[edited].revision!)
  })

  it('refuses to restore a workshop while it is being deleted for good', async () => {
    const { app } = setup()
    const { workshop } = await create(app)
    const id = workshop.id
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    // both at once: deleting removes the files first, which takes a moment, and the restore comes in between
    const gone = app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    const back = app.request(`${BASE}/api/trash/${id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })
    const [deleted, restored] = [await gone, await back]
    // never both "done": whichever came first, the answers say what became of the workshop
    const exists = (await app.request(`${BASE}/api/workshops/${id}`)).status === 200
    expect([deleted.status, restored.status, exists]).toEqual(exists ? [404, 200, true] : [200, 409, false])
  })

  it('empties the trash of what has waited its days there, files included, and keeps the rest', async () => {
    const { app, repo, filesDir } = setup()
    const old = (await create(app)).workshop.id
    const young = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${old}/attachments`, 'a.txt', 'x')
    const day = 86_400_000
    const start = Date.parse('2026-10-01T10:00:00Z')
    repo.trashWorkshop(old, new Date(start).toISOString())
    repo.trashWorkshop(young, new Date(start + 2 * day).toISOString())
    expect(emptyTrash(repo, filesDir, new Date(start + TRASH_DAYS * day - 1))).toEqual([])
    expect(emptyTrash(repo, filesDir, new Date(start + TRASH_DAYS * day))).toEqual([att.id])
    expect(existsSync(path.join(filesDir, att.id))).toBe(false)
    expect(repo.listTrash().map((w) => w.id)).toEqual([young])
    expect(repo.inTrash(old)).toBe(false)
  })

  it('keeps a workshop in the trash until its files are gone, and tries again at the next check', async () => {
    const { app, repo, filesDir } = setup()
    const stuck = (await create(app)).workshop.id
    const free = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${stuck}/attachments`, 'a.txt', 'x')
    const other = await attach(app, `/api/workshops/${free}/attachments`, 'b.txt', 'y')
    const start = Date.parse('2026-10-01T10:00:00Z')
    const later = new Date(start + TRASH_DAYS * 86_400_000)
    repo.trashWorkshop(stuck, new Date(start).toISOString())
    repo.trashWorkshop(free, new Date(start).toISOString())
    // A folder in the file's place cannot be removed as a file, as a disk that refuses would.
    rmSync(path.join(filesDir, att.id))
    mkdirSync(path.join(filesDir, att.id))
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect(emptyTrash(repo, filesDir, later)).toEqual([other.id])
      expect(failed).toHaveBeenCalled()
    } finally {
      failed.mockRestore()
    }
    expect(repo.inTrash(stuck), 'its records stay, so the next check knows what is left').toBe(true)
    expect(repo.inTrash(free), 'one that cannot go does not hold up the others').toBe(false)
    rmdirSync(path.join(filesDir, att.id))
    expect(emptyTrash(repo, filesDir, later)).toEqual([att.id])
    expect(repo.inTrash(stuck)).toBe(false)
  })

  it('keeps a workshop in the trash when deleting it for good cannot remove its files', async () => {
    const { app, repo, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    rmSync(path.join(filesDir, att.id))
    mkdirSync(path.join(filesDir, att.id))
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect((await app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(500)
    } finally {
      failed.mockRestore()
    }
    expect(repo.inTrash(id)).toBe(true)
    rmdirSync(path.join(filesDir, att.id))
    expect((await app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect(repo.inTrash(id)).toBe(false)
  })

  it('leaves a workshop in the trash as it went in: its files cannot be replaced, deleted or copied', async () => {
    const { app, repo, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    const form = new FormData()
    form.append('file', new File(['neu'], 'a.txt'))
    expect((await app.request(`${BASE}/api/attachments/${att.id}/file`, { method: 'PUT', headers: { 'x-sp': '1' }, body: form })).status).toBe(404)
    expect((await app.request(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(404)
    const entry = await (await app.request(`${BASE}/api/library`, { method: 'POST', headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item', title: 'Kopie', data: { kind: 'block', title: 'Kopie', description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [att.id], slides: [], categoryId: null, color: null } }) })).json()
    expect(entry.attachments).toEqual([])
    expect(readFileSync(path.join(filesDir, att.id), 'utf8')).toBe('x')
    expect(repo.getAttachment(att.id)).toMatchObject({ name: 'a.txt', size: 1 })
    expect((await app.request(`${BASE}/api/trash/${id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect((await app.request(`${BASE}/api/attachments/${att.id}`)).status).toBe(200)
  })

  it('leaves the slides of a workshop in the trash alone when pictures are rewritten', async () => {
    const { app, repo } = setup()
    const kept = (await create(app)).workshop
    const gone = (await create(app)).workshop
    const html = '<section class="slide"><h1>a</h1></section>'
    const add = (w: typeof kept, id: string) => app.request(`${BASE}/api/workshops/${w.id}/ops`, { method: 'POST', headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item(id, w.id, null, { slides: [{ id: 's', html }] }) }] }) })
    await add(kept, 'in-use')
    await add(gone, 'trashed')
    repo.trashWorkshop(gone.id)
    expect(repo.rewriteSlides((h) => h.replace('<h1>a', '<h1>b'))).toBe(1)
    repo.restoreWorkshop(gone.id)
    expect(repo.loadWorkshop(gone.id)!.items[0].slides[0].html).toContain('<h1>a')
    expect(repo.loadWorkshop(kept.id)!.items[0].slides[0].html).toContain('<h1>b')
  })
})

describe('the storage of a set of data', () => {
  const file = (app: ReturnType<typeof setup>['app'], route: string, text: string, name = 'a.txt', method = 'POST', fields: Record<string, string> = {}) => {
    const form = new FormData()
    form.append('file', new File([text], name))
    for (const [k, v] of Object.entries(fields)) form.append(k, v)
    return app.request(`${BASE}${route}`, { method, headers: { 'x-sp': '1' }, body: form })
  }
  const json = (app: ReturnType<typeof setup>['app'], route: string, body: unknown, method = 'POST') => app.request(`${BASE}${route}`, { method, headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const content = { kind: 'block', title: 'E', description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], slides: [], categoryId: null, color: null }
  const picture = (shade: number) => encodePng({ width: 4, height: 4, rgba: new Uint8Array(64).map((_, i) => (i % 4 === 3 ? 255 : (shade * 11 + i) % 256)) })

  it('lets three parallel uploads past a workshop limit no further than it goes', async () => {
    const { app, repo } = setup({ quotas: { workshopFiles: 8 } })
    const id = (await create(app)).workshop.id
    const answers = await Promise.all(['a', 'b', 'c'].map((n) => file(app, `/api/workshops/${id}/attachments`, '123456', `${n}.txt`)))
    expect(answers.map((r) => r.status).sort()).toEqual([201, 413, 413])
    expect(repo.attachmentBytes(id)).toBe(6)
  })

  it('refuses an upload that does not fit, says why, and stores nothing', async () => {
    const { app, repo, filesDir } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    expect((await file(app, `/api/workshops/${id}/attachments`, '12345678')).status).toBe(201)
    const refused = await file(app, `/api/workshops/${id}/attachments`, '123')
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: 'storage_full' })
    expect(repo.attachmentBytes(id)).toBe(8)
    expect(readdirSync(filesDir).filter((f) => !['assets', 'dark-assets'].includes(f))).toHaveLength(1)
  })

  it('counts parallel uploads across workshops, whatever the limit of each', async () => {
    const { app, repo } = setup({ quotas: { storage: 8 } })
    const one = (await create(app)).workshop.id
    const two = (await create(app)).workshop.id
    const answers = await Promise.all([one, two, one].map((w, n) => file(app, `/api/workshops/${w}/attachments`, '123456', `${n}.txt`)))
    expect(answers.map((r) => r.status).sort()).toEqual([201, 413, 413])
    expect(repo.attachmentBytes(one) + repo.attachmentBytes(two)).toBe(6)
  })

  it('counts only what a new version adds, and frees what it saves', async () => {
    const { app } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    const att = await (await file(app, `/api/workshops/${id}/attachments`, '12345678')).json()
    expect((await file(app, `/api/attachments/${att.id}/file`, '1234567890', 'a.txt', 'PUT')).status).toBe(200)
    expect((await file(app, `/api/attachments/${att.id}/file`, '12345678901', 'a.txt', 'PUT')).status).toBe(413)
    expect((await file(app, `/api/attachments/${att.id}/file`, '12', 'a.txt', 'PUT')).status).toBe(200)
    expect((await file(app, `/api/workshops/${id}/attachments`, '12345678', 'b.txt')).status).toBe(201)
  })

  it('counts pictures, and a picture the server has takes no more room', async () => {
    const bytes = picture(1)
    const { app, repo } = setup({ quotas: { storage: bytes.length + 5 } })
    const id = (await create(app)).workshop.id
    const send = (b: Buffer) => {
      const form = new FormData()
      form.append('file', new File([new Uint8Array(b)], 'p.png', { type: 'image/png' }))
      return app.request(`${BASE}/api/workshops/${id}/assets`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })
    }
    expect((await send(bytes)).status).toBe(201)
    expect((await send(bytes)).status).toBe(201)
    expect((await send(picture(2))).status).toBe(413)
    expect(repo.listAssets().map((a) => a.size).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(bytes.length + 5)
  })

  it('counts the files of the library and of themes', async () => {
    const { app } = setup({ quotas: { storage: 10 } })
    const entry = await (await json(app, '/api/library', { kind: 'item', title: 'E', data: content })).json()
    expect((await file(app, `/api/library/${entry.id}/attachments`, '12345678')).status).toBe(201)
    expect((await file(app, `/api/library/${entry.id}/attachments`, '123', 'b.txt')).status).toBe(413)
    const theme = await (await json(app, '/api/themes', { name: 'Firma' })).json()
    expect((await file(app, `/api/themes/${theme.id}/files`, '123', 'a.png', 'POST', { path: 'a.png' })).status).toBe(413)
    expect((await file(app, `/api/themes/${theme.id}/files`, '12', 'a.png', 'POST', { path: 'a.png' })).status).toBe(201)
    expect((await file(app, `/api/themes/${theme.id}/files`, '1', 'a.png', 'POST', { path: 'a.png' })).status).toBe(201)
  })

  it('counts the printout logo of the settings as a theme logo: a first one needs its room, a replaced one none', async () => {
    const logo = () => {
      const form = new FormData()
      form.append('file', new File([PNG_LOGO], 'logo.png', { type: 'image/png' }))
      return form
    }
    const PNG_LOGO = new Uint8Array(encodePng({ width: 1, height: 1, rgba: new Uint8Array(4) }))
    const tight = setup({ quotas: { storage: MAX_LOGO - 1 } })
    expect((await tight.app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: logo() })).status).toBe(413)
    const { app } = setup({ quotas: { storage: MAX_LOGO + 10 } })
    expect((await app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: logo() })).status).toBe(200)
    expect((await app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: logo() })).status).toBe(200)
    // with the logo counted, ten bytes are left
    const entry = await (await json(app, '/api/library', { kind: 'item', title: 'E', data: content })).json()
    expect((await file(app, `/api/library/${entry.id}/attachments`, '12345678901')).status).toBe(413)
  })

  it('counts a copy of a library entry\'s files in a workshop, and copies nothing that does not fit', async () => {
    const { app, repo } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    const entry = await (await json(app, '/api/library', { kind: 'item', title: 'E', data: content })).json()
    expect((await file(app, `/api/library/${entry.id}/attachments`, '123456')).status).toBe(201)
    const refused = await json(app, `/api/library/${entry.id}/copies/${id}`, {})
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: 'storage_full' })
    expect(repo.attachmentBytes(id)).toBe(0)
  })

  it('counts a copy of a workshop\'s files in the library', async () => {
    const { app, repo } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    const att = await (await file(app, `/api/workshops/${id}/attachments`, '123456')).json()
    const refused = await json(app, '/api/library', { kind: 'item', title: 'K', data: { ...content, attachmentIds: [att.id] } })
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: 'storage_full' })
    expect(repo.listLibrary()).toEqual([])
  })

  it('refuses a duplicate whose files do not fit, and leaves no half workshop behind', async () => {
    const { app, repo } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    await file(app, `/api/workshops/${id}/attachments`, '123456')
    const refused = await json(app, `/api/workshops/${id}/duplicate`, { title: 'Kopie' })
    expect(refused.status).toBe(413)
    expect(await refused.json()).toEqual({ error: 'storage_full' })
    expect(repo.listWorkshops()).toHaveLength(1)
  })

  it('says what is used and what may be, for the settings', async () => {
    const { app } = setup({ quotas: { storage: 1000 } })
    const id = (await create(app)).workshop.id
    expect(await (await app.request(`${BASE}/api/storage`)).json()).toEqual({ used: 0, limit: 1000 })
    await file(app, `/api/workshops/${id}/attachments`, '12345678')
    expect(await (await app.request(`${BASE}/api/storage`)).json()).toEqual({ used: 8, limit: 1000 })
  })

  it('says there is no limit when there is none', async () => {
    const { app } = setup()
    expect(await (await app.request(`${BASE}/api/storage`)).json()).toEqual({ used: 0, limit: null })
  })

  it('frees room when a workshop leaves the trash for good, not before', async () => {
    const { app } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    const other = (await create(app)).workshop.id
    await file(app, `/api/workshops/${id}/attachments`, '12345678')
    await app.request(`${BASE}/api/workshops/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect((await file(app, `/api/workshops/${other}/attachments`, '12345678')).status).toBe(413)
    await app.request(`${BASE}/api/trash/${id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect((await file(app, `/api/workshops/${other}/attachments`, '12345678')).status).toBe(201)
  })

  it('gives room back when a write fails', async () => {
    const { app, filesDir } = setup({ quotas: { storage: 10 } })
    const id = (await create(app)).workshop.id
    const att = await (await file(app, `/api/workshops/${id}/attachments`, '12')).json()
    rmSync(path.join(filesDir, att.id))
    mkdirSync(path.join(filesDir, att.id))
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect((await file(app, `/api/attachments/${att.id}/file`, '12345678', 'a.txt', 'PUT')).status).toBe(500)
    } finally {
      failed.mockRestore()
    }
    expect((await file(app, `/api/workshops/${id}/attachments`, '12345678', 'b.txt')).status).toBe(201)
  })
})

describe('the revision of a workshop', () => {
  const change = (app: ReturnType<typeof setup>['app'], id: string, title: string) => app.request(`${BASE}/api/workshops/${id}/ops`, { method: 'POST', headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'workshop', id, fields: { title } }] }) })
  const revision = async (app: ReturnType<typeof setup>['app'], id: string) => ((await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState).revision

  it('rises with every change, and a snapshot says where it stands', async () => {
    const { app } = setup()
    const id = (await create(app)).workshop.id
    const start = (await revision(app, id))!
    await change(app, id, 'eins')
    await change(app, id, 'zwei')
    expect(await revision(app, id)).toBe(start + 2)
  })

  it('stays where it is when nothing was stored', async () => {
    const { app, repo } = setup()
    const id = (await create(app)).workshop.id
    const start = await revision(app, id)
    repo.applyOps(id, [{ op: 'delete', entity: 'item', id: 'gibt-es-nicht' }])
    expect(await revision(app, id)).toBe(start)
  })

  it('rises when a file comes, changes or goes', async () => {
    const { app } = setup()
    const id = (await create(app)).workshop.id
    const start = (await revision(app, id))!
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    expect(await revision(app, id)).toBe(start + 1)
    await app.request(`${BASE}/api/attachments/${att.id}`, { method: 'PATCH', headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'b.txt' }) })
    expect(await revision(app, id)).toBe(start + 2)
    await app.request(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect(await revision(app, id)).toBe(start + 3)
  })

  it('comes with every event of the live stream, as the number of the state the event leads to', async () => {
    const { app } = setup()
    const id = (await create(app)).workshop.id
    const start = (await revision(app, id))!
    const stream = await app.request(`${BASE}/api/workshops/${id}/events`)
    await change(app, id, 'eins')
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    while (!text.includes('"type":"ops"')) text += (await reader.read()).value ?? ''
    await reader.cancel()
    expect(text).toContain(`"revision":${start + 1}`)
  })

  it('is kept in the database, so a restart does not start it afresh', async () => {
    const { app, db } = setup()
    const id = (await create(app)).workshop.id
    await change(app, id, 'eins')
    const before = await revision(app, id)
    expect(new Repo(db).loadWorkshop(id)!.revision).toBe(before)
  })
})

describe('a new version of a file, sent twice at once', () => {
  const parts = (letter: string) => letter.repeat(1024 * 1024)
  const put = (app: ReturnType<typeof setup>['app'], route: string, text: string, name: string) => {
    const form = new FormData()
    form.append('file', new File([text], name))
    return app.request(`${BASE}${route}`, { method: 'PUT', headers: { 'x-sp': '1' }, body: form })
  }
  const whole = (text: string) => /^(a+|b+)$/.test(text)

  it('leaves one whole version of an attachment, with the facts of that version', async () => {
    const { app, repo, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    const route = `/api/attachments/${att.id}/file`
    const answers = await Promise.all([put(app, route, parts('a'), 'a.txt'), put(app, route, parts('b') + 'b', 'b.txt')])
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    const stored = readFileSync(path.join(filesDir, att.id), 'utf8')
    expect(whole(stored)).toBe(true)
    expect(repo.getAttachment(att.id)).toMatchObject(stored.startsWith('a') ? { name: 'a.txt', size: stored.length } : { name: 'b.txt', size: stored.length })
    expect(readdirSync(filesDir).filter((f) => f.endsWith('.new'))).toEqual([])
  })

  it('leaves one whole version of a library file, with the facts of that version', async () => {
    const { app, repo, filesDir } = setup()
    const content = { kind: 'block', title: 'E', description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], slides: [], categoryId: null, color: null }
    const entry = await (await app.request(`${BASE}/api/library`, { method: 'POST', headers: { 'x-sp': '1', 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item', title: 'E', data: content }) })).json()
    const withFile = await attach(app, `/api/library/${entry.id}/attachments`, 'a.txt', 'x')
    const fileId = withFile.attachments[0].id
    const route = `/api/library/attachments/${fileId}/file`
    const answers = await Promise.all([put(app, route, parts('a'), 'a.txt'), put(app, route, parts('b') + 'b', 'b.txt')])
    expect(answers.map((r) => r.status)).toEqual([200, 200])
    const stored = readFileSync(path.join(filesDir, fileId), 'utf8')
    expect(whole(stored)).toBe(true)
    expect(repo.getLibraryAttachment(fileId)).toMatchObject({ size: stored.length })
  })

  it('does not bring a file back that was deleted while its new version was on its way', async () => {
    const { app, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    const [replaced, deleted] = await Promise.all([put(app, `/api/attachments/${att.id}/file`, parts('a'), 'a.txt'), app.request(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })])
    expect(deleted.status).toBe(200)
    expect([200, 404]).toContain(replaced.status)
    expect(existsSync(path.join(filesDir, att.id))).toBe(false)
  })

  it('leaves nothing behind when the write fails', async () => {
    const { app, filesDir } = setup()
    const id = (await create(app)).workshop.id
    const att = await attach(app, `/api/workshops/${id}/attachments`, 'a.txt', 'x')
    // A folder in the file's place: the new version cannot be moved there.
    rmSync(path.join(filesDir, att.id))
    mkdirSync(path.join(filesDir, att.id))
    const failed = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      expect((await put(app, `/api/attachments/${att.id}/file`, 'neu', 'a.txt')).status).toBe(500)
    } finally {
      failed.mockRestore()
    }
    expect(readdirSync(filesDir).filter((f) => f.endsWith('.new'))).toEqual([])
  })
})

describe('groups', () => {
  it('ungroups the members of a deleted group and parks groups of a deleted day', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const day = ws.days[0].id
    await ops(app, id, {
      clientId: 'c',
      ops: [
        { op: 'create', entity: 'group', record: { id: 'g', workshopId: id, dayId: day, position: 1, title: 'Rollen' } },
        { op: 'create', entity: 'item', record: item('a', id, day, { groupId: 'g' }) },
        { op: 'create', entity: 'item', record: item('b', id, day, { groupId: 'g', position: 2 }) },
      ],
    })
    let state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.groups).toMatchObject([{ id: 'g', title: 'Rollen', dayId: day }])
    expect(state.items.map((i) => i.groupId)).toEqual(['g', 'g'])

    await ops(app, id, { clientId: 'c', ops: [{ op: 'delete', entity: 'day', id: day }] })
    state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.groups[0].dayId).toBeNull()

    const res = await ops(app, id, { clientId: 'c', ops: [{ op: 'delete', entity: 'group', id: 'g' }] })
    expect((await res.json()).ops.filter((o: { fields?: { groupId: null } }) => o.fields?.groupId === null)).toHaveLength(2)
    state = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(state.items.map((i) => i.groupId)).toEqual([null, null])
  })

  it('does not let an item join a group of another workshop', async () => {
    const { app } = setup()
    const a = await create(app, 'A')
    const b = await create(app, 'B')
    await ops(app, a.workshop.id, { clientId: 'c', ops: [{ op: 'create', entity: 'group', record: { id: 'ga', workshopId: a.workshop.id, dayId: null, position: 1, title: '' } }] })
    await ops(app, b.workshop.id, { clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('x', b.workshop.id, null, { groupId: 'ga' }) }] })
    const state = (await (await app.request(`${BASE}/api/workshops/${b.workshop.id}`)).json()) as WorkshopState
    expect(state.items[0].groupId).toBeNull()
  })
})

describe('settings and library', () => {
  it('stores settings and uses the day times for new workshops', async () => {
    const { app } = setup()
    expect((await (await app.request(`${BASE}/api/settings`)).json()).categories.length).toBeGreaterThan(0)
    const put = await app.request(`${BASE}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ categories: [{ id: 'input', name: 'Impuls', color: 'slate' }], dayStart: 510, dayEnd: 960 }) })
    expect(put.status).toBe(200)
    const ws = await create(app)
    expect(ws.days[0]).toMatchObject({ startMin: 510, endMin: 960 })
    const bad = await app.request(`${BASE}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ categories: [{ id: 'x', name: 'x', color: '#ff0000' }], dayStart: 0, dayEnd: null }) })
    expect(bad.status).toBe(400)
  })

  it('accepts image logos only', async () => {
    const { app } = setup()
    const form = (name: string, type: string) => {
      const f = new FormData()
      f.append('file', new File(['x'], name, { type }))
      return f
    }
    expect((await app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: form('a.html', 'text/html') })).status).toBe(400)
    expect((await app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: form('a.png', 'image/png') })).status).toBe(200)
    const logo = await app.request(`${BASE}/api/settings/logo`)
    expect(logo.headers.get('content-type')).toBe('image/png')
    expect((await (await app.request(`${BASE}/api/settings`)).json()).logo.mime).toBe('image/png')
  })

  it('saves, lists, updates and deletes library entries', async () => {
    const { app } = setup()
    const content = { kind: 'block', title: 'Fishbowl', description: '', duration: 60, goal: '', method: '', lead: '', notes: '', materials: [], categoryId: 'discussion', color: null }
    const res = await app.request(`${BASE}/api/library`, { method: 'POST', headers: H, body: JSON.stringify({ kind: 'item', title: 'Fishbowl', data: content }) })
    expect(res.status).toBe(201)
    const entry = await res.json()
    const group = { kind: 'group', title: 'Feedbackrunde', data: { items: [content, { ...content, title: 'Blitzlicht', duration: 10 }] } }
    expect((await app.request(`${BASE}/api/library`, { method: 'POST', headers: H, body: JSON.stringify(group) })).status).toBe(201)
    expect((await app.request(`${BASE}/api/library/${entry.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ kind: 'item', title: 'Fishbowl lang', data: { ...content, duration: 90 } }) })).status).toBe(200)
    const list = await (await app.request(`${BASE}/api/library`)).json()
    expect(list.map((e: { title: string }) => e.title)).toEqual(['Feedbackrunde', 'Fishbowl lang'])
    expect((await app.request(`${BASE}/api/library/${entry.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
  })
})

describe('duplicate', () => {
  it('copies days (moved), groups, items and files, with fresh ids and an unticked packing list', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const day = ws.days[0].id
    const form = new FormData()
    form.append('file', new File(['handout'], 'handout.pdf', { type: 'application/pdf' }))
    const att = await (await app.request(`${BASE}/api/workshops/${id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).json()
    await ops(app, id, {
      clientId: 'c',
      ops: [
        { op: 'create', entity: 'day', record: { id: 'd2', workshopId: id, position: 2, date: '2026-11-11', startMin: 540, endMin: 1020 } },
        { op: 'create', entity: 'group', record: { id: 'g', workshopId: id, dayId: day, position: 1, title: 'Einstieg' } },
        { op: 'create', entity: 'item', record: item('a', id, day, { groupId: 'g', attachmentIds: [att.id] }) },
        { op: 'create', entity: 'item', record: item('b', id, 'd2') },
        { op: 'set', entity: 'workshop', id, fields: { packing: { flipchart: { checked: true, qty: 3 } } } },
      ],
    })
    const res = await app.request(`${BASE}/api/workshops/${id}/duplicate`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'Teamtag 2', firstDate: '2027-03-01' }) })
    expect(res.status).toBe(201)
    const copy = (await res.json()) as WorkshopState
    expect(copy.workshop.title).toBe('Teamtag 2')
    expect(copy.days.map((d) => d.date)).toEqual(['2027-03-01', '2027-03-02'])
    expect(copy.groups[0].title).toBe('Einstieg')
    const a = copy.items.find((i) => i.title === 'a')!
    expect(a.id).not.toBe('a')
    expect(a.groupId).toBe(copy.groups[0].id)
    expect(a.dayId).toBe(copy.days[0].id)
    expect(copy.workshop.packing).toEqual({ flipchart: { checked: false, qty: 3 } })
    expect(await (await app.request(`${BASE}/api/attachments/${a.attachmentIds[0]}`)).text()).toBe('handout')
    // the original is untouched
    const orig = (await (await app.request(`${BASE}/api/workshops/${id}`)).json()) as WorkshopState
    expect(orig.items.map((i) => i.id).sort()).toEqual(['a', 'b'])
  })
})

describe('duplicate dates', () => {
  it('refuses a first date that is not a calendar date, and leaves a stored date it cannot shift as it is', async () => {
    const { app, db } = setup()
    const ws = await create(app)
    const dup = (firstDate: string) => app.request(`${BASE}/api/workshops/${ws.workshop.id}/duplicate`, { method: 'POST', headers: H, body: JSON.stringify({ title: 'copy', firstDate }) })
    expect((await dup('2027-99-99')).status).toBe(400)
    // older data, stored before the API checked calendar dates
    db.prepare('UPDATE days SET date = ? WHERE id = ?').run('2026-99-99', ws.days[0].id)
    const res = await dup('2027-03-01')
    expect(res.status).toBe(201)
    expect(((await res.json()) as WorkshopState).days[0].date).toBe('2026-99-99')
  })

  it('answers a missing or malformed body with 400, not 500', async () => {
    const { app } = setup()
    const ws = await create(app)
    const post = (path: string, body?: string) => app.request(`${BASE}${path}`, { method: 'POST', headers: H, body })
    expect((await post(`/api/workshops/${ws.workshop.id}/duplicate`)).status).toBe(400)
    expect((await post(`/api/workshops/${ws.workshop.id}/ops`, '{not json')).status).toBe(400)
    expect((await post('/api/library', '')).status).toBe(400)
  })
})

describe('member addresses', () => {
  it('answers 400, not 500, for an address the path cannot carry, and decodes only once', async () => {
    const { app } = setup()
    const ws = await create(app)
    const put = (raw: string) => app.request(`${BASE}/api/workshops/${ws.workshop.id}/members/${raw}`, { method: 'PUT', headers: H, body: JSON.stringify({ role: 'view', showNotes: false }) })
    expect((await put('a%25zz%40example.com')).status).toBe(400) // "%zz" is no percent sequence
    expect((await put('a%2540example.com')).status).toBe(400) // encoded twice is not an address
    const ok = await put(encodeURIComponent('User+Tag@Example.com'))
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as { email: string }).email).toBe('user+tag@example.com')
  })
})

describe('built UI', () => {
  it('sends the content-security policy with every HTML page and with nothing else', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sp-dist-'))
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Session Planner</title>')
    writeFileSync(path.join(dir, 'favicon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
    const { app } = setup({ staticDir: dir })
    for (const p of ['/', '/index.html', '/w/abc', '/settings']) {
      const res = await app.request(`${BASE}${p}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toContain('text/html')
      expect(res.headers.get('content-security-policy')).toContain("default-src 'self'")
    }
    expect((await app.request(`${BASE}/favicon.svg`)).headers.get('content-security-policy')).toBeNull()
    expect((await app.request(`${BASE}/api/health`)).headers.get('content-security-policy')).toBeNull()
    expect((await app.request(`${BASE}/assets/old-build.js`)).status).toBe(404)
  })
})

describe('request bodies', () => {
  const big = (bytes: number) => 'x'.repeat(bytes)
  it('refuses JSON over a megabyte on every route, while uploads, operation batches and library entries keep their room', async () => {
    const { app } = setup()
    const ws = await create(app)
    const id = ws.workshop.id
    const put = await app.request(`${BASE}/api/settings`, { method: 'PUT', headers: H, body: JSON.stringify({ categories: [{ id: 'a', name: big(1.5 * 1024 * 1024), color: 'slate' }], dayStart: 540, dayEnd: null }) })
    expect(put.status).toBe(413)
    expect(await put.json()).toEqual({ error: 'too_large' })
    // a library entry is saved whole, with its slides, worksheets and reading texts: it has the room of a batch, and no more
    expect((await app.request(`${BASE}/api/library`, { method: 'POST', headers: H, body: JSON.stringify({ kind: 'item', title: big(4.5 * 1024 * 1024), data: {} }) })).status).toBe(413)
    expect((await app.request(`${BASE}/api/library`, { method: 'POST', headers: H, body: JSON.stringify({ kind: 'item', title: big(1.5 * 1024 * 1024), data: {} }) })).status).toBe(400)
    // 15 items with 100 kB of notes each: 1.5 MB, within the 4 MB of a batch
    const batch = { clientId: 'c', ops: Array.from({ length: 15 }, (_, i) => ({ op: 'create', entity: 'item', record: item(`n${i}`, id, ws.days[0].id, { notes: big(100_000) }) })) }
    expect((await ops(app, id, batch)).status).toBe(200)
    const upload = async (bytes: number) => {
      const form = new FormData()
      form.append('file', new File([new Uint8Array(bytes)], 'f.pdf', { type: 'application/pdf' }))
      return (await app.request(`${BASE}/api/workshops/${id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).status
    }
    expect(await upload(2 * 1024 * 1024)).toBe(201)
    expect(await upload(MAX_ATTACHMENT + 1)).toBe(413)
  })
})

describe('library attachments', () => {
  const entry = async (app: ReturnType<typeof setup>['app'], body: unknown) => (await (await app.request(`${BASE}/api/library`, { method: 'POST', headers: H, body: JSON.stringify(body) })).json()) as LibraryEntry
  const content = (title: string, attachmentIds: string[] = []) => ({ kind: 'block', title, description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds, categoryId: null, color: null })
  const copies = async (app: ReturnType<typeof setup>['app'], entryId: string, workshopId: string) => (await (await app.request(`${BASE}/api/library/${entryId}/copies/${workshopId}`, { method: 'POST', headers: H })).json()) as Record<string, Attachment>

  it('holds files on an entry, under the same rules as a workshop', async () => {
    const { app } = setup()
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl') })
    const up = await attach(app, `/api/library/${e.id}/attachments`, 'Anleitung.pdf', 'text')
    expect(up.attachments.map((a: { name: string }) => a.name)).toEqual(['Anleitung.pdf'])
    expect(up.data.attachmentIds).toEqual([up.attachments[0].id])
    const down = await app.request(`${BASE}/api/library/attachments/${up.attachments[0].id}`)
    expect(down.headers.get('content-disposition')).toContain('attachment')
    expect(down.headers.get('content-type')).toBe('application/octet-stream')
    expect(await down.text()).toBe('text')
    const form = new FormData()
    form.append('file', new File(['x'], 'a.exe'))
    expect((await app.request(`${BASE}/api/library/${e.id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })).status).toBe(415)
    const big = new FormData()
    big.append('file', new File([new Uint8Array(MAX_ATTACHMENT + 1)], 'a.pdf'))
    expect((await app.request(`${BASE}/api/library/${e.id}/attachments`, { method: 'POST', headers: { 'x-sp': '1' }, body: big })).status).toBe(413)
  })

  it('attaches to one item of a group entry and keeps the files through a save that does not know of them', async () => {
    const { app } = setup()
    const e = await entry(app, { kind: 'group', title: 'Einstieg', data: { items: [content('Ankommen'), content('Check-in')] } })
    const up = await attach(app, `/api/library/${e.id}/attachments`, 'Karten.pdf', 'x', { item: '1' })
    const [first, second] = up.data.items
    expect(first.attachmentIds).toEqual([])
    expect(second.attachmentIds).toEqual([up.attachments[0].id])
    // a save from a window that loaded the entry before the upload
    const saved = (await (await app.request(`${BASE}/api/library/${e.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ kind: 'group', title: 'Start', data: e.data }) })).json()) as LibraryEntry & { data: { items: ItemContent[] } }
    expect(saved.title).toBe('Start')
    expect(saved.data.items[1].attachmentIds).toEqual([up.attachments[0].id])
    expect(saved.attachments).toHaveLength(1)
  })

  it('gives a workshop copies that a later change in the library does not touch', async () => {
    const { app } = setup()
    const ws = await create(app)
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl') })
    const up = await attach(app, `/api/library/${e.id}/attachments`, 'Anleitung.pdf', 'version 1')
    const source = up.attachments[0].id as string
    const copy = (await copies(app, e.id, ws.workshop.id))[source]
    expect(copy.id).not.toBe(source)
    expect(copy).toMatchObject({ workshopId: ws.workshop.id, name: 'Anleitung.pdf' })

    const form = new FormData()
    form.append('file', new File(['version 2'], 'Anleitung neu.pdf'))
    expect((await app.request(`${BASE}/api/library/attachments/${source}/file`, { method: 'PUT', headers: { 'x-sp': '1' }, body: form })).status).toBe(200)
    expect(await (await app.request(`${BASE}/api/library/attachments/${source}`)).text()).toBe('version 2')
    expect(await (await app.request(`${BASE}/api/attachments/${copy.id}`)).text()).toBe('version 1')

    expect((await app.request(`${BASE}/api/library/attachments/${source}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect((await app.request(`${BASE}/api/library/attachments/${source}`)).status).toBe(404)
    expect(await (await app.request(`${BASE}/api/attachments/${copy.id}`)).text()).toBe('version 1')
  })

  it('a file saved to the library takes its print rule along, under the copy\'s id', async () => {
    const { app } = setup()
    const ws = await create(app)
    const att = await attach(app, `/api/workshops/${ws.workshop.id}/attachments`, 'Blatt.pdf', 'original')
    const rule = { mode: 'person', paper: 'A4', duplex: true }
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: { ...content('Fishbowl', [att.id]), printRules: { [att.id]: rule, other: rule } } })
    expect((e.data as ItemContent).printRules).toEqual({ [e.attachments[0].id]: rule })
  })

  it('refuses copies that would not fit the workshop, leaving nothing behind', async () => {
    const { app } = setup({ quotas: { workshopFiles: 8 } })
    const ws = await create(app)
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl') })
    await attach(app, `/api/library/${e.id}/attachments`, 'a.pdf', '123456789')
    const res = await app.request(`${BASE}/api/library/${e.id}/copies/${ws.workshop.id}`, { method: 'POST', headers: H })
    expect(res.status).toBe(413)
    expect(((await (await app.request(`${BASE}/api/workshops/${ws.workshop.id}`)).json()) as WorkshopState).attachments).toEqual([])
  })

  it('saved from a workshop, an entry holds copies of the workshop files', async () => {
    const { app } = setup()
    const ws = await create(app)
    const att = await attach(app, `/api/workshops/${ws.workshop.id}/attachments`, 'Handout.docx', 'original')
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl', [att.id, 'unknown']) })
    expect(e.attachments.map((a) => a.name)).toEqual(['Handout.docx'])
    expect(e.attachments[0].id).not.toBe(att.id)
    expect((e.data as ItemContent).attachmentIds).toEqual([e.attachments[0].id])
    await app.request(`${BASE}/api/attachments/${att.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect(await (await app.request(`${BASE}/api/library/attachments/${e.attachments[0].id}`)).text()).toBe('original')
  })

  it('puts a deleted entry into the trash: gone from the library, its files kept until it goes for good', async () => {
    const { app, repo, filesDir } = setup()
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl'), tags: ['Dialog'] })
    const up = await attach(app, `/api/library/${e.id}/attachments`, 'a.pdf', 'x')
    const file = up.attachments[0].id
    expect((await app.request(`${BASE}/api/library/${e.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect(await (await app.request(`${BASE}/api/library`)).json()).toEqual([])
    expect((await app.request(`${BASE}/api/library/attachments/${file}`)).status, 'its files answer as gone').toBe(404)
    expect((await app.request(`${BASE}/api/library/${e.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ kind: 'item', title: 'X', data: content('X') }) })).status, 'no saving into the trash').toBe(404)
    expect(existsSync(path.join(filesDir, file))).toBe(true)
    const trash = (await (await app.request(`${BASE}/api/library/trash`)).json()) as TrashedLibraryEntry[]
    expect(trash).toMatchObject([{ id: e.id, title: 'Fishbowl', kind: 'item', tags: ['Dialog'] }])
    expect(Date.parse(trash[0].purgeAt) - Date.parse(trash[0].deletedAt)).toBe(TRASH_DAYS * 86_400_000)

    // restored as it was, with its file and tags
    expect((await app.request(`${BASE}/api/library/trash/${e.id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect((await app.request(`${BASE}/api/library/trash/${e.id}/restore`, { method: 'POST', headers: { 'x-sp': '1' } })).status, 'only from the trash').toBe(404)
    expect(await (await app.request(`${BASE}/api/library/attachments/${file}`)).text()).toBe('x')
    expect(repo.getLibraryEntry(e.id)).toMatchObject({ title: 'Fishbowl', tags: ['Dialog'] })

    // for good: only from the trash, with the files
    expect((await app.request(`${BASE}/api/library/trash/${e.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status, 'an entry in use is not in the trash').toBe(404)
    await app.request(`${BASE}/api/library/${e.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    expect((await app.request(`${BASE}/api/library/trash/${e.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })).status).toBe(200)
    expect(existsSync(path.join(filesDir, file))).toBe(false)
    expect(repo.listLibraryTrash()).toEqual([])
  })

  it('lets the trash go of an entry after its days, with the files', async () => {
    const { app, repo, filesDir } = setup()
    const e = await entry(app, { kind: 'item', title: 'Fishbowl', data: content('Fishbowl') })
    const file = (await attach(app, `/api/library/${e.id}/attachments`, 'a.pdf', 'x')).attachments[0].id
    await app.request(`${BASE}/api/library/${e.id}`, { method: 'DELETE', headers: { 'x-sp': '1' } })
    emptyTrash(repo, filesDir, new Date(Date.now() + (TRASH_DAYS - 1) * 86_400_000))
    expect(repo.listLibraryTrash()).toHaveLength(1)
    emptyTrash(repo, filesDir, new Date(Date.now() + (TRASH_DAYS + 1) * 86_400_000))
    expect(repo.listLibraryTrash()).toEqual([])
    expect(existsSync(path.join(filesDir, file))).toBe(false)
  })

  it('keeps an entry\'s tags through a save without them, and changes several entries at once', async () => {
    const { app } = setup()
    const batch = async (body: unknown) => (await (await app.request(`${BASE}/api/library/batch`, { method: 'POST', headers: H, body: JSON.stringify(body) })).json()) as LibraryEntry[]
    const a = await entry(app, { kind: 'item', title: 'A', data: content('A'), tags: [' Einstieg ', 'einstieg', 'Online'] })
    const b = await entry(app, { kind: 'group', title: 'B', data: { items: [content('B1'), content('B2')] } })
    expect(a.tags).toEqual(['Einstieg', 'Online'])
    expect(b.tags).toEqual([])
    const saved = (await (await app.request(`${BASE}/api/library/${a.id}`, { method: 'PUT', headers: H, body: JSON.stringify({ kind: 'item', title: 'A2', data: content('A2') }) })).json()) as LibraryEntry
    expect(saved).toMatchObject({ title: 'A2', tags: ['Einstieg', 'Online'] })

    let now = await batch({ ids: [a.id, b.id, 'gone'], addTags: ['Kurz'], removeTags: ['ONLINE'], categoryId: 'cat', color: 'plum' })
    expect(now.map((e) => [e.title, e.tags])).toEqual([['A2', ['Einstieg', 'Kurz']], ['B', ['Kurz']]])
    const group = now.find((e) => e.id === b.id)!
    expect(group.kind === 'group' && group.data.items.map((i) => [i.categoryId, i.color])).toEqual([['cat', 'plum'], ['cat', 'plum']])

    now = await batch({ ids: [a.id, b.id], trash: true })
    expect(now).toEqual([])
    expect(((await (await app.request(`${BASE}/api/library/trash`)).json()) as unknown[]).length).toBe(2)
    expect((await app.request(`${BASE}/api/library/batch`, { method: 'POST', headers: H, body: JSON.stringify({ ids: [] }) })).status).toBe(400)
  })

  it('stays the owner\'s for somebody with no shared workshop: neither reads nor changes library files', async () => {
    const pub = 'https://sessions.example.com'
    const { app } = setup({ owners: ['me@example.com'], publicUrl: new URL(pub) })
    const OWNER = { 'x-auth-request-email': 'me@example.com', origin: pub, 'x-sp': '1' }
    const GUEST = { 'x-auth-request-email': 'ben@example.com', origin: pub, 'x-sp': '1' }
    const e = (await (await app.request(`${pub}/api/library`, { method: 'POST', headers: { ...OWNER, 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'item', title: 'F', data: content('F') }) })).json()) as LibraryEntry
    const form = new FormData()
    form.append('file', new File(['x'], 'a.pdf'))
    const up = (await (await app.request(`${pub}/api/library/${e.id}/attachments`, { method: 'POST', headers: OWNER, body: form })).json()) as LibraryEntry
    const file = up.attachments[0].id
    expect((await app.request(`${pub}/api/library/attachments/${file}`, { headers: GUEST })).status).toBe(403)
    expect((await app.request(`${pub}/api/library/attachments/${file}`, { method: 'DELETE', headers: GUEST })).status).toBe(403)
    expect((await app.request(`${pub}/api/library/attachments/${file}/file`, { method: 'PUT', headers: GUEST, body: form })).status).toBe(403)
    expect((await app.request(`${pub}/api/library/${e.id}/copies/x`, { method: 'POST', headers: GUEST })).status).toBe(404)
  })
})

describe('caching', () => {
  it('marks API answers as not to be stored, while the logo keeps its own short cache', async () => {
    const { app } = setup()
    const ws = await create(app)
    for (const p of ['/api/workshops', `/api/workshops/${ws.workshop.id}`, '/api/settings', '/api/me', '/api/health']) {
      expect((await app.request(`${BASE}${p}`)).headers.get('cache-control')).toBe('no-store')
    }
    const form = new FormData()
    form.append('file', new File(['x'], 'a.png', { type: 'image/png' }))
    await app.request(`${BASE}/api/settings/logo`, { method: 'POST', headers: { 'x-sp': '1' }, body: form })
    expect((await app.request(`${BASE}/api/settings/logo`)).headers.get('cache-control')).toBe('private, max-age=300')
  })
})

describe('link list for the CRM', () => {
  const pub = 'https://sessions.example.com'
  const TOKEN = 'a'.repeat(64)
  const link = (app: ReturnType<typeof setup>['app'], headers: Record<string, string> = {}) => app.request(`${pub}/api/link/workshops`, { headers })

  it('answers only with its own token, with id, title, client and dates and nothing else', async () => {
    const { app } = setup({ owners: ['me@example.com'], publicUrl: new URL(pub), linkToken: TOKEN })
    const owner = { 'x-auth-request-email': 'me@example.com', 'x-sp': '1', 'content-type': 'application/json' }
    await app.request(`${pub}/api/workshops`, { method: 'POST', headers: owner, body: JSON.stringify({ title: 'Teamtag', client: 'Beispiel GmbH', date: '2026-11-10' }) })
    expect((await link(app)).status).toBe(401)
    expect((await link(app, { authorization: `Bearer ${'b'.repeat(64)}` })).status).toBe(401)
    expect((await link(app, { authorization: TOKEN })).status).toBe(401)
    expect((await link(app, { authorization: 'Bearer' })).status).toBe(401)
    // The signed-in owner's header is no substitute for the token
    expect((await link(app, { 'x-auth-request-email': 'me@example.com' })).status).toBe(401)
    // The scheme is case-insensitive (RFC 6750), as some HTTP clients send it
    expect((await link(app, { authorization: `bearer ${TOKEN}` })).status).toBe(200)
    const res = await link(app, { authorization: `Bearer ${TOKEN}` })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const list = (await res.json()) as Record<string, unknown>[]
    expect(list).toHaveLength(1)
    expect(Object.keys(list[0]).sort()).toEqual(['archived', 'client', 'firstDate', 'id', 'lastDate', 'title'])
    expect(list[0]).toMatchObject({ title: 'Teamtag', firstDate: '2026-11-10', lastDate: '2026-11-10' })
  })

  it('does not exist without a configured token, and the token opens nothing else', async () => {
    const off = setup({ owners: ['me@example.com'], publicUrl: new URL(pub) })
    expect((await link(off.app, { authorization: `Bearer ${TOKEN}` })).status).toBe(401)
    const { app } = setup({ owners: ['me@example.com'], publicUrl: new URL(pub), linkToken: TOKEN })
    for (const p of ['/api/workshops', '/api/settings', '/api/me', '/api/link/other']) {
      expect((await app.request(`${pub}${p}`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(401)
    }
    expect((await app.request(`${pub}/api/link/workshops`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'x-sp': '1' } })).status).toBe(401)
  })
})

describe('guests', () => {
  const pub = 'https://sessions.example.com'
  const hosted = () => setup({ owners: ['me@example.com'], publicUrl: new URL(pub) })
  const as = (email: string, extra: Record<string, string> = {}) => ({ 'x-auth-request-email': email, 'x-sp': '1', 'content-type': 'application/json', ...extra })
  const OWNER = as('me@example.com')
  const ANNA = as('anna@example.com')
  const BEN = as('ben@example.com')

  async function prepared() {
    const { app, hub, repo, db } = hosted()
    const ws = (await (await app.request(`${pub}/api/workshops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ title: 'Geteilt' }) })).json()) as WorkshopState
    const other = (await (await app.request(`${pub}/api/workshops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ title: 'Privat' }) })).json()) as WorkshopState
    const id = ws.workshop.id
    await app.request(`${pub}/api/workshops/${id}/ops`, {
      method: 'POST',
      headers: OWNER,
      body: JSON.stringify({
        clientId: 'c',
        ops: [
          { op: 'create', entity: 'item', record: item('a', id, ws.days[0].id, { notes: 'internal hint' }) },
          { op: 'create', entity: 'item', record: item('n', id, ws.days[0].id, { kind: 'note', title: 'cue', duration: 0 }) },
          { op: 'set', entity: 'workshop', id, fields: { notes: 'internal' } },
        ],
      }),
    })
    return { app, hub, repo, db, id, otherId: other.workshop.id }
  }
  const share = (app: ReturnType<typeof setup>['app'], id: string, email: string, role: string, showNotes: boolean, headers = OWNER) =>
    app.request(`${pub}/api/workshops/${id}/members/${encodeURIComponent(email)}`, { method: 'PUT', headers, body: JSON.stringify({ role, showNotes }) })

  it('see only the workshops shared with them, and nothing else exists for them', async () => {
    const { app, id, otherId } = await prepared()
    expect((await share(app, id, 'Anna@Example.com', 'view', false)).status).toBe(200)
    const list = await (await app.request(`${pub}/api/workshops`, { headers: ANNA })).json()
    expect(list.map((w: { id: string }) => w.id)).toEqual([id])
    expect((await app.request(`${pub}/api/workshops/${otherId}`, { headers: ANNA })).status).toBe(404)
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: BEN })).status).toBe(404)
    expect((await app.request(`${pub}/api/workshops/${otherId}/events`, { headers: ANNA })).status).toBe(404)
  })

  it("see only the themes their workshops show in: a client's branding stays with that client's guests", async () => {
    const { app, repo, id, otherId } = await prepared()
    for (const [theme, name] of [['kunde-a', 'Kunde A'], ['kunde-b', 'Kunde B'], ['haus', 'Haus']]) repo.createTheme({ id: theme, name, tokens: DEFAULT_TOKENS })
    const setTheme = (workshop: string, theme: string) => app.request(`${pub}/api/workshops/${workshop}/ops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'workshop', id: workshop, fields: { theme } }] }) })
    await setTheme(id, 'kunde-a')
    await setTheme(otherId, 'kunde-b')
    repo.saveSettings({ ...repo.getSettings(), theme: 'haus' })
    await share(app, id, 'anna@example.com', 'view', false)
    const seen = async (headers = ANNA) => ((await (await app.request(`${pub}/api/themes`, { headers })).json()) as { id: string }[]).map((t) => t.id)
    const status = (theme: string, rest: string) => app.request(`${pub}/api/themes/${theme}/${rest}`, { headers: ANNA }).then((r) => r.status)
    expect(await seen()).toEqual(['default', 'kunde-a'])
    expect(await seen(OWNER)).toEqual(['default', 'haus', 'kunde-a', 'kunde-b'])
    expect(await status('kunde-a', 'theme.css')).toBe(200)
    expect(await status('kunde-b', 'theme.css')).toBe(404)
    expect(await status('kunde-b', 'pool')).toBe(404)
    expect(await status('haus', 'theme.css')).toBe(404)
    // a workshop without a theme of its own shows in the settings' default
    await setTheme(id, '')
    expect(await seen()).toEqual(['default', 'haus'])
    // with the library switched on, the settings' default too, in which the library shows its slides
    await setTheme(id, 'kunde-a')
    repo.setMember(id, 'anna@example.com', 'view', false, true)
    expect(await seen()).toEqual(['default', 'haus', 'kunde-a'])
    // a workshop in the trash shows nothing any more
    await app.request(`${pub}/api/workshops/${id}`, { method: 'DELETE', headers: OWNER })
    expect(await seen()).toEqual(['default'])
  })

  it('without the notes get neither notes nor note items; edit guests get everything', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'anna@example.com', 'view', false)
    await share(app, id, 'ben@example.com', 'edit', false)
    const view = (await (await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).json()) as WorkshopState
    expect(view.access).toEqual({ role: 'view', showNotes: false, library: false })
    expect(view.workshop.notes).toBe('')
    expect(view.items.map((i) => [i.id, i.notes])).toEqual([['a', '']])
    const edit = (await (await app.request(`${pub}/api/workshops/${id}`, { headers: BEN })).json()) as WorkshopState
    expect(edit.access).toEqual({ role: 'edit', showNotes: true, library: false })
    expect(edit.items.length).toBe(2)
  })

  it('without the notes get no file that only note items link to, in the list or as a download', async () => {
    const { app, id } = await prepared()
    const { 'content-type': _json, ...upload } = OWNER as Record<string, string>
    const file = async (name: string) => {
      const form = new FormData()
      form.set('file', new File(['text'], name))
      return ((await (await app.request(`${pub}/api/workshops/${id}/attachments`, { method: 'POST', headers: upload, body: form })).json()) as Attachment).id
    }
    const [noteOnly, both, loose] = [await file('note-only.md'), await file('both.md'), await file('loose.md')]
    const link = (item: string, attachmentIds: string[]) => ({ op: 'set', entity: 'item', id: item, fields: { attachmentIds } })
    await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ clientId: 'c', ops: [link('n', [noteOnly, both]), link('a', [both])] }) })
    await share(app, id, 'anna@example.com', 'view', false)
    await share(app, id, 'ben@example.com', 'view', true)
    const names = async (headers: Record<string, string>) => ((await (await app.request(`${pub}/api/workshops/${id}`, { headers })).json()) as WorkshopState).attachments.map((a) => a.name).sort()
    const download = async (headers: Record<string, string>, attachment: string) => (await app.request(`${pub}/api/attachments/${attachment}`, { headers })).status

    expect(await names(ANNA)).toEqual(['both.md', 'loose.md'])
    expect(await download(ANNA, noteOnly)).toBe(404)
    expect(await download(ANNA, both)).toBe(200)
    expect(await download(ANNA, loose)).toBe(200)
    expect(await names(BEN)).toEqual(['both.md', 'loose.md', 'note-only.md'])
    expect(await download(BEN, noteOnly)).toBe(200)
    expect(await download(OWNER, noteOnly)).toBe(200)
  })

  it('may change the agenda only with edit access, and never archive or delete', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'anna@example.com', 'view', true)
    await share(app, id, 'ben@example.com', 'edit', false)
    const change = (headers: Record<string, string>, fields: object) =>
      app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers, body: JSON.stringify({ clientId: 'g', ops: [{ op: 'set', entity: 'item', id: 'a', fields }] }) })
    expect((await change(ANNA, { duration: 90 })).status).toBe(403)
    expect((await change(BEN, { duration: 90 })).status).toBe(200)
    const archive = await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: BEN, body: JSON.stringify({ clientId: 'g', ops: [{ op: 'set', entity: 'workshop', id, fields: { archived: true } }] }) })
    expect(archive.status).toBe(403)
    const brand = await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: BEN, body: JSON.stringify({ clientId: 'g', ops: [{ op: 'set', entity: 'workshop', id, fields: { theme: 'default' } }] }) })
    expect(brand.status).toBe(403)
    expect((await app.request(`${pub}/api/workshops/${id}`, { method: 'DELETE', headers: BEN })).status).toBe(403)
    expect((await app.request(`${pub}/api/workshops/${id}/duplicate`, { method: 'POST', headers: BEN, body: JSON.stringify({ title: 'x' }) })).status).toBe(403)
  })

  it('lose a workshop put into the trash, and do not get it back when it is restored', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'anna@example.com', 'edit', true)
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).status).toBe(200)
    expect((await app.request(`${pub}/api/trash`, { headers: ANNA })).status).toBe(403)
    expect((await app.request(`${pub}/api/workshops/${id}`, { method: 'DELETE', headers: OWNER })).status).toBe(200)
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).status).toBe(404)
    expect((await (await app.request(`${pub}/api/workshops`, { headers: ANNA })).json()) as unknown[]).toEqual([])
    expect((await app.request(`${pub}/api/trash/${id}/restore`, { method: 'POST', headers: ANNA })).status).toBe(403)
    expect((await app.request(`${pub}/api/trash/${id}/restore`, { method: 'POST', headers: OWNER })).status).toBe(200)
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).status).toBe(404)
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: OWNER })).status).toBe(200)
  })

  it('lose an open live-update stream with the trash, and hear nothing after a restore', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'anna@example.com', 'edit', true)
    const res = await app.request(`${pub}/api/workshops/${id}/events`, { headers: ANNA })
    expect((await app.request(`${pub}/api/workshops/${id}`, { method: 'DELETE', headers: OWNER })).status).toBe(200)
    expect((await app.request(`${pub}/api/trash/${id}/restore`, { method: 'POST', headers: OWNER })).status).toBe(200)
    await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'a', fields: { title: 'after the restore' } }] }) })
    // A guest who reads only now, as a script may, finds the stream over and the change not in it.
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      text += value ?? ''
      if (done || text.includes('after the restore')) break
    }
    await reader.cancel()
    expect(text).toContain('"type":"revoked"')
    expect(text).not.toContain('after the restore')
  })

  describe('and the library', () => {
    const FORM = (email: string) => ({ 'x-auth-request-email': email, 'x-sp': '1' })
    const CARL = as('carl@example.com')
    const block = (title: string, over: Record<string, unknown> = {}) => ({ kind: 'block', title, description: '', duration: 30, goal: '', method: '', lead: '', notes: '', materials: [], attachmentIds: [], slides: [], categoryId: null, color: null, ...over })
    const png = (shade: number) => encodePng({ width: 4, height: 4, rgba: new Uint8Array(64).map((_, i) => (i % 4 === 3 ? 255 : (shade * 11 + i) % 256)) })
    const pictureSlide = (hash: string) => ({ id: 's1', html: `<section class="slide picture"><img src="asset:${hash}"></section>` })
    type App = ReturnType<typeof setup>['app']
    const post = async <T,>(app: App, address: string, body: unknown): Promise<T> => {
      const res = await app.request(`${pub}${address}`, { method: 'POST', headers: OWNER, body: JSON.stringify(body) })
      expect(res.status, address).toBeLessThan(300)
      return (await res.json()) as T
    }
    const upload = async <T,>(app: App, address: string, file: File, fields: Record<string, string> = {}): Promise<T> => {
      const form = new FormData()
      form.append('file', file)
      for (const [k, v] of Object.entries(fields)) form.append(k, v)
      const res = await app.request(`${pub}${address}`, { method: 'POST', headers: FORM('me@example.com'), body: form })
      expect(res.status, address).toBeLessThan(300)
      return (await res.json()) as T
    }
    const get = (app: App, address: string, headers: Record<string, string>) => app.request(`${pub}${address}`, { headers })

    const withLibrary = (app: App, id: string, email: string, role: string, showNotes: boolean, library = true) =>
      app.request(`${pub}/api/workshops/${id}/members/${encodeURIComponent(email)}`, { method: 'PUT', headers: OWNER, body: JSON.stringify({ role, showNotes, library }) })
    /** Anna views the shared workshop without the notes, Ben edits it, both with the library switched on; Carl has nothing shared. */
    const stage = async () => {
      const ctx = await prepared()
      const { app, id, otherId } = ctx
      await withLibrary(app, id, 'anna@example.com', 'view', false)
      await withLibrary(app, id, 'ben@example.com', 'edit', true)
      const { hash: shown } = await upload<{ hash: string }>(app, '/api/library/assets', new File([new Uint8Array(png(1))], 'p.png', { type: 'image/png' }))
      const { hash: foreign } = await upload<{ hash: string }>(app, `/api/workshops/${otherId}/assets`, new File([new Uint8Array(png(2))], 'q.png', { type: 'image/png' }))
      const single = await post<LibraryEntry>(app, '/api/library', { kind: 'item', title: 'Fishbowl', data: block('Fishbowl', { notes: 'secret', slides: [pictureSlide(shown)] }) })
      await upload(app, `/api/library/${single.id}/attachments`, new File(['x'], 'shared.md'))
      const group = await post<LibraryEntry>(app, '/api/library', { kind: 'group', title: 'Opening', data: { items: [block('Check-in', { notes: 'secret' }), block('Cue', { kind: 'note', duration: 0 })] } })
      const withNote = await upload<LibraryEntry>(app, `/api/library/${group.id}/attachments`, new File(['x'], 'note-only.md'), { item: '1' })
      await post(app, '/api/library', { kind: 'item', title: 'Reminder', data: block('Reminder', { kind: 'note', duration: 0 }) })
      return { ...ctx, shown, foreign, single, group, noteOnly: withNote.attachments[0].id }
    }

    it('stays closed to a guest until the owner switches it on for them, for reading and for inserting', async () => {
      const { app, id, shown, single } = await stage()
      const DORA = as('dora@example.com')
      await share(app, id, 'dora@example.com', 'edit', true)
      expect((await get(app, '/api/library', DORA)).status).toBe(403)
      expect(((await (await get(app, '/api/me', DORA)).json()) as Me).library).toBe(false)
      expect((await get(app, `/api/library/assets/${shown}`, DORA)).status).toBe(403)
      expect((await app.request(`${pub}/api/library/${single.id}/copies/${id}`, { method: 'POST', headers: DORA })).status).toBe(403)
      const ops = JSON.stringify({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('lib', id, null, { slides: [pictureSlide(shown)] }) }] })
      expect((await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: DORA, body: ops })).status).toBe(403)

      // Switched on, it opens; a change of role that does not name it leaves it on; switched off, it closes again.
      await withLibrary(app, id, 'dora@example.com', 'edit', true)
      expect((await get(app, '/api/library', DORA)).status).toBe(200)
      await share(app, id, 'dora@example.com', 'view', true)
      expect((await get(app, '/api/library', DORA)).status).toBe(200)
      await withLibrary(app, id, 'dora@example.com', 'view', true, false)
      expect((await get(app, '/api/library', DORA)).status).toBe(403)
    })

    it('is read by the guests it is switched on for, without what their notes leave out; nobody else reads it', async () => {
      const { app, single, group, noteOnly } = await stage()
      const anna = (await (await get(app, '/api/library', ANNA)).json()) as LibraryEntry[]
      expect(anna.map((e) => e.title)).toEqual(['Fishbowl', 'Opening'])
      expect(anna.flatMap((e) => (e.kind === 'group' ? e.data.items : [e.data])).map((i) => [i.title, i.notes])).toEqual([['Fishbowl', ''], ['Check-in', '']])
      expect(anna.find((e) => e.id === group.id)!.attachments).toEqual([])
      expect((await get(app, `/api/library/attachments/${noteOnly}`, ANNA)).status).toBe(404)
      expect((await get(app, `/api/library/attachments/${anna.find((e) => e.id === single.id)!.attachments[0].id}`, ANNA)).status).toBe(200)

      const ben = (await (await get(app, '/api/library', BEN)).json()) as LibraryEntry[]
      expect(ben.map((e) => e.title)).toEqual(['Fishbowl', 'Opening', 'Reminder'])
      expect((await get(app, `/api/library/attachments/${noteOnly}`, BEN)).status).toBe(200)

      expect((await get(app, '/api/library', CARL)).status).toBe(403)
      expect(((await (await get(app, '/api/me', ANNA)).json()) as Me).library).toBe(true)
      expect(((await (await get(app, '/api/me', CARL)).json()) as Me).library).toBe(false)
    })

    it('stays the owner\'s to change, and its trash too', async () => {
      const { app, single } = await stage()
      for (const who of [ANNA, BEN]) {
        expect((await app.request(`${pub}/api/library`, { method: 'POST', headers: who, body: JSON.stringify({ kind: 'item', title: 'X', data: block('X') }) })).status).toBe(403)
        expect((await app.request(`${pub}/api/library/${single.id}`, { method: 'DELETE', headers: who })).status).toBe(403)
        expect((await get(app, '/api/library/trash', who)).status).toBe(403)
      }
    })

    it('shows guests its pictures and no others; an editing guest inserts an entry with them into the workshop', async () => {
      const { app, id, otherId, shown, foreign, single } = await stage()
      expect((await get(app, `/api/library/assets/${shown}`, ANNA)).status).toBe(200)
      expect((await get(app, `/api/library/assets/${foreign}`, ANNA)).status).toBe(404)
      expect((await get(app, `/api/library/assets/${shown}`, CARL)).status).toBe(403)

      const ops = (hash: string) => JSON.stringify({ clientId: 'c', ops: [{ op: 'create', entity: 'item', record: item('lib', id, null, { slides: [pictureSlide(hash)] }) }] })
      expect((await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: BEN, body: ops(foreign) })).status).toBe(403)
      expect((await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: BEN, body: ops(shown) })).status).toBe(200)
      expect((await get(app, `/api/workshops/${id}/assets/${shown}`, ANNA)).status).toBe(200)

      expect((await app.request(`${pub}/api/library/${single.id}/copies/${id}`, { method: 'POST', headers: BEN })).status).toBe(201)
      expect((await app.request(`${pub}/api/library/${single.id}/copies/${id}`, { method: 'POST', headers: ANNA })).status).toBe(403)
      expect((await app.request(`${pub}/api/library/${single.id}/copies/${otherId}`, { method: 'POST', headers: BEN })).status).toBe(404)
    })

    it('is gone for a guest whose shared workshops are all in the trash', async () => {
      const { app, id } = await stage()
      expect((await app.request(`${pub}/api/workshops/${id}`, { method: 'DELETE', headers: OWNER })).status).toBe(200)
      expect((await get(app, '/api/library', ANNA)).status).toBe(403)
    })
  })

  describe('and the pictures of a workshop', () => {
    const multipart = (email: string) => ({ 'x-auth-request-email': email, 'x-sp': '1' })
    const OWNER_FORM = multipart('me@example.com')
    const ANNA_FORM = multipart('anna@example.com')
    const picture = (shade: number) => encodePng({ width: 4, height: 4, rgba: new Uint8Array(64).map((_, i) => (i % 4 === 3 ? 255 : (shade * 7 + i) % 256)) })
    const slide = (hash: string, id = 's1') => ({ id, html: `<section class="slide picture"><img src="asset:${hash}"></section>` })
    type App = ReturnType<typeof setup>['app']
    const upload = async (app: App, workshop: string, bytes: Buffer, headers: Record<string, string>) => {
      const form = new FormData()
      form.append('file', new File([new Uint8Array(bytes)], 'p.png', { type: 'image/png' }))
      const res = await app.request(`${pub}/api/workshops/${workshop}/assets`, { method: 'POST', headers, body: form })
      expect(res.status).toBe(201)
      return (await res.json()) as { hash: string; cutout: string | null }
    }
    const send = (app: App, workshop: string, ops: unknown[], headers: Record<string, string>) => app.request(`${pub}/api/workshops/${workshop}/ops`, { method: 'POST', headers, body: JSON.stringify({ clientId: 'c', ops }) })
    const onItem = (id: string, slides: unknown[]) => ({ op: 'set', entity: 'item', id, fields: { slides } })
    const read = (app: App, workshop: string, hash: string, headers: Record<string, string>) => app.request(`${pub}/api/workshops/${workshop}/assets/${hash}`, { headers })
    /** A workshop shared with Anna, and a picture of another one she has no access to. */
    const stage = async () => {
      const { app, repo, db, id, otherId } = await prepared()
      await share(app, id, 'anna@example.com', 'edit', true)
      const { hash } = await upload(app, otherId, picture(1), OWNER_FORM)
      return { app, repo, db, id, otherId, foreign: hash }
    }

    it('cannot bring in a picture of another workshop through a slide', async () => {
      const { app, id, foreign } = await stage()
      expect((await send(app, id, [onItem('a', [slide(foreign)])], ANNA)).status).toBe(403)
      expect((await read(app, id, foreign, ANNA)).status).toBe(404)
    })

    it('cannot bring it in through the pictures of the generated slides', async () => {
      const { app, id, foreign } = await stage()
      expect((await send(app, id, [{ op: 'set', entity: 'workshop', id, fields: { pictures: { cover: foreign } } }], ANNA)).status).toBe(403)
      expect((await read(app, id, foreign, ANNA)).status).toBe(404)
    })

    it('cannot bring it in as text, in capitals, or in an item of its own', async () => {
      const { app, id, foreign } = await stage()
      const text = (html: string) => [{ id: 's1', html: `<section class="slide statement"><div class="text"><p class="big">${html}</p></div></section>` }]
      expect((await send(app, id, [onItem('a', text(`asset:${foreign}`))], ANNA)).status).toBe(403)
      expect((await send(app, id, [onItem('a', text(`ASSET:${foreign.toUpperCase()}`))], ANNA)).status).toBe(403)
      expect((await send(app, id, [{ op: 'create', entity: 'item', record: item('neu', id, null, { slides: [slide(foreign)] }) }], ANNA)).status).toBe(403)
      expect((await read(app, id, foreign, ANNA)).status).toBe(404)
    })

    it('cannot name a picture that does not exist yet, to read it once somebody uploads it', async () => {
      const { app, id } = await stage()
      const later = picture(9)
      const hash = createHash('sha256').update(later).digest('hex')
      expect((await send(app, id, [onItem('a', [slide(hash)])], ANNA)).status).toBe(403)
    })

    it('leaves nothing of a refused change behind', async () => {
      const { app, id, foreign } = await stage()
      expect((await send(app, id, [{ op: 'set', entity: 'item', id: 'a', fields: { title: 'geändert' } }, onItem('a', [slide(foreign)])], ANNA)).status).toBe(403)
      const state = (await (await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).json()) as WorkshopState
      expect(state.items.find((i) => i.id === 'a')?.title).not.toBe('geändert')
    })

    it('can place a picture they uploaded to this workshop, and read it', async () => {
      const { app, id } = await stage()
      const { hash } = await upload(app, id, picture(2), ANNA_FORM)
      expect((await send(app, id, [onItem('a', [slide(hash)])], ANNA)).status).toBe(200)
      expect((await read(app, id, hash, ANNA)).status).toBe(200)
    })

    it('can move a picture of this workshop to another step', async () => {
      const { app, id } = await stage()
      const { hash } = await upload(app, id, picture(3), OWNER_FORM)
      await send(app, id, [onItem('a', [slide(hash)])], OWNER)
      expect((await send(app, id, [{ op: 'create', entity: 'item', record: item('b', id, null, { slides: [slide(hash, 's2')] }) }], ANNA)).status).toBe(200)
    })

    it('can undo taking a picture out: a workshop remembers what it has held', async () => {
      const { app, id } = await stage()
      const { hash } = await upload(app, id, picture(4), OWNER_FORM)
      await send(app, id, [onItem('a', [slide(hash)])], OWNER)
      expect((await send(app, id, [onItem('a', [])], ANNA)).status).toBe(200)
      expect((await send(app, id, [onItem('a', [slide(hash)])], ANNA)).status).toBe(200)
    })

    it('can undo it for a picture placed before this check existed, as long as it is shown', async () => {
      const { app, db, id } = await stage()
      const { hash } = await upload(app, id, picture(5), OWNER_FORM)
      await send(app, id, [onItem('a', [slide(hash)])], OWNER)
      db.prepare('DELETE FROM workshop_assets WHERE workshop_id = ?').run(id)
      expect((await send(app, id, [onItem('a', [slide(hash), slide(hash, 's2')])], ANNA)).status).toBe(200)
    })

    it('can switch between a picture of this workshop and its cut-out', async () => {
      const { app, repo, id } = await stage()
      const { hash } = await upload(app, id, picture(6), OWNER_FORM)
      await send(app, id, [onItem('a', [slide(hash)])], OWNER)
      const cut = createHash('sha256').update('cut-out').digest('hex')
      repo.addAsset({ hash: cut, mime: 'image/png', size: 7, cutoutOf: hash })
      expect((await send(app, id, [onItem('a', [slide(cut)])], ANNA)).status).toBe(200)
    })

    it("can use what the pool of the workshop's theme offers, and nothing of another theme's pool", async () => {
      const { app, repo, id, foreign } = await stage()
      repo.createTheme({ id: 'firma', name: 'Firma', tokens: DEFAULT_TOKENS })
      repo.addPoolAsset('firma', { hash: foreign, kind: 'picture', tags: [] })
      // the workshop shows in the built-in theme: another theme's pool is no way in, to place or to load
      expect((await send(app, id, [onItem('a', [slide(foreign)])], ANNA)).status).toBe(403)
      expect((await read(app, id, foreign, ANNA)).status).toBe(404)
      expect((await send(app, id, [{ op: 'set', entity: 'workshop', id, fields: { theme: 'firma' } }], OWNER)).status).toBe(200)
      expect((await read(app, id, foreign, ANNA)).status).toBe(200)
      expect((await send(app, id, [onItem('a', [slide(foreign)])], ANNA)).status).toBe(200)
    })

    it("a workshop without a theme of its own offers the pool of the settings' default", async () => {
      const { app, repo, id, foreign } = await stage()
      repo.createTheme({ id: 'firma', name: 'Firma', tokens: DEFAULT_TOKENS })
      repo.addPoolAsset('firma', { hash: foreign, kind: 'picture', tags: [] })
      repo.saveSettings({ ...repo.getSettings(), theme: 'firma' })
      expect((await read(app, id, foreign, ANNA)).status).toBe(200)
      expect((await send(app, id, [onItem('a', [slide(foreign)])], ANNA)).status).toBe(200)
    })

    it('leaves the owner free to place any picture the server keeps', async () => {
      const { app, id, foreign } = await stage()
      expect((await send(app, id, [onItem('a', [slide(foreign)])], OWNER)).status).toBe(200)
    })
  })

  it('cannot manage access, settings or the library (they read the library: see "and the library")', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'ben@example.com', 'edit', true)
    expect((await share(app, id, 'eve@example.com', 'edit', true, BEN)).status).toBe(403)
    expect((await app.request(`${pub}/api/workshops/${id}/members`, { headers: BEN })).status).toBe(403)
    expect((await app.request(`${pub}/api/settings`, { method: 'PUT', headers: BEN, body: JSON.stringify({ categories: [], dayStart: 0, dayEnd: null }) })).status).toBe(403)
    expect((await app.request(`${pub}/api/library`, { method: 'POST', headers: BEN, body: '{}' })).status).toBe(403)
    expect((await app.request(`${pub}/api/workshops`, { method: 'POST', headers: BEN, body: '{}' })).status).toBe(403)
    expect((await app.request(`${pub}/api/settings`, { headers: BEN })).status).toBe(200)
  })

  it('lead a presentation with edit access; every window that joins learns where it stands, view guests learn nothing', async () => {
    const { app, id, otherId } = await prepared()
    await share(app, id, 'anna@example.com', 'view', false)
    await share(app, id, 'ben@example.com', 'edit', false)
    const present = (headers: Record<string, string>, body: object, wid = id) => app.request(`${pub}/api/workshops/${wid}/present`, { method: 'POST', headers, body: JSON.stringify(body) })
    /** Reads a live-update stream until `until` shows up in it. */
    const read = async (res: Response, until: string) => {
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
      let text = ''
      while (!text.includes(until)) text += (await reader.read()).value ?? ''
      await reader.cancel()
      return text
    }
    const stream = (headers: Record<string, string>) => app.request(`${pub}/api/workshops/${id}/events`, { headers })

    expect(await read(await stream(OWNER), 'event: hello')).toContain('data: {"present":null,"live":{}}')
    expect((await present(OWNER, { key: 'title:d1', n: 1, tag: 'w1.1' })).status).toBe(200)
    expect((await present(BEN, { key: 'a:s1', n: 3, tag: 'w2.1' })).status).toBe(200)
    expect(await read(await stream(OWNER), 'event: hello')).toContain('data: {"present":{"key":"a:s1","n":3,"tag":"w2.1"},"live":{}}')

    const owner = await stream(OWNER)
    const anna = await stream(ANNA)
    await present(OWNER, { key: 'a:s2', n: 4, tag: 'w1.2' })
    expect(await read(owner, '"tag":"w1.2"')).toContain('data: {"type":"present","key":"a:s2","n":4,"tag":"w1.2"}')
    await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'a', fields: { duration: 45 } }] }) })
    const seen = await read(anna, '"type":"changed"')
    expect(seen).not.toContain('present')
    expect(seen).toMatch(/event: hello\ndata: \n/)

    expect((await present(ANNA, { key: 'a:s1', n: 3, tag: 'w3.1' })).status).toBe(403)
    expect((await present(BEN, { key: 'a:s1', n: 3, tag: 'w3.1' }, otherId)).status).toBe(404)
    expect((await present(OWNER, { key: 'a:s1', n: 3, tag: 't' }, 'nope')).status).toBe(404)
    expect((await present(OWNER, { key: 'a:s1', n: 0, tag: 't' })).status).toBe(400)
    expect((await present(OWNER, { key: 'a:s1', n: 2 })).status).toBe(400)
    // the stage of a slide's build (docs/slide-builds.md) is part of where a presentation stands: passed on, kept for
    // whoever joins, and gone with the next slide, which comes on at its first stage
    const staged = await stream(OWNER)
    await present(OWNER, { key: 'a:s2', n: 4, tag: 'w1.3', stage: 2 })
    expect(await read(staged, '"tag":"w1.3"')).toContain('data: {"type":"present","key":"a:s2","n":4,"tag":"w1.3","stage":2}')
    expect(await read(await stream(BEN), 'event: hello')).toContain('data: {"present":{"key":"a:s2","n":4,"tag":"w1.3","stage":2},"live":{}}')
    // a first stage is named too: a position without one is a window that knows no builds
    await present(OWNER, { key: 'a:s1', n: 3, tag: 'w1.35', stage: 0 })
    expect(await read(await stream(BEN), 'event: hello')).toContain('data: {"present":{"key":"a:s1","n":3,"tag":"w1.35","stage":0},"live":{}}')
    // the deck options the presentation runs with travel with the position, for every window to build the same deck
    const deck = { agenda: false, breaks: true, groups: false, pictures: true, shift: 0 }
    await present(OWNER, { key: 'a:s1', n: 3, tag: 'w1.36', stage: 0, deck })
    expect(await read(await stream(BEN), 'event: hello')).toContain(`"tag":"w1.36","stage":0,"deck":${JSON.stringify(deck)}`)
    expect((await present(OWNER, { key: 'a:s1', n: 3, tag: 't', deck: { agenda: 'no' } })).status).toBe(400)
    await present(OWNER, { key: 'a:s1', n: 3, tag: 'w1.4' })
    expect(await read(await stream(BEN), 'event: hello')).toContain('data: {"present":{"key":"a:s1","n":3,"tag":"w1.4"},"live":{}}')
    expect((await present(OWNER, { key: 'a:s1', n: 3, tag: 't', stage: -1 })).status).toBe(400)
    expect((await present(OWNER, { key: 'a:s1', n: 3, tag: 't', stage: 1.5 })).status).toBe(400)
    expect((await present(OWNER, { key: 'a:s1', n: 3, tag: 't', stage: '2' })).status).toBe(400)

    // the next day nobody joins yesterday's slide
    const now = Date.now()
    const later = vi.spyOn(Date, 'now').mockReturnValue(now + (PRESENT_HOURS + 1) * 3_600_000)
    try {
      expect(await read(await stream(OWNER), 'event: hello')).toContain('data: {"present":null,"live":{}}')
    } finally {
      later.mockRestore()
    }
  })

  it('set a break live: a length waits for its slide, an end holds, every leading window hears it, view guests nothing', async () => {
    const { app, id } = await prepared()
    await share(app, id, 'anna@example.com', 'view', false)
    await share(app, id, 'ben@example.com', 'edit', false)
    const post = (path: string, headers: Record<string, string>, body: object) => app.request(`${pub}/api/workshops/${id}/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const read = async (res: Response, until: string) => {
      const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
      let text = ''
      while (!text.includes(until)) text += (await reader.read()).value ?? ''
      await reader.cancel()
      return text
    }
    const stream = (headers: Record<string, string>) => app.request(`${pub}/api/workshops/${id}/events`, { headers })

    const ben = await stream(BEN)
    const anna = await stream(ANNA)
    let res = await post('live', BEN, { itemId: 'brk', until: null, minutes: 20 })
    expect(res.status).toBe(200)
    expect((await res.json()).times).toEqual({ brk: { from: null, until: null, minutes: 20 } })
    expect(await read(ben, '"type":"live"')).toContain('data: {"type":"live","times":{"brk":{"from":null,"until":null,"minutes":20}}}')

    // the break's slide goes on screen: the length counts from now
    const now = Date.now()
    await post('present', OWNER, { key: 'break:brk', n: 7, tag: 'w1.1' })
    const hello = await read(await stream(OWNER), 'event: hello')
    const live = JSON.parse(/data: (\{.*\})/.exec(hello.slice(hello.indexOf('event: hello')))![1]).live
    expect(live.brk.minutes).toBeNull()
    expect(live.brk.from).toBeGreaterThanOrEqual(now)
    expect(live.brk.until - live.brk.from).toBe(20 * 60_000)

    // a new length counts from the break's start; an end is taken as it is
    res = await post('live', OWNER, { itemId: 'brk', until: null, minutes: 25 })
    expect((await res.json()).times.brk.until).toBe(live.brk.from + 25 * 60_000)
    res = await post('live', OWNER, { itemId: 'other', until: 1_800_000_000_000, minutes: null })
    expect((await res.json()).times.other).toEqual({ from: null, until: 1_800_000_000_000, minutes: null })
    // back to the plan
    res = await post('live', OWNER, { itemId: 'other', until: null, minutes: null })
    expect(Object.keys((await res.json()).times)).toEqual(['brk'])

    await app.request(`${pub}/api/workshops/${id}/ops`, { method: 'POST', headers: OWNER, body: JSON.stringify({ clientId: 'c', ops: [{ op: 'set', entity: 'item', id: 'a', fields: { duration: 45 } }] }) })
    expect(await read(anna, '"type":"changed"')).not.toContain('live')

    expect((await post('live', ANNA, { itemId: 'brk', until: null, minutes: 10 })).status).toBe(403)
    expect((await post('live', OWNER, { itemId: 'brk', until: 1, minutes: 10 })).status).toBe(400)
    expect((await post('live', OWNER, { itemId: 'brk', until: null, minutes: 0 })).status).toBe(400)
    expect((await post('live', OWNER, { itemId: '', until: null, minutes: 10 })).status).toBe(400)
    expect((await post('live', OWNER, { itemId: 'brk', minutes: 10 })).status).toBe(400)
  })

  it('put a break in live: it follows a slide, moves until it began, keeps its place once it did, and goes when removed', async () => {
    const { app, id } = await prepared()
    const post = (path: string, body: object) => app.request(`${pub}/api/workshops/${id}/${path}`, { method: 'POST', headers: OWNER, body: JSON.stringify(body) })
    const times = async (res: Response) => ((await res.json()) as { times: Record<string, Record<string, unknown>> }).times

    let res = await post('live', { itemId: 'now-1', until: null, minutes: 15, after: 'a:s1', step: 'a' })
    expect(res.status).toBe(200)
    expect((await times(res))['now-1']).toEqual({ from: null, until: null, minutes: 15, after: 'a:s1', step: 'a' })
    // said again before it began: it moves
    res = await post('live', { itemId: 'now-1', until: null, minutes: 20, after: 'b:s1', step: 'b' })
    expect((await times(res))['now-1']).toEqual({ from: null, until: null, minutes: 20, after: 'b:s1', step: 'b' })
    // a length alone keeps the place
    res = await post('live', { itemId: 'now-1', until: null, minutes: 10 })
    expect((await times(res))['now-1']).toMatchObject({ minutes: 10, after: 'b:s1', step: 'b' })

    // its slide goes on screen: it begins, and from then on stays where it was shown
    await post('present', { key: 'break:now-1', n: 5, tag: 'w1.1' })
    expect((await post('live', { itemId: 'now-1', until: null, minutes: 25, after: 'c:s1', step: 'c' })).status).toBe(409)
    res = await post('live', { itemId: 'now-1', until: null, minutes: 25 })
    const began = (await times(res))['now-1']
    expect(began).toMatchObject({ after: 'b:s1', step: 'b', minutes: null })
    expect((began.until as number) - (began.from as number)).toBe(25 * 60_000)

    // a second one after it; changing the first keeps their order
    await post('live', { itemId: 'now-2', until: null, minutes: 10, after: 'break:now-1', step: 'b' })
    res = await post('live', { itemId: 'now-1', until: null, minutes: 30 })
    expect(Object.keys(await times(res))).toEqual(['now-1', 'now-2'])

    // removed
    await post('live', { itemId: 'now-2', until: null, minutes: null })
    res = await post('live', { itemId: 'now-1', until: null, minutes: null })
    expect(await times(res)).toEqual({})

    // a new one needs its place, and only a break put in live has one
    expect((await post('live', { itemId: 'now-2', until: null, minutes: 15 })).status).toBe(400)
    expect((await post('live', { itemId: 'brk', until: null, minutes: 15, after: 'a:s1', step: 'a' })).status).toBe(400)
    expect((await post('live', { itemId: 'now-2', until: null, minutes: 15, after: '', step: null })).status).toBe(400)
  })

  it('lose access at once when removed, also on an open live-update stream', async () => {
    const { app, hub, id } = await prepared()
    await share(app, id, 'anna@example.com', 'view', false)
    const events: string[] = []
    hub.subscribe(id, (e) => events.push(e.type))
    expect((await app.request(`${pub}/api/workshops/${id}/members/anna%40example.com`, { method: 'DELETE', headers: OWNER })).status).toBe(200)
    expect(events).toContain('members-changed')
    expect((await app.request(`${pub}/api/workshops/${id}`, { headers: ANNA })).status).toBe(404)
  })

  it('reach files only of workshops shared with them', async () => {
    const { app, id, otherId } = await prepared()
    await share(app, id, 'anna@example.com', 'view', false)
    const upload = async (wid: string) => {
      const form = new FormData()
      form.append('file', new File(['x'], 'x.txt', { type: 'text/plain' }))
      return (await (await app.request(`${pub}/api/workshops/${wid}/attachments`, { method: 'POST', headers: { 'x-auth-request-email': 'me@example.com', 'x-sp': '1' }, body: form })).json()).id
    }
    const mine = await upload(otherId)
    const shared = await upload(id)
    expect((await app.request(`${pub}/api/attachments/${shared}`, { headers: ANNA })).status).toBe(200)
    expect((await app.request(`${pub}/api/attachments/${mine}`, { headers: ANNA })).status).toBe(404)
    expect((await app.request(`${pub}/api/attachments/${shared}`, { method: 'DELETE', headers: ANNA })).status).toBe(403)
  })
})

describe('limits', () => {
  const pub = 'https://sessions.example.com'
  const as = (email: string) => ({ 'x-auth-request-email': email, 'x-sp': '1' })
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')
  async function prepared(quotas: Partial<typeof QUOTAS>, pingSeconds?: number) {
    const ctx = setup({ owners: ['me@example.com'], publicUrl: new URL(pub), quotas, pingSeconds })
    const id = ctx.repo.createWorkshop({ title: 'Geteilt' }).workshop.id
    ctx.repo.setMember(id, 'anna@example.com', 'edit', true)
    const send = async (url: string, bytes: Buffer | string, email: string, name = 'x.txt') => {
      const form = new FormData()
      form.append('file', new File([bytes], name, { type: 'application/octet-stream' }))
      const res = await ctx.app.request(`${pub}${url}`, { method: 'POST', headers: as(email), body: form })
      return { status: res.status, body: (await res.json()) as { error?: string } }
    }
    return { ...ctx, id, file: (bytes: Buffer | string, email: string) => send(`/api/workshops/${id}/attachments`, bytes, email), picture: (bytes: Buffer, email: string) => send(`/api/workshops/${id}/assets`, bytes, email, 'p.png') }
  }

  it('keeps the files of a workshop under their limit, for the owner too', async () => {
    const { file } = await prepared({ workshopFiles: 10 })
    expect((await file('123456', 'me@example.com')).status).toBe(201)
    expect(await file('123456', 'me@example.com')).toEqual({ status: 413, body: { error: 'quota' } })
    expect((await file('1234', 'anna@example.com')).status).toBe(201)
  })

  it('lets a guest upload so much a day, files and slide pictures together; the owner is not counted', async () => {
    const { file, picture } = await prepared({ guestUploadsPerDay: PNG.length + 6 })
    expect((await file('123456', 'anna@example.com')).status).toBe(201)
    expect((await picture(PNG, 'anna@example.com')).status).toBe(201)
    expect(await picture(Buffer.concat([PNG, Buffer.from([0])]), 'anna@example.com')).toEqual({ status: 429, body: { error: 'upload_budget' } })
    expect((await file('1', 'anna@example.com')).status).toBe(429)
    // a picture the server already has takes no room, and the owner uploads as before
    expect((await picture(PNG, 'anna@example.com')).status).toBe(201)
    expect((await file('123456', 'me@example.com')).status).toBe(201)
  })

  it('lets a guest hold so many live-update streams; closing one frees its place, the owner is not counted', async () => {
    const { app, id } = await prepared({ guestStreams: 2 }, 0.02)
    const open = (email: string) => app.request(`${pub}/api/workshops/${id}/events`, { headers: as(email) })
    const first = await open('anna@example.com')
    const second = await open('anna@example.com')
    expect([first.status, second.status]).toEqual([200, 200])
    const third = await open('anna@example.com')
    expect(third.status).toBe(429)
    expect(await third.json()).toEqual({ error: 'too_many_streams' })
    const owners = [await open('me@example.com'), await open('me@example.com'), await open('me@example.com')]
    expect(owners.map((r) => r.status)).toEqual([200, 200, 200])
    await first.body!.cancel()
    await new Promise((r) => setTimeout(r, 30))
    const again = await open('anna@example.com')
    expect(again.status).toBe(200)
    await Promise.all([second, again, ...owners].map((r) => r.body!.cancel()))
  })
})

describe('people to share with', () => {
  it('lists the allow-list (without owners) and everyone shared with, for the owner only', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'sp-guests-'))
    const file = path.join(dir, 'guests.txt')
    writeFileSync(file, '# comment\nme@example.com\nAnna@Example.com\nnot-an-address\n')
    const repo = new Repo(openDb(':memory:'))
    const app = createApp({ repo, hub: new Hub(), filesDir: dir, owners: ['me@example.com'], ownerHeader: 'x-auth-request-email', publicUrl: new URL('https://sessions.example.com'), guestsFile: file })
    const pub = 'https://sessions.example.com'
    const owner = { 'x-auth-request-email': 'me@example.com', 'x-sp': '1', 'content-type': 'application/json' }
    const ws = (await (await app.request(`${pub}/api/workshops`, { method: 'POST', headers: owner, body: '{}' })).json()) as WorkshopState
    await app.request(`${pub}/api/workshops/${ws.workshop.id}/members/ben%40example.com`, { method: 'PUT', headers: owner, body: JSON.stringify({ role: 'view', showNotes: false }) })
    const people = await (await app.request(`${pub}/api/people`, { headers: owner })).json()
    expect(people).toEqual([
      { email: 'anna@example.com', allowed: true, workshops: 0 },
      { email: 'ben@example.com', allowed: false, workshops: 1 },
    ])
    expect((await app.request(`${pub}/api/people`, { headers: { 'x-auth-request-email': 'anna@example.com' } })).status).toBe(403)
  })
})
