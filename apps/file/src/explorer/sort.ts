import type { Entry } from '../lib/api'

export type SortKey = 'name' | 'modified' | 'type' | 'size'
export interface Sort { key: SortKey; descending: boolean }

const collator = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' })

export function typeOf(entry: Pick<Entry, 'name' | 'isDir'>): string {
  if (entry.isDir) return '폴더'
  const dot = entry.name.lastIndexOf('.')
  return dot > 0 ? entry.name.slice(dot + 1).toUpperCase() : '파일'
}

/** 숨김과 이름으로 거르고 정렬한다. 정렬 기준과 관계없이 폴더가 먼저다. */
export function arrange(entries: Entry[], options: { sort: Sort; filter: string; showHidden: boolean; sizes?: ReadonlyMap<string, number> }): Entry[] {
  const words = options.filter.toLowerCase().split(/\s+/).filter(Boolean)
  const { key, descending } = options.sort
  // 계산하지 않은 폴더는 크기를 모르므로 0으로 친다.
  const size = (entry: Entry) => (entry.isDir ? options.sizes?.get(entry.path.toLowerCase()) ?? 0 : entry.size)
  const compare = (a: Entry, b: Entry) => {
    if (key === 'size') return size(a) - size(b)
    if (key === 'modified') return a.modified - b.modified
    if (key === 'type') return collator.compare(typeOf(a), typeOf(b))
    return collator.compare(a.name, b.name)
  }
  return entries
    .filter((entry) => (options.showHidden || !entry.hidden) && words.every((word) => entry.name.toLowerCase().includes(word)))
    .sort((a, b) => Number(b.isDir) - Number(a.isDir) || (descending ? -1 : 1) * compare(a, b) || collator.compare(a.name, b.name))
}
