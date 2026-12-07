import { describe, expect, it } from 'vitest'
import { cutoutPng, darkCutoutPng, encodePng } from './cutout.ts'
import { cutoutOffThread, darkCutoutOffThread, MAX_WAITING } from './cutoutJobs.ts'

/** A w × h illustration: white paper with a dark square in the middle, as a PNG file. */
function drawing(w: number, h: number) {
  const rgba = new Uint8Array(w * h * 4).fill(255)
  const [x0, x1, y0, y1] = [w / 4, (3 * w) / 4, h / 4, (3 * h) / 4]
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([20, 30, 40, 255], (y * w + x) * 4)
  return encodePng({ width: w, height: h, rgba })
}

describe('cut-outs off the main thread', () => {
  it('makes the same cut-out and dark variant as on the main thread', async () => {
    const png = drawing(40, 40)
    const cut = await cutoutOffThread(png)
    expect(cut).toEqual(cutoutPng(png))
    expect(await darkCutoutOffThread(cut!)).toEqual(darkCutoutPng(cut!))
    expect(await cutoutOffThread(Buffer.from('not a picture'))).toBeNull()
  })

  it('leaves the main thread free while a large picture is cut out', async () => {
    const png = drawing(2000, 2000)
    const started = Date.now()
    const job = cutoutOffThread(png)
    // a timer on the main thread fires on time while the thread works
    const waited = await new Promise<number>((resolve) => {
      const at = Date.now()
      setTimeout(() => resolve(Date.now() - at), 5)
    })
    expect(waited).toBeLessThan(100)
    const cut = await job
    expect(cut).not.toBeNull()
    expect(Date.now() - started).toBeGreaterThan(waited)
  })

  it('lets only a few wait: beyond them a picture goes without its cut-out at once, unless the caller waits in any case', async () => {
    const png = drawing(600, 600)
    // one at work and MAX_WAITING in line; the next is turned away, one that waits in any case is not
    const queued = Array.from({ length: MAX_WAITING + 1 }, () => cutoutOffThread(png))
    expect(await cutoutOffThread(png)).toBeNull()
    const patient = cutoutOffThread(png, { wait: true })
    for (const cut of await Promise.all(queued)) expect(cut).not.toBeNull()
    expect(await patient).not.toBeNull()
    // once the line is short again, uploads get their cut-outs as before
    expect(await cutoutOffThread(png)).not.toBeNull()
  })
})
