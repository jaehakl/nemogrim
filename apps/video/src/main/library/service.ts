import { access } from 'node:fs/promises'
import type { ImportResult } from '@shared/types'
import { createLimiter } from '../media/ffmpeg'
import { probe } from '../media/probe'
import type { Thumbnails } from '../media/thumbs'
import { describeFile, scanPaths } from './scan'
import type { LibraryStore, NewVideo } from './store'

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** 파일 등록과 백그라운드 분석. */
export class LibraryService {
  private readonly limit = createLimiter(3)
  private readonly queued = new Set<number>()
  private stopped = false

  constructor(
    private readonly store: LibraryStore,
    private readonly thumbs: Thumbnails,
    private readonly changed: () => void,
  ) {}

  async addPaths(paths: string[]): Promise<ImportResult> {
    const scan = await scanPaths(paths)
    const failures = [...scan.failures]
    const inputs: NewVideo[] = []
    let duplicates = 0
    let added = 0
    for (const path of scan.media) {
      try {
        inputs.push(await describeFile(path))
      } catch (error) {
        failures.push(`${path}: ${errorText(error)}`)
      }
    }
    const ids = this.store.addVideos(inputs)
    duplicates += inputs.length - ids.length
    added += ids.length
    // 확장자로 알 수 없는 파일은 먼저 분석해 보고 미디어일 때만 등록한다.
    for (const path of scan.unknown) {
      try {
        const input = await describeFile(path)
        const id = this.store.hasPathKey(input.pathKey) ? null : this.store.addVideo(input, await probe(path))
        if (id === null) duplicates += 1
        else added += 1
      } catch (error) {
        failures.push(`${path}: ${errorText(error)}`)
      }
    }
    this.analyze(ids)
    this.changed()
    return { added, duplicates, failures }
  }

  analyze(ids: number[]): void {
    for (const id of ids) {
      if (this.queued.has(id)) continue
      this.queued.add(id)
      void this.limit(async () => {
        if (this.stopped) return
        try {
          this.store.setMedia(id, await probe(this.store.video(id).path))
        } catch (error) {
          if (!this.stopped) this.store.setFailed(id, errorText(error))
        } finally {
          this.queued.delete(id)
        }
        if (!this.stopped) this.changed()
      })
    }
  }

  resume(): void {
    this.analyze(this.store.pendingVideoIds())
  }

  stop(): void {
    this.stopped = true
  }

  async relink(id: number, path: string): Promise<void> {
    const input = await describeFile(path)
    await probe(path)
    this.store.relink(id, input)
    await this.thumbs.clear(id)
    this.analyze([id])
    this.changed()
  }

  /** 이동되거나 지워진 파일을 찾는다. 느린 드라이브가 있어도 앱을 막지 않는다. */
  async checkMissing(): Promise<void> {
    const limit = createLimiter(16)
    let different = false
    await Promise.all(this.store.videoPaths().map(({ id, path }) => limit(async () => {
      const missing = await access(path).then(() => false, () => true)
      if (missing === this.store.missing.has(id)) return
      different = true
      if (missing) this.store.missing.add(id)
      else this.store.missing.delete(id)
    })))
    if (different && !this.stopped) this.changed()
  }
}
