/**
 * The thread the cut-outs are made in (server/cutoutJobs.ts): a picture of millions of pixels takes seconds, which on
 * the main thread would hold up every request of every workspace in the process.
 */
import { parentPort } from 'node:worker_threads'
import { cutoutPng, darkCutoutPng } from './cutout.ts'

export interface CutoutRequest {
  id: number
  kind: 'cutout' | 'dark'
  data: Uint8Array
}

export interface CutoutAnswer {
  id: number
  data: Uint8Array | null
}

parentPort!.on('message', ({ id, kind, data }: CutoutRequest) => {
  let out: Buffer | null = null
  try {
    const png = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    out = kind === 'dark' ? darkCutoutPng(png) : cutoutPng(png)
  } catch {
    out = null
  }
  const answer: CutoutAnswer = { id, data: out ? new Uint8Array(out.buffer, out.byteOffset, out.byteLength) : null }
  parentPort!.postMessage(answer)
})
