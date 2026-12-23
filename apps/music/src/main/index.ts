import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog, type BrowserWindow } from 'electron'
import type { Events } from '@shared/ipc'
import { openDatabase } from './db/database'
import { registerIpc } from './ipc'
import { PlaylistEditor } from './library/editor'
import { LibraryStore } from './library/store'
import { LibrarySync } from './library/sync'
import type { PlayerBackend } from './player/backend'
import { PlayerController, type SavedPlayer } from './player/controller'
import { PlayRecorder } from './stats/recorder'
import type { WindowSettings } from './windows/layout'
import { MusicWindow } from './windows/manager'
import type { YoutubeApi } from './youtube/api'
import { YoutubeClient } from './youtube/client'
import { YoutubeWindow } from './youtube/window'

/** 배포본은 다시 빌드하면 폴더가 통째로 바뀌고 남에게 줄 수도 있으므로 데이터를 사용자 폴더에 둔다. */
const DATA_DIR = process.env.NEMOGRIM_MUSIC_DATA_DIR ??
  (app.isPackaged ? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Nemogrim Music') : join(app.getAppPath(), 'data'))
const FAKE = process.env.NEMOGRIM_MUSIC_FAKE === '1'
const RESYNC_AFTER_MS = 5 * 60_000

mkdirSync(DATA_DIR, { recursive: true })
app.setPath('userData', join(DATA_DIR, 'electron'))

async function load(window: BrowserWindow): Promise<void> {
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/player.html`)
  else await window.loadFile(join(import.meta.dirname, '../renderer/player.html'))
}

async function start(): Promise<void> {
  const db = openDatabase(join(DATA_DIR, 'music.sqlite3'))
  const store = new LibraryStore(db)

  const music = new MusicWindow(store.setting<WindowSettings | null>('windows', null), (value) => store.saveSetting('windows', value),
    (state) => send('windowsChanged', state))

  const { window } = music
  function send<K extends keyof Events>(event: K, payload: Events[K]): void {
    if (!window.isDestroyed()) window.webContents.send(event, payload)
  }

  // 동기화 중에는 변경이 몰리므로 묶어서 알린다.
  let timer: NodeJS.Timeout | null = null
  const changed = () => {
    timer ??= setTimeout(() => {
      timer = null
      send('libraryChanged', undefined)
    }, 80)
  }

  let api: YoutubeApi
  let backend: PlayerBackend
  let youtube: YoutubeWindow | null = null
  if (FAKE) {
    const fake = await import('./fake')
    api = new fake.FakeYoutube()
    backend = new fake.FakePlayer()
  } else {
    youtube = new YoutubeWindow((status) => {
      const before = sync.account.status
      if (before === status) return
      sync.update({ status })
      if (status === 'ready') void sync.sync()
    }, () => client.reset())
    const client = new YoutubeClient(youtube.cookie)
    api = client
    backend = youtube
  }

  const editor = new PlaylistEditor(api, store, changed)
  const sync: LibrarySync = new LibrarySync(store, editor, { library: changed, account: () => send('accountChanged', { ...sync.account }) })
  const recorder = new PlayRecorder(db, changed)
  const player = new PlayerController(backend, recorder, {
    state: (state) => send('playerChanged', state),
    progress: (progress) => send('progress', progress),
    spectrum: (values) => {
      if (!window.isDestroyed() && window.isVisible() && !window.isMinimized()) send('spectrum', values)
    },
    error: (message) => send('problem', message),
    save: (saved) => store.saveSetting('player', saved),
  }, (request) => api.upNext(request), store.setting<SavedPlayer | null>('player', null))

  registerIpc({
    store, sync, editor, api, player, backend, music, changed,
    login: () => youtube?.login(),
    async logout() {
      player.stop()
      await youtube?.logout()
    },
  })

  window.on('focus', () => {
    if (sync.account.syncedAt && Date.now() - sync.account.syncedAt > RESYNC_AFTER_MS) void sync.sync()
  })
  app.on('second-instance', () => {
    if (window.isDestroyed()) return
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
  })
  window.on('closed', () => {
    player.shutdown()
    youtube?.destroy()
    app.quit()
  })

  if (FAKE) {
    sync.update({ status: 'ready' })
    void sync.sync()
  } else void youtube!.start()
  await load(window)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch((error: unknown) => {
    dialog.showErrorBox('Nemogrim Music을 시작할 수 없습니다', error instanceof Error ? error.message : String(error))
    app.exit(1)
  })
}
