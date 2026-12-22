import { decodeSubtitle, parseSubtitle, type Cue } from '@shared/subtitles'
import type { SubtitleData, SubtitleSource } from '@shared/types'
import { api } from '../lib/api'
import { readPreference, writePreference } from '../lib/preferences'
import { createStore } from '../lib/store'
import { toast } from '../state/feedback'
import { engine } from '../state/player'

export interface SubtitleState {
  videoId: number | null
  sources: SubtitleSource[]
  /** 선택한 자막의 key. 직접 불러온 파일은 'manual', 끄면 null. */
  selected: string | null
  label: string
  cues: Cue[]
  offsetMs: number
  scale: number
  enabled: boolean
}

export const subtitles = createStore<SubtitleState>({
  videoId: null, sources: [], selected: null, label: '', cues: [], offsetMs: 0,
  scale: readPreference('subtitleScale', 1), enabled: readPreference('subtitleEnabled', true),
})

function apply(key: string, data: SubtitleData): void {
  const cues = parseSubtitle(decodeSubtitle(data.bytes), data.format)
  if (!cues.length) throw new Error('자막 내용을 읽지 못했습니다')
  subtitles.set({ selected: key, label: data.label, cues, enabled: true })
}

/** 재생 중인 원본이 바뀌면 옆에 있는 자막 파일을 찾아 자동으로 켠다. */
export async function followVideo(videoId: number | null): Promise<void> {
  if (subtitles.get().videoId === videoId) return
  subtitles.set({ videoId, sources: [], selected: null, label: '', cues: [], offsetMs: 0 })
  if (videoId === null) return
  const sources = await api.listSubtitles(videoId)
  if (subtitles.get().videoId !== videoId) return
  subtitles.set({ sources })
  // 내장 자막은 파일 전체를 읽어야 해서 직접 고를 때만 불러온다.
  const file = sources.find((source) => source.key.startsWith('file:'))
  if (file && readPreference('subtitleEnabled', true)) await selectSubtitle(file.key)
}

export async function selectSubtitle(key: string): Promise<void> {
  const { videoId } = subtitles.get()
  if (videoId === null) return
  if (key.startsWith('track:')) toast('내장 자막을 읽는 중입니다. 큰 파일은 시간이 걸릴 수 있습니다.')
  const data = await api.readSubtitle(videoId, key)
  if (subtitles.get().videoId === videoId) apply(key, data)
}

export function setSubtitlesEnabled(enabled: boolean): void {
  subtitles.set({ enabled })
  writePreference('subtitleEnabled', enabled)
}

function applyManual(data: SubtitleData): void {
  subtitles.set({ videoId: engine.source()?.segment.video.id ?? null })
  apply('manual', data)
  toast(`자막 "${data.label}"을(를) 켰습니다`)
}

export async function loadSubtitleFile(path: string): Promise<void> {
  applyManual(await api.readSubtitleFile(path))
}

export async function pickSubtitleFile(): Promise<void> {
  const data = await api.pickSubtitle()
  if (data) applyManual(data)
}

export function shiftSubtitles(deltaMs: number): void {
  const offsetMs = subtitles.get().offsetMs + deltaMs
  subtitles.set({ offsetMs })
  toast(`자막 싱크 ${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}초`)
}

export function scaleSubtitles(step: number): void {
  const scale = Math.min(2.5, Math.max(0.5, Math.round((subtitles.get().scale + step) * 10) / 10))
  subtitles.set({ scale })
  writePreference('subtitleScale', scale)
}
