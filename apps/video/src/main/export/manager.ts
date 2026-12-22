import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Edit, ExportJob, ExportOptions } from '@shared/types'
import type { LibraryStore } from '../library/store'
import { detectEncoder } from '../media/encoder'
import { CancelledError, createLimiter, run } from '../media/ffmpeg'
import { clipArgs, concatArgs, frameCounts, outputSpec } from './plan'

/** 이어붙이기 단계가 전체 진행률에서 차지하는 비율 */
const CONCAT_SHARE = 0.05

function progressReader(onSeconds: (seconds: number) => void) {
  return (text: string) => {
    for (const match of text.matchAll(/out_time_us=(\d+)/g)) onSeconds(Number(match[1]) / 1_000_000)
  }
}

export class ExportManager {
  private readonly jobs = new Map<string, { job: ExportJob; controller: AbortController }>()
  private readonly running = new Set<Promise<void>>()
  private readonly limit = createLimiter(1)

  constructor(
    private readonly store: LibraryStore,
    private readonly tempRoot: string,
    private readonly notify: (job: ExportJob) => void,
  ) {}

  /** 비정상 종료로 남은 임시 파일을 지운다. */
  async cleanLeftovers(): Promise<void> {
    await rm(this.tempRoot, { recursive: true, force: true })
  }

  start(edit: Edit, options: ExportOptions, outputPath: string): ExportJob {
    if (!edit.clips.length) throw new Error('내보낼 클립이 없습니다')
    const job: ExportJob = {
      id: randomUUID(), editId: edit.id, title: edit.title, outputPath, state: 'running', progress: 0, error: null,
    }
    const controller = new AbortController()
    this.jobs.set(job.id, { job, controller })
    const task = this.limit(() => this.execute(job, edit, options, controller.signal))
    this.running.add(task)
    void task.finally(() => this.running.delete(task))
    return { ...job }
  }

  cancel(id: string): void {
    this.jobs.get(id)?.controller.abort()
  }

  /** 모두 중단하고 임시 파일 정리가 끝날 때까지 기다린다. */
  async shutdown(): Promise<void> {
    for (const { controller } of this.jobs.values()) controller.abort()
    await Promise.all(this.running)
  }

  hasRunning(): boolean {
    return this.running.size > 0
  }

  outputOf(id: string): string {
    const entry = this.jobs.get(id)
    if (!entry) throw new Error('내보내기 작업을 찾을 수 없습니다')
    return entry.job.outputPath
  }

  private async execute(job: ExportJob, edit: Edit, options: ExportOptions, signal: AbortSignal): Promise<void> {
    const directory = join(this.tempRoot, job.id)
    // 완성되기 전에는 다른 이름으로 써서, 실패해도 기존 파일이 망가지지 않게 한다.
    const partial = `${job.outputPath}.${job.id.slice(0, 8)}.part`
    const report = (progress: number) => {
      const next = Math.min(progress, 0.999)
      if (next - job.progress < 0.002) return
      job.progress = next
      this.notify({ ...job })
    }
    try {
      if (signal.aborted) throw new CancelledError()
      await mkdir(directory, { recursive: true })
      const sources = edit.clips.map((clip) => {
        const video = this.store.video(clip.videoId)
        const info = this.store.media(clip.videoId)
        if (!info) throw new Error(`분석되지 않은 영상입니다: ${video.title}`)
        return { video, path: video.path, info }
      })
      const encoder = await detectEncoder()
      const spec = outputSpec(sources.map((source) => source.video), options)
      const frames = frameCounts(edit.clips, spec.rate)
      const totalFrames = frames.reduce((sum, count) => sum + count, 0)
      if (!totalFrames) throw new Error('편집 영상이 너무 짧습니다')
      const secondsPerFrame = spec.rate.den / spec.rate.num

      const parts: string[] = []
      let doneFrames = 0
      for (const [index, clip] of edit.clips.entries()) {
        const count = frames[index]
        if (!count) continue
        const part = `${String(index).padStart(5, '0')}.mov`
        await run('ffmpeg',
          clipArgs(sources[index], clip, count, spec, encoder, options.quality, join(directory, part)), {
            signal,
            onStdout: progressReader((seconds) => {
              const current = doneFrames + Math.min(seconds / secondsPerFrame, count)
              report((current / totalFrames) * (1 - CONCAT_SHARE))
            }),
          }).catch((error: unknown) => {
          if (error instanceof CancelledError) throw error
          throw new Error(`${index + 1}번째 클립(${sources[index].video.title}): ${(error as Error).message}`)
        })
        doneFrames += count
        parts.push(part)
      }

      const list = join(directory, 'list.txt')
      await writeFile(list, parts.map((part) => `file '${part}'`).join('\n'))
      await run('ffmpeg', concatArgs(list, partial), {
        signal,
        onStdout: progressReader((seconds) =>
          report(1 - CONCAT_SHARE + CONCAT_SHARE * (seconds / (totalFrames * secondsPerFrame)))),
      })
      await rename(partial, job.outputPath)
      Object.assign(job, { state: 'done', progress: 1 })
    } catch (error) {
      if (error instanceof CancelledError) job.state = 'cancelled'
      else Object.assign(job, { state: 'failed', error: error instanceof Error ? error.message : String(error) })
    } finally {
      await rm(partial, { force: true }).catch(() => undefined)
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      this.notify({ ...job })
    }
  }
}
