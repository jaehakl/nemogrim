import { parseDuration } from '@shared/format'
import type { Home, HomeItem, HomeSection, SearchPage, Track } from '@shared/types'
import { isMix, type RemoteContent, type RemotePlaylist, type UpNext } from './api'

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

/** 연결된 가수 페이지가 없으면 ' • ' 앞의 첫 구간이 가수 이름이다. */
function artistsOf(details: Run[], byline: Json): string[] {
  const linked = details.filter((run) => run.pageType && ARTIST_PAGES.has(run.pageType)).map((run) => run.text)
  const plain = textOf(byline).split(' • ')[0].trim()
  return [...new Set(linked.length ? linked : plain && parseDuration(plain) === null ? [plain] : [])]
}
const albumOf = (details: Run[]) => details.find((run) => run.pageType === 'MUSIC_PAGE_TYPE_ALBUM')?.text ?? null

/** 곡 한 줄을 읽는다. 앨범이나 재생목록처럼 곡이 아닌 줄은 null. */
export function parseTrack(row: Json): Track | null {
  const id = row?.playlistItemData?.videoId
  if (!id) return null
  const columns: Json[] = (row.flexColumns ?? []).map((column: Json) => column.musicResponsiveListItemFlexColumnRenderer?.text)
  const fixed: Json[] = (row.fixedColumns ?? []).map((column: Json) => column.musicResponsiveListItemFixedColumnRenderer?.text)
  const details = columns.slice(1).flatMap(runsOf)
  const length = [...fixed.map(textOf), ...details.map((run) => run.text)].map(parseDuration).find((value) => value !== null)
  return {
    id,
    title: textOf(columns[0]) || '(제목 없음)',
    artists: artistsOf(details, columns[1]),
    album: albumOf(details),
    durationMs: length ?? null,
    thumb: thumbOf(row.thumbnail),
    available: !String(row.musicItemRendererDisplayPolicy ?? '').includes('GREY_OUT'),
  }
}

/** 이어지는 쪽을 요청할 값 */
export function nextToken(node: Json): string | null {
  return [...collect(node, 'nextContinuationData'), ...collect(node, 'nextRadioContinuationData')].map((item) => item.continuation).find(Boolean) ??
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

/** 재생 화면의 다음 곡 목록. 읽을 구역이 없으면 null. */
export function parsePanel(data: Json): UpNext | null {
  const panel = collect(data?.contents, 'playlistPanelRenderer')[0] ?? data?.continuationContents?.playlistPanelContinuation
  if (!panel) return null
  const tracks = (panel.contents ?? []).flatMap((item: Json): Track[] => {
    // 노래와 영상이 짝지어 오면 유튜브가 앞세운 쪽만 쓴다.
    const row = (item.playlistPanelVideoWrapperRenderer?.primaryRenderer ?? item).playlistPanelVideoRenderer
    if (!row?.videoId) return []
    const details = runsOf(row.longBylineText)
    return [{
      id: row.videoId, title: textOf(row.title) || '(제목 없음)', artists: artistsOf(details, row.longBylineText), album: albumOf(details),
      durationMs: parseDuration(textOf(row.lengthText)), thumb: thumbOf(row.thumbnail), available: !row.unplayableText,
    }]
  })
  return { tracks, next: nextToken(panel.continuations) }
}

const playlistItem = (id: string, browseId: string): Pick<HomeItem, 'kind' | 'id'> =>
  ({ kind: isMix(id) ? 'mix' : browseId.startsWith('MPREb') ? 'album' : 'playlist', id })

/** 카드를 눌렀을 때 재생할 것. 가수나 팟캐스트처럼 음악 목록이 아니면 null. */
function targetOf(tap: Json, overlay: Json): Pick<HomeItem, 'kind' | 'id'> | null {
  if (tap?.watchEndpoint?.videoId) return { kind: 'song', id: tap.watchEndpoint.videoId }
  const browseId = String(tap?.browseEndpoint?.browseId ?? '')
  if (browseId.startsWith('VL')) return playlistItem(browseId.slice(2), browseId)
  if (!browseId.startsWith('MPREb')) return null
  const id = collect(overlay, 'playlistId')[0]
  return id ? playlistItem(id, browseId) : null
}

function parseCard(card: Json): HomeItem | null {
  const { musicTwoRowItemRenderer: tile, musicResponsiveListItemRenderer: row, lockupViewModel: lockup } = card
  if (tile) {
    const target = targetOf(tile.navigationEndpoint, tile.thumbnailOverlay)
    return target && { ...target, title: textOf(tile.title), detail: textOf(tile.subtitle), thumb: thumbOf(tile.thumbnailRenderer) }
  }
  if (row) {
    const track = parseTrack(row)
    return track?.available ? { kind: 'song', id: track.id, title: track.title, detail: track.artists.join(', '), thumb: track.thumb } : null
  }
  if (!lockup) return null
  const image = lockup.contentImage?.thumbnailViewModel
  const target = targetOf(lockup.rendererContext?.commandContext?.onTap?.innertubeCommand, image?.overlays)
  return target && {
    ...target, title: String(lockup.metadata?.lockupMetadataViewModel?.title?.content ?? ''), detail: '', thumb: thumbOf({ thumbnails: image?.image?.sources ?? [] }),
  }
}

/** 홈 한 쪽. 재생할 것이 없는 구역은 뺀다. */
export function parseHome(data: Json): Home & { next: string | null; found: boolean } {
  const list = collect(data?.contents, 'sectionListRenderer')[0] ?? data?.continuationContents?.sectionListContinuation
  const sections = (list?.contents ?? []).flatMap((section: Json): HomeSection[] => {
    const shelf = section.musicCarouselShelfRenderer ?? section.musicGridCarouselShelfViewModel
    const items = (shelf?.contents ?? []).flatMap((card: Json) => parseCard(card) ?? [])
    const title = textOf(shelf?.header?.musicCarouselShelfBasicHeaderRenderer?.title) || shelf?.header?.sectionHeaderViewModel?.headline?.content
    return items.length ? [{ title: title || '추천', items: [...new Map<string, HomeItem>(items.map((item: HomeItem) => [item.id, item])).values()] }] : []
  })
  const filters = collect(list?.header, 'chipCloudChipRenderer').flatMap((chip) => {
    const title = textOf(chip.text)
    const params = chip.navigationEndpoint?.browseEndpoint?.params
    return title && params && title !== '팟캐스트' ? [{ title, params: String(params) }] : []
  })
  return { filters, sections, next: nextToken(list?.continuations), found: Boolean(list) }
}
