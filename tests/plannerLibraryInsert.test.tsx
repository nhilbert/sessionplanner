// @vitest-environment happy-dom
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { expect, it, onTestFinished, vi } from 'vitest'
import { createApp } from '../server/app'
import { openDb } from '../server/db'
import { Hub } from '../server/hub'
import { Ops } from '../server/ops'
import { Repo } from '../server/repo'
import { api } from '@/api'
import i18n, { setupI18n } from '@/i18n'
import PlannerPage from '@/pages/PlannerPage'
import { useLibrary } from '@/store/useLibrary'
import { usePlanner } from '@/store/usePlanner'

const steps = ['First', 'Second']
const owner = 'owner@example.com'
const editor = 'editor@example.com'

async function startInsert(user = owner) {
  const db = openDb(':memory:')
  const repo = new Repo(db)
  const filesDir = mkdtempSync(join(tmpdir(), 'sp-insert-'))
  const hub = new Hub((id) => repo.revisionOf(id))
  const app = createApp({ repo, hub, filesDir, owners: [owner], ownerHeader: 'x-auth-request-email' })
  const a = repo.createWorkshop({ title: 'A' }).workshop.id
  const b = repo.createWorkshop({ title: 'B' }).workshop.id
  for (const id of [a, b]) repo.setMember(id, editor, 'edit', true, true)
  const entry = new Ops(repo).libraryCreate({ title: 'Pair', items: steps.map((title) => ({ title })) })
  steps.forEach((name, index) => {
    repo.addLibraryAttachment(entry.id!, index, { id: name, name: name + '.txt', mime: 'text/plain', size: name.length })
    writeFileSync(join(filesDir, name), name)
  })

  // Route the client's requests to the real app. Record completed deletions, including denied ones.
  const deletions: { path: string; status: number }[] = []
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    const headers = new Headers(init.headers)
    headers.set('x-auth-request-email', user)
    const response = await app.request('http://localhost' + path, { ...init, headers })
    if (init.method === 'DELETE') deletions.push({ path, status: response.status })
    return response
  })
  vi.stubGlobal('EventSource', class {
    onmessage: ((event: MessageEvent<string>) => void) | null = null
    close: () => void
    constructor(url: string) {
      const id = url.split('/').at(-2)!
      this.close = hub.subscribe(id, (event, revision) => this.onmessage?.(new MessageEvent('message', { data: JSON.stringify({ ...event, revision }) })))
    }
    addEventListener() {}
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.setItem('sp.tab', 'library')
  setupI18n('en')
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const router = createMemoryRouter([
    { path: '/w/:id', element: <PlannerPage /> },
    { path: '/', element: <div /> },
  ], { initialEntries: ['/w/' + a] })
  onTestFinished(async () => {
    await act(async () => root.unmount())
    router.dispose()
    document.body.replaceChildren()
    localStorage.clear()
    useLibrary.setState(useLibrary.getInitialState())
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    db.close()
    rmSync(filesDir, { recursive: true, force: true })
  })

  // The server has made the copies, but the page cannot resume its insert until release().
  const copyFiles = vi.fn(api.copyLibraryFiles)
  const reply = Promise.withResolvers<void>()
  vi.spyOn(api, 'copyLibraryFiles').mockImplementationOnce(async (entryId, workshopId) => {
    const result = await copyFiles(entryId, workshopId)
    await reply.promise
    return result
  })
  const sends = vi.spyOn(api, 'sendOps')
  await act(async () => root.render(<RouterProvider router={router} />))
  const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${i18n.t('library.toParking')}"]`)
  expect(button).toBeTruthy()
  await act(async () => button!.click())
  expect(copyFiles).toHaveBeenCalledExactlyOnceWith(entry.id, a)
  const copies = await copyFiles.mock.results[0].value
  expect(Object.keys(copies).sort()).toEqual(steps)
  expect(repo.loadWorkshop(a)!.items).toEqual([])
  const copyIds = steps.map((name) => copies[name].id)
  const disk = () => readdirSync(filesDir).sort()
  for (const name of steps) expect(readFileSync(join(filesDir, copies[name].id), 'utf8')).toBe(name)

  const go = async (id: string | null) => {
    await act(async () => { await router.navigate(id ? '/w/' + id : '/') })
    expect(usePlanner.getState().data?.workshop.id ?? null).toBe(id)
  }
  return { a, b, repo, copyIds, deletions, sends, disk, go, release: () => act(async () => reply.resolve()) }
}

it('stores both items in their group with their own file copies in the original workshop', async () => {
  const { a, b, repo, copyIds, deletions, sends, disk, release } = await startInsert()
  await release()
  expect(sends).toHaveBeenCalledTimes(1)
  await sends.mock.results[0].value
  const { groups, items, attachments } = repo.loadWorkshop(a)!
  expect(groups).toMatchObject([{ title: 'Pair', workshopId: a, dayId: null }])
  expect(items.toSorted((x, y) => x.position - y.position)).toMatchObject(steps.map((title, index) => ({
    title, workshopId: a, dayId: null, groupId: groups[0].id, attachmentIds: [copyIds[index]],
  })))
  expect(attachments.map((file) => file.id).sort()).toEqual([...copyIds].sort())
  expect(repo.loadWorkshop(b)).toMatchObject({ groups: [], items: [], attachments: [] })
  expect(disk()).toEqual([...steps, ...copyIds].sort())
  expect(deletions).toEqual([])
})

it.each([
  { scenario: 'another workshop opens', next: 'other', user: owner },
  { scenario: 'the same workshop opens again', next: 'reopen', user: owner },
  { scenario: 'the workshop closes', next: 'closed', user: owner },
  { scenario: 'an editor switches workshops and cleanup is denied', next: 'other', user: editor },
])('abandons the insert when $scenario', async ({ next, user }) => {
  const { a, b, repo, copyIds, deletions, sends, disk, go, release } = await startInsert(user)
  if (next === 'other') await go(b)
  else {
    await go(null)
    if (next === 'reopen') await go(a)
  }

  await release()
  expect(sends).not.toHaveBeenCalled()
  const kept = user === editor ? copyIds : []
  await vi.waitFor(() => expect(deletions).toHaveLength(copyIds.length))
  expect(deletions).toEqual(expect.arrayContaining(copyIds.map((id) => ({
    path: '/api/attachments/' + id, status: user === editor ? 403 : 200,
  }))))
  const original = repo.loadWorkshop(a)!
  expect(original).toMatchObject({ groups: [], items: [] })
  expect(original.attachments.map((file) => file.id).sort()).toEqual([...kept].sort())
  expect(repo.loadWorkshop(b)).toMatchObject({ groups: [], items: [], attachments: [] })
  expect(disk()).toEqual([...steps, ...kept].sort())
  const visible = usePlanner.getState().data
  if (next === 'closed') expect(visible).toBeNull()
  else expect(visible).toMatchObject({ items: [], groups: [], attachments: [] })
})
