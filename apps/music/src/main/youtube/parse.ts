import { parseDuration } from '@shared/format'
import type { SearchPage, Track } from '@shared/types'
import type { RemoteContent, RemotePlaylist } from './api'

// 유튜브 응답은 깊고 자주 바뀌므로, 경로 전체 대신 이름으로 필요한 부분만 찾는다.
type Json = any // eslint-disable-line @typescript-eslint/no-explicit-any

export function collect(node: Json, key: string, out: Json[] = []): Json[] {
  if (Array.isArray(node)) for (const item of node) collect(item, key, out)
  else if (node && typeof node === 'object') {
    for (const [name, value] of Object.entries(node)) {
      if (name === key) out.push(value)
      collect(value, key, out)
    }
  }
  return out
}

interface Run {
  text: string
  pageType: string | null
}

const runsOf = (text: Json): Run[] => (text?.runs ?? []).map((run: Json) => ({
  text: String(run.text ?? ''),
  pageType: run.navigationEndpoint?.browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig?.pageType ?? null,
}))
const textOf = (text: Json) => runsOf(text).map((run) => run.text).join('')

function thumbOf(renderer: Json): string | null {
  const images: { url: string; width: number }[] = collect(renderer, 'thumbnails')[0] ?? []
  const best = images.find((image) => image.width >= 100) ?? images.at(-1)
  return best?.url ? best.url.replace(/^\/\//, 'https://') : null
}

const ARTIST_PAGES = new Set(['MUSIC_PAGE_TYPE_ARTIST', 'MUSIC_PAGE_TYPE_USER_CHANNEL'])

/** 곡 한 줄을 읽는다. 앨범이나 재생목록처럼 곡이 아닌 줄은 null. */
export function parseTrack(row: Json): Track | null {
  const id = row?.playlistItemData?.videoId
  if (!id) return null
  const columns: Json[] = (row.flexColumns ?? []).map((column: Json) => column.musicResponsiveListItemFlexColumnRenderer?.text)
  const fixed: Json[] = (row.fixedColumns ?? []).map((column: Json) => column.musicResponsiveListItemFixedColumnRenderer?.text)
  const details = columns.slice(1).flatMap(runsOf)
  const linked = details.filter((run) => run.pageType && ARTIST_PAGES.has(run.pageType)).map((run) => run.text)
  // 연결된 가수 페이지가 없으면 ' • ' 앞의 첫 구간이 가수 이름이다.
  const plain = textOf(columns[1]).split(' • ')[0].trim()
  const artists = linked.length ? linked : plain && parseDuration(plain) === null ? [plain] : []
  const length = [...fixed.map(textOf), ...details.map((run) => run.text)].map(parseDuration).find((value) => value !== null)
  return {
    id,
    title: textOf(columns[0]) || '(제목 없음)',
    artists: [...new Set(artists)],
    album: details.find((run) => run.pageType === 'MUSIC_PAGE_TYPE_ALBUM')?.text ?? null,
    durationMs: length ?? null,
    thumb: thumbOf(row.thumbnail),
    available: !String(row.musicItemRendererDisplayPolicy ?? '').includes('GREY_OUT'),
  }
}

/** 이어지는 쪽을 요청할 값 */
export function nextToken(node: Json): string | null {
  return collect(node, 'nextContinuationData').map((item) => item.continuation).find(Boolean) ??
    collect(node, 'continuationCommand').map((item) => item.token).findLast(Boolean) ?? null
}

export function parseLibrary(data: Json): RemotePlaylist[] {
  const cards = collect(data, 'musicTwoRowItemRenderer')
  return cards.flatMap((card) => {
    const browseId = String(card.navigationEndpoint?.browseEndpoint?.browseId ?? '')
    if (!browseId.startsWith('VL')) return []
    const id = browseId.slice(2)
    // 'SE'는 팟캐스트의 '나중에 들을 에피소드'다.
    if (id === 'SE') return []
    return [{
      id,
      title: textOf(card.title),
      kind: id === 'LM' ? 'liked' as const : 'account' as const,
      // 내 목록에만 삭제 메뉴가 있다.
      editable: id !== 'LM' && collect(card.menu, 'iconType').includes('DELETE'),
      thumb: thumbOf(card.thumbnailRenderer),
    }]
  })
}

export interface ContentPage extends RemoteContent {
  next: string | null
  /** 응답에 곡 목록 구역이 있었는지 */
  found: boolean
  /** 머리글에 적힌 곡 수. 읽을 수 없으면 null */
  count: number | null
}

export function parseContent(data: Json, first: boolean): ContentPage {
  // 첫 쪽에는 추천 곡 구역이 섞여 있어 목록 구역만 본다.
  const scope = first ? collect(data, 'musicPlaylistShelfRenderer') : [data?.continuationContents, data?.onResponseReceivedActions].filter(Boolean)
  const entries = collect(scope, 'musicResponsiveListItemRenderer').flatMap((row) => {
    const track = parseTrack(row)
    return track ? [{ track, setId: String(row.playlistItemData.playlistSetVideoId ?? '') }] : []
  })
  const header = first ? collect(data, 'musicResponsiveHeaderRenderer')[0] : null
  const count = runsOf(header?.secondSubtitle).map((run) => /^(?:트랙|노래|곡)\s*([\d,]+)개?$|^([\d,]+)\s*(?:곡|개|tracks?|songs?)/i.exec(run.text.trim()))
    .find(Boolean)
  return {
    entries,
    next: nextToken(scope),
    found: scope.length > 0,
    count: count ? Number((count[1] ?? count[2]).replaceAll(',', '')) : null,
    reorderable: !first || !scope.length || scope.some((shelf) => shelf.contentsReorderable === true),
  }
}

export function parseSearch(data: Json): SearchPage {
  const scope = [...collect(data, 'musicShelfRenderer'), ...collect(data, 'musicShelfContinuation')]
  const tracks = collect(scope, 'musicResponsiveListItemRenderer').flatMap((row) => parseTrack(row) ?? [])
  return { tracks: [...new Map(tracks.map((track) => [track.id, track])).values()], next: nextToken(scope) }
}
