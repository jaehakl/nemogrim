import { buildScore } from '@shared/notation'
import { writeMusicXml } from '@shared/musicxml/write'
import type { Song } from '@shared/song'
import type { Request, Response } from './worker'

type Job = Request extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never

const WIDE = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]/g
/** Verovio는 한글 폭을 절반쯤으로 어림해 긴 악기 이름이 종이 밖으로 나간다. 모자란 폭을 앞쪽 빈칸으로 채운다. */
const padded = (name: string) => '\u00a0'.repeat((name.match(WIDE)?.length ?? 0) * 2) + name

/** 오선보를 그리는 Worker 하나. 화면과 PDF가 저마다 하나씩 쓴다. */
export class Engraver {
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  private readonly waiting = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>()
  private next = 1

  constructor() {
    this.worker.onmessage = ({ data }: MessageEvent<Response>) => {
      const job = this.waiting.get(data.id)
      this.waiting.delete(data.id)
      if ('error' in data) job?.reject(new Error(data.error))
      else job?.resolve(data.value as never)
    }
    this.worker.onerror = (event) => {
      for (const job of this.waiting.values()) job.reject(new Error(event.message || '악보 엔진이 멈췄습니다'))
      this.waiting.clear()
    }
  }

  private ask<T>(job: Job): Promise<T> {
    const id = this.next++
    return new Promise<T>((resolve, reject) => {
      this.waiting.set(id, { resolve, reject })
      this.worker.postMessage({ ...job, id })
    })
  }

  /** 쪽 수를 돌려준다. end는 악보를 끝낼 자리 */
  load(song: Song, title: string, end: number, landscape = false): Promise<number> {
    const drums = buildScore(song, end).parts.flatMap((part) => part.staves.map(() => part.track.drums))
    return this.ask({ type: 'load', xml: writeMusicXml({ ...song, tracks: song.tracks.map((track) => ({ ...track, name: padded(track.name) })) }, title, end), drums, landscape })
  }

  /** 1부터 */
  page(page: number): Promise<string> {
    return this.ask({ type: 'page', page })
  }

  close(): void {
    this.worker.terminate()
    for (const job of this.waiting.values()) job.reject(new Error('취소되었습니다'))
  }
}
