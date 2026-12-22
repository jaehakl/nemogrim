import { describe, expect, it } from 'vitest'
import { parseContent, parseLibrary, parseSearch } from '../../src/main/youtube/parse'

// 실제 응답의 모양만 남기고 내용은 지어낸 예시다.
const link = (text: string, pageType: string) => ({ text, navigationEndpoint: { browseEndpoint: { browseId: 'X', browseEndpointContextSupportedConfigs: { browseEndpointContextMusicConfig: { pageType } } } } })
const flex = (...runs: object[]) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs } } })
const row = (id: string, columns: object[], extra: object = {}) => ({
  musicResponsiveListItemRenderer: {
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://img/60', width: 60 }, { url: 'https://img/120', width: 120 }] } } },
    flexColumns: columns, playlistItemData: { videoId: id }, ...extra,
  },
})
const listRow = (id: string, setId: string, extra: object = {}) => row(id, [flex({ text: `곡 ${id}` }), flex(link('가수', 'MUSIC_PAGE_TYPE_ARTIST')), flex(link('앨범', 'MUSIC_PAGE_TYPE_ALBUM'))], {
  playlistItemData: { videoId: id, playlistSetVideoId: setId }, fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: '4:19' }] } } }], ...extra,
})
const card = (browseId: string | null, title: string, icons: string[]) => ({
  musicTwoRowItemRenderer: {
    title: { runs: [{ text: title }] }, menu: { items: icons.map((iconType) => ({ icon: { iconType } })) },
    navigationEndpoint: browseId ? { browseEndpoint: { browseId } } : { createPlaylistEndpoint: {} },
  },
})

describe('유튜브 응답 해석', () => {
  it('보관함에서 내 목록, 남의 목록, 좋아요를 구분하고 만들기 단추는 뺀다', () => {
    const lists = parseLibrary({ grid: [card(null, '새 재생목록', []), card('VLLM', '좋아요', ['MIX']), card('VLPL1', '내 목록', ['EDIT', 'DELETE']), card('VLPL2', '남의 목록', ['KEEP'])] })
    expect(lists.map(({ id, kind, editable }) => [id, kind, editable])).toEqual([['LM', 'liked', false], ['PL1', 'account', true], ['PL2', 'account', false]])
  })

  it('목록 구역의 곡만 읽고 항목 ID와 재생 불가를 구분한다', () => {
    const page = parseContent({
      contents: [{ musicPlaylistShelfRenderer: {
        contentsReorderable: true,
        contents: [listRow('a', 'S1'), listRow('a', 'S2', { musicItemRendererDisplayPolicy: 'MUSIC_ITEM_RENDERER_DISPLAY_POLICY_GREY_OUT' }),
          { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'NEXT' } } } }],
      } }, { musicShelfRenderer: { contents: [row('추천', [flex({ text: '추천 곡' })])] } }],
      header: { musicResponsiveHeaderRenderer: { secondSubtitle: { runs: [{ text: '트랙 1,234개' }, { text: ' • ' }, { text: '18분' }] } } },
    }, true)
    expect(page).toMatchObject({ next: 'NEXT', found: true, count: 1234, reorderable: true })
    expect(page.entries.map((entry) => [entry.setId, entry.track.id, entry.track.available])).toEqual([['S1', 'a', true], ['S2', 'a', false]])
    expect(page.entries[0].track).toMatchObject({ title: '곡 a', artists: ['가수'], album: '앨범', durationMs: 259_000, thumb: 'https://img/120' })
    const more = parseContent({ onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [listRow('b', 'S3')] } }] }, false)
    expect([more.found, more.next, more.entries.length]).toEqual([true, null, 1])
    expect(parseContent({ contents: {} }, true)).toMatchObject({ found: false, count: null, entries: [] })
    expect(parseContent({ contents: [{ musicPlaylistShelfRenderer: { contents: [listRow('a', 'S1')] } }] }, true).reorderable).toBe(false)
  })

  it('검색 결과에서 연결된 가수와 연결되지 않은 가수, 길이를 읽는다', () => {
    const page = parseSearch({ musicShelfRenderer: {
      contents: [
        row('a', [flex({ text: '노래' }), flex(link('A', 'MUSIC_PAGE_TYPE_ARTIST'), { text: ' 및 ' }, link('B', 'MUSIC_PAGE_TYPE_ARTIST'), { text: ' • ' }, link('앨범', 'MUSIC_PAGE_TYPE_ALBUM'), { text: ' • ' }, { text: '3:15' })]),
        row('b', [flex({ text: '영상' }), flex({ text: '채널' }, { text: ' • ' }, { text: '조회수 3회' }, { text: ' • ' }, { text: '1:02:03' })]),
        { musicResponsiveListItemRenderer: { flexColumns: [flex({ text: '앨범 줄' })] } },
      ],
      continuations: [{ nextContinuationData: { continuation: 'MORE' } }],
    } })
    expect(page.next).toBe('MORE')
    expect(page.tracks.map(({ id, artists, album, durationMs }) => [id, artists, album, durationMs])).toEqual([['a', ['A', 'B'], '앨범', 195_000], ['b', ['채널'], null, 3_723_000]])
  })
})
