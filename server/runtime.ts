import type { Hono } from 'hono'
import { openDb } from './db.ts'
import { Repo } from './repo.ts'
import { Hub } from './hub.ts'
import { backupDaily, backupDailyInBackground } from './backup.ts'
import { type AppOptions, createApp } from './app.ts'
import type { Env, GuardOptions } from './guard.ts'
import { mcpRoutes } from './mcp.ts'
import { OAuthServer } from './oauth.ts'
import { dataPaths } from './storage.ts'
import { StorageBudget } from './budget.ts'
import { emptyTrash } from './files.ts'

const BACKUP_CHECK_MS = 60 * 60 * 1000

/** Start-up was refused because of its configuration: the message says what to set, a stack trace would add nothing. */
export class RefusedStart extends Error {}

/** Addresses a server bound to them can be reached at from this computer only. */
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1'])

/**
 * Refuses a start that would let everybody in. Without the hosted setting (SP_PUBLIC_URL with its owners and proxy
 * secret) nobody logs in and every caller is the owner, which is safe only while no other machine reaches the port;
 * the guard's check of the Host header is no protection, as the caller writes that header. So a server bound beyond
 * loopback (the container's 0.0.0.0) has to be hosted, or say so with SP_NO_LOGIN=1: a container on one computer
 * whose port is published on 127.0.0.1 only. (Security review 2026-12-07; before, this started open.)
 */
export function refuseOpenStart({ host, publicUrl, noLogin }: { host: string; publicUrl?: URL; noLogin?: boolean }): void {
  if (LOOPBACK.has(host) || publicUrl || noLogin) return
  throw new RefusedStart(
    `SP_HOST=${host} lets other machines reach this server, but without SP_PUBLIC_URL (with SP_OWNERS and SP_PROXY_SECRET) nobody logs in and every caller is the owner. ` +
      'Host it behind the login proxy (docs/mcp.md, Hosting), or, for a container on this computer whose port is published on 127.0.0.1 only, set SP_NO_LOGIN=1.',
  )
}

export interface RuntimeOptions extends GuardOptions, Pick<AppOptions, 'staticDir' | 'guestsFile' | 'linkToken' | 'basePath'> {
  /** Holds everything of this runtime: sessions.db, backups/, files/ and themes/. Two runtimes never share one. */
  dataDir: string
  /** Static token for the MCP endpoint at /mcp. */
  mcpToken?: string
  /** OAuth for the MCP endpoint (docs/mcp.md): the address it issues tokens for, and redirects allowed beyond Claude's and loopback. */
  mcpOAuth?: { baseUrl: URL; extraRedirects: string[] }
  /** The name an agent sees in the MCP server's description, for a build with its own. */
  mcpProduct?: string
  /** Makes the day's backup after the start instead of before it, for a runtime opened while others are in use; `backup` then stays null. */
  backupInBackground?: boolean
  /** What this set of data may hold on disk, in bytes (server/budget.ts), asked at every write; none without it. */
  storageLimit?: () => number
}

export interface Runtime {
  app: Hono<Env>
  repo: Repo
  hub: Hub
  dbFile: string
  /** The backup made at start, if today had none yet. */
  backup: string | null
  mcp?: Hono
  oauth?: OAuthServer
  /** The requests at work now, each until its answer starts: a stream counts no further, as nothing ends it from here. */
  running(): number
  /** Stops the backup timer, waits for a backup under way and closes the database. Not while requests or live-update streams are open. */
  close(): Promise<void>
}

/**
 * Everything that belongs to one set of data: database, backups, live updates and the app on top of them. It can be
 * called several times in a process, with a `dataDir` each; what exists once per process (the environment, the port)
 * stays with the caller, as in server/index.ts.
 */
export function createRuntime({ dataDir, publicUrl, owners, ownerHeader, proxySecret, staticDir, guestsFile, linkToken, basePath, mcpToken, mcpOAuth, mcpProduct, backupInBackground, storageLimit }: RuntimeOptions): Runtime {
  // Hosted without an owner list the API would trust the proxy alone; refuse instead of failing open.
  if (publicUrl && !owners.length) throw new RefusedStart('SP_PUBLIC_URL is set but SP_OWNERS is empty: name the e-mail address(es) the login lets in.')
  // OAuth announces addresses at the root of the host, which is not where this app would be.
  if (basePath && mcpOAuth) throw new RefusedStart('OAuth for the MCP endpoint does not work under a base path: leave out one of them.')
  // Without the secret the login's e-mail header would count from anyone who reaches the port past the proxy (2026-12-07; before, a warning).
  if (publicUrl && !proxySecret) throw new RefusedStart('SP_PUBLIC_URL is set but SP_PROXY_SECRET is not: without it the login e-mail header counts from anyone who reaches this port. Set the same value here and in the reverse proxy (docs/mcp.md, Hosting).')

  const { dbFile, backupDir, filesDir, themesDir } = dataPaths(dataDir)
  const db = openDb(dbFile)
  try {
    const repo = new Repo(db)
    // A failed copy must not take the server with it: it is reported, and the next check tries again.
    const failed = (err: Error) => console.error(`Backup of ${dbFile} failed, trying again in an hour:`, err.message)
    let backup: string | null = null
    if (!backupInBackground) {
      try {
        backup = backupDaily(db, dbFile, backupDir)
      } catch (err) {
        failed(err as Error)
      }
    }
    const hub = new Hub((id) => repo.revisionOf(id))
    const budget = new StorageBudget(repo, storageLimit)
    const work = { running: 0 }

    // MCP endpoint for AI agents at /mcp: with a static token and/or OAuth for Claude's connectors (docs/mcp.md).
    // Hosted, the owners (checked by the login proxy) approve connections; locally a browser on this machine.
    const oauth = mcpOAuth && new OAuthServer(db, { baseUrl: mcpOAuth.baseUrl, allowedUsers: owners, userHeader: ownerHeader, proxySecret, extraRedirects: mcpOAuth.extraRedirects })
    const mcp = mcpToken || oauth ? mcpRoutes(repo, { token: mcpToken, oauth }, { hub, filesDir, themesDir, product: mcpProduct, budget }) : undefined

    const app = createApp({
      repo,
      hub,
      budget,
      work,
      filesDir,
      themesDir,
      staticDir,
      publicUrl,
      owners,
      ownerHeader,
      proxySecret,
      guestsFile,
      mcp,
      oauth: oauth && { routes: oauth.routes(), admin: oauth.adminRoutes() },
      linkToken,
      basePath,
    })

    // The trash lets go of what has waited its days there, at the start and with every hour's check.
    const sweepTrash = () => {
      try {
        emptyTrash(repo, filesDir)
      } catch (err) {
        console.error(`The trash of ${dbFile} could not be emptied, trying again in an hour:`, (err as Error).message)
      }
    }
    sweepTrash()
    let running: Promise<void> | null = null
    const check = () => {
      sweepTrash()
      running ??= backupDailyInBackground(dbFile, backupDir)
        .then(() => undefined)
        .catch(failed)
        .finally(() => (running = null))
    }
    const backupTimer = setInterval(check, BACKUP_CHECK_MS)
    backupTimer.unref()
    if (backupInBackground) check()
    let closed = false

    return {
      app,
      repo,
      hub,
      dbFile,
      backup,
      mcp,
      oauth,
      running: () => work.running,
      async close() {
        if (closed) return
        closed = true
        clearInterval(backupTimer)
        await running
        db.close()
      },
    }
  } catch (err) {
    // A start that fails leaves nothing behind, so that others in the process can go on.
    db.close()
    throw err
  }
}
