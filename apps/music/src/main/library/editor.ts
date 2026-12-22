import { contentChanges, minimalMoves, moveTogether, orderFor } from '@shared/reorder'
import type { Entry } from '@shared/types'
import type { EditAction, RemoteContent, RemotePlaylist, YoutubeApi } from '../youtube/api'
import type { LibraryStore } from './store'

/** 한 요청에 묶는 동작 수 */
const BATCH = 50
/** 편집한 뒤 유튜브가 옛 내용과 옛 목록 구성을 돌려줄 수 있다고 보는 시간 */
const STALE_CONTENT_MS = 15_000
const STALE_LISTING_MS = 60_000

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((id, index) => id === b[index])
const sameContent = (a: string[], b: string[]) => sameOrder([...a].sort(), [...b].sort())
const trackIds = (entries: Entry[]) => entries.map((entry) => entry.trackId)
const setIds = (entries: Entry[]) => entries.map((entry) => entry.setId)
const entriesOf = (content: RemoteContent): Entry[] => content.entries.map((entry) => ({ setId: entry.setId, trackId: entry.track.id }))
const stateOf = (entries: Entry[]) => setIds(entries).join()
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 계정의 재생목록을 고친다. 편집은 하나씩 차례로 처리하고, 매번 최신 목록을 읽은 뒤 보내고 결과를 다시 읽어 확인한다.
 * 바뀐 내용은 도중에 실패해도 기록해 되돌릴 수 있게 한다.
 */
export class PlaylistEditor {
  private tail: Promise<unknown> = Promise.resolve()
  /** 편집이 시작되거나 끝날 때마다 늘어난다. */
  private version = 0
  /** 방금 고친 목록의 확인된 상태와, 그 전에 거쳐 온 상태들 */
  private readonly recent = new Map<string, { current: string; past: Set<string>; until: number }>()
  /** 방금 바꾼 이름. 지운 목록은 null */
  private readonly titles = new Map<string, { title: string | null; until: number }>()

  constructor(
    private readonly api: YoutubeApi,
    private readonly store: LibraryStore,
    private readonly changed: () => void,
    private readonly timing = { attempts: 12, delayMs: 600 },
  ) {}

  private serial<T>(job: () => Promise<T>): Promise<T> {
    const result = this.tail.then(async () => {
      this.version += 1
      try {
        return await job()
      } finally {
        this.version += 1
        this.changed()
      }
    })
    this.tail = result.catch(() => undefined)
    return result
  }

  /** 편집과 겹치지 않게 읽어 저장한다. 읽는 동안 편집이 있었으면 옛 내용이므로 다시 읽는다. */
  async readAround<T>(read: () => Promise<T>, save: (value: T) => void): Promise<void> {
    for (;;) {
      await this.tail
      const version = this.version
      const value = await read()
      if (version === this.version) return save(value)
    }
  }

  /**
   * 목록의 최신 내용을 읽는다. 유튜브는 편집한 뒤 몇 초 동안 새 상태와 옛 상태를 섞어 돌려주므로,
   * 방금 고친 목록이면 확인된 상태이거나 다른 곳에서 바꾼 것이 분명할 때만 받아들인다.
   */
  async read(id: string): Promise<RemoteContent> {
    let previous: string | null = null
    for (;;) {
      const content = await this.api.content(id)
      const recent = this.recent.get(id)
      if (!recent || Date.now() >= recent.until) return content
      const state = stateOf(entriesOf(content))
      if (state === recent.current || (state === previous && !recent.past.has(state))) return content
      previous = state
      await wait(this.timing.delayMs)
    }
  }

  /** 계정의 목록 구성을 읽는다. 방금 바꾼 이름과 지운 목록은 옛 응답보다 앞선다. */
  async playlists(): Promise<RemotePlaylist[]> {
    return (await this.api.playlists()).flatMap((playlist) => {
      const known = this.titles.get(playlist.id)
      if (!known || Date.now() >= known.until) return [playlist]
      return known.title === null ? [] : [{ ...playlist, title: known.title }]
    })
  }

  private async refresh(id: string): Promise<Entry[]> {
    const content = await this.read(id)
    this.store.saveContent(id, content)
    return entriesOf(content)
  }

  private async applyTitle(id: string, title: string): Promise<void> {
    await this.api.edit(id, [{ type: 'rename', title }])
    this.titles.set(id, { title, until: Date.now() + STALE_LISTING_MS })
    this.store.renamePlaylist(id, title)
  }

  private async applyRemoval(id: string): Promise<void> {
    await this.api.remove(id)
    this.titles.set(id, { title: null, until: Date.now() + STALE_LISTING_MS })
    this.store.removePlaylist(id)
  }

  private async open(id: string): Promise<Entry[]> {
    if (!this.store.playlist(id).editable) throw new Error('읽기 전용 재생목록입니다')
    return this.refresh(id)
  }

  /** 유튜브에 반영되는 데 시간이 걸릴 수 있어 기대한 상태가 될 때까지 다시 읽는다. before는 편집 전 상태다. */
  private async settle(id: string, before: Entry[], done: (entries: Entry[]) => boolean): Promise<Entry[]> {
    const past = new Set([...(this.recent.get(id)?.past ?? []), stateOf(before)])
    for (let attempt = 1; ; attempt += 1) {
      const content = await this.api.content(id)
      const entries = entriesOf(content)
      const current = stateOf(entries)
      if (done(entries)) {
        past.delete(current)
        this.recent.set(id, { current, past, until: Date.now() + STALE_CONTENT_MS })
        this.store.saveContent(id, content)
        return entries
      }
      past.add(current)
      if (attempt >= this.timing.attempts) throw new Error('편집 결과가 예상과 다릅니다. 목록을 확인하고 필요하면 실행 취소하세요.')
      await wait(this.timing.delayMs)
    }
  }

  private async send(id: string, actions: EditAction[]): Promise<void> {
    for (let start = 0; start < actions.length; start += BATCH) await this.api.edit(id, actions.slice(start, start + BATCH))
  }

  private async addTracks(id: string, current: Entry[], added: string[]): Promise<Entry[]> {
    if (!added.length) return current
    await this.send(id, added.map((trackId) => ({ type: 'add', trackId })))
    const expected = [...trackIds(current), ...added]
    return this.settle(id, current, (entries) => sameContent(trackIds(entries), expected))
  }

  private async removeEntries(id: string, current: Entry[], removed: Entry[]): Promise<Entry[]> {
    if (!removed.length) return current
    await this.send(id, removed.map((entry) => ({ type: 'remove', ...entry })))
    const gone = new Set(setIds(removed))
    const expected = setIds(current).filter((setId) => !gone.has(setId))
    return this.settle(id, current, (entries) => sameContent(setIds(entries), expected))
  }

  private async arrange(id: string, current: Entry[], target: string[]): Promise<Entry[]> {
    const moves = minimalMoves(setIds(current), target)
    if (!moves.length) return current
    if (!this.store.playlist(id).reorderable) {
      throw new Error('유튜브 뮤직에서 이 목록의 정렬이 "직접 정렬"이 아니어서 순서를 바꿀 수 없습니다')
    }
    await this.send(id, moves.map((move) => ({ type: 'move', ...move })))
    return this.settle(id, current, (entries) => sameOrder(setIds(entries), target))
  }

  /** 목록을 target 곡과 순서로 맞춘다. 먼저 추가하고 나중에 지워 도중에 실패해도 곡이 사라지지 않는다. */
  private async match(id: string, target: string[]): Promise<Entry[]> {
    let entries = await this.open(id)
    const { add, remove } = contentChanges(entries, target)
    entries = await this.addTracks(id, entries, add)
    entries = await this.removeEntries(id, entries, remove)
    return this.store.playlist(id).reorderable ? this.arrange(id, entries, orderFor(entries, target)) : entries
  }

  /** ids 순서대로 되돌리므로, 곡이 빠져나간 목록을 먼저 적는다. */
  private async recorded(label: string, ids: string[], job: (before: Entry[][]) => Promise<void>): Promise<void> {
    const before: Entry[][] = []
    for (const id of ids) before.push(await this.open(id))
    try {
      await job(before)
    } catch (error) {
      // 일부만 반영되었을 수 있으므로 실제 상태를 읽어 기록한다.
      await wait(this.timing.delayMs)
      for (const id of ids) await this.refresh(id).catch(() => undefined)
      throw error
    } finally {
      const lists = ids.map((id, index) => ({ id, before: trackIds(before[index]), after: trackIds(this.store.playlist(id).items) }))
        .filter((list) => !sameOrder(list.before, list.after))
      if (lists.length) this.store.addJournal(label, { type: 'content', lists })
    }
  }

  private pick(entries: Entry[], wanted: string[]): Entry[] {
    const selected = new Set(wanted)
    const found = entries.filter((entry) => selected.has(entry.setId))
    if (found.length !== selected.size) throw new Error('그 사이 목록이 바뀌었습니다. 새로 읽은 목록에서 다시 선택하세요.')
    return found
  }

  // ---- 공개 동작 ----

  /** 이미 있는 곡은 allowDuplicates가 아니면 건너뛰고, 실제로 추가한 수를 돌려준다. */
  add(id: string, tracks: string[], allowDuplicates: boolean): Promise<number> {
    return this.serial(async () => {
      let count = 0
      await this.recorded(`${tracks.length}곡 추가`, [id], async ([entries]) => {
        const added = allowDuplicates ? tracks : missing(entries, tracks)
        count = added.length
        await this.addTracks(id, entries, added)
      })
      return count
    })
  }

  remove(id: string, selected: string[]): Promise<void> {
    return this.serial(() => this.recorded(`${selected.length}곡 삭제`, [id], async ([entries]) => {
      await this.removeEntries(id, entries, this.pick(entries, selected))
    }))
  }

  /** 다른 목록으로 옮긴다. 추가를 확인한 뒤에만 원래 목록에서 지운다. */
  transfer(from: string, selected: string[], to: string): Promise<void> {
    if (from === to) return Promise.resolve()
    return this.serial(() => this.recorded(`${selected.length}곡 이동`, [from, to], async ([source, target]) => {
      const picked = this.pick(source, selected)
      await this.addTracks(to, target, missing(target, trackIds(picked)))
      await this.removeEntries(from, source, picked)
    }))
  }

  move(id: string, selected: string[], before: string | null): Promise<void> {
    return this.serial(() => this.recorded(`${selected.length}곡 순서 변경`, [id], async ([entries]) => {
      this.pick(entries, before === null ? selected : [...selected, before])
      await this.arrange(id, entries, moveTogether(setIds(entries), selected, before))
    }))
  }

  saveOrder(id: string, order: string[]): Promise<void> {
    return this.serial(() => this.recorded('정렬 저장', [id], async ([entries]) => {
      if (!sameContent(setIds(entries), order)) throw new Error('그 사이 목록이 바뀌었습니다. 새로 읽은 목록에서 다시 정렬하세요.')
      await this.arrange(id, entries, order)
    }))
  }

  create(title: string, tracks: string[]): Promise<string> {
    return this.serial(async () => {
      const id = await this.make(title, tracks)
      this.store.addJournal(`"${title}" 만들기`, { type: 'create', id, after: trackIds(this.store.playlist(id).items) })
      return id
    })
  }

  private async make(title: string, tracks: string[], folderId: number | null = null): Promise<string> {
    if (!title.trim()) throw new Error('제목을 입력하세요')
    const id = await this.api.create(title.trim())
    this.store.addPlaylist(id, title.trim(), folderId)
    if (tracks.length) {
      const entries = await this.addTracks(id, [], tracks)
      if (this.store.playlist(id).reorderable) await this.arrange(id, entries, orderFor(entries, tracks))
    }
    return id
  }

  rename(id: string, title: string): Promise<void> {
    return this.serial(async () => {
      const { title: before, editable } = this.store.playlist(id)
      const after = title.trim()
      if (!editable) throw new Error('읽기 전용 재생목록입니다')
      if (!after) throw new Error('제목을 입력하세요')
      if (before === after) return
      await this.applyTitle(id, after)
      this.store.addJournal(`이름을 "${after}"(으)로 변경`, { type: 'rename', id, before, after })
    })
  }

  delete(id: string): Promise<void> {
    return this.serial(async () => {
      const { title, folderId } = this.store.playlist(id)
      const entries = await this.open(id)
      const smartId = this.store.smartPlaylists().find((smart) => smart.linkedId === id)?.id ?? null
      await this.applyRemoval(id)
      this.store.addJournal(`"${title}" 삭제`, { type: 'delete', title, folderId, tracks: trackIds(entries), smartId })
    })
  }

  /** 자동 목록의 결과를 전용 목록에 반영한다. 바뀐 것이 없으면 아무 요청도 보내지 않는다. */
  mirror(id: string, tracks: string[], label: string): Promise<void> {
    return this.serial(() => this.recorded(label, [id], async () => {
      await this.match(id, tracks)
    }))
  }

  undo(): Promise<string> {
    return this.serial(async () => {
      const entry = this.store.lastJournal()
      if (!entry) throw new Error('되돌릴 편집이 없습니다')
      const { change } = entry
      const conflict = () => {
        // 충돌한 기록을 남겨 두면 그 이전 편집도 영영 되돌릴 수 없다.
        this.store.dropJournal(entry.id)
        return new Error(`그 사이 목록이 바뀌어 "${entry.label}"을(를) 되돌릴 수 없습니다`)
      }
      const known = (id: string) => this.store.playlists().some((playlist) => playlist.id === id)
      if (change.type === 'content') {
        for (const list of change.lists) {
          if (!known(list.id)) throw conflict()
          const now = trackIds(await this.open(list.id))
          // 되돌리다 끊긴 경우 이미 되돌아간 목록은 그대로 통과한다.
          if (!sameContent(now, list.after) && !sameContent(now, list.before)) throw conflict()
        }
        for (const list of change.lists) await this.match(list.id, list.before)
      } else if (change.type === 'rename') {
        if (!known(change.id) || this.store.playlist(change.id).title !== change.after) throw conflict()
        await this.applyTitle(change.id, change.before)
      } else if (change.type === 'create') {
        if (!known(change.id) || !sameContent(trackIds(await this.open(change.id)), change.after)) throw conflict()
        await this.applyRemoval(change.id)
      } else {
        const folder = this.store.library().folders.some((item) => item.id === change.folderId) ? change.folderId : null
        const id = await this.make(change.title, change.tracks, folder)
        if (change.smartId !== null) this.store.linkSmart(change.smartId, id)
      }
      this.store.dropJournal(entry.id)
      return entry.label
    })
  }
}

/** 목록에 없는 곡만, 겹치지 않게 */
function missing(entries: Entry[], tracks: string[]): string[] {
  const present = new Set(trackIds(entries))
  return [...new Set(tracks)].filter((id) => !present.has(id))
}
