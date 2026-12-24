import { byTime, clamp, createSong, createTrack, newId, songEnd, type Note, type Song, type Track } from '@shared/song'
import { engine, player } from '../audio/player'
import { api } from '../lib/api'
import { createStore } from '../lib/store'
import { toastError } from './feedback'
import { library, refreshSongs } from './library'

export interface EditorState {
  id: number | null
  title: string
  song: Song | null
  past: Song[]
  future: Song[]
  trackId: string | null
  selected: ReadonlySet<string>
}

const HISTORY_LIMIT = 200
const SAVE_DELAY = 500
const MERGE_MS = 1200
const NONE: ReadonlySet<string> = new Set()
const CLOSED: EditorState = { id: null, title: '', song: null, past: [], future: [], trackId: null, selected: NONE }

export const editor = createStore<EditorState>(CLOSED)

export const activeTrack = (state: EditorState): Track | null => state.song?.tracks.find((track) => track.id === state.trackId) ?? null

// 재생 엔진은 늘 화면과 같은 곡과 악기를 쓴다.
const syncEngine = () => engine.update(editor.get().song, library.get().instruments)
editor.subscribe(syncEngine)
library.subscribe(syncEngine)

let timer: ReturnType<typeof setTimeout> | null = null
let saving: Promise<void> = Promise.resolve()
let unsaved: { id: number; song: Song } | null = null

function save(): Promise<void> {
  if (timer) clearTimeout(timer)
  timer = null
  const job = unsaved
  unsaved = null
  if (job) saving = saving.then(() => api.saveSong(job.id, job.song)).then(refreshSongs).catch(toastError)
  return saving
}

/** 아직 저장하지 않은 내용을 바로 저장한다. */
export const flush = save

function scheduleSave(id: number, song: Song): void {
  unsaved = { id, song }
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => void save(), SAVE_DELAY)
}

let lastMerge: { key: string; time: number } | null = null

/** 곡을 바꾸고 저장한다. merge가 같으면 잇달아 바꾼 것을 실행 취소 한 번으로 묶는다. */
export function commit(change: (song: Song) => Song, merge?: string): void {
  const { id, song, past } = editor.get()
  if (id === null || !song) return
  const next = change(song)
  if (next === song) return
  const now = performance.now()
  const joined = merge !== undefined && lastMerge?.key === merge && now - lastMerge.time < MERGE_MS
  lastMerge = merge === undefined ? null : { key: merge, time: now }
  editor.set({ song: next, past: joined ? past : [...past, song].slice(-HISTORY_LIMIT), future: [] })
  scheduleSave(id, next)
}

function step(from: 'past' | 'future', to: 'past' | 'future'): void {
  const state = editor.get()
  const next = state[from].at(-1)
  if (!next || state.id === null || !state.song) return
  lastMerge = null
  const trackId = next.tracks.some((track) => track.id === state.trackId) ? state.trackId : (next.tracks[0]?.id ?? null)
  editor.set({ song: next, [from]: state[from].slice(0, -1), [to]: [...state[to], state.song], trackId })
  scheduleSave(state.id, next)
}
export const undo = () => step('past', 'future')
export const redo = () => step('future', 'past')

export async function openSong(id: number): Promise<void> {
  if (editor.get().id === id) return
  await flush()
  const { title, song } = await api.readSong(id)
  engine.stop()
  engine.seek(0)
  player.set({ loop: null, looping: false })
  engine.setListening('song')
  editor.set({ ...CLOSED, id, title, song, trackId: song.tracks[0]?.id ?? null })
}

export async function createAndOpen(title: string, song: Song): Promise<void> {
  const id = await api.createSong(title, song)
  await refreshSongs()
  await openSong(id)
}

export const newSong = () => createAndOpen('제목 없는 곡', createSong({ tracks: [createTrack({ name: '피아노' })] }))

export async function renameSong(id: number, title: string): Promise<void> {
  await api.renameSong(id, title)
  await refreshSongs()
  const saved = library.get().songs.find((item) => item.id === id)
  if (editor.get().id === id && saved) editor.set({ title: saved.title })
}

export async function deleteSong(id: number): Promise<void> {
  if (editor.get().id === id) {
    await flush()
    engine.stop()
    editor.set(CLOSED)
  }
  await api.deleteSongs([id])
  await refreshSongs()
}

// ── 트랙 ──

export function selectTrack(trackId: string): void {
  if (editor.get().trackId !== trackId) editor.set({ trackId, selected: NONE })
}

export function patchTrack(trackId: string, patch: Partial<Track>, merge?: string): void {
  commit((song) => ({ ...song, tracks: song.tracks.map((track) => (track.id === trackId ? { ...track, ...patch } : track)) }), merge)
}

export function addTrack(fields: Partial<Track>): void {
  const track = createTrack(fields)
  commit((song) => ({ ...song, tracks: [...song.tracks, track] }))
  selectTrack(track.id)
}

export function removeTrack(trackId: string): void {
  const { song } = editor.get()
  const index = song?.tracks.findIndex((track) => track.id === trackId) ?? -1
  if (!song || index === -1) return
  const rest = song.tracks.filter((track) => track.id !== trackId)
  commit(() => ({ ...song, tracks: rest }))
  if (editor.get().trackId === trackId) editor.set({ trackId: (rest[index] ?? rest.at(-1))?.id ?? null, selected: NONE })
}

export function duplicateTrack(trackId: string): void {
  const { song } = editor.get()
  const index = song?.tracks.findIndex((track) => track.id === trackId) ?? -1
  if (!song || index === -1) return
  const source = song.tracks[index]
  const copy = { ...source, id: newId(), name: `${source.name} 사본`, notes: source.notes.map((note) => ({ ...note, id: newId() })) }
  commit(() => ({ ...song, tracks: song.tracks.toSpliced(index + 1, 0, copy) }))
  selectTrack(copy.id)
}

export function moveTrack(trackId: string, to: number): void {
  commit((song) => {
    const from = song.tracks.findIndex((track) => track.id === trackId)
    const target = clamp(to > from ? to - 1 : to, 0, song.tracks.length - 1)
    if (from === -1 || from === target) return song
    return { ...song, tracks: song.tracks.toSpliced(from, 1).toSpliced(target, 0, song.tracks[from]) }
  })
}

// ── 음표 ──

export function selectNotes(ids: Iterable<string>): void {
  editor.set({ selected: new Set(ids) })
}

/** 지금 트랙의 음표를 바꾼다. */
export function commitNotes(change: (notes: Note[]) => Note[], merge?: string): void {
  const track = activeTrack(editor.get())
  if (!track) return
  const notes = change(track.notes)
  if (notes !== track.notes) patchTrack(track.id, { notes: [...notes].sort(byTime) }, merge)
}

/** 고른 음표를 바꾼다. null을 돌려주면 지운다. */
export function changeSelected(change: (note: Note) => Note | null, merge?: string): void {
  const { selected } = editor.get()
  if (!selected.size) return
  commitNotes((notes) => notes.flatMap((note) => (selected.has(note.id) ? (change(note) ?? []) : [note])), merge)
}

export function shiftSelected(ticks: number, pitches: number): void {
  const track = activeTrack(editor.get())
  const { selected } = editor.get()
  const notes = track?.notes.filter((note) => selected.has(note.id)) ?? []
  if (!notes.length) return
  // 가장자리에 닿으면 모양이 찌그러지지 않게 전체를 멈춘다.
  const tick = Math.max(ticks, -Math.min(...notes.map((note) => note.tick)))
  const pitch = clamp(pitches, -Math.min(...notes.map((note) => note.pitch)), 127 - Math.max(...notes.map((note) => note.pitch)))
  if (tick || pitch) changeSelected((note) => ({ ...note, tick: note.tick + tick, pitch: note.pitch + pitch }), 'shift')
}

let clipboard: Note[] = []

export function copySelected(): boolean {
  const { selected } = editor.get()
  const notes = activeTrack(editor.get())?.notes.filter((note) => selected.has(note.id)) ?? []
  if (!notes.length) return false
  clipboard = notes.map((note) => ({ ...note, tick: note.tick - notes[0].tick }))
  return true
}

export function pasteAt(tick: number): void {
  if (!clipboard.length || !activeTrack(editor.get())) return
  const copies = clipboard.map((note) => ({ ...note, id: newId(), tick: note.tick + Math.max(0, Math.round(tick)) }))
  commitNotes((notes) => [...notes, ...copies])
  selectNotes(copies.map((note) => note.id))
}

export function duplicateSelected(grid: number): void {
  if (!copySelected()) return
  const { selected } = editor.get()
  const notes = activeTrack(editor.get())!.notes.filter((note) => selected.has(note.id))
  const length = Math.max(...notes.map((note) => note.tick + note.duration)) - notes[0].tick
  pasteAt(notes[0].tick + Math.ceil(length / grid) * grid)
}

/** 고른 음표 가운데 그 시각에 걸친 것을 둘로 나눈다. */
export function splitSelected(at: number): void {
  const tick = Math.round(at)
  const added: string[] = []
  const { selected } = editor.get()
  commitNotes((notes) => {
    const result = notes.flatMap((note) => {
      if (!selected.has(note.id) || note.tick >= tick || note.tick + note.duration <= tick) return [note]
      const tail = { ...note, id: newId(), tick, duration: note.tick + note.duration - tick }
      added.push(tail.id)
      return [{ ...note, duration: tick - note.tick }, tail]
    })
    return added.length ? result : notes
  })
  if (added.length) selectNotes([...selected, ...added])
}

export const endOf = (song: Song | null) => (song ? songEnd(song) : 0)
