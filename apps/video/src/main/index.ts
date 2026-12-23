import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog } from 'electron'
import type { Events } from '@shared/ipc'
import { openDatabase } from './db/database'
import { ExportManager } from './export/manager'
import { registerIpc } from './ipc'
import { LibraryService } from './library/service'
import { LibraryStore } from './library/store'
import { MediaServer } from './media/server'
import { Thumbnails } from './media/thumbs'
import { createMainWindow } from './window'

/** 배포본은 다시 빌드하면 폴더가 통째로 바뀌고 남에게 줄 수도 있으므로 데이터를 사용자 폴더에 둔다. */
const DATA_DIR = process.env.NEMOGRIM_VIDEO_DATA_DIR ??
  (app.isPackaged ? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Nemogrim Video') : join(app.getAppPath(), 'data'))

if (app.isPackaged) process.env.NEMOGRIM_FFMPEG_DIR ??= join(process.resourcesPath, 'ffmpeg')
mkdirSync(DATA_DIR, { recursive: true })
app.setPath('userData', join(DATA_DIR, 'electron'))

async function start(): Promise<void> {
  const db = openDatabase(join(DATA_DIR, 'video.sqlite3'))
  const store = new LibraryStore(db)
  const thumbs = new Thumbnails(join(DATA_DIR, 'thumbs'))
  const server = new MediaServer(store, thumbs, () => changed())
  await server.start()

  const { window, setMini } = createMainWindow(DATA_DIR, join(import.meta.dirname, '../preload/index.cjs'))

  function send<K extends keyof Events>(event: K, payload: Events[K]): void {
    if (!window.isDestroyed()) window.webContents.send(event, payload)
  }

  // 폴더를 추가하면 변경이 몰리므로 묶어서 알린다.
  let timer: NodeJS.Timeout | null = null
  const changed = () => {
    timer ??= setTimeout(() => {
      timer = null
      send('libraryChanged', undefined)
    }, 80)
  }

  const library = new LibraryService(store, thumbs, changed)
  const exports = new ExportManager(store, join(DATA_DIR, 'tmp'), (job) => send('exportProgress', job))
  await exports.cleanLeftovers()
  registerIpc({ store, library, thumbs, server, exports, window, changed, setMini })

  window.on('enter-full-screen', () => send('fullscreenChanged', true))
  window.on('leave-full-screen', () => send('fullscreenChanged', false))
  let lastCheck = 0
  window.on('focus', () => {
    if (Date.now() - lastCheck < 30_000) return
    lastCheck = Date.now()
    void library.checkMissing()
  })
  window.on('close', (event) => {
    if (!exports.hasRunning()) return
    event.preventDefault()
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', buttons: ['계속 내보내기', '중단하고 종료'], defaultId: 0, cancelId: 0,
      message: '내보내기가 진행 중입니다. 종료하면 중단됩니다.',
    })
    if (choice === 1) void exports.shutdown().then(() => window.destroy())
  })
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('will-quit', () => {
    library.stop()
    server.stop()
  })

  library.resume()
  void library.checkMissing()
  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch((error: unknown) => {
    dialog.showErrorBox('Nemogrim Video를 시작할 수 없습니다', error instanceof Error ? error.message : String(error))
    app.exit(1)
  })
}
