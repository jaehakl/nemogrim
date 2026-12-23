import { useId, useState } from 'react'
import { FiX } from 'react-icons/fi'
import { formatDate, formatDuration, formatPercent, formatSpan } from '@shared/format'
import { lastPlayedAt, skipRate } from '@shared/rules'
import { Modal } from '../../components/Modal'
import { api } from '../../lib/api'
import { useStore } from '../../lib/store'
import { attempt } from '../../state/feedback'
import { asLibraryTrack, library } from '../../state/library'
import { player } from '../../state/player'
import { search, ui } from '../state'

/** 태그와 메모. 여러 곡이면 태그만 한꺼번에 고친다. */
export function DetailsDialog({ ids }: { ids: string[] }) {
  const data = useStore(library, (state) => state)
  const found = useStore(search, (state) => state.tracks)
  const queue = useStore(player, (state) => state.queue)
  const [text, setText] = useState('')
  const listId = useId()
  const tracks = ids.flatMap((id) => {
    const track = data.trackById.get(id) ?? found.find((item) => item.id === id) ?? queue.find((item) => item.track.id === id)?.track
    return track ? [asLibraryTrack(track)] : []
  })
  const counts = new Map<string, number>()
  for (const tag of tracks.flatMap((track) => track.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const known = [...new Set(data.tracks.flatMap((track) => track.tags))].filter((tag) => counts.get(tag) !== tracks.length)
  const single = tracks.length === 1 ? tracks[0] : null
  const close = () => ui.set({ details: null })

  function submit() {
    const add = text.split(',').map((tag) => tag.trim()).filter(Boolean)
    setText('')
    if (add.length) attempt(() => api.changeTags(ids, { add }))
  }

  return (
    <Modal title={single ? single.title : `${tracks.length}곡의 태그`} onClose={close}>
      {single && (
        <dl className="facts">
          <div><dt>가수</dt><dd>{single.artists.join(', ') || '—'}</dd></div>
          <div><dt>앨범</dt><dd>{single.album ?? '—'}</dd></div>
          <div><dt>길이</dt><dd>{formatDuration(single.durationMs)}</dd></div>
          <div><dt>재생</dt><dd>{single.playedAt.length}회 · {formatSpan(single.listenedMs)}</dd></div>
          <div><dt>마지막 재생</dt><dd>{formatDate(lastPlayedAt(single))}</dd></div>
          <div><dt>건너뛴 비율</dt><dd>{formatPercent(skipRate(single))}</dd></div>
          <div><dt>들어 있는 목록</dt><dd>{data.playlists.filter((playlist) => playlist.items.some((item) => item.trackId === single.id)).map((playlist) => playlist.title).join(', ') || '—'}</dd></div>
        </dl>
      )}
      <div className="form-row">태그 (이 PC에만 저장됩니다)
        <div className="tags">
          {[...counts].sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([tag, count]) => (
            <span key={tag} className="tag">#{tag}{!single && count < tracks.length && <small>{count}곡</small>}
              <button type="button" aria-label={`${tag} 태그 삭제`} onClick={() => attempt(() => api.changeTags(ids, { remove: [tag] }))}><FiX /></button>
            </span>
          ))}
        </div>
        <input
          className="field" value={text} list={listId} autoFocus aria-label="태그 추가" placeholder="태그를 쓰고 Enter (쉼표로 여러 개)"
          onChange={(event) => setText(event.target.value)} onBlur={submit}
          onKeyDown={(event) => {
            // 한글 조합 중의 Enter는 글자를 확정하는 키다.
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            event.preventDefault()
            submit()
          }}
        />
        <datalist id={listId}>{known.map((tag) => <option key={tag} value={tag} />)}</datalist>
      </div>
      {single && (
        <label className="form-row">메모
          <textarea className="field" rows={3} defaultValue={single.memo} onBlur={(event) => {
            const memo = event.target.value
            if (memo !== single.memo) attempt(() => api.setMemo(single.id, memo))
          }} />
        </label>
      )}
      <footer className="modal__footer"><button type="button" className="btn btn--primary" onClick={close}>완료</button></footer>
    </Modal>
  )
}
