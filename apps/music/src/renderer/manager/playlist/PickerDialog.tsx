import { useState } from 'react'
import { FiPlus } from 'react-icons/fi'
import { Modal } from '../../components/Modal'
import { useStore } from '../../lib/store'
import { attempt } from '../../state/feedback'
import { library } from '../../state/library'
import { addTracks, moveTracks, newPlaylist } from '../actions'
import { ui, type PickerRequest } from '../state'

export function PickerDialog({ request }: { request: PickerRequest }) {
  const playlists = useStore(library, (state) => state.playlists)
  const [move, setMove] = useState(request.move)
  const [duplicates, setDuplicates] = useState(false)
  const { from, trackIds } = request
  const close = () => ui.set({ picker: null })
  const choices = playlists.filter((playlist) => playlist.editable && playlist.id !== from?.playlistId)

  return (
    <Modal title={`${trackIds.length}곡을 어느 목록에 넣을까요?`} onClose={close}>
      {from && (
        <div className="condition" role="radiogroup" aria-label="방식">
          <label className="check"><input type="radio" checked={!move} onChange={() => setMove(false)} /> 복사</label>
          <label className="check"><input type="radio" checked={move} onChange={() => setMove(true)} /> 이동 (지금 목록에서 삭제)</label>
        </div>
      )}
      {!move && <label className="check"><input type="checkbox" checked={duplicates} onChange={(event) => setDuplicates(event.target.checked)} /> 이미 있는 곡도 한 번 더 넣기</label>}
      <ul className="screen picker">
        {!move && (
          <li><button type="button" onClick={() => {
            close()
            attempt(() => newPlaylist(trackIds))
          }}><FiPlus /> 새 재생목록…</button></li>
        )}
        {choices.map((playlist) => (
          <li key={playlist.id}><button type="button" onClick={() => {
            close()
            if (move && from) moveTracks(from.playlistId, from.setIds, playlist.id)
            else addTracks(playlist.id, trackIds, duplicates)
          }}><span>{playlist.title}</span><small>{playlist.items.length}곡</small></button></li>
        ))}
      </ul>
    </Modal>
  )
}
