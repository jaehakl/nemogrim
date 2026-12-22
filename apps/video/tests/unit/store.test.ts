import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '../../src/main/db/database'
import { LibraryStore, normalizeTag } from '../../src/main/library/store'
import { buildItems, countTags, filterItems, sortItems, type Filter } from '../../src/renderer/library/items'

let db: DatabaseSync
let store: LibraryStore
const add = (name: string) => store.addVideo({ path: `C:\\v\\${name}`, pathKey: `c:\\v\\${name}`, sizeBytes: 1, modifiedAt: 1 })!

beforeEach(() => {
  db = openDatabase(':memory:')
  store = new LibraryStore(db)
})
afterEach(() => db.close())

describe('라이브러리 저장소', () => {
  it('같은 경로는 한 번만 등록하고 파일명과 제목을 따로 둔다', () => {
    const id = add('a.mp4')
    expect(store.addVideo({ path: 'C:\\V\\A.mp4', pathKey: 'c:\\v\\a.mp4', sizeBytes: 1, modifiedAt: 1 })).toBeNull()
    store.updateVideo(id, { title: '새 제목', memo: '메모' })
    expect(store.library().videos[0]).toMatchObject({ fileName: 'a.mp4', title: '새 제목', memo: '메모', status: 'pending' })
    expect(() => store.updateVideo(id, { title: '  ' })).toThrow('제목')
  })

  it('태그를 정리해 저장하고 안 쓰는 태그를 지운다', () => {
    const [a, b] = [add('a.mp4'), add('b.mp4')]
    store.changeTags('video', [a, b], { add: ['#여행', ' Sea  Side ', ''] })
    store.changeTags('video', [a], { add: ['여행', 'sea side'], remove: ['여행'] })
    const tags = new Map(store.library().videos.map((video) => [video.id, video.tags]))
    expect(tags.get(a)).toEqual(['Sea Side'])
    expect(tags.get(b)).toEqual(['Sea Side', '여행'])
    store.deleteItems('video', [b])
    expect(db.prepare('SELECT name FROM tags').all()).toEqual([{ name: 'Sea Side' }])
    expect(normalizeTag('##')).toBeNull()
  })

  it('영상을 지우면 즐겨찾기와 편집 클립도 정리된다', () => {
    const [a, b] = [add('a.mp4'), add('b.mp4')]
    store.createFavorite({ videoId: a, startMs: 0, endMs: 500, title: '장면', description: '', tags: ['x'] })
    const edit = store.createEdit({ clips: [{ id: '1', videoId: a, inMs: 0, outMs: 100 }, { id: '2', videoId: b, inMs: 5, outMs: 100 }] })
    expect(edit.title).toBe('새 편집 1')
    expect(store.usage([a])).toEqual({ favorites: 1, edits: 1 })
    store.deleteItems('video', [a])
    const { favorites, edits } = store.library()
    expect(favorites).toEqual([])
    expect(edits[0].clips.map((clip) => clip.videoId)).toEqual([b])
  })

  it('편집본 저장이 실패하면 이전 클립이 남는다', () => {
    const a = add('a.mp4')
    const edit = store.createEdit({ title: 'E', clips: [{ id: '1', videoId: a, inMs: 0, outMs: 100 }] })
    expect(() => store.updateEdit(edit.id, { clips: [{ id: '2', videoId: 999, inMs: 0, outMs: 100 }] })).toThrow()
    expect(store.edit(edit.id).clips).toHaveLength(1)
    store.changeTags('edit', [edit.id], { add: ['t'] })
    expect(store.edit(store.duplicateEdit(edit.id))).toMatchObject({ title: 'E 복사본', tags: ['t'], clips: [{ videoId: a }] })
  })

  it('항목 종류를 검사한다', () => {
    expect(() => store.deleteItems('tags; DROP' as never, [1])).toThrow('종류')
  })
})

describe('목록 필터와 정렬', () => {
  function items() {
    const [a, b, c] = [add('영상 10.mp4'), add('영상 2.mp4'), add('other.mp4')]
    store.changeTags('video', [a, b], { add: ['여행'] })
    store.changeTags('video', [b, c], { add: ['가족'] })
    store.updateVideo(c, { memo: '바다에서' })
    const library = store.library()
    return buildItems({ ...library, videoById: new Map(library.videos.map((video) => [video.id, video])) }, 'video')
  }
  const filter = (patch: Partial<Filter>): Filter => ({ query: '', include: [], exclude: [], mode: 'and', ...patch })
  const names = (list: { title: string }[]) => list.map((item) => item.title)

  it('태그를 모두/하나라도/제외로 조합한다', () => {
    const list = sortItems(items(), { key: 'title', descending: false })
    expect(names(filterItems(list, filter({ include: ['여행', '가족'] })))).toEqual(['영상 2'])
    expect(filterItems(list, filter({ include: ['여행', '가족'], mode: 'or' }))).toHaveLength(3)
    expect(names(filterItems(list, filter({ include: ['가족'], exclude: ['여행'] })))).toEqual(['other'])
    expect(countTags(list)).toEqual([{ name: '가족', count: 2 }, { name: '여행', count: 2 }])
  })

  it('메모와 #태그를 검색하고 숫자를 자연스럽게 정렬한다', () => {
    const list = sortItems(items(), { key: 'title', descending: false })
    expect(names(filterItems(list, filter({ query: '영상' })))).toEqual(['영상 2', '영상 10'])
    expect(names(filterItems(list, filter({ query: '바다' })))).toEqual(['other'])
    expect(names(filterItems(list, filter({ query: '#가족 영상' })))).toEqual(['영상 2'])
  })
})
