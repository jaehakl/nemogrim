import { api } from '../lib/api'
import { attempt, confirmAction, promptText, toast, toastError, working } from '../state/feedback'
import { library, refreshLibrary } from '../state/library'
import { windows } from '../state/player'
import { show, ui } from './state'

export function undo(): void {
  if (!library.get().undo) return
  attempt(async () => {
    const label = await working(api.undo)
    toast(`되돌렸습니다: ${label}`)
  })
}

/** 계정 편집을 실행하고, 되돌리기 단추가 있는 알림을 띄운다. */
export function edit<T>(action: () => Promise<T>, done: (value: T) => string | null): void {
  working(async () => {
    const value = await action()
    // 결과를 알리기 전에 새 목록을 받아 옛 내용이 잠깐 보이지 않게 한다.
    await refreshLibrary()
    return value
  }).then((value) => {
    const message = done(value)
    if (message) toast(message, { action: { label: '실행 취소', run: undo } })
  }, toastError)
}

export function addTracks(playlistId: string, trackIds: string[], allowDuplicates = false): void {
  const title = library.get().playlistById.get(playlistId)?.title ?? '재생목록'
  edit(() => api.addToPlaylist(playlistId, trackIds, allowDuplicates), (added) => {
    if (added) return `"${title}"에 ${added}곡 추가${added < trackIds.length ? ` · ${trackIds.length - added}곡은 이미 있음` : ''}`
    toast(`"${title}"에 이미 있는 곡입니다`)
    return null
  })
}

export function moveTracks(from: string, setIds: string[], to: string): void {
  if (from === to) return
  edit(() => api.transfer(from, setIds, to), () => `${setIds.length}곡을 "${library.get().playlistById.get(to)?.title}"(으)로 옮겼습니다`)
}

export function removeTracks(playlistId: string, setIds: string[]): void {
  if (setIds.length) edit(() => api.removeFromPlaylist(playlistId, setIds), () => `${setIds.length}곡 삭제`)
}

export async function newPlaylist(trackIds: string[] = [], title = ''): Promise<void> {
  const name = await promptText({ title: '새 재생목록', label: '제목 (유튜브 계정에 비공개로 만들어집니다)', value: title, confirmLabel: '만들기' })
  if (!name) return
  edit(() => api.createPlaylist(name, trackIds), (id) => {
    show({ type: 'playlist', id })
    return `"${name}"을(를) 만들었습니다`
  })
}

export async function renamePlaylist(id: string): Promise<void> {
  const title = library.get().playlistById.get(id)?.title
  const name = await promptText({ title: '재생목록 이름 변경', label: '제목', value: title, confirmLabel: '변경' })
  if (name && name !== title) edit(() => api.renamePlaylist(id, name), () => '이름을 바꿨습니다')
}

export async function deletePlaylist(id: string): Promise<void> {
  const playlist = library.get().playlistById.get(id)
  if (!playlist) return
  const ok = await confirmAction({
    title: `"${playlist.title}"을(를) 삭제할까요?`, danger: true, confirmLabel: '삭제',
    body: `유튜브 계정에서도 삭제됩니다. 실행 취소하면 같은 곡으로 새 비공개 목록을 만들지만, 설명과 공유 주소는 돌아오지 않습니다.`,
  })
  if (!ok) return
  edit(() => api.deletePlaylist(id), () => {
    const { view } = ui.get()
    if (view.type === 'playlist' && view.id === id) show({ type: 'all' })
    return `"${playlist.title}" 삭제`
  })
}

export async function newFolder(): Promise<void> {
  const title = await promptText({ title: '새 폴더', label: '폴더 이름 (이 PC에만 저장됩니다)', confirmLabel: '만들기' })
  if (title) attempt(() => api.createFolder(title))
}

/** 추천 고르기는 보관함 위에 뜨므로 접혀 있으면 먼저 펼친다. */
export function openHome(): void {
  attempt(async () => {
    if (!windows.get().managerVisible) await api.toggleManager()
    ui.set({ home: true })
  })
}

export function startRadio(trackId: string): void {
  attempt(async () => {
    await working(() => api.startRadio(trackId))
    show({ type: 'queue' })
  })
}

export function newSmart(): void {
  ui.set({
    smart: {
      title: '', rule: { match: 'all', conditions: [{ field: 'plays', op: 'min', value: 5, days: 30 }], sort: { key: 'plays', descending: true }, limit: 50 },
    },
  })
}

export function importTakeout(): void {
  attempt(async () => {
    const result = await api.importTakeout()
    if (!result) return
    toast(`재생 기록 ${result.added.toLocaleString('ko-KR')}건을 가져왔습니다` +
      (result.duplicates ? ` · ${result.duplicates.toLocaleString('ko-KR')}건은 이미 있음` : '') +
      (!result.added && !result.duplicates ? '\n유튜브 뮤직 기록이 없는 파일입니다' : ''))
  })
}
