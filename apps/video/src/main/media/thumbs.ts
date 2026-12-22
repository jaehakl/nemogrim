import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createLimiter, run } from './ffmpeg'
import type { MediaInfo } from './probe'

export const THUMB_WIDTHS = [160, 320, 640]

export class Thumbnails {
  private readonly limit = createLimiter(4, 'lifo')
  private readonly running = new Map<string, Promise<Buffer | null>>()

  constructor(private readonly root: string) {}

  /** 원하는 시각의 프레임. 화면이 없는 파일이면 앨범 표지, 그것도 없으면 null. */
  get(id: number, path: string, info: MediaInfo, timeMs: number, width: number): Promise<Buffer | null> {
    const time = info.videoIndex === null ? 0 : Math.round(Math.min(Math.max(timeMs, 0), info.durationMs))
    const file = join(this.root, String(id), `${width}_${time}.webp`)
    const existing = this.running.get(file)
    if (existing) return existing
    const job = this.load(file, id, path, info, time, width).finally(() => this.running.delete(file))
    this.running.set(file, job)
    return job
  }

  private async load(
    file: string, id: number, path: string, info: MediaInfo, time: number, width: number,
  ): Promise<Buffer | null> {
    if ((await stat(file).catch(() => null))?.size) return readFile(file)
    const stream = info.videoIndex ?? info.coverIndex
    if (stream === null) return null
    const image = await this.limit(async () => {
      // 끝부분은 프레임이 없을 수 있어 조금씩 앞에서 다시 시도한다.
      for (const back of [0, 500, 3000]) {
        const seconds = Math.max(0, time - back) / 1000
        const output = await run('ffmpeg', ['-v', 'error', '-nostdin', ...(seconds ? ['-ss', seconds.toFixed(3)] : []),
          '-i', path, '-map', `0:${stream}`, '-frames:v', '1', '-vf', `scale=${width}:-2`,
          '-c:v', 'libwebp', '-q:v', '75', '-f', 'image2pipe', 'pipe:1'], { timeoutMs: 30_000 })
        if (output.length) return output
      }
      return null
    })
    if (!image) return null
    await mkdir(join(this.root, String(id)), { recursive: true })
    const temporary = `${file}.${process.pid}.tmp`
    await writeFile(temporary, image)
    await rename(temporary, file)
    return image
  }

  async clear(id: number): Promise<void> {
    await rm(join(this.root, String(id)), { recursive: true, force: true })
  }
}
