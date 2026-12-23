import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Track } from '../../src/shared/types'
import { openDatabase } from '../../src/main/db/database'
import { FakeYoutube } from '../../src/main/fake'
import { PlaylistEditor } from '../../src/main/library/editor'
import { LibraryStore } from '../../src/main/library/store'
import { LibrarySync } from '../../src/main/library/sync'

let db: DatabaseSync
let store: LibraryStore
let api: FakeYoutube
let editor: PlaylistEditor
let sync: LibrarySync
const songs: Track[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map((id) => ({ id, title: id, artists: [id], album: null, durationMs: 100_000, thumb: null, available: true }))
/** 가짜 유튜브에 실제로 들어 있는 곡 */
const remote = (id: string) => api.lists.get(id)!.entries.map((entry) => entry.track.id).join('')
const local = (id: string) => store.playlist(id).items.map((item) => item.trackId).join('')
const sets = (id: string, ...indexes: number[]) => indexes.map((index) => store.playlist(id).items[index].setId)

beforeEach(async () => {
  db = openDatabase(':memory:')
  store = new LibraryStore(db)
  api = new FakeYoutube(songs)
  editor = new PlaylistEditor(api, store, () => {}, { attempts: 2, delayMs: 1 })
  sync = new LibrarySync(store, editor, { library: () => {}, account: () => {} })
  sync.account.status = 'ready'
  await sync.sync()
})
afterEach(() => db.close())

describe('동기화', () => {
  it('목록과 곡을 읽고, 다시 읽어도 폴더와 태그를 지킨다', async () => {
    expect(sync.account.error).toBeNull()
    expect([local('PL-commute'), store.playlist('LM').editable, store.playlist('PL-other').editable]).toEqual(['abcega', false, false])
    const folder = store.createFolder('폴더')
    store.setFolder({ playlistId: 'PL-night' }, folder)
    store.changeTags(['a'], { add: ['#여행', ' 여행 ', ''] })
    await sync.sync()
    expect(store.playlist('PL-night').folderId).toBe(folder)
    expect(store.library().tracks.find((track) => track.id === 'a')!.tags).toEqual(['여행'])
    store.deleteFolder(folder)
    expect(store.playlist('PL-night').folderId).toBeNull()
  })

  it('보관함을 읽지 못하면 로컬 목록을 지우지 않는다', async () => {
    api.playlists = () => Promise.reject(new Error('형식이 다릅니다'))
    await sync.sync()
    expect(sync.account.error).toContain('형식이 다릅니다')
    expect(store.playlists()).toHaveLength(4)
  })

  it('계정에서 지운 목록은 사라진다', async () => {
    api.lists.delete('PL-night')
    db.exec('UPDATE playlists SET synced_at = 1')
    await sync.sync()
    expect(store.playlists().map((playlist) => playlist.id)).not.toContain('PL-night')
  })

  it('읽는 동안 편집이 끼어들면 새로 읽는다', async () => {
    const original = api.content.bind(api)
    let first = true
    const content = vi.spyOn(api, 'content').mockImplementation(async (id) => {
      const value = await original(id)
      if (first) {
        first = false
        await editor.rename('PL-night', '새 이름')
        api.lists.get(id)!.entries.pop()
      }
      return value
    })
    await sync.refresh('PL-commute')
    expect(content).toHaveBeenCalledTimes(2)
    expect(local('PL-commute')).toBe('abceg')
  })
})

describe('편집과 실행 취소', () => {
  it('겹치는 곡은 건너뛰거나 한 번 더 넣는다', async () => {
    expect(await editor.add('PL-commute', ['a', 'd', 'd'], false)).toBe(1)
    expect(remote('PL-commute')).toBe('abcegad')
    expect(await editor.add('PL-commute', ['a'], true)).toBe(1)
    expect(remote('PL-commute')).toBe('abcegada')
    await editor.undo()
    await editor.undo()
    expect([remote('PL-commute'), local('PL-commute')]).toEqual(['abcega', 'abcega'])
    await expect(editor.undo()).rejects.toThrow('되돌릴 편집이 없습니다')
  })

  it('중복 곡 중 고른 하나만 지우고 원래 자리로 되돌린다', async () => {
    await editor.remove('PL-commute', sets('PL-commute', 0, 2))
    expect(remote('PL-commute')).toBe('bega')
    await editor.undo()
    expect(remote('PL-commute')).toBe('abcega')
  })

  it('여러 곡을 옮기고 순서를 저장한다', async () => {
    await editor.move('PL-commute', sets('PL-commute', 0, 3), null)
    expect(remote('PL-commute')).toBe('bcgaae')
    await editor.saveOrder('PL-commute', sets('PL-commute', 5, 4, 3, 2, 1, 0))
    expect(remote('PL-commute')).toBe('eaagcb')
    await editor.undo()
    await editor.undo()
    expect(remote('PL-commute')).toBe('abcega')
  })

  it('다른 목록으로 옮기고 되돌린다', async () => {
    await editor.transfer('PL-commute', sets('PL-commute', 1, 2), 'PL-night')
    expect([remote('PL-commute'), remote('PL-night')]).toEqual(['aega', 'hjidbc'])
    await editor.undo()
    expect([remote('PL-commute'), remote('PL-night')]).toEqual(['abcega', 'hjid'])
  })

  it('옮기다 끊겨도 곡이 사라지지 않고, 반영된 만큼 되돌릴 수 있다', async () => {
    api.failAfter = 1
    await expect(editor.transfer('PL-commute', sets('PL-commute', 1), 'PL-night')).rejects.toThrow('연결이 끊겼습니다')
    expect([remote('PL-commute'), remote('PL-night'), local('PL-night')]).toEqual(['abcega', 'hjidb', 'hjidb'])
    await editor.undo()
    expect(remote('PL-night')).toBe('hjid')
  })

  it('만들기, 이름 변경, 삭제를 되돌린다', async () => {
    const id = await editor.create('새 목록', ['c', 'a', 'c'])
    expect(remote(id)).toBe('cac')
    await editor.rename(id, '바꾼 이름')
    await editor.delete(id)
    expect(api.lists.has(id)).toBe(false)
    await editor.undo()
    const restored = store.playlists().find((playlist) => playlist.title === '바꾼 이름')!
    expect(remote(restored.id)).toBe('cac')
  })

  it('그 사이 다른 곳에서 바뀐 목록은 되돌리지 않는다', async () => {
    await editor.remove('PL-night', sets('PL-night', 0))
    api.lists.get('PL-night')!.entries.pop()
    await expect(editor.undo()).rejects.toThrow('되돌릴 수 없습니다')
    expect(remote('PL-night')).toBe('ji')
    await expect(editor.remove('PL-night', ['없는 항목'])).rejects.toThrow('바뀌었습니다')
  })

  it('읽기 전용 목록은 고치지 않는다', async () => {
    await expect(editor.add('PL-other', ['a'], false)).rejects.toThrow('읽기 전용')
    await expect(editor.delete('LM')).rejects.toThrow('읽기 전용')
  })

  it('동시에 요청한 편집을 차례로 처리한다', async () => {
    await Promise.all([editor.add('PL-night', ['a'], false), editor.add('PL-night', ['b'], false), editor.remove('PL-night', sets('PL-night', 0))])
    expect(remote('PL-night')).toBe('jidab')
  })

  it('자동 정렬 목록은 순서를 바꿀 수 없지만 곡은 뺄 수 있다', async () => {
    const original = api.content.bind(api)
    api.content = async (id) => ({ ...await original(id), reorderable: false })
    await expect(editor.move('PL-night', sets('PL-night', 0), null)).rejects.toThrow('직접 정렬')
    await editor.remove('PL-night', sets('PL-night', 0))
    expect(remote('PL-night')).toBe('jid')
  })
})

describe('자동 목록', () => {
  it('연결한 목록에 바뀐 곡만 반영하고, 결과가 비면 그대로 둔다', async () => {
    store.changeTags(['a', 'c', 'e'], { add: ['산책'] })
    const smart = store.saveSmart({ title: '산책', rule: { match: 'all', conditions: [{ field: 'tag', op: 'is', value: '산책' }], sort: { key: 'title', descending: true }, limit: null } })
    const list = await editor.create('산책 (자동)', ['j'])
    store.linkSmart(smart, list)
    await sync.pushSmart(smart)
    expect(remote(list)).toBe('eca')
    store.changeTags(['c'], { remove: ['산책'] })
    store.changeTags(['b'], { add: ['산책'] })
    const edit = vi.spyOn(api, 'edit')
    await sync.sync()
    expect(remote(list)).toBe('eba')
    edit.mockClear()
    await sync.sync()
    expect(edit).not.toHaveBeenCalled()
    store.changeTags(['a', 'b', 'e'], { remove: ['산책'] })
    await expect(sync.pushSmart(smart)).rejects.toThrow('그대로 두었습니다')
    expect(remote(list)).toBe('eba')
  })
})

describe('편집 직후 유튜브가 옛 상태를 섞어 돌려줄 때', () => {
  /** 편집을 확인한 다음 count번 동안 편집 전 상태를 돌려준다. */
  function lag(count = 1) {
    const content = api.content.bind(api)
    const edit = api.edit.bind(api)
    const past = new Map<string, { value: Awaited<ReturnType<typeof content>>; reads: number }>()
    api.edit = async (id, actions) => {
      const value = await content(id)
      await edit(id, actions)
      past.set(id, { value, reads: 0 })
    }
    api.content = async (id) => {
      const old = past.get(id)
      if (old) old.reads += 1
      if (old && old.reads >= 2 && old.reads < 2 + count) return old.value
      return content(id)
    }
  }

  it('되돌리기가 옛 상태에 속아 아무것도 하지 않고 끝나지 않는다', async () => {
    lag(2)
    const before = local('PL-night')
    await editor.move('PL-night', sets('PL-night', 3), sets('PL-night', 0)[0])
    expect(remote('PL-night')).not.toBe(before)
    await editor.undo()
    expect([remote('PL-night'), local('PL-night')]).toEqual([before, before])
  })

  it('잇따른 편집의 되돌리기 기록에 옛 상태를 남기지 않는다', async () => {
    lag()
    const before = local('PL-night')
    await editor.add('PL-night', ['a'], false)
    await editor.add('PL-night', ['b'], false)
    await editor.undo()
    expect(remote('PL-night')).toBe(`${before}a`)
    await editor.undo()
    expect(remote('PL-night')).toBe(before)
  })

  it('동기화가 옛 내용, 이름, 지운 목록을 되살리지 않는다', async () => {
    lag()
    const listing = await api.playlists()
    await editor.remove('PL-night', sets('PL-night', 0))
    const after = remote('PL-night')
    await sync.refresh('PL-night')
    expect(local('PL-night')).toBe(after)
    await editor.rename('PL-night', '새 이름')
    await editor.delete('PL-commute')
    api.playlists = async () => listing
    await sync.sync()
    expect(store.playlists().map((playlist) => playlist.title)).toEqual(expect.arrayContaining(['새 이름']))
    expect(store.playlists().map((playlist) => playlist.id)).not.toContain('PL-commute')
  })

  it('다른 곳에서 바꾼 내용은 받아들인다', async () => {
    await editor.add('PL-night', ['a'], false)
    api.lists.get('PL-night')!.entries.shift()
    await sync.refresh('PL-night')
    expect(local('PL-night')).toBe(remote('PL-night'))
  })
})

it('추천으로만 들은 곡은 담기 전까지 자동 목록과 계정 반영에서 빠진다', async () => {
  const id = [...api.lists.keys()].find((key) => store.playlist(key).editable)!
  store.saveTracks([{ ...songs[0], id: 'rec', title: 'rec' }])
  const play = db.prepare(`INSERT INTO plays (track_id, started_at, listened_ms, counted, source, suggested) VALUES (?, ?, 60000, 1, 'app', ?)`)
  play.run('rec', 10, 1)
  // 재생 기록에서 다시 틀어 본 것만으로는 담은 것이 아니다.
  play.run('rec', 20, 0)
  play.run('a', 5, 0)
  play.run('a', 30, 1)
  const smart = store.saveSmart({ title: '들은 곡', rule: { match: 'all', conditions: [{ field: 'plays', op: 'min', value: 1, days: 0 }], sort: { key: 'title', descending: false }, limit: null } })
  const linked = await editor.create('들은 곡 (자동)', [])
  store.linkSmart(smart, linked)
  const find = () => store.library().tracks.find((track) => track.id === 'rec')
  expect(find()).toMatchObject({ suggestedOnly: true, suggestedAt: 10, lastStartedAt: 20 })
  await sync.pushSmart(smart)
  expect(remote(linked)).toBe('a')

  store.changeTags(['rec'], { add: ['좋음'] })
  expect(find()!.suggestedOnly).toBe(false)
  store.changeTags(['rec'], { remove: ['좋음'] })
  expect(find()!.suggestedOnly).toBe(true)
  await editor.add(id, ['rec'], false)
  expect(find()!.suggestedOnly).toBe(false)
})
