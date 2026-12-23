import type { Home, SearchKind, SearchPage, SpectrumMode, Track } from '@shared/types'
import type { BackendEvent, PlayerBackend } from './player/backend'
import type { EditAction, RemoteContent, RemotePlaylist, UpNext, UpNextRequest, YoutubeApi } from './youtube/api'

const song = (id: string, title: string, artist: string, album: string | null, seconds: number, available = true): Track =>
  ({ id, title, artists: [artist], album, durationMs: seconds * 1000, thumb: null, available })

const SONGS = [
  song('s01', '새벽 버스', '오월의 정원', '첫차', 221), song('s02', '창가 자리', '오월의 정원', '첫차', 198),
  song('s03', 'Paper Boats', 'Low Tide Club', 'Harbor', 254), song('s04', 'Harbor Lights', 'Low Tide Club', 'Harbor', 305),
  song('s05', '여름의 끝', '김단비', '계절 일기', 187), song('s06', '첫눈', '김단비', '계절 일기', 243),
  song('s07', '여름의 끝 (Official Video)', '김단비', null, 189), song('s08', 'Night Shift', 'Neon Alley', 'Afterhours', 276),
  song('s09', '지워진 노래', '알 수 없음', null, 200, false), song('s10', 'Slow Orbit', 'Neon Alley', 'Afterhours', 412),
]

/** 테스트용 유튜브. 실제 계정과 네트워크를 쓰지 않는다. */
export class FakeYoutube implements YoutubeApi {
  private nextId = 1
  /** 추천으로 준 곡. 목록에 넣어도 같은 곡이어야 한다. */
  private readonly served = new Map<string, Track>()
  readonly lists = new Map<string, RemotePlaylist & { entries: { setId: string; track: Track }[] }>()
  /** 다음 편집 요청을 이 횟수만큼 성공시킨 뒤 실패하게 한다. */
  failAfter: number | null = null

  constructor(readonly songs: Track[] = SONGS) {
    this.seed('LM', '좋아요 표시한 음악', [2, 5], false)
    this.seed('PL-commute', '출근길', [0, 1, 2, 4, 6, 0], true)
    this.seed('PL-night', '밤 산책', [7, 9, 8, 3], true)
    this.seed('PL-other', '친구의 목록', [3, 4], false)
  }

  private wrap = (track: Track) => ({ setId: `set${this.nextId++}`, track })

  private seed(id: string, title: string, songs: number[], editable: boolean): void {
    this.lists.set(id, { id, title, kind: id === 'LM' ? 'liked' : 'account', editable, thumb: null, entries: songs.flatMap((index) => (this.songs[index] ? [this.wrap(this.songs[index])] : [])) })
  }

  private list(id: string) {
    const list = this.lists.get(id)
    if (!list) throw new Error('없는 목록입니다')
    return list
  }

  async playlists(): Promise<RemotePlaylist[]> {
    return [...this.lists.values()].map(({ entries: _entries, ...list }) => list)
  }

  async content(id: string): Promise<RemoteContent> {
    const list = this.list(id)
    return { reorderable: list.editable, entries: list.entries.map((entry) => ({ ...entry })) }
  }

  async search(query: string, _kind: SearchKind, _next?: string): Promise<SearchPage> {
    const text = query.toLowerCase()
    const extra = song('x01', `${query} (검색한 곡)`, '새 가수', '새 앨범', 210)
    return { tracks: [extra, ...this.songs.filter((track) => `${track.title} ${track.artists.join()}`.toLowerCase().includes(text))], next: null }
  }

  /** 부를 때마다 처음 보는 추천곡 6개를 준다. */
  async upNext(request: UpNextRequest): Promise<UpNext> {
    const page = 'next' in request ? Number(request.next) : 1
    const tracks = Array.from({ length: 6 }, (_, index) => song(`r${page}${index}`, `추천곡 ${page}-${index + 1}`, '추천 가수', '추천 앨범', 180 + index))
    for (const track of tracks) this.served.set(track.id, track)
    return { tracks, next: String(page + 1) }
  }

  async home(filter?: string): Promise<Home> {
    const card = (kind: Home['sections'][number]['items'][number]['kind'], id: string, title: string, detail: string) => ({ kind, id, title, detail, thumb: null })
    return {
      filters: [{ title: '운동', params: 'workout' }, { title: '집중', params: 'focus' }],
      sections: [
        { title: '맞춤 믹스', items: Array.from({ length: 8 }, (_, index) => card('mix', `RDTMAK-${index}`, `${filter ? '운동 ' : ''}내 믹스 ${index + 1}`, 'Low Tide Club, 김단비, 오월의 정원')) },
        { title: '추천 재생목록', items: [card('playlist', 'PL-other', '친구의 목록', '재생목록 • 2곡')] },
        { title: '빠른 선곡', items: [card('song', 'r10', '추천곡 1-1', '추천 가수')] },
      ],
    }
  }

  async create(title: string): Promise<string> {
    const id = `PL-new${this.nextId++}`
    this.lists.set(id, { id, title, kind: 'account', editable: true, thumb: null, entries: [] })
    return id
  }

  async remove(id: string): Promise<void> {
    this.list(id)
    this.lists.delete(id)
  }

  async edit(id: string, actions: EditAction[]): Promise<void> {
    if (this.failAfter !== null && this.failAfter-- <= 0) {
      this.failAfter = null
      throw new Error('연결이 끊겼습니다')
    }
    const list = this.list(id)
    for (const action of actions) {
      if (action.type === 'rename') list.title = action.title
      else if (action.type === 'add') {
        const track = this.songs.find((item) => item.id === action.trackId) ?? this.served.get(action.trackId) ?? song(action.trackId, `${action.trackId} (검색한 곡)`, '새 가수', '새 앨범', 210)
        list.entries.push(this.wrap(track))
      } else {
        const index = list.entries.findIndex((entry) => entry.setId === action.setId)
        if (index < 0) throw new Error('없는 항목입니다')
        const [entry] = list.entries.splice(index, 1)
        if (action.type === 'move') {
          list.entries.splice(action.before === null ? list.entries.length : list.entries.findIndex((item) => item.setId === action.before), 0, entry)
        }
      }
    }
  }
}

/** 소리 없이 시간만 흐르는 재생기 */
export class FakePlayer implements PlayerBackend {
  private listener: (event: BackendEvent) => void = () => {}
  private current: { load: number; positionMs: number; durationMs: number } | null = null
  private playing = false
  private mode: SpectrumMode = 'off'
  private phase = 0

  constructor() {
    setInterval(() => this.tick(), 100)
  }

  private tick(): void {
    const { current } = this
    if (!current) return
    if (this.playing) current.positionMs += 100
    if (this.playing && current.positionMs >= current.durationMs) {
      this.playing = false
      return this.listener({ type: 'ended', load: current.load })
    }
    this.listener({ type: 'time', ...current, playing: this.playing, buffering: false })
    if (!this.playing || this.mode === 'off') return
    this.phase += 0.6
    const wave = this.mode === 'wave'
    this.listener({ type: 'spectrum', values: Array.from({ length: wave ? 76 : 19 }, (_, index) => (wave
      ? Math.round(128 + 70 * Math.sin(index / 5 + this.phase))
      : Math.round(Math.max(20, 220 - index * 8 + 35 * Math.sin(index + this.phase))))) })
  }

  listen(listener: (event: BackendEvent) => void): void { this.listener = listener }
  load(load: number, track: Track, positionMs: number): void {
    this.current = { load, positionMs, durationMs: track.durationMs ?? 180_000 }
    this.playing = true
  }
  play(): void { this.playing = true }
  pause(): void { this.playing = false }
  seek(positionMs: number): void { if (this.current) this.current.positionMs = positionMs }
  setVolume(): void {}
  setSpectrum(mode: SpectrumMode): void { this.mode = mode }
}
