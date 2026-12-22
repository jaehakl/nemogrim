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
import { Windows, type SavedWindows } from './windows/manager'
import type { YoutubeApi } from './youtube/api'
import { YoutubeClient } from './youtube/client'
import { YoutubeWindow } from './youtube/window'

const DATA_DIR = process.env.NEMOGRIM_MUSIC_DATA_DIR ?? join(app.getAppPath(), 'data')
const FAKE = process.env.NEMOGRIM_MUSIC_FAKE === '1'
const RESYNC_AFTER_MS = 5 * 60_000

mkdirSync(DATA_DIR, { recursive: true })
app.setPath('userData', join(DATA_DIR, 'electron'))

async function load(window: BrowserWindow, page: 'player' | 'manager'): Promise<void> {
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/${page}.html`)
  else await window.loadFile(join(import.meta.dirname, `../renderer/${page}.html`))
}

async function start(): Promise<void> {
  const db = openDatabase(join(DATA_DIR, 'music.sqlite3'))
  const store = new LibraryStore(db)

  const windows = new Windows(store.setting<SavedWindows | null>('windows', null), (value) => store.saveSetting('windows', value),
    (state) => send('windowsChanged', state))

  function sendTo<K extends keyof Events>(window: BrowserWindow, event: K, payload: Events[K]): void {
    if (!window.isDestroyed()) window.webContents.send(event, payload)
  }
  function send<K extends keyof Events>(event: K, payload: Events[K]): void {
    sendTo(windows.player, event, payload)
    sendTo(windows.library, event, payload)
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
      if (!windows.player.isDestroyed() && windows.player.isVisible() && !windows.player.isMinimized()) sendTo(windows.player, 'spectrum', values)
    },
    error: (message) => send('problem', message),
    save: (saved) => store.saveSetting('player', saved),
  }, store.setting<SavedPlayer | null>('player', null))

  registerIpc({
    store, sync, editor, api, player, backend, windows, changed,
    login: () => youtube?.login(),
    async logout() {
      player.stop()
      await youtube?.logout()
    },
  })

  windows.player.on('focus', () => {
    if (sync.account.syncedAt && Date.now() - sync.account.syncedAt > RESYNC_AFTER_MS) void sync.sync()
  })
  app.on('second-instance', () => {
    if (windows.player.isDestroyed()) return
    if (windows.player.isMinimized()) windows.player.restore()
    windows.player.show()
    windows.player.focus()
  })
  windows.player.on('closed', () => {
    player.shutdown()
    if (!windows.library.isDestroyed()) windows.library.destroy()
    youtube?.destroy()
    app.quit()
  })

  if (FAKE) {
    sync.update({ status: 'ready' })
    void sync.sync()
  } else void youtube!.start()
  await Promise.all([load(windows.player, 'player'), load(windows.library, 'manager')])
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
