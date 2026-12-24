import { useState } from 'react'
import { GRIDS, quantize } from '@shared/quantize'
import { Modal } from '../components/Modal'
import { usePreference } from '../lib/preferences'
import { activeTrack, commit, commitNotes, editor } from '../state/editor'
import { view } from '../state/view'

export function QuantizeDialog({ onClose }: { onClose: () => void }) {
  const { selected } = editor.get()
  const [grid, setGrid] = useState(view.get().grid)
  const [strength, setStrength] = usePreference('quantizeStrength', 100)
  const [ends, setEnds] = usePreference('quantizeEnds', true)
  const [scope, setScope] = useState<'selected' | 'track' | 'song'>(selected.size ? 'selected' : 'track')

  function apply() {
    const options = { grid, strength: strength / 100, ends }
    if (scope === 'song') {
      commit((song) => ({
        ...song, tracks: song.tracks.map((track) => ({ ...track, notes: quantize(track.notes, new Set(track.notes.map((note) => note.id)), options) })),
      }))
    } else {
      const ids = scope === 'selected' ? selected : new Set(activeTrack(editor.get())?.notes.map((note) => note.id))
      commitNotes((notes) => quantize(notes, ids, options))
    }
    onClose()
  }

  return (
    <Modal title="박자 맞추기 (퀀타이즈)" onClose={onClose}>
      <form className="form" onSubmit={(event) => { event.preventDefault(); apply() }}>
        <p className="muted">음표의 시작을 가까운 눈금으로 옮깁니다. 연주의 느낌을 남기려면 세기를 낮추세요.</p>
        <label>대상
          <select className="field" value={scope} onChange={(event) => setScope(event.target.value as typeof scope)}>
            <option value="selected" disabled={!selected.size}>고른 음표 {selected.size}개</option>
            <option value="track">지금 트랙 전체</option>
            <option value="song">곡 전체</option>
          </select>
        </label>
        <label>눈금
          <select className="field" value={grid} onChange={(event) => setGrid(Number(event.target.value))}>
            {GRIDS.map((item) => <option key={item.ticks} value={item.ticks}>{item.label}</option>)}
          </select>
        </label>
        <label>세기 {strength}%
          <input type="range" min={10} max={100} step={5} value={strength} onChange={(event) => setStrength(Number(event.target.value))} />
        </label>
        <label className="check"><input type="checkbox" checked={ends} onChange={(event) => setEnds(event.target.checked)} /> 음표의 끝도 맞추기</label>
        <footer className="modal__footer">
          <button type="button" className="btn" onClick={onClose}>취소</button>
          <button type="submit" className="btn btn--primary">맞추기</button>
        </footer>
      </form>
    </Modal>
  )
}
