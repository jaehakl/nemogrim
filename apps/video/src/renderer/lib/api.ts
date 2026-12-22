import type { Api } from '@shared/ipc'
import type { Video } from '@shared/types'

declare global {
  interface Window {
    api: Api
  }
}

export const api = window.api

let base = ''

export function setMediaBase(value: string): void {
  base = value
}

export const rawUrl = (videoId: number) => `${base}/raw/${videoId}`

export const liveUrl = (videoId: number, startMs: number, audioIndex: number | null) =>
  `${base}/live/${videoId}?t=${Math.round(startMs)}${audioIndex === null ? '' : `&a=${audioIndex}`}`

/** v는 파일이 바뀌었을 때 브라우저 캐시를 피하기 위한 값이다. */
export const thumbUrl = (video: Pick<Video, 'id' | 'modifiedAt'>, timeMs: number, width: 160 | 320 | 640) =>
  `${base}/thumb/${video.id}?t=${Math.round(timeMs)}&w=${width}&v=${video.modifiedAt}`

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
