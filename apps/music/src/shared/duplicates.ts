import type { Track } from './types'

export interface DuplicateGroup<T> {
  /** exact: 같은 영상, similar: 제목·가수·길이가 비슷한 후보 */
  kind: 'exact' | 'similar'
  items: T[]
}

const DURATION_GAP_MS = 4000

/** 판(리마스터, 라이브 등)을 나타내는 말은 다른 곡일 수 있어 남기고, 표기만 다른 부분을 없앤다. */
export function normalizeTitle(title: string): string {
  return title.normalize('NFKC').toLowerCase()
    .replace(/[([](?:feat|ft|with|prod)\.?\s[^)\]]*[)\]]/g, ' ')
    .replace(/\b(?:feat|ft)\.?\s.*$/, ' ')
    .replace(/[([](?:official\s*)?(?:(?:music\s*)?video|m\/?v|audio|lyrics?(?:\s*video)?)[)\]]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/** `아이유(IU)`와 `아이유`를 같은 가수로 본다. */
export const normalizeArtist = (artist: string) =>
  artist.normalize('NFKC').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[^\p{L}\p{N}]+/gu, '') ||
  artist.normalize('NFKC').toLowerCase()

export function findDuplicates<T extends { track: Track }>(items: T[]): DuplicateGroup<T>[] {
  const byId = new Map<string, T[]>()
  for (const item of items) byId.set(item.track.id, [...(byId.get(item.track.id) ?? []), item])
  const groups: DuplicateGroup<T>[] = [...byId.values()].filter((group) => group.length > 1).map((group) => ({ kind: 'exact', items: group }))

  const similar = new Map<string, T[]>()
  for (const [first] of byId.values()) {
    const title = normalizeTitle(first.track.title)
    if (!title || !first.track.artists.length || first.track.durationMs === null) continue
    const key = `${title}|${normalizeArtist(first.track.artists[0])}`
    similar.set(key, [...(similar.get(key) ?? []), first])
  }
  for (const candidates of similar.values()) {
    const sorted = [...candidates].sort((a, b) => a.track.durationMs! - b.track.durationMs!)
    let group: T[] = []
    const close = () => {
      if (group.length > 1) groups.push({ kind: 'similar', items: items.filter((item) => group.includes(item)) })
      group = []
    }
    for (const item of sorted) {
      if (group.length && item.track.durationMs! - group[0].track.durationMs! > DURATION_GAP_MS) close()
      group.push(item)
    }
    close()
  }
  return groups
}
