import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { COMMANDS, type Commands, type Reply } from '@shared/ipc'
import type { ExportKind } from '@shared/types'
import { renderPdf } from './export/pdf'
import type { Store } from './library/store'
import { run } from './media/ffmpeg'
import { AUDIO_EXTENSIONS, type SampleLibrary } from './samples/library'
import type { Orchestra } from './samples/orchestra'
import { modelPage, type Transcriber } from './transcribe/manager'

interface Services {
  store: Store
  samples: SampleLibrary
  orchestra: Orchestra
  transcriber: Transcriber
  window: BrowserWindow
  tmp: string
  instrumentsChanged: () => void
  readyToClose: () => void
}

type Handlers = {
  [K in keyof Commands]: (...args: Parameters<Commands[K]>) => ReturnType<Commands[K]> | Promise<ReturnType<Commands[K]>>
}

const SCORE_EXTENSIONS = ['mid', 'midi', 'musicxml', 'xml', 'mxl']
const EXPORTS: Record<ExportKind, { name: string; folder: 'documents' | 'music' }> = {
  mid: { name: 'MIDI', folder: 'music' }, musicxml: { name: 'MusicXML', folder: 'documents' },
  mxl: { name: '압축 MusicXML', folder: 'documents' }, wav: { name: 'WAV 음원', folder: 'music' },
  mp3: { name: 'MP3 음원', folder: 'music' }, pdf: { name: 'PDF 악보', folder: 'documents' },
}
const LARGEST_SCORE = 100 * 1024 * 1024

const safeName = (value: string) => value.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '').slice(0, 120) || '악보'

export function registerIpc(services: Services): void {
  const { store, samples, orchestra, transcriber, window, instrumentsChanged } = services
  /** 사용자가 저장 창에서 고른 위치. 이 밖에는 쓰지 않는다. */
  const chosen = new Set<string>()

  async function pick(options: Electron.OpenDialogOptions): Promise<string[]> {
    const result = await dialog.showOpenDialog(window, options)
    return result.canceled ? [] : result.filePaths
  }

  /** 쓰다가 실패해도 있던 파일이 망가지지 않게 다른 이름으로 쓴 뒤 바꾼다. */
  async function writeChosen(path: string, produce: (temporary: string) => Promise<void>): Promise<void> {
    if (!chosen.has(path)) throw new Error('저장할 위치를 먼저 고르세요')
    const temporary = `${path}.part${extname(path)}`
    try {
      await produce(temporary)
      await rename(temporary, path)
    } catch (error) {
      await rm(temporary, { force: true })
      if (['EBUSY', 'EPERM', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) {
        throw new Error(`"${basename(path)}"에 쓸 수 없습니다. 다른 프로그램에서 열려 있는지 확인하세요.`, { cause: error })
      }
      throw error
    }
  }

  const handlers: Handlers = {
    async getEnvironment() {
      const ffmpegError = await run('ffmpeg', ['-version']).then(() => null, (error: Error) => error.message)
      return { ffmpegError, orchestra: orchestra.state }
    },

    listSongs: () => store.songs(),
    readSong: (id) => store.song(id),
    createSong: (title, song) => store.createSong(title, song),
    saveSong: (id, song) => store.saveSong(id, song),
    renameSong: (id, title) => store.renameSong(id, title),
    duplicateSong: (id) => store.duplicateSong(id),
    deleteSongs: (ids) => store.deleteSongs(ids),

    async openScores(paths) {
      const files = paths ?? await pick({
        properties: ['openFile', 'multiSelections'], filters: [{ name: 'MIDI·MusicXML', extensions: SCORE_EXTENSIONS }],
      })
      return Promise.all(files.map(async (path) => {
        if (!SCORE_EXTENSIONS.includes(extname(path).slice(1).toLowerCase())) throw new Error(`열 수 없는 형식입니다: ${basename(path)}`)
        if ((await stat(path)).size > LARGEST_SCORE) throw new Error(`파일이 너무 큽니다: ${basename(path)}`)
        return { name: basename(path), data: await readFile(path) }
      }))
    },
    async chooseExport(kind, name) {
      const { name: label, folder } = EXPORTS[kind]
      const result = await dialog.showSaveDialog(window, {
        defaultPath: join(app.getPath(folder), `${safeName(name)}.${kind}`), filters: [{ name: label, extensions: [kind] }],
      })
      if (result.canceled || !result.filePath) return null
      chosen.add(result.filePath)
      return result.filePath
    },
    async writeExport(path, data) {
      await writeChosen(path, async (temporary) => {
        if (extname(path).toLowerCase() !== '.mp3') return writeFile(temporary, data)
        const folder = await mkdtemp(join(tmpdir(), 'nemogrim-score-'))
        try {
          const source = join(folder, 'mix.wav')
          await writeFile(source, data)
          await run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', source, '-c:a', 'libmp3lame', '-b:a', '320k', '-f', 'mp3', temporary])
        } finally {
          await rm(folder, { recursive: true, force: true })
        }
      })
    },
    writePdf: (path, pages, options) => writeChosen(path, async (temporary) => writeFile(temporary, await renderPdf(pages, options, services.tmp))),
    revealExport(path) {
      if (chosen.has(path)) shell.showItemInFolder(path)
    },

    listInstruments: () => store.instruments(),
    createInstrument(fields) {
      const id = store.createInstrument(fields)
      instrumentsChanged()
      return id
    },
    async updateInstrument(id, patch) {
      const { regions } = store.instrument(id)
      store.updateInstrument(id, patch)
      if (patch.regions) await samples.prune(id, regions)
      instrumentsChanged()
    },
    async deleteInstrument(id) {
      await samples.remove(id)
      instrumentsChanged()
    },
    async addSamples(id, paths) {
      const files = paths ?? await pick({
        properties: ['openFile', 'multiSelections'], filters: [{ name: '소리 파일', extensions: AUDIO_EXTENSIONS }, { name: '모든 파일', extensions: ['*'] }],
      })
      const results = await samples.add(id, files)
      instrumentsChanged()
      return results
    },
    readSample: (folder, file) => samples.read(folder, file),
    // 끝날 때까지 기다리지 않고 진행 상황을 이벤트로 알린다.
    installOrchestra: () => void orchestra.install().then(instrumentsChanged),
    cancelOrchestra: () => orchestra.cancel(),
    async removeOrchestra() {
      await orchestra.remove()
      instrumentsChanged()
    },

    getTranscriber: () => transcriber.getState(),
    installTranscriber: () => void transcriber.install(),
    cancelInstallTranscriber: () => transcriber.cancelInstall(),
    removeTranscriber: () => transcriber.remove(),
    setHuggingFaceToken: (token) => transcriber.setToken(token),
    openModelPage: (model) => shell.openExternal(modelPage(model)),
    async pickAudio() {
      const [path] = await pick({
        properties: ['openFile'],
        filters: [{ name: '음원', extensions: [...AUDIO_EXTENSIONS, 'mp4', 'mkv', 'webm', 'mov'] }, { name: '모든 파일', extensions: ['*'] }],
      })
      return path ?? null
    },
    transcribe: (path, options) => transcriber.transcribe(path, options),
    cancelTranscribe: () => transcriber.cancel(),
    async readReference(path) {
      if (!await stat(path).then((info) => info.isFile(), () => false)) throw new Error('원본 음원 파일이 없습니다')
      return run('ffmpeg', ['-v', 'error', '-nostdin', '-i', path, '-map', '0:a:0', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'])
    },

    readyToClose: () => services.readyToClose(),
  }

  for (const name of COMMANDS) {
    ipcMain.handle(name, async (event, ...args: unknown[]): Promise<Reply> => {
      if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame) {
        return { ok: false, message: '허용되지 않은 요청입니다' }
      }
      try {
        return { ok: true, value: await (handlers[name] as (...values: unknown[]) => unknown)(...args) }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    })
  }
}
