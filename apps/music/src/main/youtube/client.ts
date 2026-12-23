import { Innertube } from 'youtubei.js'
import type { Home, HomeSection, SearchKind, SearchPage } from '@shared/types'
import type { EditAction, RemoteContent, RemotePlaylist, UpNext, UpNextRequest, YoutubeApi } from './api'
import { parseContent, parseHome, parseLibrary, parsePanel, parseSearch, nextToken, collect } from './parse'

const SEARCH_PARAMS: Record<SearchKind, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQBRAKEAMQBA%3D%3D',
}
const MAX_PAGES = 100
const MAX_HOME_PAGES = 6

const toRequest = (action: EditAction) => {
  switch (action.type) {
    // 겹치는 곡을 건너뛸지는 앱이 미리 정하므로 유튜브의 중복 확인은 끈다.
    case 'add': return { action: 'ACTION_ADD_VIDEO', addedVideoId: action.trackId, dedupeOption: 'DEDUPE_OPTION_SKIP' }
    case 'remove': return { action: 'ACTION_REMOVE_VIDEO', setVideoId: action.setId, removedVideoId: action.trackId }
    case 'move': return {
      action: 'ACTION_MOVE_VIDEO_BEFORE', setVideoId: action.setId,
      ...(action.before && { movedSetVideoIdSuccessor: action.before }),
    }
    case 'rename': return { action: 'ACTION_SET_PLAYLIST_NAME', playlistName: action.title }
  }
}

export class YoutubeClient implements YoutubeApi {
  private client: Promise<Innertube> | null = null

  /** cookie는 로그인 세션에서 요청할 때마다 읽으며 어디에도 저장하지 않는다. */
  constructor(private readonly cookie: () => Promise<string>, private readonly retryMs = 800) {}

  /** 로그인 쿠키가 바뀌면 다음 요청에서 새로 연결한다. */
  reset(): void {
    this.client = null
  }

  private connect(): Promise<Innertube> {
    this.client ??= this.cookie().then((cookie) => Innertube.create({ cookie, lang: 'ko', location: 'KR', retrieve_player: false }))
    this.client.catch(() => this.reset())
    return this.client
  }

  private async send(path: string, args: Record<string, unknown>, retry: boolean): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      const { actions } = await this.connect()
      const response = await actions.execute(path as '/browse', { ...args, client: 'YTMUSIC' }) as { success: boolean; status_code: number; data: unknown }
      if (response.success) return response.data
      if (response.status_code === 401 || response.status_code === 403) throw new Error('유튜브 로그인이 만료되었습니다. 다시 로그인하세요.')
      throw new Error(`유튜브가 요청을 처리하지 못했습니다 (${response.status_code})`)
    } catch (error) {
      this.reset()
      if (!retry) throw error instanceof TypeError ? new Error('유튜브에 연결하지 못했습니다. 인터넷 연결을 확인하세요.') : error
      await new Promise((resolve) => setTimeout(resolve, 800))
      return this.send(path, args, false)
    }
  }

  async playlists(): Promise<RemotePlaylist[]> {
    const result: RemotePlaylist[] = []
    let args: Record<string, unknown> = { browseId: 'FEmusic_liked_playlists' }
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const data = await this.send('/browse', args, true)
      // 형식이 바뀌어 하나도 못 읽은 것을 '목록 없음'으로 보면 로컬 정보가 지워진다.
      if (page === 0 && !collect(data, 'musicTwoRowItemRenderer').length) throw new Error('보관함 응답을 읽지 못했습니다')
      result.push(...parseLibrary(data))
      const token = nextToken(data)
      if (!token || token === args.continuation) return [...new Map(result.map((item) => [item.id, item])).values()]
      args = { continuation: token }
    }
    throw new Error('재생목록이 너무 많아 끝까지 읽지 못했습니다')
  }

  async content(playlistId: string): Promise<RemoteContent> {
    let data = await this.send('/browse', { browseId: `VL${playlistId}` }, true)
    // 방금 만든 목록은 준비될 때까지 내용 없는 응답이 온다.
    for (let attempt = 0; !data?.contents && attempt < 5; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, this.retryMs))
      data = await this.send('/browse', { browseId: `VL${playlistId}` }, true)
    }
    let page = parseContent(data, true)
    if (!page.found && (page.count || !data?.contents)) throw new Error('재생목록 응답을 읽지 못했습니다')
    const { reorderable } = page
    const entries = [...page.entries]
    const seen = new Set<string>()
    while (page.next && !seen.has(page.next)) {
      if (seen.size >= MAX_PAGES) throw new Error('재생목록이 너무 길어 끝까지 읽지 못했습니다')
      seen.add(page.next)
      page = parseContent(await this.send('/browse', { continuation: page.next }, true), false)
      if (!page.found) throw new Error('재생목록을 끝까지 읽지 못했습니다')
      entries.push(...page.entries)
    }
    // 남의 목록에는 항목 ID가 없을 수 있다. 편집하지 않으므로 순서로 구분한다.
    return { reorderable, entries: entries.map((entry, index) => ({ ...entry, setId: entry.setId || `${entry.track.id}#${index}` })) }
  }

  async search(query: string, kind: SearchKind, next?: string): Promise<SearchPage> {
    return parseSearch(await this.send('/search', next ? { continuation: next } : { query, params: SEARCH_PARAMS[kind] }, true))
  }

  async upNext(request: UpNextRequest): Promise<UpNext> {
    const args = 'next' in request ? { continuation: request.next }
      : 'videoId' in request ? { videoId: request.videoId, playlistId: `RDAMVM${request.videoId}`, params: 'wAEB' }
        : { playlistId: request.playlistId }
    const data = await this.send('/next', { ...args, isAudioOnly: true, enablePersistentPlaylistPanel: true, tunerSettingValue: 'AUTOMIX_SETTING_NORMAL' }, true)
    const page = parsePanel(data)
    if (!page) throw new Error('추천곡 응답을 읽지 못했습니다')
    return page
  }

  async home(filter?: string): Promise<Home> {
    let page = parseHome(await this.send('/browse', { browseId: 'FEmusic_home', ...(filter && { params: filter }) }, true))
    if (!page.found) throw new Error('추천 응답을 읽지 못했습니다')
    const { filters } = page
    const sections = [...page.sections]
    for (let count = 1; page.next && count < MAX_HOME_PAGES; count += 1) {
      page = parseHome(await this.send('/browse', { continuation: page.next }, true))
      sections.push(...page.sections)
    }
    // 맞춤 믹스는 홈에서 한참 아래에 있을 때가 많아 앞으로 옮긴다.
    const mixed = (section: HomeSection) => Number(section.items.every((item) => item.kind === 'mix'))
    return { filters, sections: sections.sort((a, b) => mixed(b) - mixed(a)) }
  }

  async create(title: string): Promise<string> {
    const data = await this.send('/playlist/create', { title, privacyStatus: 'PRIVATE', videoIds: [] }, false)
    if (!data?.playlistId) throw new Error('재생목록을 만들지 못했습니다')
    return data.playlistId
  }

  async remove(playlistId: string): Promise<void> {
    await this.send('/playlist/delete', { playlistId }, false)
  }

  async edit(playlistId: string, actions: EditAction[]): Promise<void> {
    const data = await this.send('/browse/edit_playlist', { playlistId, actions: actions.map(toRequest) }, false)
    if (data?.status !== 'STATUS_SUCCEEDED') {
      const reason = collect(data?.actions, 'text').find((text) => typeof text === 'string')
      throw new Error(reason ? `유튜브가 편집을 거절했습니다: ${reason}` : '유튜브가 편집을 거절했습니다')
    }
  }
}
