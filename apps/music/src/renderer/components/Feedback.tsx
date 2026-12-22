import { FiX } from 'react-icons/fi'
import { useStore } from '../lib/store'
import { dismissToast, feedback } from '../state/feedback'
import { Modal } from './Modal'

export function Feedback() {
  const toasts = useStore(feedback, (state) => state.toasts)
  const confirm = useStore(feedback, (state) => state.confirm)
  const prompt = useStore(feedback, (state) => state.prompt)
  return (
    <>
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast--${toast.tone}`}>
            <span>{toast.message}</span>
            {toast.action && (
              <button type="button" className="btn" onClick={() => {
                toast.action!.run()
                dismissToast(toast.id)
              }}>{toast.action.label}</button>
            )}
            <button type="button" className="icon-btn" aria-label="알림 닫기" onClick={() => dismissToast(toast.id)}><FiX /></button>
          </div>
        ))}
      </div>
      {confirm && (
        <Modal title={confirm.title} onClose={() => confirm.resolve(false)}>
          {confirm.body && <p className="modal__text">{confirm.body}</p>}
          <footer className="modal__footer">
            <button type="button" className="btn" onClick={() => confirm.resolve(false)}>취소</button>
            <button type="button" autoFocus className={`btn ${confirm.danger ? 'btn--danger' : 'btn--primary'}`} onClick={() => confirm.resolve(true)}>
              {confirm.confirmLabel}
            </button>
          </footer>
        </Modal>
      )}
      {prompt && (
        <Modal title={prompt.title} onClose={() => prompt.resolve(null)}>
          <form onSubmit={(event) => {
            event.preventDefault()
            prompt.resolve(String(new FormData(event.currentTarget).get('value')))
          }}>
            <label className="form-row">{prompt.label}
              <input className="field" name="value" defaultValue={prompt.value} autoFocus maxLength={150} onFocus={(event) => event.currentTarget.select()} />
            </label>
            <footer className="modal__footer">
              <button type="button" className="btn" onClick={() => prompt.resolve(null)}>취소</button>
              <button type="submit" className="btn btn--primary">{prompt.confirmLabel}</button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  )
}
