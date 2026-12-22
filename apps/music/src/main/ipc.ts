import { readFile } from 'node:fs/promises'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import { COMMANDS, type Commands, type Reply } from '@shared/ipc'
import type { Track } from '@shared/types'
import type { PlaylistEditor } from './library/editor'
import type { LibraryStore } from './library/store'
import type { LibrarySync } from './library/sync'
import type { PlayerBackend } from './player/backend'
import type { PlayerController } from './player/controller'
import { queryStats } from './stats/queries'
import { importTakeout } from './stats/takeout'
import type { Windows } from './windows/manager'
import type { YoutubeApi } from './youtube/api'

interface Services {
  store: LibraryStore
  sync: LibrarySync
  editor: PlaylistEditor
  api: YoutubeApi
  player: PlayerController
  backend: PlayerBackend
  windows: Windows
  login: () => void
  logout: () => Promise<void>
  changed: () => void
}

type Handlers = {
  [K in keyof Commands]: (this: BrowserWindow, ...args: Parameters<Commands[K]>) => ReturnType<Commands[K]> | Promise<ReturnType<Commands[K]>>
}

export function registerIpc(services: Services): void {
  const { store, sync, editor, api, player, backend, windows, changed } = services
  /** 검색 결과. 재생하거나 목록에 넣는 곡만 DB에 남긴다. */
  const found = new Map<string, Track>()

  function remember(ids: string[]): void {
    const known = new Set(store.tracks(ids).map((track) => track.id))
    const added = [...new Set(ids)].flatMap((id) => (known.has(id) ? [] : found.get(id) ?? []))
    if (added.length) store.saveTracks(added)
  }
  function tracksOf(ids: string[]): Track[] {
    remember(ids)
    return store.tracks(ids)
  }

  /** 저장 후 목록 변경을 알리는 동작 */
  function mutate<A extends unknown[], R>(action: (...args: A) => R) {
    return (...args: A): R => {
      const result = action(...args)
      changed()
      return result
    }
  }

  const handlers: Handlers = {
    getLibrary: () => store.library(),
    getAccount: () => sync.account,
    getPlayer: () => ({ state: player.state, progress: player.position }),
    getWindows: () => windows.state,
    getStats: (days) => queryStats(store.db, days),

    login: services.login,
    logout: services.logout,
    sync: () => sync.sync(),
    syncPlaylist: (id) => sync.refresh(id),
    async search(query, kind, next) {
      const page = await api.search(query, kind, next)
      for (const track of page.tracks) found.set(track.id, track)
      return page
    },

    playTracks(ids, index) {
      const tracks = tracksOf(ids)
      // 모르는 곡이 빠져도 고른 곡부터 재생한다.
      player.playTracks(tracks, Math.max(0, tracks.length === ids.length ? index : tracks.findIndex((track) => track.id === ids[index])))
      changed()
    },
    enqueue: (ids, place) => player.enqueue(tracksOf(ids), place),
    playKey: (key) => player.playKey(key),
    removeKeys: (keys) => player.removeKeys(keys),
    moveKeys: (keys, before) => player.moveKeys(keys, before),
    play: () => player.play(),
    pause: () => player.pause(),
    toggle: () => player.toggle(),
    stop: () => player.stop(),
    next: () => player.next(),
    previous: () => player.previous(),
    seek: (positionMs) => player.seek(positionMs),
    setVolume: (volume) => player.setVolume(volume),
    setShuffle: (on) => player.setShuffle(on),
    setRepeat: (repeat) => player.setRepeat(repeat),
    setSpectrum: (mode) => backend.setSpectrum(mode),

    createPlaylist(title, ids) {
      remember(ids)
      return editor.create(title, ids)
    },
    renamePlaylist: (id, title) => editor.rename(id, title),
    deletePlaylist: (id) => editor.delete(id),
    addToPlaylist(id, ids, allowDuplicates) {
      remember(ids)
      return editor.add(id, ids, allowDuplicates)
    },
    removeFromPlaylist: (id, setIds) => editor.remove(id, setIds),
    transfer: (from, setIds, to) => editor.transfer(from, setIds, to),
    moveItems: (id, setIds, before) => editor.move(id, setIds, before),
    saveOrder: (id, setIds) => editor.saveOrder(id, setIds),
    undo: () => editor.undo(),

    createFolder: mutate((title) => store.createFolder(title)),
    renameFolder: mutate((id, title) => store.renameFolder(id, title)),
    deleteFolder: mutate((id) => store.deleteFolder(id)),
    setFolder: mutate((target, folderId) => store.setFolder(target, folderId)),
    changeTags: mutate((ids, change) => {
      remember(ids)
      store.changeTags(ids, change)
    }),
    setMemo: mutate((id, memo) => {
      remember([id])
      store.setMemo(id, memo)
    }),

    saveSmart: mutate((input) => store.saveSmart(input)),
    deleteSmart: mutate((id) => store.deleteSmart(id)),
    async linkSmart(id) {
      const smart = store.smart(id)
      if (smart.linkedId) return
      store.linkSmart(id, await editor.create(`${smart.title} (자동)`, []))
      changed()
      await sync.pushSmart(id)
    },
    unlinkSmart: mutate((id) => store.linkSmart(id, null)),
    pushSmart: (id) => sync.pushSmart(id),

    async importTakeout() {
      const result = await dialog.showOpenDialog(this, {
        title: 'Google Takeout 시청 기록 선택', properties: ['openFile'], filters: [{ name: '시청 기록 (JSON)', extensions: ['json'] }],
      })
      if (result.canceled || !result.filePaths[0]) return null
      const summary = importTakeout(store.db, await readFile(result.filePaths[0], 'utf8'))
      changed()
      return summary
    },

    dragWindow(moving) {
      if (moving) windows.dragStart(this)
      else windows.dragEnd()
    },
    toggleManager: () => windows.toggleLibrary(),
    fitManager: () => windows.fitLibrary(),
    hideWindow() { this.close() },
    minimizeWindow() { this.minimize() },
    maximizeWindow() {
      if (this.isMaximized()) this.unmaximize()
      else this.maximize()
    },
    setShaded: (on) => windows.setShaded(on),
    setScale: (scale) => windows.setScale(scale),
    setAlwaysOnTop: (on) => windows.setAlwaysOnTop(on),
  }

  for (const name of COMMANDS) {
    ipcMain.handle(name, async (event, ...args: unknown[]): Promise<Reply> => {
      const window = [windows.player, windows.library].find((item) => !item.isDestroyed() && item.webContents === event.sender)
      if (!window || event.senderFrame !== window.webContents.mainFrame) return { ok: false, message: '허용되지 않은 요청입니다' }
      try {
        return { ok: true, value: await (handlers[name] as (this: BrowserWindow, ...values: unknown[]) => unknown).apply(window, args) }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    })
  }
}
