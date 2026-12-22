import { contextBridge, ipcRenderer } from 'electron'

/**
 * 유튜브 뮤직 페이지 안에서 실행된다. 문자열로 옮겨지므로 바깥 변수를 쓸 수 없다.
 * 페이지에는 아무것도 공개하지 않고, 재생기 요소만 조작한다.
 */
function bridge(send: (event: unknown) => void) {
  type Player = HTMLElement & {
    loadVideoById(id: string, start?: number): void
    playVideo(): void
    pauseVideo(): void
    seekTo(seconds: number, ahead: boolean): void
    setVolume(volume: number): void
    unMute(): void
    isMuted(): boolean
    getVolume(): number
    getPlayerState(): number
    getCurrentTime(): number
    getDuration(): number
    getVideoData(): { video_id?: string } | undefined
    addEventListener(type: string, listener: (value: never) => void): void
  }
  interface Load { load: number; id: string; startMs: number; title: string; artist: string; thumb: string | null }

  const PLAYING = 1
  const BUFFERING = 3
  /** 유튜브가 자기 추천곡을 틀기 전에 앱이 먼저 멈추는 시점 */
  const END_MARGIN = 0.35
  let player: Player | null = null
  let current: (Load & { confirmed: boolean; playingId: string; since: number; cleared: boolean; done: boolean }) | null = null
  let wantPlaying = false
  let volume = 80
  let ad = false
  let lastTime = 0
  let nudgedAt = 0

  // 미디어 키가 유튜브의 다음 곡이 아니라 앱의 대기열을 움직이게 한다.
  const session = navigator.mediaSession
  Object.defineProperty(Navigator.prototype, 'mediaSession', {
    configurable: true,
    get: () => ({ metadata: null, playbackState: 'none', setActionHandler() {}, setPositionState() {}, setCameraActive() {}, setMicrophoneActive() {} }),
  })
  const actions = { play: 'play', pause: 'pause', stop: 'stop', nexttrack: 'next', previoustrack: 'previous' } as const
  for (const [name, action] of Object.entries(actions)) session.setActionHandler(name as MediaSessionAction, () => send({ type: 'media', action }))

  // ---- 스펙트럼 ----
  let mode: 'bars' | 'wave' | 'off' = 'off'
  let audio: { context: AudioContext; gain: GainNode; analyser: AnalyserNode; output: Map<HTMLMediaElement, MediaElementAudioSourceNode> } | null = null
  function analyse(video: HTMLVideoElement): AnalyserNode {
    if (!audio) {
      const context = new AudioContext()
      const analyser = context.createAnalyser()
      analyser.fftSize = 2048
      analyser.smoothingTimeConstant = 0.72
      const gain = context.createGain()
      gain.connect(analyser)
      audio = { context, gain, analyser, output: new Map() }
    }
    if (!audio.output.has(video)) {
      const source = audio.context.createMediaElementSource(video)
      source.connect(audio.context.destination)
      source.connect(audio.gain)
      audio.output.set(video, source)
    }
    if (audio.context.state !== 'running') void audio.context.resume()
    // 음량을 줄여도 막대 높이는 그대로 보이게 한다.
    audio.gain.gain.value = 1 / Math.max(0.05, video.volume)
    return audio.analyser
  }
  setInterval(() => {
    const video = document.querySelector('video')
    if (mode === 'off' || !video || video.paused || !current?.confirmed) return
    try {
      const analyser = analyse(video)
      const values: number[] = []
      if (mode === 'wave') {
        const data = new Uint8Array(analyser.fftSize)
        analyser.getByteTimeDomainData(data)
        for (let index = 0; index < 76; index += 1) values.push(data[Math.floor((index * data.length) / 76)])
      } else {
        const data = new Uint8Array(analyser.frequencyBinCount)
        analyser.getByteFrequencyData(data)
        // 귀에 고르게 들리도록 50Hz~16kHz를 로그 간격으로 나눈다.
        const hz = analyser.context.sampleRate / analyser.fftSize
        for (let band = 0; band < 19; band += 1) {
          const from = Math.floor((50 * 320 ** (band / 19)) / hz)
          const to = Math.max(from + 1, Math.floor((50 * 320 ** ((band + 1) / 19)) / hz))
          values.push(Math.max(...data.subarray(from, to)))
        }
      }
      send({ type: 'spectrum', values })
    } catch {
      mode = 'off'
    }
  }, 33)

  // ---- 재생 ----
  function start(): void {
    if (!player || !current) return
    current.since = Date.now()
    nudgedAt = current.since
    player.loadVideoById(current.id, current.startMs / 1000)
  }
  function applyVolume(): void {
    if (!player) return
    if (player.isMuted()) player.unMute()
    if (Math.round(player.getVolume()) !== volume) player.setVolume(volume)
  }

  setInterval(() => {
    if (!player) {
      const found = document.querySelector<Player>('#movie_player')
      if (typeof found?.loadVideoById !== 'function') return
      player = found
      found.addEventListener('onError', ((code: number) => {
        if (current && !current.done) send({ type: 'error', load: current.load, message: [100, 101, 150].includes(code) ? '재생할 수 없는 곡입니다' : `유튜브 오류 ${code}` })
      }) as (value: never) => void)
      applyVolume()
      if (current && wantPlaying) start()
    }
    const showing = player.classList.contains('ad-showing')
    if (showing !== ad) {
      ad = showing
      send({ type: 'ad', on: ad })
    }
    if (!current || current.done || ad) return
    const id = player.getVideoData()?.video_id ?? ''
    const state = player.getPlayerState()
    if (!current.confirmed) {
      if (state !== PLAYING) current.cleared = true
      // 페이지를 연 뒤 첫 곡은 다 불러오고도 멈춰 있을 때가 있어 재생을 다시 요청한다.
      if (wantPlaying && state !== PLAYING && state !== BUFFERING && Date.now() - nudgedAt > 700) {
        nudgedAt = Date.now()
        player.playVideo()
      }
      // 유튜브가 같은 곡의 다른 영상으로 바꿔 틀 수 있어, 이전 곡이 내려간 뒤라면 ID가 달라도 받아들인다.
      if (state !== PLAYING || (id !== current.id && !current.cleared && Date.now() - current.since < 6000)) return
      current.confirmed = true
      current.playingId = id
      applyVolume()
      session.metadata = new MediaMetadata({ title: current.title, artist: current.artist, artwork: current.thumb ? [{ src: current.thumb }] : [] })
      if (!wantPlaying) player.pauseVideo()
    }
    const position = player.getCurrentTime()
    const duration = player.getDuration()
    if (id !== current.playingId || (state === PLAYING && duration > 0 && duration - position < END_MARGIN)) {
      current.done = true
      player.pauseVideo()
      send({ type: 'ended', load: current.load })
      return
    }
    const playing = state === PLAYING
    session.playbackState = playing ? 'playing' : 'paused'
    if (Date.now() - lastTime < 240) return
    lastTime = Date.now()
    send({ type: 'time', load: current.load, positionMs: position * 1000, durationMs: duration * 1000, playing, buffering: state === BUFFERING })
  }, 50)

  return {
    load(next: Load) {
      current = { ...next, confirmed: false, playingId: next.id, since: Date.now(), cleared: false, done: false }
      wantPlaying = true
      start()
    },
    play() {
      wantPlaying = true
      player?.playVideo()
    },
    pause() {
      wantPlaying = false
      player?.pauseVideo()
    },
    seek(ms: number) { player?.seekTo(ms / 1000, true) },
    volume(value: number) {
      volume = value
      applyVolume()
    },
    spectrum(value: 'bars' | 'wave' | 'off') { mode = value },
  }
}

if (location.hostname === 'music.youtube.com') {
  const send = (event: unknown) => ipcRenderer.send('youtube:event', event)
  const api = contextBridge.executeInMainWorld({ func: bridge, args: [send] }) as ReturnType<typeof bridge>
  ipcRenderer.on('youtube:command', (_event, name: keyof typeof api, value: unknown) => (api[name] as (value: unknown) => void)(value))
  // 새로 열린 페이지가 음량, 스펙트럼, 재생 중이던 곡을 다시 받게 한다.
  ipcRenderer.send('youtube:ready')
}
