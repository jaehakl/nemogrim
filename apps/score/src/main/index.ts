import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app, dialog } from 'electron'
import type { Events } from '@shared/ipc'
import { ORCHESTRA } from '@shared/orchestra'
import { openDatabase } from './db/database'
import { registerIpc } from './ipc'
import { Store } from './library/store'
import { SampleLibrary } from './samples/library'
import { Orchestra } from './samples/orchestra'
import { Transcriber } from './transcribe/manager'
import { createMainWindow } from './window'

/** 배포본은 다시 빌드하면 폴더가 통째로 바뀌고 남에게 줄 수도 있으므로 데이터를 사용자 폴더에 둔다. */
const DATA_DIR = process.env.NEMOGRIM_SCORE_DATA_DIR ??
  (app.isPackaged ? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Nemogrim Score') : join(app.getAppPath(), 'data'))
const CLOSE_LIMIT_MS = 5000

if (app.isPackaged) process.env.NEMOGRIM_FFMPEG_DIR ??= join(process.resourcesPath, 'ffmpeg')
mkdirSync(DATA_DIR, { recursive: true })
app.setPath('userData', join(DATA_DIR, 'electron'))

async function start(): Promise<void> {
  const store = new Store(openDatabase(join(DATA_DIR, 'score.sqlite3')))
  const window = createMainWindow(DATA_DIR, join(import.meta.dirname, '../preload/index.cjs'))

  function send<K extends keyof Events>(event: K, payload: Events[K]): void {
    if (!window.isDestroyed()) window.webContents.send(event, payload)
  }

  const samples = new SampleLibrary(join(DATA_DIR, 'samples'), store)
  const orchestra = new Orchestra(samples.folder(ORCHESTRA.source), store, (state) => send('orchestraChanged', state))
  const transcriber = new Transcriber(
    join(DATA_DIR, 'transcriber'), DATA_DIR,
    (state) => send('transcriberChanged', state), (progress) => send('transcribeProgress', progress),
  )

  let closing = false
  const close = () => {
    closing = true
    if (!window.isDestroyed()) window.close()
  }
  registerIpc({
    store, samples, orchestra, transcriber, window, tmp: join(DATA_DIR, 'tmp'),
    instrumentsChanged: () => send('instrumentsChanged', undefined), readyToClose: close,
  })

  window.on('close', (event) => {
    if (closing) return
    event.preventDefault()
    if (transcriber.isBusy() || orchestra.state.status === 'running') {
      const choice = dialog.showMessageBoxSync(window, {
        type: 'warning', buttons: ['계속하기', '중단하고 종료'], defaultId: 0, cancelId: 0,
        message: '설치나 추출이 진행 중입니다. 종료하면 중단됩니다.',
      })
      if (choice === 0) return
    }
    // 마지막으로 고친 내용을 저장할 시간을 준다. 화면이 멈췄으면 기다리지 않고 닫는다.
    send('closing', undefined)
    setTimeout(close, CLOSE_LIMIT_MS).unref()
  })
  app.on('second-instance', () => {
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.on('will-quit', () => {
    orchestra.cancel()
    transcriber.stop()
  })

  if (process.env.ELECTRON_RENDERER_URL) await window.loadURL(process.env.ELECTRON_RENDERER_URL)
  else await window.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start).catch((error: unknown) => {
    dialog.showErrorBox('Nemogrim Score를 시작할 수 없습니다', error instanceof Error ? error.message : String(error))
    app.exit(1)
  })
}
