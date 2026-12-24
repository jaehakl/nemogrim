import { useState } from 'react'
import { FiMoreHorizontal, FiPlus } from 'react-icons/fi'
import { api } from '../lib/api'
import { MenuButton } from '../components/Menu'
import { useStore } from '../lib/store'
import { deleteSong, editor, flush, newSong, openSong, renameSong } from '../state/editor'
import { attempt, confirmAction } from '../state/feedback'
import { library, refreshSongs } from '../state/library'

const date = new Intl.DateTimeFormat('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export function SongList() {
  const songs = useStore(library, (state) => state.songs)
  const current = useStore(editor, (state) => state.id)
  const [editing, setEditing] = useState<{ id: number; title: string } | null>(null)
  const finish = () => {
    if (editing) attempt(() => renameSong(editing.id, editing.title))
    setEditing(null)
  }
  return (
    <section className="panel panel--songs">
      <header className="panel__head">
        <h3>곡</h3>
        <button type="button" className="icon-btn icon-btn--small" title="새 곡 (Ctrl+N)" aria-label="새 곡" onClick={() => attempt(newSong)}><FiPlus /></button>
      </header>
      <ul className="songs">
        {songs.map((song) => (
          <li key={song.id} className={`song${song.id === current ? ' song--active' : ''}`}>
            {editing?.id === song.id ? (
              <input
                className="field" autoFocus aria-label="곡 제목" value={editing.title} onFocus={(event) => event.target.select()}
                onChange={(event) => setEditing({ ...editing, title: event.target.value })} onBlur={finish}
                onKeyDown={(event) => { if (event.key === 'Enter') finish(); if (event.key === 'Escape') setEditing(null) }}
              />
            ) : (
              <button type="button" className="song__open" title={song.title} onClick={() => attempt(() => openSong(song.id))} onDoubleClick={() => setEditing(song)}>
                <span>{song.title}</span><small>{date.format(song.updatedAt)}</small>
              </button>
            )}
            <MenuButton
              label={`${song.title} 메뉴`} className="icon-btn icon-btn--small"
              items={[
                { label: '이름 바꾸기', run: () => setEditing(song) },
                { label: '복제', run: () => attempt(async () => { await flush(); const id = await api.duplicateSong(song.id); await refreshSongs(); await openSong(id) }) },
                'separator',
                {
                  label: '곡 삭제…', danger: true,
                  run: () => attempt(async () => {
                    if (await confirmAction({ title: `"${song.title}"을(를) 삭제할까요?`, body: '되돌릴 수 없습니다. 내보낸 파일은 남습니다.', confirmLabel: '삭제', danger: true })) await deleteSong(song.id)
                  }),
                },
              ]}
            ><FiMoreHorizontal /></MenuButton>
          </li>
        ))}
      </ul>
    </section>
  )
}
