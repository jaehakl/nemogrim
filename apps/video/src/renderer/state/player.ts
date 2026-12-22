import { useSyncExternalStore } from 'react'
import { insertClips, nearestBoundary, newClip, startOf } from '@shared/timeline'
import type { Clip, ItemType, Video } from '@shared/types'
import { api } from '../lib/api'
import { readPreference, writePreference } from '../lib/preferences'
import { createStore } from '../lib/store'
import { SequenceEngine, type EngineState, type Segment } from '../player/engine'
import { closeEdit, clipsOf, commitClips, editor, openEdit, playheadOf, pruneEditor, selectClips, setPlayhead } from './editor'
import { attempt, toast, toastError } from './feedback'
import { library, refreshLibrary } from './library'

export interface Target {
  type: ItemType
  id: number
}

export type RepeatMode = 'off' | 'one' | 'all' | 'section'

export interface Marks {
  inMs: number | null
  outMs: number | null
}

export interface PlayerState {
  target: Target | null
  marks: Marks
  repeat: RepeatMode
  shuffle: boolean
  audioIndex: number | null
  mini: boolean
  fullscreen: boolean
}

const NO_MARKS: Marks = { inMs: null, outMs: null }

export const player = createStore<PlayerState>({
  target: null, marks: NO_MARKS, repeat: readPreference<RepeatMode>('repeat', 'off'),
  shuffle: readPreference('shuffle', false), audioIndex: null, mini: false, fullscreen: false,
})

function createVideoElement(): HTMLVideoElement {
  const element = document.createElement('video')
  element.className = 'stage__video'
  element.disablePictureInPicture = true
  return element
}

export const videoElements = [createVideoElement(), createVideoElement()] as const
export const engine = new SequenceEngine(videoElements[0], videoElements[1])
engine.setVolume(readPreference('volume', 1))
engine.setMuted(readPreference('muted', false))

export function useEngine<R>(selector: (state: EngineState) => R): R {
  return useSyncExternalStore(engine.subscribe, () => selector(engine.getState()))
}

// ---- 재생 대상 ----

export function segmentsOf(target: Target | null): Segment[] {
  if (!target) return []
  const { videoById, favoriteById } = library.get()
  if (target.type === 'video') {
    const video = videoById.get(target.id)
    return video?.durationMs ? [{ id: 'video', video, inMs: 0, outMs: video.durationMs }] : []
  }
  if (target.type === 'favorite') {
    const favorite = favoriteById.get(target.id)
    const video = favorite && videoById.get(favorite.videoId)
    return favorite && video ? [{ id: 'favorite', video, inMs: favorite.startMs, outMs: favorite.endMs }] : []
  }
  return clipsOf(editor.get(), target.id).flatMap((clip) => {
    const video = videoById.get(clip.videoId)
    return video ? [{ id: clip.id, video, inMs: clip.inMs, outMs: clip.outMs }] : []
  })
}

const signature = (segments: Segment[]) =>
  segments.map((item) => `${item.id}:${item.video.id}:${item.inMs}:${item.outMs}:${item.video.modifiedAt}:${item.video.path}`).join('|')

let loadedSignature = ''

function savePosition(): void {
  const { target } = player.get()
  if (target?.type !== 'video') return
  const { timeMs, durationMs } = engine.getState()
  if (!durationMs) return
  // 거의 끝까지 봤으면 다음에는 처음부터 시작한다.
  attempt(() => api.savePosition(target.id, timeMs > durationMs * 0.97 ? 0 : timeMs))
}

/** 저장된 위치는 재생 중 목록에 반영하지 않으므로 여기서 따로 기억한다. */
const positions = new Map<number, number>()

export interface OpenOptions {
  autoplay?: boolean
  startMs?: number
}

export function openTarget(target: Target, options: OpenOptions = {}): void {
  const { videoById, favoriteById, editById } = library.get()
  const exists = { video: videoById, favorite: favoriteById, edit: editById }[target.type].has(target.id)
  if (!exists) return
  savePosition()
  if (target.type === 'edit') openEdit(editById.get(target.id)!)

  let startMs = options.startMs
  if (startMs === undefined && target.type === 'video') {
    const video = videoById.get(target.id)!
    const last = positions.get(target.id) ?? video.lastPositionMs
    if (video.durationMs && last > 5000 && last < video.durationMs * 0.97) {
      startMs = last
      toast('이전에 보던 곳부터 이어서 재생합니다', { action: { label: '처음부터', run: () => engine.seek(0) } })
    }
  }
  player.set({ target, marks: NO_MARKS, audioIndex: null })
  if (player.get().repeat === 'section') setRepeat('off')
  engine.setAudioTrack(null)
  const segments = segmentsOf(target)
  loadedSignature = signature(segments)
  engine.setSequence(segments, { startMs: startMs ?? 0, autoplay: options.autoplay ?? true })
  if (target.type === 'video' && segments.length) attempt(() => api.markPlayed(target.id))
}

/** 목록이나 클립이 바뀌었을 때 재생 위치를 유지한 채 다시 맞춘다. */
function syncSequence(): void {
  const { target } = player.get()
  if (!target) return
  const segments = segmentsOf(target)
  const next = signature(segments)
  if (next === loadedSignature) return
  loadedSignature = next
  engine.setSequence(segments)
}

export function closeTarget(): void {
  player.set({ target: null, marks: NO_MARKS })
  loadedSignature = ''
  engine.setSequence([], { autoplay: false })
}

library.subscribe(() => {
  const { videoById, favoriteById, editById } = library.get()
  pruneEditor(videoById, editById)
  const { target } = player.get()
  if (!target) return
  const map = { video: videoById, favorite: favoriteById, edit: editById }[target.type]
  if (map.has(target.id)) syncSequence()
  else closeTarget()
})
editor.subscribe(syncSequence)

// ---- 재생 위치 기록 ----

let lastSaved = 0
let wasPlaying = false
engine.subscribe(() => {
  const { target } = player.get()
  const { playing, timeMs } = engine.getState()
  if (target?.type === 'edit') setPlayhead(target.id, timeMs)
  if (target?.type === 'video') positions.set(target.id, timeMs)
  if ((wasPlaying && !playing) || (playing && Date.now() - lastSaved > 5000)) {
    lastSaved = Date.now()
    savePosition()
  }
  wasPlaying = playing
})
window.addEventListener('pagehide', savePosition)

engine.onFallback = (video: Video) => {
  attempt(() => api.requireTranscode(video.id))
}

let volumeKey = ''
engine.subscribe(() => {
  const { volume, muted } = engine.getState()
  if (`${volume}${muted}` === volumeKey) return
  volumeKey = `${volume}${muted}`
  writePreference('volume', volume)
  writePreference('muted', muted)
})

// ---- 이전/다음, 반복 ----

/** 왼쪽 목록에 지금 보이는 순서 */
let playlist: Target[] = []
export const setPlaylist = (targets: Target[]) => {
  playlist = targets
}

export function playNeighbor(step: 1 | -1, wrap = true): boolean {
  const { target, shuffle } = player.get()
  if (!playlist.length) return false
  const index = playlist.findIndex((item) => item.type === target?.type && item.id === target.id)
  let next = index + step
  if (shuffle && playlist.length > 1) {
    do next = Math.floor(Math.random() * playlist.length)
    while (next === index)
  } else if (next < 0 || next >= playlist.length) {
    if (!wrap) return false
    next = (next + playlist.length) % playlist.length
  }
  openTarget(playlist[next])
  return true
}

engine.onEnded = () => {
  const { repeat, target } = player.get()
  if (target?.type === 'video') positions.set(target.id, 0)
  if (repeat === 'one') {
    engine.seek(0)
    engine.play()
  } else if (repeat === 'all') {
    playNeighbor(1)
  }
}

export function setRepeat(repeat: RepeatMode): void {
  player.set({ repeat })
  if (repeat !== 'section') writePreference('repeat', repeat)
  updateLoop()
}

export function cycleRepeat(): RepeatMode {
  const { repeat } = player.get()
  const modes: RepeatMode[] = markedRange() ? ['off', 'one', 'all', 'section'] : ['off', 'one', 'all']
  const next = modes[(modes.indexOf(repeat) + 1) % modes.length]
  setRepeat(next)
  return next
}

export function toggleShuffle(): void {
  const shuffle = !player.get().shuffle
  player.set({ shuffle })
  writePreference('shuffle', shuffle)
}

// ---- 구간 지정 ----

export function markedRange(): { startMs: number; endMs: number } | null {
  const { inMs, outMs } = player.get().marks
  if (inMs === null && outMs === null) return null
  const startMs = inMs ?? 0
  const endMs = outMs ?? engine.getState().durationMs
  return endMs - startMs >= 100 ? { startMs, endMs } : null
}

function updateLoop(): void {
  const { repeat } = player.get()
  const range = markedRange()
  if (repeat === 'section' && !range) setRepeat('off')
  else engine.setLoop(repeat === 'section' ? range : null)
}

export function setMark(edge: 'in' | 'out', timeMs = engine.getState().timeMs): void {
  const { marks } = player.get()
  const time = Math.round(timeMs)
  // 순서가 뒤집히면 반대쪽 표시는 의미가 없으므로 지운다.
  player.set({
    marks: edge === 'in'
      ? { inMs: time, outMs: marks.outMs !== null && marks.outMs > time ? marks.outMs : null }
      : { inMs: marks.inMs !== null && marks.inMs < time ? marks.inMs : null, outMs: time },
  })
  updateLoop()
}

export function clearMarks(): void {
  player.set({ marks: NO_MARKS })
  updateLoop()
}

/** 지정한 구간(없으면 전체)을 원본 기준 구간으로 바꾼다. 편집본에서는 여러 개가 될 수 있다. */
export function selectedSourceRanges(): { video: Video; inMs: number; outMs: number }[] {
  const segments = segmentsOf(player.get().target)
  const range = markedRange() ?? { startMs: 0, endMs: engine.getState().durationMs }
  let start = 0
  return segments.flatMap((segment) => {
    const from = Math.max(range.startMs - start, 0)
    const to = Math.min(range.endMs - start, segment.outMs - segment.inMs)
    start += segment.outMs - segment.inMs
    return to - from >= 1
      ? [{ video: segment.video, inMs: Math.round(segment.inMs + from), outMs: Math.round(segment.inMs + to) }]
      : []
  })
}

// ---- 편집본에 넣기 ----

export function clipsFromItems(type: ItemType, ids: number[]): Clip[] {
  const { videoById, favoriteById, editById } = library.get()
  return ids.flatMap((id): Clip[] => {
    if (type === 'video') {
      const video = videoById.get(id)
      return video?.durationMs ? [newClip(id, 0, video.durationMs)] : []
    }
    if (type === 'favorite') {
      const favorite = favoriteById.get(id)
      return favorite ? [newClip(favorite.videoId, favorite.startMs, favorite.endMs)] : []
    }
    return (editById.get(id)?.clips ?? []).map((clip) => newClip(clip.videoId, clip.inMs, clip.outMs))
  })
}

export async function createEditWith(clips: Clip[], title?: string): Promise<number> {
  const edit = await api.createEdit({ title, clips })
  await refreshLibrary()
  openEdit(edit)
  setPlayhead(edit.id, Infinity)
  return edit.id
}

/** 열려 있는 편집본의 재생헤드 근처 경계(또는 지정 위치)에 넣는다. 열린 편집본이 없으면 새로 만든다. */
export async function addToEdit(clips: Clip[], index?: number): Promise<void> {
  if (!clips.length) return
  const { editId } = editor.get()
  if (editId === null) {
    const id = await createEditWith(clips)
    toast(`"${library.get().editById.get(id)?.title}"을(를) 만들고 클립을 넣었습니다`)
    return
  }
  const current = clipsOf(editor.get(), editId)
  // 재생헤드가 맨 앞이면(방금 연 편집본) 위치를 정하지 않은 것으로 보고 끝에 붙인다.
  const at = index ?? (playheadOf(editId) ? nearestBoundary(current, Math.min(playheadOf(editId), Number.MAX_SAFE_INTEGER)) : current.length)
  const next = insertClips(current, at, clips)
  const end = startOf(next, at + clips.length)
  commitClips(next)
  selectClips(clips.map((clip) => clip.id))
  // 이어서 추가하면 방금 넣은 클립 뒤에 붙는다.
  setPlayhead(editId, end)
  const { target } = player.get()
  if (target?.type === 'edit' && target.id === editId) engine.seek(end)
  toast(clips.length > 1 ? `클립 ${clips.length}개를 넣었습니다` : '클립을 넣었습니다')
}

export function closeTimeline(): void {
  if (player.get().target?.type === 'edit') engine.pause()
  closeEdit()
}

export function setMini(on: boolean): void {
  player.set({ mini: on })
  api.setMiniWindow(on).catch(toastError)
}

export function setFullscreen(on: boolean): void {
  if (player.get().mini) setMini(false)
  api.setFullscreen(on).catch(toastError)
}
