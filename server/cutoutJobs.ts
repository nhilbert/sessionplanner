/**
 * Cut-outs made off the main thread, one at a time (security review 2026-12-07). Decoding, unmixing and encoding a
 * picture of 16 million pixels takes about two seconds and a few hundred megabytes; on the main thread a guest who
 * uploads such a picture again and again, a byte changed each time, held up every request of every workspace in the
 * process. Here the server goes on answering, one thread per process does the work in turn, and only a few jobs
 * wait: an upload beyond them goes without its cut-out, as one without room does, and the picture stands as it is.
 */
import { Worker } from 'node:worker_threads'
import type { CutoutAnswer, CutoutRequest } from './cutout.worker.ts'

/** Jobs that may wait behind the one at work, unless the caller waits in any case (`wait`). */
export const MAX_WAITING = 4
/** A job that takes longer is given up, and its thread with it. */
const TIMEOUT_MS = 30_000
/** An idle thread is ended after this long: it holds the memory of the last picture. */
const IDLE_MS = 60_000

interface Job {
  kind: CutoutRequest['kind']
  data: Uint8Array
  resolve: (made: Buffer | null) => void
}

export interface JobOptions {
  /** Waits in line however long it is: for the owner's run over all pictures, which asks one at a time. */
  wait?: boolean
}

class CutoutJobs {
  private worker: Worker | null = null
  private queue: Job[] = []
  private current: { id: number; job: Job; timer: NodeJS.Timeout } | null = null
  private next = 1
  private idle: NodeJS.Timeout | null = null

  run(kind: Job['kind'], data: Buffer, { wait = false }: JobOptions = {}): Promise<Buffer | null> {
    if (!wait && this.queue.length >= MAX_WAITING) return Promise.resolve(null)
    return new Promise((resolve) => {
      // a copy of its own, handed over to the thread
      this.queue.push({ kind, data: new Uint8Array(data), resolve })
      this.pump()
    })
  }

  private pump(): void {
    if (this.current || !this.queue.length) return
    if (this.idle) {
      clearTimeout(this.idle)
      this.idle = null
    }
    const job = this.queue.shift()!
    const worker = this.start()
    const id = this.next++
    this.current = { id, job, timer: setTimeout(() => this.fail(), TIMEOUT_MS) }
    const request: CutoutRequest = { id, kind: job.kind, data: job.data }
    worker.postMessage(request, [job.data.buffer as ArrayBuffer])
  }

  private start(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(new URL('./cutout.worker.ts', import.meta.url))
    // The thread does not keep the process alive; a job at work does, by its timer.
    worker.unref()
    worker.on('message', (answer: CutoutAnswer) => this.done(answer))
    worker.on('error', (err) => {
      console.error('The cut-out thread failed:', err.message)
      this.fail()
    })
    worker.on('exit', () => {
      if (this.worker !== worker) return
      this.worker = null
      this.fail()
    })
    this.worker = worker
    return worker
  }

  private done({ id, data }: CutoutAnswer): void {
    if (!this.current || this.current.id !== id) return
    const { job, timer } = this.current
    clearTimeout(timer)
    this.current = null
    job.resolve(data ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : null)
    this.settle()
  }

  /** The job at work is given up (an error, the thread gone, too long): it goes without, and the next job starts a new thread. */
  private fail(): void {
    const current = this.current
    this.current = null
    if (current) {
      clearTimeout(current.timer)
      current.job.resolve(null)
    }
    this.stop()
    this.settle()
  }

  private stop(): void {
    const worker = this.worker
    this.worker = null
    void worker?.terminate()
  }

  private settle(): void {
    if (this.queue.length) return this.pump()
    if (!this.worker || this.idle) return
    this.idle = setTimeout(() => {
      this.idle = null
      if (!this.current && !this.queue.length) this.stop()
    }, IDLE_MS)
    this.idle.unref()
  }
}

const jobs = new CutoutJobs()

/** A PNG file's cut-out as a PNG file, or null (server/cutout.ts, cutoutPng), made off the main thread. */
export const cutoutOffThread = (data: Buffer, options?: JobOptions): Promise<Buffer | null> => jobs.run('cutout', data, options)

/** A cut-out turned over for a dark ground (server/cutout.ts, darkCutoutPng), made off the main thread. */
export const darkCutoutOffThread = (data: Buffer, options?: JobOptions): Promise<Buffer | null> => jobs.run('dark', data, options)
