import { useState } from 'react'
import { formatTimestamp } from '@shared/format'
import { MIN_CLIP_MS } from '@shared/timeline'
import { Modal } from '../components/Modal'
import { TagInput } from '../components/TagInput'
import { Thumb } from '../components/Thumb'
import { TimeField } from '../components/fields'
import { api } from '../lib/api'
import { useStore } from '../lib/store'
import { attempt, toast } from '../state/feedback'
import { library } from '../state/library'
import { dialogs, type FavoriteDraft } from './dialogs'

export function FavoriteDialog() {
  const draft = useStore(dialogs, (state) => state.favorite)
  return draft && <FavoriteForm key={`${draft.id}-${draft.videoId}-${draft.startMs}`} initial={draft} />
}

function FavoriteForm({ initial }: { initial: FavoriteDraft }) {
  const [draft, setDraft] = useState(initial)
  const video = useStore(library, (state) => state.videoById.get(initial.videoId))
  const close = () => dialogs.set({ favorite: null })
  const change = (patch: Partial<FavoriteDraft>) => setDraft((state) => ({ ...state, ...patch }))
  if (!video) return null

  function save() {
    if (!draft.title.trim()) return
    const { id, ...input } = draft
    attempt(async () => {
      if (id === null) await api.createFavorite(input)
      else await api.updateFavorite(id, input)
      close()
      toast(id === null ? '즐겨찾기에 등록했습니다' : '즐겨찾기를 저장했습니다')
    })
  }

  return (
    <Modal title={initial.id === null ? '즐겨찾기 등록' : '즐겨찾기 수정'} onClose={close}>
      <form className="form" onSubmit={(event) => {
        event.preventDefault()
        save()
      }}>
        <div className="form__preview">
          <Thumb source={{ video, timeMs: draft.startMs }} width={320} />
          <div>
            <strong>{video.title}</strong>
            <div className="form__times">
              <TimeField label="시작 시각" valueMs={draft.startMs} minMs={0} maxMs={draft.endMs - MIN_CLIP_MS} onCommit={(startMs) => change({ startMs })} />
              <span>~</span>
              <TimeField label="끝 시각" valueMs={draft.endMs} minMs={draft.startMs + MIN_CLIP_MS} maxMs={video.durationMs ?? draft.endMs} onCommit={(endMs) => change({ endMs })} />
            </div>
            <span className="muted">길이 {formatTimestamp(draft.endMs - draft.startMs)}</span>
          </div>
        </div>
        <label>제목<input className="field" autoFocus required value={draft.title} onFocus={(event) => event.currentTarget.select()} onChange={(event) => change({ title: event.target.value })} /></label>
        <label>설명<textarea className="field" rows={3} value={draft.description} onChange={(event) => change({ description: event.target.value })} /></label>
        <div className="form__label">태그
          <TagInput tags={draft.tags} onAdd={(tags) => setDraft((state) => ({ ...state, tags: [...state.tags, ...tags] }))}
            onRemove={(tag) => change({ tags: draft.tags.filter((name) => name !== tag) })} />
        </div>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={close}>취소</button>
          <button type="submit" className="btn btn--primary">저장</button>
        </footer>
      </form>
    </Modal>
  )
}
