import { join } from 'node:path'
import { BrowserWindow, ipcMain, session, type Session } from 'electron'
import type { SpectrumMode, Track } from '@shared/types'
import type { BackendEvent, PlayerBackend } from '../player/backend'

const HOME = 'https://music.youtube.com/'
const LOGIN = 'https://accounts.google.com/ServiceLogin?service=youtube&continue=' + encodeURIComponent(
  `https://www.youtube.com/signin?action_handle_signin=true&next=${encodeURIComponent(HOME)}`)
const HOSTS = /(^|\.)(youtube\.com|google\.com|google\.co\.kr)$/

function isAllowed(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url)
    return protocol === 'https:' && HOSTS.test(hostname)
  } catch {
    return false
  }
}

/** 로그인과 재생을 맡는 유튜브 뮤직 창. 평소에는 숨겨 둔다. */
export class YoutubeWindow implements PlayerBackend {
  readonly session: Session = session.fromPartition('persist:ytmusic')
  private readonly window: BrowserWindow
  private listener: (event: BackendEvent) => void = () => {}
  private ready = false
  private signingIn = false
  private closing = false
  private volume = 80
  private spectrum: SpectrumMode = 'off'
  private loaded: { load: number; id: string; startMs: number; title: string; artist: string; thumb: string | null } | null = null

  constructor(private readonly onAccount: (status: 'signedOut' | 'ready' | 'unavailable') => void, private readonly onCookie: () => void) {
    this.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    this.window = new BrowserWindow({
      width: 1000, height: 760, show: false, title: 'YouTube Music', autoHideMenuBar: true, backgroundColor: '#030303',
      webPreferences: {
        session: this.session, preload: join(import.meta.dirname, '../preload/youtube.cjs'),
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        // 숨긴 창에서도 곡이 끝나는 시점을 놓치지 않아야 한다.
        backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required',
      },
    })
    this.window.removeMenu()
    const { webContents } = this.window
    webContents.on('will-navigate', (event, url) => {
      if (!isAllowed(url)) event.preventDefault()
    })
    webContents.setWindowOpenHandler(({ url }) => {
      if (isAllowed(url)) void this.open(url)
      return { action: 'deny' }
    })
    webContents.on('did-start-navigation', (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.ready = false
    })
    webContents.on('did-navigate', () => void this.check())
    webContents.on('render-process-gone', () => void this.open(HOME))
    // 닫으면 재생도 끝나므로 숨기기만 한다.
    this.window.on('close', (event) => {
      if (this.closing) return
      event.preventDefault()
      this.window.hide()
      if (this.signingIn) {
        this.signingIn = false
        void this.open(HOME)
      }
    })
    ipcMain.on('youtube:event', (event, value: BackendEvent) => {
      if (event.sender !== webContents || event.senderFrame !== webContents.mainFrame) return
      if (value.type === 'ad') this.showAd(value.on)
      this.listener(value)
    })
    ipcMain.on('youtube:ready', (event) => {
      if (event.sender !== webContents || event.senderFrame !== webContents.mainFrame) return
      this.ready = true
      this.command('volume', this.volume)
      this.command('spectrum', this.spectrum)
      if (this.loaded) this.command('load', this.loaded)
    })
    this.session.cookies.on('changed', (_event, cookie) => {
      if (/SID/.test(cookie.name)) this.onCookie()
    })
  }

  async start(): Promise<void> {
    await this.open(HOME)
  }

  private async open(url: string): Promise<void> {
    if (this.closing) return
    // 이동이 다른 이동으로 바뀌면 거절되지만, 결과는 did-navigate에서 확인한다.
    await this.window.loadURL(url).catch(() => undefined)
  }

  async isSignedIn(): Promise<boolean> {
    return (await this.session.cookies.get({ url: HOME, name: 'SAPISID' })).length > 0
  }

  cookie = async (): Promise<string> =>
    (await this.session.cookies.get({ url: HOME })).map(({ name, value }) => `${name}=${value}`).join('; ')

  private async check(): Promise<void> {
    const { hostname, pathname } = new URL(this.window.webContents.getURL() || 'about:blank')
    const signedIn = await this.isSignedIn()
    if (this.closing) return
    if (hostname === 'music.youtube.com' && signedIn) {
      if (this.signingIn) {
        this.signingIn = false
        this.window.hide()
      }
      return this.onAccount('ready')
    }
    if (this.signingIn) return
    // 한국에서는 Premium 구독이 없으면 안내 페이지로 넘어간다.
    if (signedIn && pathname.startsWith('/musicpremium')) return this.onAccount('unavailable')
    if (!signedIn) this.onAccount('signedOut')
  }

  login(): void {
    this.signingIn = true
    this.window.show()
    this.window.focus()
    void this.open(LOGIN)
  }

  /** 이 앱의 로그인만 지운다. */
  async logout(): Promise<void> {
    this.loaded = null
    await this.session.clearStorageData()
    this.onCookie()
    await this.open(HOME)
  }

  /** 건너뛰기를 누를 수 있도록 광고가 나올 때만 창을 보여준다. */
  private showAd(on: boolean): void {
    if (this.signingIn || this.closing) return
    if (on) this.window.showInactive()
    else this.window.hide()
  }

  destroy(): void {
    this.closing = true
    this.ready = false
    this.window.destroy()
  }

  // ---- 재생 ----

  private command(name: string, value?: unknown): void {
    if (this.ready) this.window.webContents.send('youtube:command', name, value)
  }

  listen(listener: (event: BackendEvent) => void): void {
    this.listener = listener
  }

  load(load: number, track: Track, positionMs: number): void {
    this.loaded = { load, id: track.id, startMs: positionMs, title: track.title, artist: track.artists.join(', '), thumb: track.thumb }
    this.command('load', this.loaded)
  }

  play(): void { this.command('play') }

  pause(): void {
    // 멈춘 뒤 페이지가 새로 열려도 저절로 다시 재생되지 않게 한다.
    if (!this.ready) this.loaded = null
    this.command('pause')
  }

  seek(positionMs: number): void { this.command('seek', positionMs) }

  setVolume(volume: number): void {
    this.volume = volume
    this.command('volume', volume)
  }

  setSpectrum(mode: SpectrumMode): void {
    this.spectrum = mode
    this.command('spectrum', mode)
  }
}
