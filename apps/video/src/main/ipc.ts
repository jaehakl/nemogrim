import { access, mkdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { COMMANDS, type Commands, type Reply } from '@shared/ipc'
import { SUBTITLE_EXTENSIONS } from '@shared/subtitles'
import type { ExportManager } from './export/manager'
import { MEDIA_EXTENSIONS, pathKey } from './library/scan'
import type { LibraryService } from './library/service'
import type { LibraryStore } from './library/store'
import { detectEncoder } from './media/encoder'
import { run } from './media/ffmpeg'
import type { MediaServer } from './media/server'
import { listSubtitles, readSubtitle, readSubtitleFile } from './media/subtitles'
import type { Thumbnails } from './media/thumbs'

interface Services {
  store: LibraryStore
  library: LibraryService
  thumbs: Thumbnails
  server: MediaServer
  exports: ExportManager
  window: BrowserWindow
  changed: () => void
  setMini: (on: boolean) => void
}

type Handlers = {
  [K in keyof Commands]: (...args: Parameters<Commands[K]>) => ReturnType<Commands[K]> | Promise<ReturnType<Commands[K]>>
}

const safeName = (value: string) => value.replace(/[<>:"/\\|?*\p{Cc}]/gu, '_').replace(/[. ]+$/, '').slice(0, 120) || 'video'
const extensions = (values: Iterable<string>) => [...values].map((ext) => ext.slice(1))

export function registerIpc(services: Services): void {
  const { store, library, thumbs, server, exports, window, changed } = services

  async function pick(options: Electron.OpenDialogOptions): Promise<string[]> {
    const result = await dialog.showOpenDialog(window, options)
    return result.canceled ? [] : result.filePaths
  }

  const mediaFilters = [
    { name: '영상·음성', extensions: extensions(MEDIA_EXTENSIONS) },
    { name: '모든 파일', extensions: ['*'] },
  ]

  /** 저장 후 목록 변경을 알리는 동작 */
  function mutate<A extends unknown[], R>(action: (...args: A) => R) {
    return (...args: A): R => {
      const result = action(...args)
      changed()
      return result
    }
  }

  const handlers: Handlers = {
    async getEnvironment() {
      let ffmpegError: string | null = null
      try {
        await Promise.all([run('ffmpeg', ['-version']), run('ffprobe', ['-version'])])
      } catch (error) {
        ffmpegError = (error as Error).message
      }
      return { mediaBase: server.base, ffmpegError, encoder: ffmpegError ? '' : await detectEncoder() }
    },
    getLibrary: () => store.library(),

    addPaths: (paths) => library.addPaths(paths),
    async pickFiles() {
      const paths = await pick({ properties: ['openFile', 'multiSelections'], filters: mediaFilters })
      return paths.length ? library.addPaths(paths) : null
    },
    async pickFolder() {
      const paths = await pick({ properties: ['openDirectory', 'multiSelections'] })
      return paths.length ? library.addPaths(paths) : null
    },
    updateVideo: mutate((id, patch) => store.updateVideo(id, patch)),
    async relinkVideo(id) {
      const [path] = await pick({
        title: `"${store.video(id).fileName}" 파일의 새 위치`, properties: ['openFile'], filters: mediaFilters,
      })
      if (!path) return false
      await library.relink(id, path)
      return true
    },
    retryVideo: mutate((id) => {
      store.setPending(id)
      library.analyze([id])
    }),
    revealVideo: (id) => shell.showItemInFolder(store.video(id).path),
    videoUsage: (ids) => store.usage(ids),
    savePosition: (id, positionMs) => store.savePosition(id, positionMs),
    markPlayed: mutate((id) => store.markPlayed(id)),
    async requireTranscode(id) {
      // 파일이 없어서 실패한 것이라면 재생 방식을 바꿀 이유가 없다.
      const exists = await access(store.video(id).path).then(() => true, () => false)
      if (!exists) return
      store.setPlayback(id, 'transcode')
      changed()
    },

    createFavorite: mutate((input) => store.createFavorite(input)),
    updateFavorite: mutate((id, patch) => store.updateFavorite(id, patch)),

    createEdit: mutate((input) => store.createEdit(input)),
    updateEdit: mutate((id, patch) => store.updateEdit(id, patch)),
    duplicateEdit: mutate((id) => store.duplicateEdit(id)),

    changeTags: mutate((type, ids, change) => store.changeTags(type, ids, change)),
    async deleteItems(type, ids) {
      store.deleteItems(type, ids)
      if (type === 'video') await Promise.all(ids.map((id) => thumbs.clear(id)))
      changed()
    },

    listSubtitles: (videoId) => listSubtitles(store.video(videoId)),
    readSubtitle: (videoId, key) => readSubtitle(store.video(videoId), key),
    readSubtitleFile: (path) => readSubtitleFile(path),
    async pickSubtitle() {
      const [path] = await pick({
        properties: ['openFile'],
        filters: [{ name: '자막', extensions: extensions(Object.keys(SUBTITLE_EXTENSIONS)) }],
      })
      return path ? readSubtitleFile(path) : null
    },
    async saveSnapshot(videoId, timeMs) {
      const video = store.video(videoId)
      const info = store.media(videoId)
      if (!info || info.videoIndex === null) throw new Error('화면이 없는 파일입니다')
      const image = await run('ffmpeg', ['-v', 'error', '-nostdin', '-ss', (timeMs / 1000).toFixed(3), '-i', video.path,
        '-map', `0:${info.videoIndex}`, '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'],
      { timeoutMs: 30_000 })
      if (!image.length) throw new Error('이 위치의 화면을 저장하지 못했습니다')
      const folder = join(app.getPath('pictures'), 'Nemogrim Video')
      await mkdir(folder, { recursive: true })
      const path = join(folder, `${safeName(video.title)}_${Math.round(timeMs)}ms.png`)
      await writeFile(path, image)
      return path
    },

    async startExport(editId, options) {
      const edit = store.edit(editId)
      await library.checkMissing()
      const missing = [...new Set(edit.clips.map((clip) => clip.videoId))].map((id) => store.video(id))
        .filter((video) => video.missing)
      if (missing.length) throw new Error(`원본 파일이 없습니다: ${missing.map((video) => video.fileName).join(', ')}`)
      const result = await dialog.showSaveDialog(window, {
        defaultPath: join(app.getPath('videos'), `${safeName(edit.title)}.mp4`),
        filters: [{ name: 'MP4 영상', extensions: ['mp4'] }],
      })
      if (result.canceled || !result.filePath) return null
      let key: string | null = null
      try {
        key = pathKey(result.filePath)
      } catch {
        // 아직 없는 파일이면 원본과 겹칠 수 없다.
      }
      if (key && store.hasPathKey(key)) {
        throw new Error(`"${basename(result.filePath)}"은(는) 원본 목록에 있는 파일이라 덮어쓸 수 없습니다`)
      }
      return exports.start(edit, options, result.filePath)
    },
    cancelExport: (jobId) => exports.cancel(jobId),
    revealExport: (jobId) => shell.showItemInFolder(exports.outputOf(jobId)),

    setFullscreen: (on) => window.setFullScreen(on),
    setMiniWindow: (on) => services.setMini(on),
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
