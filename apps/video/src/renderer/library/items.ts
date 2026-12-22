import type { ItemType, Library, Video } from '@shared/types'
import { totalDuration } from '@shared/timeline'

export interface ListItem {
  type: ItemType
  id: number
  title: string
  /** 원본은 파일명, 즐겨찾기는 원본 제목, 편집본은 클립 수 */
  detail: string
  memo: string
  tags: string[]
  durationMs: number | null
  sizeBytes: number
  playCount: number
  createdAt: number
  updatedAt: number
  thumb: { video: Video; timeMs: number } | null
  status: 'ready' | 'pending' | 'failed' | 'missing'
  error: string | null
}

export type SortKey = 'title' | 'detail' | 'durationMs' | 'sizeBytes' | 'playCount' | 'createdAt' | 'updatedAt'

export interface Sort {
  key: SortKey
  descending: boolean
}

export interface Filter {
  query: string
  include: string[]
  exclude: string[]
  mode: 'and' | 'or'
}

export const thumbTime = (video: Video) => Math.round((video.durationMs ?? 0) * 0.1)

export function buildItems(library: Library & { videoById: ReadonlyMap<number, Video> }, type: ItemType): ListItem[] {
  const base = { sizeBytes: 0, playCount: 0, error: null }
  if (type === 'video') {
    return library.videos.map((video) => ({
      type, id: video.id, title: video.title, detail: video.fileName, memo: video.memo, tags: video.tags,
      durationMs: video.durationMs, sizeBytes: video.sizeBytes, playCount: video.playCount,
      createdAt: video.createdAt, updatedAt: video.lastPlayedAt ?? 0,
      thumb: video.status === 'ready' ? { video, timeMs: thumbTime(video) } : null,
      status: video.missing ? 'missing' : video.status, error: video.error,
    }))
  }
  if (type === 'favorite') {
    return library.favorites.flatMap((favorite) => {
      const video = library.videoById.get(favorite.videoId)
      if (!video) return []
      return [{
        ...base, type, id: favorite.id, title: favorite.title, detail: video.title, memo: favorite.description,
        tags: favorite.tags, durationMs: favorite.endMs - favorite.startMs, createdAt: favorite.createdAt,
        updatedAt: favorite.createdAt, thumb: { video, timeMs: favorite.startMs },
        status: video.missing ? 'missing' as const : 'ready' as const,
      }]
    })
  }
  return library.edits.map((edit) => {
    const first = edit.clips[0]
    const video = first && library.videoById.get(first.videoId)
    return {
      ...base, type, id: edit.id, title: edit.title, detail: `클립 ${edit.clips.length}개`, memo: edit.memo, tags: edit.tags,
      durationMs: totalDuration(edit.clips), createdAt: edit.createdAt, updatedAt: edit.updatedAt,
      thumb: video ? { video, timeMs: first.inMs } : null,
      status: edit.clips.some((clip) => library.videoById.get(clip.videoId)?.missing) ? 'missing' : 'ready',
    }
  })
}

const fold = (value: string) => value.normalize('NFC').toLowerCase()

/** 띄어 쓴 단어를 모두 포함하는 항목만 남긴다. `#태그`는 태그에서만 찾는다. */
export function filterItems(items: ListItem[], filter: Filter): ListItem[] {
  const words = fold(filter.query).split(/\s+/).filter(Boolean)
  return items.filter((item) => {
    const has = (tag: string) => item.tags.includes(tag)
    if (filter.exclude.some(has)) return false
    if (filter.include.length && !(filter.mode === 'and' ? filter.include.every(has) : filter.include.some(has))) return false
    if (!words.length) return true
    const tags = item.tags.map(fold)
    const text = fold([item.title, item.detail, item.memo, ...item.tags].join('\n'))
    return words.every((word) =>
      word.length > 1 && word.startsWith('#') ? tags.some((tag) => tag.includes(word.slice(1))) : text.includes(word))
  })
}

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })

export function sortItems(items: ListItem[], sort: Sort): ListItem[] {
  const direction = sort.descending ? -1 : 1
  return [...items].sort((a, b) => {
    const left = a[sort.key] ?? -1
    const right = b[sort.key] ?? -1
    const order = typeof left === 'string' ? collator.compare(left, right as string) : left - (right as number)
    return order * direction || b.id - a.id
  })
}

export function countTags(items: ListItem[]): { name: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const item of items) for (const tag of item.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => collator.compare(a.name, b.name))
}
