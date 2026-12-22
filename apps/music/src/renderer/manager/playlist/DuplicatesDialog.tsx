import { useMemo, useState } from 'react'
import { findDuplicates } from '@shared/duplicates'
import { formatDuration } from '@shared/format'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { useStore } from '../../lib/store'
import { edit } from '../actions'
import { library } from '../../state/library'
import { ui } from '../state'

/** 한 목록(scope가 목록 ID) 또는 고칠 수 있는 모든 목록 사이의 중복을 찾아 고른 것만 지운다. */
export function DuplicatesDialog({ scope }: { scope: string | 'all' }) {
  const data = useStore(library, (state) => state)
  const groups = useMemo(() => findDuplicates(data.playlists
    .filter((playlist) => (scope === 'all' ? playlist.editable : playlist.id === scope))
    .flatMap((playlist) => playlist.items.flatMap((item) => {
      const track = data.trackById.get(item.trackId)
      return track ? [{ track, setId: item.setId, playlist }] : []
    }))), [data, scope])
  /** 사용자가 바꾼 선택. 처음에는 한 목록 안의 완전히 같은 곡만 골라 둔다. */
  const [changed, setChanged] = useState<ReadonlyMap<string, boolean>>(new Map())
  const close = () => ui.set({ duplicates: null })
  const isPicked = (group: (typeof groups)[number], index: number) => {
    const item = group.items[index]
    return changed.get(item.setId) ??
      (group.kind === 'exact' && group.items.slice(0, index).some((other) => other.playlist.id === item.playlist.id))
  }
  const picked = new Map<string, Set<string>>()
  for (const group of groups) {
    group.items.forEach((item, index) => {
      if (isPicked(group, index)) picked.set(item.playlist.id, (picked.get(item.playlist.id) ?? new Set()).add(item.setId))
    })
  }
  const count = [...picked.values()].reduce((sum, items) => sum + items.size, 0)
  const wiped = groups.some((group) => group.items.every((_, index) => isPicked(group, index)))

  function remove() {
    close()
    for (const [id, items] of picked) {
      edit(() => api.removeFromPlaylist(id, [...items]), () => `"${data.playlistById.get(id)?.title}"에서 중복 ${items.size}곡 삭제`)
    }
  }

  return (
    <Modal title={scope === 'all' ? '모든 목록에서 중복 찾기' : '중복 정리'} onClose={close} wide>
      {groups.length === 0 ? <p className="modal__text">중복된 곡이 없습니다.</p> : <>
        <p className="modal__text">지울 곡을 고르세요. &quot;비슷한 곡&quot;은 다른 버전일 수 있어 미리 고르지 않았습니다.</p>
        <div className="screen duplicates">
          {groups.map((group) => (
            <section key={`${group.kind}-${group.items[0].setId}`}>
              <h3>{group.kind === 'exact' ? '같은 곡' : '비슷한 곡'}</h3>
              {group.items.map((item, index) => (
                <label key={item.setId} className="duplicates__row">
                  <input type="checkbox" checked={isPicked(group, index)} onChange={(event) => setChanged(new Map(changed).set(item.setId, event.target.checked))} />
                  <span>{item.track.artists.join(', ')} - {item.track.title}</span>
                  <small>{[item.track.album, item.playlist.title].filter(Boolean).join(' · ')}</small>
                  <small>{formatDuration(item.track.durationMs)}</small>
                </label>
              ))}
            </section>
          ))}
        </div>
        {wiped && <p className="warning">한 묶음의 곡을 모두 고른 곳이 있습니다. 지우면 그 곡은 하나도 남지 않습니다.</p>}
      </>}
      <footer className="modal__footer">
        <button type="button" className="btn" onClick={close}>닫기</button>
        {groups.length > 0 && <button type="button" className="btn btn--danger" disabled={!count} onClick={remove}>고른 {count}곡 삭제</button>}
      </footer>
    </Modal>
  )
}
