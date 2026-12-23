import { evaluateRule, matchesAll, ruleContext, sortTracks } from '@shared/rules'
import type { Condition, LibraryTrack, PlayerState, Rule, Sort, SortKey, Track } from '@shared/types'
import { asLibraryTrack, type LibraryState } from '../../state/library'
import { viewKey, type View } from '../state'

export interface Row {
  /** 목록 안에서 고유한 값. 재생목록은 setId, 대기열은 항목 번호, 나머지는 곡 ID */
  key: string
  track: LibraryTrack
  position: number
  /** 추천곡 표시를 붙일지 */
  suggested?: boolean
}

export const SORT_LABEL: Record<SortKey, string> = {
  position: '원래 순서', title: '제목', artist: '가수', album: '앨범', durationMs: '길이', plays: '재생 횟수', lastPlayedAt: '마지막 재생', listenedMs: '들은 시간', skipRate: '건너뛴 비율',
}
export const SORT_KEYS = Object.keys(SORT_LABEL) as SortKey[]
/** 처음 누를 때 큰 값부터 보는 편이 자연스러운 항목 */
export const DESCENDING_FIRST: ReadonlySet<SortKey> = new Set(['plays', 'lastPlayedAt', 'listenedMs', 'skipRate'])

/** 목록마다 기억하는 정렬의 저장 이름과 처음 값 */
export const sortPreference = (view: View) => `sort.${viewKey(view)}`
export const defaultSort = (view: View): Sort => ({ key: view.type === 'all' ? 'title' : 'position', descending: false })

export function buildRows(view: View, data: LibraryState, queue: PlayerState['queue'], found: Track[]): Row[] {
  const plain = (tracks: LibraryTrack[]) => tracks.map((track, index) => ({ key: track.id, track, position: index + 1 }))
  switch (view.type) {
    case 'all': return plain(data.tracks.filter((track) => !track.suggestedOnly))
    case 'search': return plain(found.map((track) => data.trackById.get(track.id) ?? asLibraryTrack(track)))
    case 'queue': return queue.map((item, index) => ({ key: String(item.key), track: data.trackById.get(item.track.id) ?? asLibraryTrack(item.track), position: index + 1, suggested: item.suggested }))
    case 'history': {
      const at = (track: LibraryTrack) => (view.suggested ? track.suggestedAt : track.lastStartedAt)
      const heard = data.tracks.filter((track) => at(track) !== null).sort((a, b) => at(b)! - at(a)!)
      return plain(heard).map((row) => ({ ...row, suggested: !view.suggested && row.track.suggestedAt !== null }))
    }
    case 'playlist': return (data.playlistById.get(view.id)?.items ?? []).flatMap((item, index) => {
      const track = data.trackById.get(item.trackId)
      return track ? [{ key: item.setId, track, position: index + 1 }] : []
    })
    case 'smart': {
      const smart = data.smartById.get(view.id)
      if (!smart) return []
      return plain(evaluateRule(data.tracks, smart.rule, ruleContext(data.playlists.filter((playlist) => playlist.id !== smart.linkedId))))
    }
    case 'stats': return []
  }
}

export interface Filter {
  query: string
  match: Rule['match']
  conditions: Condition[]
}
export const NO_FILTER: Filter = { query: '', match: 'all', conditions: [] }

/** 띄어 쓴 말을 모두 포함하는 곡. `#여행`은 태그에서만 찾는다. */
function matchesQuery(track: LibraryTrack, words: string[]): boolean {
  const text = [track.title, ...track.artists, track.album ?? '', track.memo, ...track.tags].join(' ').toLocaleLowerCase('ko')
  return words.every((word) => (word.startsWith('#') && word.length > 1
    ? track.tags.some((tag) => tag.toLocaleLowerCase('ko').includes(word.slice(1)))
    : text.includes(word)))
}

export function arrangeRows(rows: Row[], filter: Filter, sort: Sort, data: LibraryState): Row[] {
  const words = filter.query.toLocaleLowerCase('ko').split(/\s+/).filter(Boolean)
  const context = ruleContext(data.playlists)
  return sortTracks(rows.filter((row) => matchesQuery(row.track, words) && matchesAll(row.track, filter.match, filter.conditions, context)), sort)
}
