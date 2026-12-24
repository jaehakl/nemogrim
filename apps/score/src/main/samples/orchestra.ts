import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setImmediate as breathe } from 'node:timers/promises'
import type { Instrument, Region } from '@shared/instrument'
import { ORCHESTRA, ORCHESTRA_ITEMS, type OrchestraItem } from '@shared/orchestra'
import { findLoop } from '@shared/pitch'
import { parseSfz, type SfzInstrument } from '@shared/sfz'
import type { OrchestraState } from '@shared/types'
import { readWav, toMono } from '@shared/wav'
import { download } from '../download'
import type { Store } from '../library/store'
import { createLimiter } from '../media/ffmpeg'

interface Blob {
  path: string
  sha: string
  size: number
}

const IDLE: OrchestraState = { status: 'idle', phase: null, done: 0, total: 0, error: null }

/** git이 파일에 붙이는 해시와 같은 값 */
const blobHash = (data: Uint8Array) => createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex')

/** 기본 관현악 샘플을 받아 악기로 등록한다. 받은 파일은 남으므로 멈췄다가 이어서 받을 수 있다. */
export class Orchestra {
  state: OrchestraState
  private stop: AbortController | null = null

  constructor(
    private readonly folder: string,
    private readonly store: Store,
    private readonly notify: (state: OrchestraState) => void,
    private readonly base = process.env.NEMOGRIM_SCORE_SAMPLES_URL,
  ) {
    const installed = store.instruments().some((item) => item.source === ORCHESTRA.source)
    this.state = { ...IDLE, status: installed ? 'installed' : 'idle' }
  }

  private update(patch: Partial<OrchestraState>): void {
    this.state = { ...this.state, ...patch }
    this.notify(this.state)
  }

  private async tree(signal: AbortSignal): Promise<Map<string, Blob>> {
    const url = this.base ? `${this.base}/tree.json` : `https://api.github.com/repos/${ORCHESTRA.repository}/git/trees/${ORCHESTRA.commit}?recursive=1`
    const { tree } = JSON.parse((await download(url, signal)).toString()) as { tree: (Blob & { type: string })[] }
    return new Map(tree.filter((item) => item.type === 'blob').map((item) => [item.path, item]))
  }

  private async fetch(blob: Blob, signal: AbortSignal): Promise<void> {
    const path = join(this.folder, blob.path)
    // 완전히 받은 파일만 이 이름을 가지므로 크기만 봐도 된다.
    if ((await stat(path).catch(() => null))?.size === blob.size) return
    const root = this.base ?? `https://raw.githubusercontent.com/${ORCHESTRA.repository}/${ORCHESTRA.commit}`
    const data = await download(`${root}/${blob.path.split('/').map(encodeURIComponent).join('/')}`, signal)
    if (blobHash(data) !== blob.sha) throw new Error(`받은 파일이 올바르지 않습니다: ${blob.path}`)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(`${path}.part`, data)
    await rename(`${path}.part`, path)
  }

  async install(): Promise<void> {
    if (this.stop) return
    const before = this.state.status
    this.stop = new AbortController()
    const { signal } = this.stop
    this.update({ ...IDLE, status: 'running', phase: 'list' })
    try {
      const tree = await this.tree(signal)
      const names = [...new Set(ORCHESTRA_ITEMS.flatMap((item) => item.parts.map((part) => part.sfz)))]
      const limit = createLimiter(8)
      const parsed = new Map(await Promise.all(names.map((name) => limit(async () => {
        const blob = tree.get(`${name}.sfz`)
        if (!blob) throw new Error(`목록에 없는 악기입니다: ${name}`)
        await this.fetch(blob, signal)
        return [name, parseSfz(await readFile(join(this.folder, blob.path), 'utf8'))] as const
      }))))

      const blobs = [...new Set([...parsed.values()].flatMap((item) => item.regions.map((region) => region.file)))].map((file) => {
        const blob = tree.get(file)
        if (!blob) throw new Error(`목록에 없는 샘플입니다: ${file}`)
        return blob
      })
      this.update({ phase: 'download', done: 0, total: blobs.reduce((sum, blob) => sum + blob.size, 0) })
      let received = 0
      let shown = 0
      await Promise.all(blobs.map((blob) => limit(async () => {
        signal.throwIfAborted()
        await this.fetch(blob, signal)
        received += blob.size
        if (received - shown < 3_000_000) return
        shown = received
        this.update({ done: received })
      })))

      this.store.replaceSource(ORCHESTRA.source, await this.prepare(parsed, signal))
      this.update({ ...IDLE, status: 'installed' })
    } catch (error) {
      const cancelled = signal.aborted && (error as Error).name === 'AbortError'
      this.stop.abort()
      this.update({ ...IDLE, status: before === 'installed' ? 'installed' : 'idle', error: cancelled ? null : `기본 악기를 받지 못했습니다. ${(error as Error).message}` })
    } finally {
      this.stop = null
    }
  }

  private async prepare(parsed: Map<string, SfzInstrument>, signal: AbortSignal): Promise<Omit<Instrument, 'id' | 'source'>[]> {
    const partsOf = (item: OrchestraItem) => item.parts.map((part) => {
      const source = parsed.get(part.sfz)!
      const low = part.low ?? 0
      const high = part.high ?? 127
      const regions = source.regions.filter((region) => region.high >= low && region.low <= high)
      return { ...source, regions: regions.map((region) => ({ ...region, low: Math.max(low, region.low), high: Math.min(high, region.high) })) }
    })
    const files = [...new Set(ORCHESTRA_ITEMS.filter((item) => item.sustained).flatMap(partsOf).flatMap((part) => part.regions.map((region) => region.file)))]
    const loops = new Map<string, Region['loop']>()
    this.update({ phase: 'prepare', done: 0, total: files.length })
    for (const [index, file] of files.entries()) {
      signal.throwIfAborted()
      const pcm = readWav(await readFile(join(this.folder, file)))
      loops.set(file, findLoop(toMono(pcm), pcm.rate))
      if (index % 10 === 9) this.update({ done: index + 1 })
      await breathe()
    }
    return ORCHESTRA_ITEMS.map((item) => {
      const parts = partsOf(item)
      return {
        name: item.name, program: item.program, drums: item.drums ?? false, folder: ORCHESTRA.source,
        attack: parts[0].attack, release: Math.min(parts[0].release, item.oneShot ? 3 : 1), gain: 0, oneShot: item.oneShot ?? false,
        regions: parts.flatMap((part) => part.regions).map((region) => ({
          ...region,
          root: region.root + (item.transpose ?? 0), low: region.low + (item.transpose ?? 0), high: Math.min(127, region.high + (item.transpose ?? 0)),
          cents: item.cents?.[region.root] ?? region.cents,
          loop: item.sustained ? (loops.get(region.file) ?? null) : null,
        })),
      }
    })
  }

  cancel(): void {
    this.stop?.abort()
  }

  async remove(): Promise<void> {
    if (this.stop) throw new Error('받는 중에는 지울 수 없습니다')
    this.store.deleteSource(ORCHESTRA.source)
    await rm(this.folder, { recursive: true, force: true })
    this.update(IDLE)
  }
}
