import { useState } from 'react'
import { Modal } from '../components/Modal'

/** 메모를 쓰거나 고친다. 비워서 저장하면 메모를 지운다. */
export function NoteDialog({ text, quote, onSave, onClose }: { text: string; quote: string; onSave: (text: string) => void; onClose: () => void }) {
  const [value, setValue] = useState(text)
  const save = () => {
    onClose()
    if (value.trim() !== text) onSave(value.trim())
  }
  return (
    <Modal label="메모" className="note-dialog" onCancel={onClose}>
      <h2>메모</h2>
      <p className="note-dialog__quote">{quote}</p>
      <textarea
        className="field" aria-label="메모 내용" autoFocus value={value} onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.target.setSelectionRange(value.length, value.length)}
        onKeyDown={(event) => event.ctrlKey && event.key === 'Enter' && save()}
      />
      <div className="button-row modal__buttons">
        {text && <button type="button" className="btn btn--danger" onClick={() => { onClose(); onSave('') }}>메모 지우기</button>}
        <button type="button" className="btn" onClick={onClose}>취소</button>
        <button type="button" className="btn btn--primary" title="Ctrl+Enter" onClick={save}>저장</button>
      </div>
    </Modal>
  )
}
