import { useCallback, useState, type DragEvent, type ReactNode } from 'react'
import { FiChevronDown, FiChevronRight, FiClock, FiDisc, FiFolder, FiList, FiPlus, FiSearch, FiBarChart2, FiHeart, FiLock, FiMusic, FiZap } from 'react-icons/fi'
import type { Playlist, SmartPlaylist } from '@shared/types'
import { Menu, MenuButton, type MenuEntry } from '../../components/Menu'
import { api } from '../../lib/api'
import { readPreference, usePreference } from '../../lib/preferences'
import { useStore } from '../../lib/store'
import { attempt, confirmAction, promptText, toast, working } from '../../state/feedback'
import { account, library } from '../../state/library'
import { player } from '../../state/player'
import { addTracks, deletePlaylist, moveTracks, newFolder, newPlaylist, newSmart, renamePlaylist } from '../actions'
import { LIST_MIME, show, TRACK_MIME, ui, viewKey, type DraggedTracks, type View } from '../state'
import { arrangeRows, buildRows, defaultSort, NO_FILTER, sortPreference } from './rows'

type Listed = { playlistId: string } | { smartId: number }

function Item({ view, icon, label, count, onDropTracks, listed, onMenu, onPlay }: {
  view: View
  icon: ReactNode
  label: string
  count?: number
  onDropTracks?: (dragged: DraggedTracks, move: boolean) => void
  listed?: Listed
  onMenu?: (x: number, y: number) => void
  onPlay?: () => void
}) {
  const active = useStore(ui, (state) => viewKey(state.view) === viewKey(view))
  const [over, setOver] = useState(false)
  const accepts = (event: DragEvent) => onDropTracks !== undefined && event.dataTransfer.types.includes(TRACK_MIME)
  return (
    <button
      type="button" className={`side__item${over ? ' is-over' : ''}`} aria-current={active || undefined} title={label}
      onClick={() => show(view)} onDoubleClick={onPlay}
      onContextMenu={(event) => {
        event.preventDefault()
        onMenu?.(event.clientX, event.clientY)
      }}
      draggable={Boolean(listed)}
      onDragStart={(event) => event.dataTransfer.setData(LIST_MIME, JSON.stringify(listed))}
      onDragOver={(event) => {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = event.shiftKey ? 'move' : 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        if (!accepts(event)) return
        event.preventDefault()
        onDropTracks!(JSON.parse(event.dataTransfer.getData(TRACK_MIME)) as DraggedTracks, event.shiftKey)
      }}
    >
      {icon}<span>{label}</span>{count !== undefined && <small>{count}</small>}
    </button>
  )
}

export function Sidebar() {
  const data = useStore(library, (state) => state)
  const queued = useStore(player, (state) => state.queue.length)
  const online = useStore(account, (state) => state.status === 'ready')
  const [closed, setClosed] = usePreference<number[]>('closedFolders', [])
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuEntry[] } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])

  function drop(playlist: Playlist) {
    return (dragged: DraggedTracks, move: boolean) => {
      if (dragged.from?.playlistId === playlist.id) return
      if (move && dragged.from) moveTracks(dragged.from.playlistId, dragged.from.setIds, playlist.id)
      else addTracks(playlist.id, dragged.trackIds)
    }
  }
  const folderItems = (target: Listed, folderId: number | null): MenuEntry[] => (data.folders.length ? [
    'separator',
    ...data.folders.map((folder) => ({ label: `폴더: ${folder.title}`, checked: folder.id === folderId, run: () => attempt(() => api.setFolder(target, folder.id)) })),
    { label: '폴더에서 꺼내기', disabled: folderId === null, run: () => attempt(() => api.setFolder(target, null)) },
  ] : [])
  /** 목록 전체를 표에 보이는 순서대로 재생한다. 셔플이면 첫 곡도 아무 곡이나 고른다. */
  function play(view: View) {
    const sort = readPreference(sortPreference(view), defaultSort(view))
    const tracks = arrangeRows(buildRows(view, data, [], []), NO_FILTER, sort, data).filter((row) => row.track.available).map((row) => row.track.id)
    if (!tracks.length) return toast('재생할 수 있는 곡이 없습니다', { tone: 'error' })
    attempt(() => api.playTracks(tracks, player.get().shuffle ? Math.floor(Math.random() * tracks.length) : 0))
  }

  const playlistItem = (playlist: Playlist) => (
    <Item
      key={playlist.id} view={{ type: 'playlist', id: playlist.id }} label={playlist.title} count={playlist.items.length} listed={{ playlistId: playlist.id }}
      onPlay={() => play({ type: 'playlist', id: playlist.id })}
      icon={playlist.kind === 'liked' ? <FiHeart /> : playlist.editable ? <FiList /> : <FiLock />}
      onDropTracks={playlist.editable && online ? drop(playlist) : undefined}
      onMenu={(x, y) => setMenu({ x, y, items: [
        { label: '재생', disabled: !playlist.items.length, run: () => play({ type: 'playlist', id: playlist.id }) },
        { label: '이름 변경…', disabled: !playlist.editable || !online, run: () => attempt(() => renamePlaylist(playlist.id)) },
        { label: '중복 정리…', disabled: !playlist.editable || !online, run: () => ui.set({ duplicates: playlist.id }) },
        ...folderItems({ playlistId: playlist.id }, playlist.folderId), 'separator',
        { label: '삭제…', danger: true, disabled: !playlist.editable || !online, run: () => attempt(() => deletePlaylist(playlist.id)) },
      ] })}
    />
  )
  const push = (smart: SmartPlaylist) => attempt(async () => {
    const count = await working(() => (smart.linkedId ? api.pushSmart(smart.id).then(() => undefined) : api.linkSmart(smart.id)))
    toast(smart.linkedId ? '계정 목록에 반영했습니다' : `"${smart.title} (자동)" 목록을 만들어 연결했습니다`)
    return count
  })
  const smartItem = (smart: SmartPlaylist) => (
    <Item
      key={`smart-${smart.id}`} view={{ type: 'smart', id: smart.id }} label={smart.title} icon={<FiZap />} listed={{ smartId: smart.id }}
      onPlay={() => play({ type: 'smart', id: smart.id })}
      onMenu={(x, y) => setMenu({ x, y, items: [
        { label: '재생', run: () => play({ type: 'smart', id: smart.id }) },
        { label: '조건 편집…', run: () => ui.set({ smart }) },
        { label: smart.linkedId ? '계정 목록에 지금 반영' : '계정 목록으로도 만들기', disabled: !online, run: () => push(smart) },
        smart.linkedId !== null && { label: '계정 목록 연결 끊기', run: () => attempt(() => api.unlinkSmart(smart.id)) },
        ...folderItems({ smartId: smart.id }, smart.folderId), 'separator',
        { label: '삭제…', danger: true, run: () => attempt(async () => {
          const ok = await confirmAction({ title: `"${smart.title}" 자동 목록을 삭제할까요?`, body: '조건만 지웁니다. 곡과 계정의 재생목록은 그대로 남습니다.', confirmLabel: '삭제', danger: true })
          if (!ok) return
          await api.deleteSmart(smart.id)
          show({ type: 'all' })
        }) },
      ] })}
    />
  )
  const inside = (folderId: number | null) => [
    ...data.playlists.filter((playlist) => playlist.folderId === folderId).map(playlistItem),
    ...data.smart.filter((smart) => smart.folderId === folderId).map(smartItem),
  ]
  const folderDrop = (folderId: number | null) => ({
    onDragOver: (event: DragEvent) => {
      if (event.dataTransfer.types.includes(LIST_MIME)) event.preventDefault()
    },
    onDrop: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(LIST_MIME)) return
      event.preventDefault()
      const target = JSON.parse(event.dataTransfer.getData(LIST_MIME)) as Listed
      attempt(() => api.setFolder(target, folderId))
    },
  })

  return (
    <nav className="screen side" aria-label="보관함">
      <Item view={{ type: 'all' }} icon={<FiMusic />} label="모든 곡" count={data.tracks.filter((track) => !track.suggestedOnly).length} />
      <Item view={{ type: 'search' }} icon={<FiSearch />} label="검색" />
      <Item view={{ type: 'queue' }} icon={<FiDisc />} label="재생 대기열" count={queued} onDropTracks={(dragged) => {
        if (!dragged.queueKeys) attempt(() => api.enqueue(dragged.trackIds, 'last'))
      }} />
      <Item view={{ type: 'history', suggested: false }} icon={<FiClock />} label="재생 기록" />
      <Item view={{ type: 'stats' }} icon={<FiBarChart2 />} label="통계" />
      <div className="side__head" {...folderDrop(null)}>
        <h3>재생목록</h3>
        <MenuButton label="새로 만들기" items={[
          { label: '새 재생목록…', disabled: !online, run: () => attempt(() => newPlaylist()) },
          { label: '새 자동 목록…', run: newSmart },
          { label: '새 폴더…', run: () => attempt(newFolder) },
        ]}><FiPlus /></MenuButton>
      </div>
      {data.folders.map((folder) => {
        const open = !closed.includes(folder.id)
        return (
          <div key={folder.id} className="side__folder" {...folderDrop(folder.id)}>
            <button
              type="button" className="side__item" aria-expanded={open} title={folder.title}
              onClick={() => setClosed(open ? [...closed, folder.id] : closed.filter((id) => id !== folder.id))}
              onContextMenu={(event) => {
                event.preventDefault()
                setMenu({ x: event.clientX, y: event.clientY, items: [
                  { label: '이름 변경…', run: () => attempt(async () => {
                    const title = await promptText({ title: '폴더 이름 변경', label: '폴더 이름', value: folder.title, confirmLabel: '변경' })
                    if (title) await api.renameFolder(folder.id, title)
                  }) },
                  { label: '폴더 삭제 (목록은 남음)', danger: true, run: () => attempt(() => api.deleteFolder(folder.id)) },
                ] })
              }}
            >{open ? <FiChevronDown /> : <FiChevronRight />}<FiFolder /><span>{folder.title}</span></button>
            {open && <div className="side__inside">{inside(folder.id)}</div>}
          </div>
        )
      })}
      {inside(null)}
      {menu && <Menu {...menu} onClose={closeMenu} />}
    </nav>
  )
}
